/**
 * Módulo para la integración real con la API de MangaDex en CapiDeck.
 *
 * Flujo OAuth2 (password grant) para iniciar sesión, búsqueda de obras por
 * título o UUID, y subida de capítulos siguiendo el flujo oficial de 3 pasos:
 *   1. POST /upload/begin        → obtiene uploadSessionId
 *   2. POST /upload/{sessionId}  → sube cada página (multipart)
 *   3. POST /upload/{sessionId}/commit → confirma con metadatos
 *
 * Los tokens (access_token / refresh_token) y client_id / client_secret se
 * guardan cifrados en el almacén seguro del sistema (igual que las demás plataformas).
 */

const fs = require('node:fs')
const path = require('node:path')
const { net } = require('electron')
// Pila de red de Chromium (evita errores de certificados/DNS en Windows), solo para MangaDex:
// cambiar el fetch global afectaba a las demás plataformas. http.js usa el global, ver abajo.
const fetch = (...args) => (net?.fetch ? net.fetch(...args) : globalThis.fetch(...args))

const { PlatformError, createClient, createPacer, multipart, filePart } = require('./http')
const diagnostics = require('../diagnostics')
const store = () => require('../store')
const { validateChapterInput } = require('../utils/mangadex-validator')

const ID = 'mangadex'
const LABEL = 'MangaDex'
const AUTH_BASE = 'https://auth.mangadex.org/realms/mangadex/protocol/openid-connect'
const API_BASE = 'https://api.mangadex.org'

const SECRET_ACCESS_TOKEN = 'mangadexAccessToken'
const SECRET_REFRESH_TOKEN = 'mangadexRefreshToken'
const SECRET_CLIENT_ID = 'mangadexClientId'
const SECRET_CLIENT_SECRET = 'mangadexClientSecret'
const USER_KEY = 'mangadexUser'

// UUID regex (MangaDex usa UUID v4 para todo)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let clientId = null
let clientSecret = null

