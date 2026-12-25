/**
 * MangaDex: sesión (Personal Client, OAuth2), búsqueda de obras y grupos, y subida de capítulos.
 * El token de acceso dura 15 minutos: se renueva solo con el refresh_token.
 * Subida oficial: POST /upload/begin → POST /upload/{id} (hasta 10 páginas por petición) →
 * POST /upload/{id}/commit con chapterDraft y pageOrder. https://api.mangadex.org/docs/04-chapter/upload
 */
const fs = require('node:fs')
const { net } = require('electron')
// Pila de red de Chromium (evita errores de certificados/DNS en Windows), solo para MangaDex:
// cambiar el fetch global afectaba a las demás plataformas. http.js usa el global, ver abajo.
const fetch = (...args) => (net?.fetch ? net.fetch(...args) : globalThis.fetch(...args))

const { PlatformError, createClient, createPacer, multipart, filePart } = require('./http')
const { cancelled, sleep } = require('../util')
const diagnostics = require('../diagnostics')
const store = () => require('../store')
const { validateChapterInput, validateUploadTarget, UUID_RE } = require('../utils/mangadex-validator')

const ID = 'mangadex'
const LABEL = 'MangaDex'
const AUTH_BASE = 'https://auth.mangadex.org/realms/mangadex/protocol/openid-connect'
const API_BASE = 'https://api.mangadex.org'

const SECRET_ACCESS_TOKEN = 'mangadexAccessToken'
const SECRET_REFRESH_TOKEN = 'mangadexRefreshToken'
const SECRET_CLIENT_ID = 'mangadexClientId'
const SECRET_CLIENT_SECRET = 'mangadexClientSecret'
const USER_KEY = 'mangadexUser'
const DRAFT_KEY = 'mangadexUploadSession'
// MangaDex rechaza peticiones sin identificación propia (net.fetch pondría la de un navegador).
const USER_AGENT = 'CapiDeck/1.6.0 (+https://github.com/Lunariks/CapiDeck)'
const BATCH_FILES = 10
const BATCH_BYTES = 40 * 1024 * 1024
const MAX_RETRY_MS = 120 * 1000
const DEFAULT_RETRY_BASE_MS = 500
const MAX_RETRY_429 = 3
const MAX_RETRY_5XX = 3

/** Lee `Retry-After` (segundos o fecha HTTP) o `X-RateLimit-Retry-After` (epoch segundos). */
function parseRetryAfterMs(headers) {
  if (!headers || typeof headers.get !== 'function') return null
  const raw = headers.get('retry-after')
  if (raw != null && String(raw).trim() !== '') {
    const text = String(raw).trim()
    const num = Number(text)
    if (Number.isFinite(num) && num >= 0) return Math.min(Math.round(num * 1000), MAX_RETRY_MS)
    const dateMs = Date.parse(text)
    if (!Number.isNaN(dateMs)) return Math.min(Math.max(0, dateMs - Date.now()), MAX_RETRY_MS)
  }
  const rl = headers.get('x-ratelimit-retry-after')
  if (rl != null && String(rl).trim() !== '') {
    const epochSec = Number(String(rl).trim())
    if (Number.isFinite(epochSec) && epochSec > 0) {
      return Math.min(Math.max(0, Math.round(epochSec * 1000 - Date.now())), MAX_RETRY_MS)
    }
  }
  return null
}

function apiErrorDetail(body) {
  if (!body) return ''
  if (typeof body === 'string') return body.trim().slice(0, 300)
  if (Array.isArray(body.errors)) {
    return body.errors.map((e) => e?.detail || e?.title).filter(Boolean).join(' ').slice(0, 300)
  }
  return String(body.message || body.error || '').trim().slice(0, 300)
}

const client = createClient({
  id: ID,
  label: LABEL,
  base: () => API_BASE,
  // net.fetch no admite fijar Content-Length (lo calcula solo).
  fetch: (url, { headers, duplex, ...opts }) => {
    const { 'Content-Length': length, ...rest } = headers
    return fetch(url, { ...opts, headers: rest })
  },
  pacer: createPacer({ concurrency: 2, minGapMs: 200 }),
  auth: (session) => ({ Authorization: `Bearer ${session.accessToken}` }),
  classify: (res, body) => {
    if (res.status === 429) {
      const retryAfterMs = parseRetryAfterMs(res.headers)
      return new PlatformError(
        'MangaDex pide esperar antes de seguir.',
        'api.rate_limited',
        429,
        {
          retryAfter: retryAfterMs != null ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : null,
          retryAfterMs,
        },
      )
    }
    if (res.status >= 500 && res.status < 600) {
      const retryAfterMs = res.status === 503 ? parseRetryAfterMs(res.headers) : null
      const detail = apiErrorDetail(body)
      return new PlatformError(
        detail || `MangaDex respondió con un error del servidor (HTTP ${res.status}).`,
        'http_error',
        res.status,
        { retryAfterMs, serverMessage: detail || null },
      )
    }
    return null
  },
})

/* ---------- Sesión (OAuth2 con MangaDex) ---------- */

/** Nombre de usuario que viaja dentro del token (sirve para sesiones ya guardadas sin nombre). */
function tokenUsername(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()).preferred_username || null
  } catch {
    return null
  }
}

function status() {
  const accessToken = store().getSecret(SECRET_ACCESS_TOKEN)
  if (!accessToken) return { loggedIn: false, user: null, expiresAt: null }
  let user = store().get(USER_KEY)
  if (!user?.username) {
    // Limpia lo que quedó guardado con «null».
    user = { id: user?.id || null, username: tokenUsername(accessToken) || 'usuario de MangaDex' }
    store().set(USER_KEY, user)
  }
  return { loggedIn: true, user, expiresAt: null }
}

/**
 * Inicia sesión en MangaDex mediante OAuth2 password grant.
 * Requiere: username, password, client_id, client_secret.
 * Guarda access_token y refresh_token cifrados.
 */