const client = createClient({
  id: ID,
  label: LABEL,
  base: () => API_BASE,
  fetch: (...args) => fetch(...args),
  pacer: createPacer({ concurrency: 3, minGapMs: 200 }),
  auth: (session) => ({ Authorization: `Bearer ${session.accessToken}` }),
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
  body.append('scope', 'openid')

  let res, data
  try {
    res = await fetch(`${AUTH_BASE}/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'CapiDeck/1.6.0',
      },
      body,
    })
    data = await res.json().catch(() => ({}))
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
  clientId = cid
  clientSecret = csecret

  // El perfil es opcional: si no responde, queda el usuario escrito en el formulario.
  const profile = await getMe(accessToken)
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
  clientId = null
  clientSecret = null
  return true
}

/**
 * Ejecuta `fn` con una sesión válida. Lanza si no hay sesión iniciada.
 */
async function withSession(fn) {
  const accessToken = store().getSecret(SECRET_ACCESS_TOKEN)
  if (!accessToken) {
    throw new PlatformError('Inicia sesión en MangaDex para continuar.', `${ID}.session_expired`, 401)
  }
  try {
    return await fn({ accessToken }, store().get(USER_KEY) || {})
  } catch (err) {
    if (err.code === `${ID}.session_expired`) {
      store().deleteSecret(SECRET_ACCESS_TOKEN)
    }
    throw err
  }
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
        'User-Agent': 'CapiDeck (+https://github.com/Lunariks/CapiDeck)',
      },
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      diagnostics.warn(ID, `MangaDex respondió ${res.status} al pedir el perfil.`)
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
  const body = await client.request({ path: `/manga?title=${encodeURIComponent(q)}&limit=10&order[relevance]=desc` })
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
      path: '/user/follows/manga?limit=100',
    })
    const results = Array.isArray(body?.data) ? body.data : []
    return results.map((m) => {
      const attrs = m.attributes || {}
      const title = attrs.title?.en || attrs.title?.['es-la'] || Object.values(attrs.title || {})[0] || ''
      return { id: m.id, title }
    })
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
  return {
    id: data.id,
    title,
    description: attrs.description?.en || attrs.description?.['es-la'] || '',
    status: attrs.status || null,
    year: attrs.year || null,
    contentRating: attrs.contentRating || null,
    tags: (attrs.tags || []).map((t) => ({ id: t.id, name: t.name?.en || t.name?.['es-la'] || '' })),
    coverArtFileName: attrs.coverArt?.fileName || null,
    originalLanguage: attrs.originalLanguage || null,
    lastChapter: attrs.latestUploadedChapter || null,
  }
}

/* ---------- Subida de capítulos (flujo oficial de 3 pasos) ---------- */

async function uploadChapter(session, { user, workId, chapter, files, signal, onProgress }) {
  const accessToken = session.accessToken

  const begin = await client.request({
    session: { accessToken },
    method: 'POST',
    path: '/upload/begin',
    json: {},
    signal,
    timeoutMs: 30e3,
  })
  const uploadSessionId = begin?.session?.sessionId
  if (!uploadSessionId) {
    throw new PlatformError('MangaDex no devolvió una sesión de subida (uploadSessionId).', `${ID}.upload_failed`, 0, { serverResponse: begin })
  }
  diagnostics.info(ID, `Upload session iniciada: ${uploadSessionId}`)

  const pageResults = []
  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    const part = await filePart('file', f)
    const form = multipart([part])
    onProgress?.({ phase: 'file', index: i, status: 'uploading', total: files.length })

    const res = await client.request({
      session: { accessToken },
      method: 'POST',
      path: `/upload/${encodeURIComponent(uploadSessionId)}`,
      form,
      signal,
      timeoutMs: 30 * 60e3,
      quiet: false,
    })
    pageResults.push(res)
    diagnostics.info(ID, `Página ${i + 1}/${files.length} subida a MangaDex.`)
  }

  const translatedLanguage = chapter.translatedLanguage || 'es'
  const commitBody = {
    mangaId: String(workId),
    chapter: {
      volume: chapter.volume != null ? String(chapter.volume) : '',
      chapter: chapter.number != null ? String(chapter.number) : '',
      title: chapter.title || '',
      translatedLanguage,
      publishStatus: chapter.publishStatus || 'public',
    },
  }
  if (chapter.groupId) {
    commitBody.chapter.groups = [String(chapter.groupId)]
  }

  const commit = await client.request({
    session: { accessToken },
    method: 'POST',
    path: `/upload/${encodeURIComponent(uploadSessionId)}/commit`,
    json: commitBody,
    signal,
    timeoutMs: 60e3,
  })

  diagnostics.info(ID, `Capítulo ${chapter.number} commitado en MangaDex (obra ${workId}).`)
  onProgress?.({ phase: 'done' })

  return {
    id: commit?.data?.id || commit?.chapter?.id || null,
    data: commit,
    chapter: commitBody.chapter,
  }
}

/* ---------- Funciones de compatibilidad (mantener API existente) ---------- */

function getUploadUrl(mangaUuid) {
  if (!mangaUuid) throw new Error('Se requiere el UUID o enlace de la obra en MangaDex.')
  let uuid = mangaUuid.trim()
  if (uuid.includes('/title/')) {
    const parts = uuid.split('/title/')
    uuid = parts[1].split('/')[0]
  }
  return `https://mangadex.org/title/upload/${uuid}`
}

async function prepareMangaDexUpload(chapterData) {
  const validation = validateChapterInput(chapterData)
  if (!validation.isValid) {
    throw new Error(`Validación de MangaDex fallida:\n- ${validation.errors.join('\n- ')}`)
  }
  return {
    success: true,
    message: 'Capítulo validado correctamente para MangaDex.',
    errors: validation.errors,
  }
}

async function findGroups(query) {
  return withSession(async ({ accessToken }) => {
    const body = await client.request({
      session: { accessToken },
      method: 'GET',
      path: `/group?limit=100&order[name]=asc${query ? `&name=${encodeURIComponent(query)}` : ''}`,
    })
    const groups = Array.isArray(body?.data) ? body.data : []
    return groups.map((g) => ({
      id: g.id,
      name: g.attributes?.name || g.attributes?.['es-la'] || g.id,
    }))
  }).catch(() => [
    { id: 'none', name: 'Not affiliated with any group' },
  ])
}

function prepareMangaDexPayload(chapterData, files) {
  const payload = {
    title: chapterData.chapterTitle || '',
    volume: chapterData.volumeNumber != null ? String(chapterData.volumeNumber) : '',
    chapter: chapterData.chapterNumber != null ? String(chapterData.chapterNumber) : '',
    translatedLanguage: chapterData.translatedLanguage,
    publishStatus: chapterData.publishStatus || 'public',
  }
  if (chapterData.oneshot) {
    payload.uploadType = 'oneshot'
  }
  return payload
}

module.exports = {
  ID, LABEL,
  getUploadUrl,
  prepareMangaDexUpload,
  findGroups,
  prepareMangaDexPayload,
  status,
  signIn,
  signOut,
  withSession,
  listWorks,
  searchManga,
  listChapters,
  validateMangaUuid,
  uploadChapter,
}