async function signIn({ username, password, clientId: cid, clientSecret: csecret } = {}) {
  if (!username || !password) {
    throw new PlatformError('Usuario y contraseña son obligatorios.', `${ID}.invalid_credentials`, 400)
  }
  if (!cid || !csecret) {
    throw new PlatformError('client_id y client_secret de MangaDex son obligatorios (Personal Client en mangadex.org).', `${ID}.invalid_credentials`, 400)
  }

  const body = new URLSearchParams()
  body.append('grant_type', 'password')
  body.append('username', String(username))
  body.append('password', String(password))
  body.append('client_id', String(cid))
  body.append('client_secret', String(csecret))

  const hasSub = (token) => {
    try { return Boolean(JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()).sub) } catch { return false }
  }
  const requestToken = async (params) => {
    const r = await fetch(`${AUTH_BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': USER_AGENT },
      body: params,
    })
    return { res: r, data: await r.json().catch(() => ({})) }
  }

  let res, data
  try {
    ;({ res, data } = await requestToken(body))
    // Un token sin «sub» (identificador de usuario) lo rechaza la API: se prueba pidiendo el scope openid.
    if (res.ok && data.access_token && !hasSub(data.access_token)) {
      const retry = new URLSearchParams(body)
      retry.append('scope', 'openid')
      const second = await requestToken(retry)
      diagnostics.info(ID, `El token no traía «sub»; con scope openid: ${second.res.ok && hasSub(second.data.access_token) ? 'sí lo trae' : 'tampoco'}.`)
      if (second.res.ok && hasSub(second.data.access_token)) ({ res, data } = second)
    }
  } catch (err) {
    console.error('MangaDex Auth Error details:', err.message, err.cause, err.stack)
    const detail = err.cause?.code || err.cause?.message || err.message
    throw new PlatformError(`No se pudo conectar con MangaDex para iniciar sesión: ${detail}`, 'network', 0)
  }

  if (!res.ok) {
    const msg = data?.error_description || data?.error || `HTTP ${res.status}`
    throw new PlatformError(`Error de autenticación en MangaDex: ${msg}`, `${ID}.invalid_credentials`, res.status)
  }

  const accessToken = data.access_token
  const refreshToken = data.refresh_token
  if (!accessToken) {
    throw new PlatformError('MangaDex no devolvió access_token.', `${ID}.invalid_credentials`, res.status)
  }

  // Guardar tokens y credenciales del cliente cifrados
  store().setSecret(SECRET_ACCESS_TOKEN, accessToken)
  store().setSecret(SECRET_REFRESH_TOKEN, refreshToken || '')
  store().setSecret(SECRET_CLIENT_ID, cid)
  store().setSecret(SECRET_CLIENT_SECRET, csecret)

  // El perfil es opcional: si no responde, queda el usuario escrito en el formulario.
  const claims = (() => { try { return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString()) } catch { return {} } })()
  // Solo la forma, nunca el valor: sirve para diagnosticar «Invalid token sub format».
  diagnostics.info(ID, `Token recibido: sub ${/^[0-9a-f-]{36}$/i.test(claims.sub || '') ? 'UUID' : `«${String(claims.sub || '').replace(/[0-9a-f]/gi, 'x').slice(0, 60)}»`}, azp ${claims.azp ? 'sí' : 'no'}, usuario ${claims.preferred_username ? 'sí' : 'no'}.`)
  const profile = await getMe(accessToken)
  if (profile.rejected) {
    // Un token que la API no acepta no sirve para subir: mejor decirlo ahora que al subir.
    signOut()
    throw new PlatformError(`MangaDex no aceptó el token de esta sesión (${profile.rejected}). Revisa que el usuario, la contraseña, el client_id y el client_secret sean los de tu Personal Client.`, `${ID}.invalid_credentials`, 400)
  }
  const name = profile.username || String(username).trim()
  store().set(USER_KEY, { id: profile.id || null, username: name })

  diagnostics.info(ID, `Sesión iniciada en MangaDex como ${name}.`)
  return status()
}

/**
 * Cierra la sesión de MangaDex (borra tokens y credenciales cifradas).
 */
function signOut() {
  store().deleteSecret(SECRET_ACCESS_TOKEN)
  store().deleteSecret(SECRET_REFRESH_TOKEN)
  store().deleteSecret(SECRET_CLIENT_ID)
  store().deleteSecret(SECRET_CLIENT_SECRET)
  store().set(USER_KEY, null)
  return true
}

/* ---------- Renovación del token ---------- */

const expired = () => new PlatformError('Tu sesión de MangaDex venció. Inicia sesión de nuevo.', `${ID}.session_expired`, 401)
let refreshing = null

/** ¿Le queda menos de un minuto? (si el token no se puede leer, se usa tal cual). */
function aboutToExpire(token) {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    return exp * 1000 < Date.now() + 60e3
  } catch {
    return false
  }
}

async function refresh() {
  const refreshToken = store().getSecret(SECRET_REFRESH_TOKEN)
  if (!refreshToken) { signOut(); throw expired() }
  let res, data
  try {
    res = await fetch(`${AUTH_BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': USER_AGENT },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: store().getSecret(SECRET_CLIENT_ID) || '',
        client_secret: store().getSecret(SECRET_CLIENT_SECRET) || '',
      }),
      signal: AbortSignal.timeout(30e3),
    })
    data = await res.json().catch(() => ({}))
  } catch {
    throw new PlatformError('No se pudo conectar con MangaDex para renovar la sesión.', 'network', 0)
  }
  // Solo un rechazo cierra la sesión; un fallo del servidor se puede reintentar.
  if (res.status === 400 || res.status === 401) { signOut(); throw expired() }
  if (!res.ok || !data.access_token) {
    const detail = data.error_description || data.error || ''
    diagnostics.warn(ID, `La renovación de la sesión falló: HTTP ${res.status} ${detail}`)
    throw new PlatformError(`MangaDex no renovó la sesión (HTTP ${res.status}). Cierra sesión y vuelve a entrar.`, 'http_error', res.status)
  }
  store().setSecret(SECRET_ACCESS_TOKEN, data.access_token)
  if (data.refresh_token) store().setSecret(SECRET_REFRESH_TOKEN, data.refresh_token)
  return data.access_token
}

/** Token de acceso vigente; varias peticiones a la vez comparten una sola renovación. */
async function accessToken() {
  const token = store().getSecret(SECRET_ACCESS_TOKEN)
  if (!token) throw expired()
  if (!aboutToExpire(token)) return token
  refreshing ||= refresh().finally(() => { refreshing = null })
  return refreshing
}

/** Ejecuta `fn` con una sesión válida. */
async function withSession(fn) {
  return fn({ accessToken: await accessToken() }, store().get(USER_KEY) || {})
}

/**
 * Obtiene el perfil del usuario autenticado (GET /me?includes=...).
 */
async function getMe(accessToken) {
  try {
    const res = await fetch(`${API_BASE}/user/me`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      diagnostics.warn(ID, `MangaDex respondió ${res.status} al pedir el perfil: ${json?.errors?.[0]?.detail || json?.errors?.[0]?.title || ''}`)
      if (res.status === 400 || res.status === 401) return { id: null, username: null, email: null, rejected: json?.errors?.[0]?.detail || `HTTP ${res.status}` }
      const attrs = json?.data?.attributes || json || {}
      return { id: attrs.id || null, username: attrs.username || null, email: attrs.email || null }
    }
    const userData = json?.data || json || {}
    const attrs = userData.attributes || {}
    return { id: userData.id || null, username: attrs.username || null, email: attrs.email || null }
  } catch (err) {
    diagnostics.warn(ID, `Error obteniendo perfil de MangaDex: ${err.message}`)
    return { id: null, username: null, email: null }
  }
}

/* ---------- Búsqueda de obras ---------- */

/** El catálogo es público: buscar no depende de la sesión (el token de MangaDex dura 15 minutos). */
async function searchManga(query) {
  const q = String(query || '').trim()
  if (!q) return []
  const uuid = /\/title\/([0-9a-f-]{36})/i.exec(q)?.[1] || (UUID_RE.test(q) ? q : null)
  if (uuid) {
    const manga = await client.request({ path: `/manga/${encodeURIComponent(uuid)}` })
    return [normalizeManga(manga?.data)].filter(Boolean)
  }
  const body = await client.request({ path: `/manga?title=${encodeURIComponent(q)}&limit=10&order[relevance]=desc&includes[]=cover_art` })
  return (Array.isArray(body?.data) ? body.data : []).map(normalizeManga).filter(Boolean)
}

/** Capítulos publicados de una obra (para sugerir número y avisar duplicados). */
async function listChapters(session, workId) {
  const ratings = ['safe', 'suggestive', 'erotica', 'pornographic'].map((r) => `&contentRating[]=${r}`).join('')
  const body = await client.request({ path: `/manga/${encodeURIComponent(workId)}/feed?limit=500&order[chapter]=desc${ratings}` })
  return (Array.isArray(body?.data) ? body.data : [])
    .filter((c) => c.attributes?.chapter != null && c.attributes.chapter !== '')
    .map((c) => ({
      id: c.id,
      number: Number(c.attributes.chapter),
      title: c.attributes.title || '',
      volumeNumber: c.attributes.volume ? Number(c.attributes.volume) : null,
    }))
}

/**
 * Lista las obras seguidas por el usuario (manga follows) de MangaDex.
 * Devuelve [{ id, title }] normalizado, o [] si no hay obras o falla la consulta.
 */
async function listWorks(session, user) {
  return withSession(async ({ accessToken }) => {
    const body = await client.request({
      session: { accessToken },
      method: 'GET',
      path: '/user/follows/manga?limit=100&includes[]=cover_art',
    })
    const results = Array.isArray(body?.data) ? body.data : []
    return results.map(normalizeManga).filter(Boolean)
  }).catch(() => [])
}

async function validateMangaUuid(mangaUuid) {
  return withSession(async ({ accessToken }) => {
    const uuid = String(mangaUuid || '').trim()
    if (!UUID_RE.test(uuid)) {
      if (uuid.includes('/title/')) {
        const parts = uuid.split('/title/')
        const tail = parts[1].split('/')[0]
        if (UUID_RE.test(tail)) return validateMangaUuid(tail)
      }
      throw new PlatformError('El ID de MangaDex debe ser un UUID válido (ej. 5e0d...).', `${ID}.invalid_uuid`, 400)
    }
    const manga = await client.request({
      session: { accessToken },
      method: 'GET',
      path: `/manga/${encodeURIComponent(uuid)}`,
    })
    return normalizeManga(manga?.data) || null
  })
}

function normalizeManga(data) {
  if (!data) return null
  const attrs = data.attributes || {}
  const title = attrs.title?.en || attrs.title?.['es-la'] || Object.values(attrs.title || {})[0] || ''
  const relCover = data.relationships?.find((r) => r.type === 'cover_art')?.attributes?.fileName || null
  const coverFileName = attrs.coverArt?.fileName || relCover
  return {
    id: data.id,
    title,
    description: attrs.description?.en || attrs.description?.['es-la'] || '',
    status: attrs.status || null,
    year: attrs.year || null,
    contentRating: attrs.contentRating || null,
    tags: (attrs.tags || []).map((t) => ({ id: t.id, name: t.name?.en || t.name?.['es-la'] || '' })),
    coverArtFileName: coverFileName,
    coverUrl: coverFileName ? `https://uploads.mangadex.org/covers/${data.id}/${coverFileName}.512.jpg` : null,
    originalLanguage: attrs.originalLanguage || null,
    lastChapter: attrs.latestUploadedChapter || null,
  }
}

/** Datos de la obra para el aviso de Discord (portada, formato y estado). */
async function mangaCard(workId) {
  const { data } = await client.request({ path: `/manga/${encodeURIComponent(workId)}?includes[]=cover_art` })
  const file = data?.relationships?.find((r) => r.type === 'cover_art')?.attributes?.fileName
  return {
    id: data.id,
    type: { ja: 'manga', ko: 'manhwa', zh: 'manhua', 'zh-hk': 'manhua' }[data.attributes?.originalLanguage] || '',
    status: data.attributes?.status || '',
    coverUrl: file ? `https://uploads.mangadex.org/covers/${data.id}/${file}.512.jpg` : '',
  }
}

/* ---------- Grupos ---------- */

/** Búsqueda pública de grupos por nombre. */
async function findGroups(query) {
  const q = String(query || '').trim()
  if (!q) return []
  const body = await client.request({ path: `/group?limit=10&name=${encodeURIComponent(q)}` })
  return (Array.isArray(body?.data) ? body.data : []).map((g) => ({ id: g.id, name: g.attributes?.name || g.id }))
}

/* ---------- Subida de capítulos ---------- */

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' }

/** Páginas en tandas de hasta 10 archivos y ~40 MB. */
function batches(files) {
  const out = []
  let batch = []
  let bytes = 0
  files.forEach((file, index) => {
    if (batch.length === BATCH_FILES || (batch.length && bytes + file.size > BATCH_BYTES)) { out.push(batch); batch = []; bytes = 0 }
    batch.push({ file, index, name: `${String(index + 1).padStart(3, '0')}.${EXT[file.type]}` })
    bytes += file.size
  })
  if (batch.length) out.push(batch)
  return out
}

/** El formulario en memoria: así la petición lleva su longitud sin cabeceras manuales. */
async function pagesForm(batch) {
  const parts = []
  for (let i = 0; i < batch.length; i++) parts.push(await filePart(`file${i + 1}`, batch[i].file, batch[i].name))
  const form = multipart(parts)
  const chunks = []
  for await (const chunk of form.stream()) chunks.push(chunk)
  const body = Buffer.concat(chunks)
  return { contentType: form.contentType, length: body.length, stream: () => body }
}

/** Normaliza `publishAt` al formato `YYYY-MM-DDTHH:mm:ss` exigido por MangaDex. */
function formatPublishAt(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) return raw
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 19)
}

/** Enmascara UUIDs para logs de diagnóstico sin exponer IDs largos. */
const maskPath = (p) => String(p).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')

/**
 * Ejecuta una petición de subida con reintentos controlados:
 * - en `429`: respeta `Retry-After` / `X-RateLimit-Retry-After` (o backoff exponencial) hasta `max429`;
 * - en `5xx`: solo si `retry5xx` es true (p. ej. subida de páginas), hasta `max5xx`.
 */
async function requestWithRetry(session, opts, {
  signal,
  retry429 = true,
  retry5xx = false,
  max429 = MAX_RETRY_429,
  max5xx = MAX_RETRY_5XX,
  retryBaseMs = DEFAULT_RETRY_BASE_MS,
} = {}) {
  let attempts429 = 0
  let attempts5xx = 0
  for (;;) {
    if (signal?.aborted) throw cancelled()
    session.accessToken = await accessToken() // una subida larga puede pasar de los 15 minutos
    try {
      return await client.request({ session, signal, retry: false, ...opts })
    } catch (err) {
      if (err.code === 'cancelled' || signal?.aborted) throw cancelled()
      const is429 = err.status === 429
      const is5xx = err.status >= 500 && err.status < 600
      if (is429 && retry429 && attempts429 < max429) {
        const waitMs = err.retryAfterMs != null ? err.retryAfterMs : Math.min(retryBaseMs * (2 ** attempts429), 15e3)
        attempts429++
        diagnostics.warn(ID, `${opts.method || 'GET'} ${maskPath(opts.path)} → 429. Esperando ${waitMs} ms (reintento ${attempts429}/${max429}).`)
        await sleep(waitMs, signal)
        continue
      }
      if (is5xx && retry5xx && attempts5xx < max5xx) {
        const waitMs = err.retryAfterMs != null ? err.retryAfterMs : Math.min(retryBaseMs * (2 ** attempts5xx), 15e3)
        attempts5xx++
        diagnostics.warn(ID, `${opts.method || 'GET'} ${maskPath(opts.path)} → ${err.status}. Esperando ${waitMs} ms (reintento ${attempts5xx}/${max5xx}).`)
        await sleep(waitMs, signal)
        continue
      }
      diagnostics.warn(ID, `${opts.method || 'GET'} ${maskPath(opts.path)} → ${err.status || ''} ${err.message}`)
      throw err
    }
  }
}

/**
 * Rollback ante fallo o cancelación: elimina los archivos subidos y cierra/borra la sesión huérfana.
 * Nunca pasa el AbortSignal cancelado para poder limpiar la cuenta de MangaDex.
 */
async function rollbackSession(session, uploadId, uploadedFileIds = []) {
  const rollback = {
    attempted: true,
    sessionId: uploadId,
    deletedFiles: [],
    failedFiles: [],
    sessionClosed: false,
    sessionError: null,
    ok: false,
  }
  const uniqueFiles = [...new Set((uploadedFileIds || []).filter(Boolean))]
  try {
    session.accessToken = await accessToken()
  } catch (err) {
    diagnostics.warn(ID, `Rollback sin renovar token (${uploadId}): ${err.message}`)
  }

  for (const fileId of uniqueFiles) {
    try {
      await client.request({
        session,
        method: 'DELETE',
        path: `/upload/${encodeURIComponent(uploadId)}/${encodeURIComponent(fileId)}`,
        retry: false,
      })
      rollback.deletedFiles.push(fileId)
    } catch (err) {
      if (err.status === 404) {
        rollback.deletedFiles.push(fileId)
      } else {
        rollback.failedFiles.push({ fileId, message: err.message, status: err.status || null })
        diagnostics.warn(ID, `Rollback: no se pudo borrar el archivo ${fileId} de la sesión ${uploadId}: ${err.message}`)
      }
    }
  }

  try {
    await client.request({
      session,
      method: 'DELETE',
      path: `/upload/${encodeURIComponent(uploadId)}`,
      retry: false,
    })
    rollback.sessionClosed = true
  } catch (err) {
    if (err.status === 404) {
      rollback.sessionClosed = true
    } else {
      rollback.sessionError = err.message
      diagnostics.warn(ID, `Rollback: no se pudo cerrar la sesión ${uploadId}: ${err.message}`)
    }
  }

  rollback.ok = rollback.sessionClosed && rollback.failedFiles.length === 0
  if (rollback.ok) {
    diagnostics.info(ID, `Rollback completado para sesión ${uploadId} (${rollback.deletedFiles.length} archivo(s) eliminado(s)).`)
  } else {
    diagnostics.warn(ID, `Rollback incompleto para sesión ${uploadId}: ${rollback.failedFiles.length} archivo(s) sin borrar, sesión cerrada=${rollback.sessionClosed}.`)
  }
  return rollback
}

/**
 * Sube un capítulo a MangaDex en 4 pasos:
 *   1. Crear sesión (`POST /upload/begin`) vinculada a `manga` UUID y `groups`.
 *   2. Subir páginas (`POST /upload/{sessionId}`) en orden (secuencial, tandas de hasta 10 / 40 MB)
 *      con soporte de `Retry-After` en 429, reintentos en 5xx, `onProgress` y `AbortSignal`.
 *   3. Confirmar sesión (`POST /upload/{sessionId}/commit`) con `chapterDraft` y `pageOrder`.
 *   4. Ante fallo o cancelación: rollback borrando archivos (`DELETE /upload/{sessionId}/{fileId}`)
 *      y cerrando la sesión huérfana (`DELETE /upload/{sessionId}`), devolviendo `err.rollback`.
 *
 * chapter: { volume, chapter, title, translatedLanguage, groups: [uuid], externalUrl, publishAt, oneshot, accepted }
 * files: [{ path, type, size, width, height }] ya en JPEG, PNG o GIF.
 */
async function uploadChapter(session, { workId, mangaId, chapter = {}, files = [], signal, onProgress = () => {}, retryBaseMs = DEFAULT_RETRY_BASE_MS }) {
  const target = validateUploadTarget({
    mangaId: mangaId ?? workId,
    groups: chapter?.groups ?? [],
    translatedLanguage: chapter?.translatedLanguage,
  })
  const check = validateChapterInput(chapter, files)
  const errors = [...new Set([...target.errors, ...check.errors])]
  if (!files.length && !String(chapter?.externalUrl ?? '').trim()) {
    errors.push('Agrega al menos una página (o indica una URL externa).')
  }
  if (errors.length) {
    throw new PlatformError(errors.slice(0, 3).join(' '), `${ID}.invalid`, 400)
  }

  const call = (opts, retryOpts = {}) => requestWithRetry(session, opts, { signal, retryBaseMs, ...retryOpts })

  // MangaDex permite una sola subida abierta por cuenta. Solo se descarta si la abrió CapiDeck.
  const active = await call({ path: '/upload' }, { retry429: true, retry5xx: true }).catch((err) => {
    if (err.code === `${ID}.not_found` || err.status === 404) return null
    throw err
  })
  if (active?.data?.id) {
    if (active.data.id !== store().get(DRAFT_KEY)) {
      throw new PlatformError('Ya tienes una subida abierta en MangaDex. Termínala o descártala en la web y vuelve a intentarlo.', `${ID}.busy`, 409)
    }
    await rollbackSession(session, active.data.id, [])
  }

  const groups = Array.isArray(chapter.groups) ? chapter.groups.map((g) => String(g).trim()).filter(Boolean) : []
  const begin = await call(
    { method: 'POST', path: '/upload/begin', json: { manga: target.mangaId, groups } },
    { retry429: true, retry5xx: false },
  )
  const uploadId = begin?.data?.id
  if (!uploadId) throw new PlatformError('MangaDex no abrió la sesión de subida.', `${ID}.upload_failed`)
  store().set(DRAFT_KEY, uploadId)
  onProgress({ phase: 'sign', sessionId: uploadId })
  diagnostics.info(ID, `Sesión de subida iniciada (${uploadId}) para manga ${target.mangaId} (${files.length} página(s)).`)

  const uploadedFileIds = new Set()
  try {
    const totalBytes = files.reduce((n, f) => n + f.size, 0)
    const pageOrder = new Array(files.length)
    let doneBytes = 0
    let done = 0
    for (const batch of batches(files)) {
      if (signal?.aborted) throw cancelled()
      batch.forEach((p) => onProgress({ phase: 'file', index: p.index, status: 'uploading' }))
      const res = await call(
        { method: 'POST', path: `/upload/${encodeURIComponent(uploadId)}`, form: await pagesForm(batch), timeoutMs: 10 * 60e3 },
        { retry429: true, retry5xx: true },
      )
      // Registrar todos los fileId devueltos antes de validar: si falla una página de la tanda,
      // rollback también elimina los archivos que sí fueron aceptados.
      const returned = Array.isArray(res?.data) ? res.data : []
      for (const item of returned) {
        if (item?.id) uploadedFileIds.add(item.id)
      }
      for (const p of batch) {
        const id = returned.find((d) => d.attributes?.originalFileName === p.name)?.id
        if (!id) {
          onProgress({ phase: 'file', index: p.index, status: 'error' })
          const detail = res?.errors?.map((e) => e.detail || e.title).filter(Boolean).join(' ')
          throw new PlatformError(`MangaDex no aceptó la página ${p.index + 1}.${detail ? ` ${detail}` : ''}`, `${ID}.upload_failed`)
        }
        pageOrder[p.index] = id
        doneBytes += p.file.size
        done++
        onProgress({ phase: 'file', index: p.index, status: 'done' })
      }
      onProgress({ phase: 'upload', doneBytes, totalBytes, done, total: files.length })
    }

    if (signal?.aborted) throw cancelled()
    onProgress({ phase: 'create' })
    const chapterDraft = {
      volume: chapter.oneshot ? null : (chapter.volume || null),
      chapter: chapter.oneshot ? null : String(chapter.chapter),
      title: chapter.title || null,
      translatedLanguage: chapter.translatedLanguage,
    }
    const externalUrl = String(chapter.externalUrl ?? '').trim()
    if (externalUrl) chapterDraft.externalUrl = externalUrl
    const publishAt = formatPublishAt(chapter.publishAt)
    if (publishAt) chapterDraft.publishAt = publishAt

    const commit = await call(
      {
        method: 'POST',
        path: `/upload/${encodeURIComponent(uploadId)}/commit`,
        json: { chapterDraft, pageOrder },
      },
      { retry429: true, retry5xx: false },
    )
    const id = commit?.data?.id
    if (!id) throw new PlatformError('MangaDex no confirmó el capítulo. Revisa tus subidas en la web antes de reintentar.', `${ID}.upload_failed`)
    store().set(DRAFT_KEY, null)
    diagnostics.info(ID, `Capítulo confirmado en MangaDex (id ${id}, ${pageOrder.length} página(s)).`)
    return {
      id,
      sessionId: uploadId,
      number: chapter.oneshot ? null : Number(chapter.chapter),
      pages: pageOrder.length,
      state: publishAt ? 'scheduled' : 'published',
      publishAt: publishAt || null,
      url: `https://mangadex.org/chapter/${id}`,
    }
  } catch (err) {
    const rollback = await rollbackSession(session, uploadId, [...uploadedFileIds])
    onProgress({ phase: 'rollback', rollback })
    err.rollback = rollback
    if (rollback.sessionClosed) store().set(DRAFT_KEY, null)
    throw err
  }
}

module.exports = {
  ID, LABEL,
  findGroups,
  mangaCard,
  status,
  signIn,
  signOut,
  withSession,
  listWorks,
  searchManga,
  listChapters,
  validateMangaUuid,
  uploadChapter,
  _parseRetryAfterMs: parseRetryAfterMs,
  _formatPublishAt: formatPublishAt,
  _rollbackSession: rollbackSession,
}