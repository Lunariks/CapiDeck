/** NoneOne (plataforma propia del scan, API unificada).
 *  No usa usuario y contraseña: se conecta con la URL base del servidor y una API key enviada en
 *  Authorization: Bearer <key> (y X-CapiDeck-Key por compatibilidad). La «sesión» es
 *  { baseUrl, apiKey, scope, scanName }, guardada cifrada con safeStorage igual que las demás plataformas.
 *
 *  Endpoints:
 *    GET  {baseUrl}/api/integrations/capideck/me                  → { ok, data: { id, name, slug, logoUrl, scope, scopes, seriesCount, capabilities } }
 *    GET  {baseUrl}/api/integrations/capideck/catalog             → { ok, data: { types, statuses, demographics, readerModes, altTitleLanguages, genres, limits, defaults } }
 *    POST {baseUrl}/api/integrations/capideck/uploads             → { ok, data: { uploadUrl, method: 'PUT', headers, stagedToken, expiresInSeconds } | { uploads, expiresInSeconds } }
 *    GET  {baseUrl}/api/integrations/capideck/series?q=&limit=    → { ok, data: { series, genres, pendingSeries?, linkRequests? } }
 *    POST {baseUrl}/api/integrations/capideck/series/images       → { ok, data: { stagedToken, kind, previewUrl, expiresInSeconds } } (fallback <= 3.0 MB)
 *    POST {baseUrl}/api/integrations/capideck/series              → { ok, data: { id, slug, title, ..., approvalStatus: 'PENDING', isPublished: false, traceId } }
 *    POST {baseUrl}/api/integrations/capideck/chapters            → { ok, chapterId, … } (fallback <= 3.5 MB)
 *    POST {baseUrl}/api/integrations/capideck/chapters/init       → { ok, data: { uploadId, chapterId } }
 *    POST {baseUrl}/api/integrations/capideck/chapters/:id/pages  → { ok, data: { pagesProcessed } } (JSON stagedTokens o fallback multipart)
 *    POST {baseUrl}/api/integrations/capideck/chapters/:id/finish → { ok, data: { chapterId, ... } }
 *
 *  Errores: { ok: false, error: { code, message, traceId? } }.
 */
const fs = require('node:fs')
const path = require('node:path')
const { PlatformError, createClient, createPacer, multipart, filePart } = require('./http')
const { pool, cancelled } = require('../util')
const diagnostics = require('../diagnostics')

const ID = 'noneone'
const LABEL = 'NoneOne'
const DEFAULT_BASE = 'https://www.noneonescan.xyz'
const SECRET = 'noneoneSession'
const USER = 'noneoneUser'
const ME_PATH = '/api/integrations/capideck/me'
const CATALOG_PATH = '/api/integrations/capideck/catalog'
const UPLOADS_PATH = '/api/integrations/capideck/uploads'
const SERIES_PATH = '/api/integrations/capideck/series'
const SERIES_IMAGES_PATH = '/api/integrations/capideck/series/images'
const CHAPTERS_PATH = '/api/integrations/capideck/chapters'
const MAX_CHAPTER_BYTES = 200 * 1024 * 1024
const MAX_SERIES_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB en subida directa a R2
const MAX_FALLBACK_SERIES_IMAGE_BYTES = 3 * 1024 * 1024 // 3.0 MB en fallback multipart /series/images
const MAX_DIRECT_PAGE_BYTES = 10 * 1024 * 1024 // 10 MB por página en subida directa a R2
const DIRECT_BATCH_MAX = 20 // máximo de archivos por lote en /uploads y confirmación JSON
const DIRECT_PUT_CONCURRENCY = 4
const ALLOWED_SERIES_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const VALID_APPROVAL_STATUSES = new Set(['APPROVED', 'PENDING', 'REJECTED'])
const EXT_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const SINGLE_MAX = 3.1 * 1024 * 1024 // un solo envío multipart (fallback): límite Vercel ~4,5 MB
const PAGE_MAX = 3.5 * 1024 * 1024 // límite por página en fallback multipart
const BATCH_MAX = 3.0 * 1024 * 1024 // 3.0 MB: tamaño máximo por lote en fallback multipart por tandas

const store = () => require('../store')
let loggedShape = false

const formatWithTrace = (msg, traceId) => (traceId && !String(msg || '').includes(traceId) ? `${msg} (traceId: ${traceId})` : msg)
const errorTraceOf = (body) => (body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error.traceId || null : null)

/* ---------- Sesión: URL base + API key ---------- */

/** Deja la URL como origen limpio (sin barra final ni ruta); null si no es una URL http(s). */
function normalizeBase(input) {
  const raw = String(input || '').trim()
  if (!raw) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`)
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return null
    return u.origin
  } catch {
    return null
  }
}

function decodeSession(raw) {
  if (!raw) return null
  try {
    const s = JSON.parse(raw)
    const baseUrl = normalizeBase(s?.baseUrl)
    if (baseUrl && typeof s.apiKey === 'string' && s.apiKey) {
      return { baseUrl, apiKey: s.apiKey, scope: s.scope || 'ADMIN', scanName: s.scanName || null }
    }
  } catch { /* sesión dañada: se trata como si no hubiera */ }
  return null
}

const currentSession = () => decodeSession(store().getSecret(SECRET))
const saveSession = (s) => store().setSecret(SECRET, JSON.stringify({ baseUrl: s.baseUrl, apiKey: s.apiKey, scope: s.scope, scanName: s.scanName }))

let baseOverride = null
const base = () => baseOverride || currentSession()?.baseUrl || DEFAULT_BASE

const client = createClient({
  id: ID,
  label: LABEL,
  base,
  pacer: createPacer({ concurrency: 3, minGapMs: 200 }),
  auth: (session) => ({
    Authorization: `Bearer ${session.apiKey}`,
    'X-CapiDeck-Key': session.apiKey,
  }),
  classify(res, body, { traceId }) {
    const tid = traceId || errorTraceOf(body) || null
    const serverMessage = (body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error.message : null)
      || (body && typeof body === 'object' && typeof body.message === 'string' ? body.message : null)
    if (res.status === 401) {
      return new PlatformError(serverMessage || 'NoneOne rechazó la Scan API Key o fue revocada.', `${ID}.session_expired`, 401, { traceId: tid, serverMessage })
    }
    if (res.status === 403) {
      const code = body?.error?.code === 'pending_approval' ? `${ID}.pending_approval` : `${ID}.forbidden`
      return new PlatformError(serverMessage || 'No tienes permiso en NoneOne para realizar esta acción.', code, 403, { traceId: tid, serverMessage })
    }
    if (res.status === 404) {
      return new PlatformError(serverMessage || 'No se encontró el recurso solicitado en NoneOne.', `${ID}.not_found`, 404, { traceId: tid, serverMessage })
    }
    if (res.status === 409) {
      return new PlatformError(serverMessage || 'Ya existe un registro en conflicto en NoneOne.', `${ID}.conflict`, 409, { traceId: tid, serverMessage })
    }
    if (res.status === 413) {
      return new PlatformError(serverMessage || 'El archivo supera el tamaño máximo permitido por NoneOne.', `${ID}.too_large`, 413, { traceId: tid, serverMessage })
    }
    if (!res.ok || (body && typeof body === 'object' && body.ok === false)) {
      return new PlatformError(serverMessage || `${LABEL} respondió con un error (HTTP ${res.status}).`, `${ID}.http_error`, res.status || 400, { traceId: tid, serverMessage })
    }
    return null
  },
})
const request = client.request

/* ---------- Normalización ---------- */

const COVER_KEYS = [
  'coverUrl', 'cover', 'coverImage', 'coverImageUrl', 'coverPath',
  'cover_url', 'cover_image', 'image', 'imageUrl', 'imagen',
  'poster', 'posterUrl', 'thumbnail', 'thumbnailUrl',
]

function pickCover(s, baseUrl = base()) {
  for (const k of COVER_KEYS) {
    const raw = s?.[k]
    const v = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.url || raw.src || raw.path : ''
    if (typeof v !== 'string' || !v.trim()) continue
    try {
      const url = new URL(v.trim(), `${baseUrl}/`)
      if (/^https?:$/.test(url.protocol)) return url.href
    } catch { /* se prueba con el siguiente campo */ }
  }
  return null
}

function resolveHttpUrl(raw, baseUrl = base()) {
  const clean = String(raw || '').trim()
  if (!clean) return null
  try {
    const url = new URL(clean, `${baseUrl}/`)
    return /^https?:$/.test(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/** Último capítulo publicado, venga como venga: número, objeto { number }, lista de capítulos o contador. */
function lastChapterOf(s) {
  const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
  const fromObj = (o) => num(o?.number ?? o?.chapterNumber ?? o?.num)
  for (const k of ['lastChapterNumber', 'latestChapterNumber', 'lastChapter', 'latestChapter', 'lastPublishedChapter']) {
    const v = s?.[k]
    const n = v && typeof v === 'object' ? fromObj(v) : num(v)
    if (n != null) return n
  }
  const list = Array.isArray(s?.chapters) ? s.chapters : Array.isArray(s?.latestChapters) ? s.latestChapters : null
  if (list?.length) {
    const nums = list.map((c) => (c && typeof c === 'object' ? fromObj(c) : num(c))).filter((n) => n != null)
    if (nums.length) return Math.max(...nums)
  }
  for (const v of [s?.chapterCount, s?.chaptersCount, s?.totalChapters, s?._count?.chapters, typeof s?.chapters === 'number' ? s.chapters : null]) {
    const n = num(v)
    if (n != null) return n
  }
  return NaN
}

function normalizeApprovalStatus(raw, fallback = null) {
  const candidate = raw != null && String(raw).trim() ? raw : fallback
  if (!candidate) return null
  const upper = String(candidate).trim().toUpperCase()
  return VALID_APPROVAL_STATUSES.has(upper) ? upper : null
}

function normSeries(s, baseUrl = base(), fallbackApprovalStatus = null) {
  const rawSlug = typeof s?.slug === 'string' ? s.slug.trim() : ''
  const id = String(s?.id ?? rawSlug ?? '').trim()
  const slug = rawSlug || null
  const cover = pickCover(s, baseUrl)
  const banner = resolveHttpUrl(s?.bannerUrl || s?.banner, baseUrl)
  const last = lastChapterOf(s)
  const approvalStatus = normalizeApprovalStatus(s?.approvalStatus, fallbackApprovalStatus)
  return {
    id,
    slug,
    title: String(s?.title || s?.name || '').trim(),
    altTitles: Array.isArray(s?.altTitles) ? s.altTitles.map(String) : [],
    cover,
    coverUrl: cover,
    bannerUrl: banner,
    lastChapter: Number.isFinite(last) ? last : null,
    chapters: Number.isFinite(last) ? last : null,
    type: s?.type || null,
    status: s?.status || null,
    approvalStatus,
    isPublished: typeof s?.isPublished === 'boolean' ? s.isPublished : null,
    scanName: s?.scanName || null,
    demographic: s?.demographic || null,
    totalViews: Number.isFinite(Number(s?.totalViews)) ? Number(s.totalViews) : null,
    genres: asList(s?.genres).map(normGenre),
    adult: Boolean(s?.isAdult ?? s?.adult),
    inReview: approvalStatus === 'PENDING',
  }
}

function mergeUniqueSeries(...lists) {
  const out = []
  const byId = new Map()
  for (const list of lists) {
    for (const item of list || []) {
      if (!item || !item.id) continue
      const key = String(item.id)
      const prev = byId.get(key)
      if (!prev) {
        const copy = { ...item }
        byId.set(key, copy)
        out.push(copy)
      } else {
        if (!prev.slug && item.slug) prev.slug = item.slug
        if (!prev.approvalStatus && item.approvalStatus) {
          prev.approvalStatus = item.approvalStatus
          prev.inReview = prev.approvalStatus === 'PENDING'
        }
        if (prev.isPublished == null && typeof item.isPublished === 'boolean') {
          prev.isPublished = item.isPublished
        }
      }
    }
  }
  return out
}

const normGenre = (g) => ({ id: g?.slug || g?.id || '', slug: g?.slug || '', name: g?.name || g?.slug || '' })

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : [])

function pickScanLogo(data, baseUrl) {
  const candidates = [
    data?.fullLogo, data?.logoFull, data?.scanLogoUrl, data?.scanLogo,
    data?.logoUrl, data?.logo, data?.scan?.fullLogo, data?.scan?.logoUrl,
    data?.scan?.logo, data?.scan?.avatarUrl, data?.scan?.avatar,
    data?.avatarUrl, data?.avatar,
  ]
  for (const raw of candidates) {
    const v = typeof raw === 'string' ? raw : (raw && typeof raw === 'object' ? raw.url || raw.src || raw.path : '')
    const clean = String(v || '').trim()
    if (!clean) continue
    try {
      const url = new URL(clean, `${baseUrl}/`)
      if (/^https?:$/.test(url.protocol)) return url.href
    } catch { /* probar siguiente */ }
  }
  return null
}

function buildNoneOneUser(baseUrl, info = {}) {
  const host = new URL(baseUrl).host
  const username = info.username ? String(info.username).trim() : null
  const displayName = info.userDisplayName ? String(info.userDisplayName).trim() : null
  const scope = (info.scope || 'ADMIN').toUpperCase()
  const scanName = info.scanName ? String(info.scanName).trim() : null
  const logo = info.scanLogo || info.logoUrl || null
  const baseLabel = username ? `@${username}` : (displayName || host)
  const scopeLabel = scope === 'SCAN' && scanName ? ` · Scan: ${scanName}` : (scope === 'ADMIN' && username ? ' · Admin' : '')
  return {
    id: info.id || username || host,
    name: info.name || `${baseLabel}${scopeLabel}`,
    slug: info.slug || null,
    username,
    scanName: scanName || info.name || null,
    scope,
    scopes: Array.isArray(info.scopes) ? info.scopes : [],
    seriesCount: info.seriesCount || null,
    capabilities: info.capabilities || null,
    baseUrl,
    logo,
    logoUrl: logo,
    avatar: logo,
    status: info.status || 'ok',
    lastError: info.lastError || null,
    lastTraceId: info.lastTraceId || null,
    verifiedAt: info.verifiedAt || null,
  }
}

function buildNoneOneProfileFromMe(baseUrl, me = {}, prevUser = null) {
  const scope = String(me.scope || prevUser?.scope || 'SCAN').toUpperCase()
  const name = String(me.name || prevUser?.scanName || prevUser?.name || new URL(baseUrl).host).trim()
  const slug = me.slug ? String(me.slug).trim() : (prevUser?.slug || null)
  const logoUrl = resolveHttpUrl(me.logoUrl || prevUser?.logoUrl || prevUser?.logo, baseUrl)
  const own = Number(me.seriesCount?.own ?? 0)
  const linked = Number(me.seriesCount?.linked ?? 0)
  const total = Number(me.seriesCount?.total ?? (own + linked))
  const scopes = Array.isArray(me.scopes) ? me.scopes.map(String) : []
  const capabilities = me.capabilities && typeof me.capabilities === 'object' ? { ...me.capabilities } : null
  return {
    id: String(me.id || prevUser?.id || slug || new URL(baseUrl).host),
    name,
    slug,
    username: prevUser?.username || null,
    scanName: scope === 'SCAN' ? name : (prevUser?.scanName || name),
    scope,
    scopes,
    seriesCount: { own, linked, total },
    capabilities,
    baseUrl,
    logo: logoUrl,
    logoUrl,
    avatar: logoUrl,
    status: 'ok',
    lastError: null,
    lastTraceId: null,
    verifiedAt: Date.now(),
  }
}

async function fetchCatalog(session, signal) {
  const body = await request({ session, method: 'GET', path: SERIES_PATH, signal })
  if (!body || body.ok === false || typeof body !== 'object') {
    const traceId = errorTraceOf(body)
    const msg = body?.error?.message || `${LABEL} no respondió con datos válidos.`
    throw new PlatformError(msg, `${ID}.bad_response`, 0, { serverMessage: body?.error?.message || null, traceId })
  }
  const data = body.data && typeof body.data === 'object' ? body.data : body
  const scope = (data.scope || 'ADMIN').toUpperCase()
  const scanName = data.scanName || null
  const username = data.username || null
  const userDisplayName = data.userDisplayName || null
  const scanLogo = pickScanLogo(data, session.baseUrl)

  const active = currentSession()
  if (active && active.apiKey === session.apiKey && active.baseUrl === session.baseUrl) {
    saveSession({ baseUrl: active.baseUrl, apiKey: active.apiKey, scope, scanName: scanName || active.scanName })
    const prev = store().get(USER) || {}
    const merged = buildNoneOneUser(active.baseUrl, {
      id: prev.id,
      name: prev.name,
      slug: prev.slug,
      scopes: prev.scopes,
      seriesCount: prev.seriesCount,
      capabilities: prev.capabilities,
      verifiedAt: prev.verifiedAt,
      status: 'ok',
      scope,
      scanName: scanName || prev.scanName || null,
      username: username || prev.username || null,
      userDisplayName,
      scanLogo: scanLogo || prev.logoUrl || prev.logo || null,
    })
    store().set(USER, merged)
  }

  const rawSeries = asList(data.series)
  if (rawSeries[0] && !loggedShape) {
    loggedShape = true
    const c = pickCover(rawSeries[0], session.baseUrl)
    diagnostics.info(ID, `Campos de una obra: ${Object.keys(rawSeries[0]).slice(0, 25).join(', ')} · portada ${c ? c.slice(0, 80) : 'sin dato utilizable'}.`)
  }
  const mainSeries = rawSeries.map((s) => normSeries(s, session.baseUrl)).filter((s) => s.id)
  const pendingSeries = asList(data.pendingSeries)
    .map((s) => normSeries(s, session.baseUrl, 'PENDING'))
    .filter((s) => s.id)
  return {
    series: mergeUniqueSeries(mainSeries, pendingSeries),
    pendingSeries,
    genres: asList(data.genres).map(normGenre),
    scope,
    scanName,
    username,
    userDisplayName,
  }
}

/* ---------- Cuenta y vinculación de Scan API Key ---------- */

function markSessionInvalid(err) {
  const prev = store().get(USER)
  if (!prev) return
  store().set(USER, {
    ...prev,
    status: 'invalid',
    lastError: err?.message || 'Scan API Key inválida o revocada.',
    lastTraceId: err?.traceId || null,
  })
}

async function getMe(sessionOverride = null, signal) {
  const session = sessionOverride || currentSession()
  if (!session) throw new PlatformError('Vincula tu Scan API Key de NoneOne para continuar.', `${ID}.session_expired`, 401)
  const { body, res } = await request({ session, method: 'GET', path: ME_PATH, signal, raw: true, retry: false })
  const headerTrace = res?.headers?.get?.('x-trace-id') || null
  if (!body || body.ok === false || typeof body !== 'object') {
    const traceId = errorTraceOf(body) || headerTrace
    throw new PlatformError(body?.error?.message || 'NoneOne no devolvió un perfil válido.', `${ID}.bad_response`, res?.status || 0, { traceId })
  }
  const d = body.data && typeof body.data === 'object' ? body.data : body
  return {
    ...d,
    logoUrl: resolveHttpUrl(d.logoUrl, session.baseUrl),
    traceId: headerTrace,
  }
}

function status() {
  const session = currentSession()
  return {
    loggedIn: Boolean(session),
    user: session ? store().get(USER) || { name: new URL(session.baseUrl).host, baseUrl: session.baseUrl, status: 'unknown' } : null,
    expiresAt: null,
  }
}

async function linkKey({ apiKey: rawKey, baseUrl: rawBase } = {}) {
  const baseUrl = normalizeBase(rawBase || DEFAULT_BASE)
  const apiKey = String(rawKey || '').trim()
  if (!baseUrl) throw new PlatformError('Escribe una URL base válida de NoneOne, por ejemplo https://www.noneonescan.xyz.', `${ID}.invalid`)
  if (!apiKey) throw new PlatformError('Pega la Scan API Key de NoneOne.', `${ID}.invalid`)
  let me
  try {
    me = await getMe({ baseUrl, apiKey })
  } catch (err) {
    if (err.code === `${ID}.session_expired`) {
      throw new PlatformError(err.serverMessage || 'NoneOne rechazó la Scan API Key (401). Verifica que esté activa.', `${ID}.invalid`, 401, { traceId: err.traceId || null })
    }
    if (err.code === 'network' || err.code === 'timeout') {
      throw new PlatformError(`No se pudo conectar con ${baseUrl}. Revisa tu conexión.`, err.code, 0, { traceId: err.traceId || null })
    }
    throw err
  }
  const prev = store().get(USER)
  const profile = buildNoneOneProfileFromMe(baseUrl, me, prev)
  saveSession({ baseUrl, apiKey, scope: profile.scope, scanName: profile.name })
  store().set(USER, profile)
  const count = profile.seriesCount
  diagnostics.info(ID, `Scan API Key vinculada con ${baseUrl}: ${profile.name} (propias: ${count.own}, vinculadas: ${count.linked}).`)
  return status()
}

async function verifySaved({ throwOnError = false } = {}) {
  const session = currentSession()
  if (!session) return status()
  try {
    const me = await getMe(session)
    const prev = store().get(USER)
    const profile = buildNoneOneProfileFromMe(session.baseUrl, me, prev)
    saveSession({ baseUrl: session.baseUrl, apiKey: session.apiKey, scope: profile.scope, scanName: profile.name })
    store().set(USER, profile)
    return status()
  } catch (err) {
    if (err.code === `${ID}.session_expired` || err.status === 401) {
      markSessionInvalid(err)
      diagnostics.warn(ID, `La Scan API Key guardada ya no es válida${err.traceId ? ` (traceId: ${err.traceId})` : ''}.`)
    } else {
      diagnostics.warn(ID, `No se pudo verificar la conexión con NoneOne: ${err.message}${err.traceId ? ` (traceId: ${err.traceId})` : ''}`)
    }
    if (throwOnError) throw err
    return status()
  }
}

async function signIn({ username, password } = {}) {
  const baseUrl = normalizeBase(username || DEFAULT_BASE)
  const apiKey = String(password || '').trim()
  if (!baseUrl) throw new PlatformError('Escribe la URL base de NoneOne, por ejemplo https://www.noneonescan.xyz.', `${ID}.invalid`)
  if (!apiKey) throw new PlatformError('Escribe la API key de NoneOne.', `${ID}.invalid`)
  baseOverride = baseUrl
  let catalog
  try {
    catalog = await fetchCatalog({ baseUrl, apiKey })
  } catch (err) {
    if (err.code === `${ID}.session_expired` || err.code === `${ID}.forbidden`) {
      throw new PlatformError('NoneOne rechazó la API key. Revisa que sea la de CapiDeck y que esté activa.', `${ID}.invalid`, err.status, { traceId: err.traceId || null })
    }
    if (err.code === 'network' || err.code === 'timeout') {
      throw new PlatformError(`No se pudo conectar con ${baseUrl}. Revisa la URL y que el servidor esté en marcha.`, err.code, 0, { traceId: err.traceId || null })
    }
    throw err
  } finally {
    baseOverride = null
  }
  saveSession({ baseUrl, apiKey, scope: catalog.scope, scanName: catalog.scanName })
  const user = buildNoneOneUser(baseUrl, catalog)
  store().set(USER, user)
  diagnostics.info(ID, `Conectado a ${baseUrl} como ${user.name} (${catalog.series.length} obras).`)
  return status()
}

function signOut() {
  store().deleteSecret(SECRET)
  store().set(USER, null)
  return true
}

async function withSession(fn) {
  const session = currentSession()
  if (!session) throw new PlatformError('Conecta CapiDeck con NoneOne para continuar.', `${ID}.session_expired`, 401)
  try {
    return await fn(session, store().get(USER) || {})
  } catch (err) {
    // Nunca borramos silenciosamente una key guardada al recibir 401: marcamos estado inválido
    // para que el usuario decida reemplazarla o desvincularla.
    if (err.code === `${ID}.session_expired`) markSessionInvalid(err)
    throw err
  }
}

/* ---------- Obras, géneros y capítulos ---------- */

/* El último capítulo subido desde esta app se recuerda por obra: así el siguiente número se sugiere solo
 * aunque el servidor no informe del último capítulo. */
const LAST_KEY = 'noneoneLast'
const lastKey = (session, workId) => `${session.baseUrl}|${workId}`
const localLast = (session, workId) => Number((store().get(LAST_KEY) || {})[lastKey(session, workId)])

function rememberLast(session, workId, number) {
  const n = Number(number)
  if (!Number.isFinite(n)) return
  const all = { ...(store().get(LAST_KEY) || {}) }
  const k = lastKey(session, workId)
  if (!(n <= Number(all[k]))) all[k] = n
  store().set(LAST_KEY, all)
}

async function listWorks(session, _user, signal) {
  const { series } = await fetchCatalog(session, signal)
  return series.map((w) => {
    const mine = localLast(session, w.id)
    if (!Number.isFinite(mine) || mine <= (w.lastChapter ?? -1)) return w
    return { ...w, lastChapter: mine, chapters: w.chapters != null ? Math.max(w.chapters, mine) : mine }
  })
}

async function getCatalog(signal) {
  return withSession(async (session) => {
    const body = await request({ session, method: 'GET', path: CATALOG_PATH, signal })
    if (!body || body.ok === false || typeof body !== 'object') {
      const traceId = errorTraceOf(body)
      throw new PlatformError(body?.error?.message || `${LABEL} no devolvió el catálogo.`, `${ID}.bad_response`, 0, { traceId })
    }
    return body.data && typeof body.data === 'object' ? body.data : body
  })
}

async function searchSeries(query, limit = 25, signal) {
  const q = String(query || '').trim()
  const safeLimit = Math.max(1, Math.min(50, Math.round(Number(limit) || 25)))
  return withSession(async (session) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q.slice(0, 120))
    params.set('limit', String(safeLimit))
    const qs = params.toString()
    const body = await request({ session, method: 'GET', path: `${SERIES_PATH}${qs ? `?${qs}` : ''}`, signal })
    if (!body || body.ok === false || typeof body !== 'object') {
      const traceId = errorTraceOf(body)
      throw new PlatformError(body?.error?.message || `${LABEL} no respondió con datos válidos.`, `${ID}.bad_response`, 0, { traceId })
    }
    const data = body.data && typeof body.data === 'object' ? body.data : body
    const mainItems = asList(data.series).map((s) => normSeries(s, session.baseUrl)).filter((s) => s.id)
    const pendingItems = asList(data.pendingSeries).map((s) => normSeries(s, session.baseUrl, 'PENDING')).filter((s) => s.id)
    const items = mergeUniqueSeries(mainItems, pendingItems)
    // Si el servidor no devuelve `query` (versión anterior que ignora ?q=), filtramos en local.
    if (q && typeof data.query !== 'string') {
      const lower = q.toLowerCase()
      return items.filter((w) =>
        w.title.toLowerCase().includes(lower)
        || String(w.slug || '').toLowerCase().includes(lower)
        || (Array.isArray(w.altTitles) && w.altTitles.some((a) => a.toLowerCase().includes(lower))))
    }
    return items
  })
}

async function searchCatalog(query, signal) {
  const q = String(query || '').trim()
  if (!q) return withSession((session) => listWorks(session, null, signal))
  try {
    return await searchSeries(q, 25, signal)
  } catch (err) {
    if (err.code === `${ID}.session_expired` || err.code === `${ID}.forbidden`) throw err
    const lower = q.toLowerCase()
    const all = await withSession((session) => listWorks(session, null, signal))
    return all.filter((w) => w.title.toLowerCase().includes(lower) || String(w.slug || '').toLowerCase().includes(lower))
  }
}

function normalizeMimeOf(file) {
  const raw = String(file?.type || '').trim().toLowerCase().split(';')[0].trim()
  const mapped = raw === 'image/jpg' ? 'image/jpeg' : raw
  if (ALLOWED_SERIES_IMAGE_MIMES.has(mapped)) return mapped
  const ext = path.extname(String(file?.name || file?.path || '')).toLowerCase()
  return EXT_MIME[ext] || null
}

function checkPresignedUrl(uploadUrl, baseUrl) {
  let u
  try { u = new URL(String(uploadUrl)) } catch { u = null }
  const isLocalBase = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(String(baseUrl || ''))
  const host = u?.hostname.replace(/^\[|\]$/g, '') || ''
  let bad = !u || Boolean(u.username) || Boolean(u.password)
  if (!bad) {
    if (isLocalBase && (u.protocol === 'http:' || u.protocol === 'https:') && (host === '127.0.0.1' || host === 'localhost')) {
      bad = false
    } else {
      bad = u.protocol !== 'https:'
        || !host.includes('.')
        || /^[\d.]+$/.test(host)
        || host.includes(':')
        || /(^|\.)localhost$|\.local$|\.internal$/i.test(host)
    }
  }
  if (bad) {
    throw new PlatformError('NoneOne devolvió una URL de subida directa no permitida.', `${ID}.bad_upload_url`, 0)
  }
}

async function presignUploads(session, payload, signal) {
  const { body, res } = await request({
    session,
    method: 'POST',
    path: UPLOADS_PATH,
    json: payload,
    signal,
    raw: true,
    retry: false,
  })
  const headerTrace = res?.headers?.get?.('x-trace-id') || null
  if (!body || body.ok === false || typeof body !== 'object') {
    const traceId = errorTraceOf(body) || headerTrace
    throw new PlatformError(body?.error?.message || 'NoneOne no pudo preparar la subida directa.', `${ID}.bad_response`, res?.status || 0, { traceId })
  }
  const data = body.data && typeof body.data === 'object' ? body.data : null
  if (!data) {
    throw new PlatformError('NoneOne devolvió una respuesta inválida en /uploads.', `${ID}.bad_response`, 0, { traceId: headerTrace })
  }
  const validTicket = (t) => t && typeof t.uploadUrl === 'string' && t.uploadUrl && typeof t.stagedToken === 'string' && t.stagedToken && typeof t.headers?.['Content-Type'] === 'string' && t.headers['Content-Type']
  if (Array.isArray(payload?.files)) {
    if (!Array.isArray(data.uploads) || data.uploads.length !== payload.files.length || !data.uploads.every(validTicket)) {
      throw new PlatformError('NoneOne devolvió tickets incompletos en /uploads.', `${ID}.bad_response`, 0, { traceId: headerTrace })
    }
    return data
  }
  if (!validTicket(data)) {
    throw new PlatformError('NoneOne devolvió un ticket incompleto en /uploads.', `${ID}.bad_response`, 0, { traceId: headerTrace })
  }
  return data
}

/**
 * Sube un Buffer directamente a una URL PUT firmada de Cloudflare R2.
 * Nunca envía Authorization, X-API-Key ni X-CapiDeck-Key y nunca loggea la URL ni tokens.
 */
async function putFileToPresignedUrl(uploadUrl, headers, buffer, signal, baseUrl = base()) {
  checkPresignedUrl(uploadUrl, baseUrl)
  const putHeaders = {
    'Content-Type': String(headers?.['Content-Type'] || 'application/octet-stream'),
  }
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw cancelled()
    try {
      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: putHeaders,
        body: buffer,
        signal,
      })
      if (res.ok) return
      const retryable = res.status === 429 || res.status >= 500
      if (!retryable || attempt >= 2) {
        throw new PlatformError(`Error al subir archivo directamente a R2 (HTTP ${res.status}).`, `${ID}.direct_put_failed`, res.status)
      }
      await sleep(800 * 2 ** attempt)
    } catch (err) {
      if (signal?.aborted || err?.code === 'cancelled') throw cancelled()
      if (err instanceof PlatformError && err.code === `${ID}.direct_put_failed`) throw err
      if (attempt >= 2) {
        throw new PlatformError('No se pudo subir el archivo directamente a R2. Revisa tu conexión.', `${ID}.direct_put_failed`, 0)
      }
      await sleep(800 * 2 ** attempt)
    }
  }
}

async function uploadSeriesImage(kind, filePath, signal) {
  const cleanKind = kind === 'banner' ? 'banner' : kind === 'cover' ? 'cover' : null
  if (!cleanKind) throw new PlatformError('El tipo de imagen debe ser "cover" o "banner".', `${ID}.invalid`)
  if (!filePath || typeof filePath !== 'string') throw new PlatformError('Selecciona un archivo de imagen válido.', `${ID}.invalid`)
  const ext = path.extname(filePath).toLowerCase()
  const mime = EXT_MIME[ext]
  if (!mime || !ALLOWED_SERIES_IMAGE_MIMES.has(mime)) {
    throw new PlatformError('Solo se permiten imágenes JPEG, PNG o WebP.', `${ID}.invalid`)
  }
  const st = await fs.promises.stat(filePath).catch(() => null)
  if (!st || !st.isFile()) throw new PlatformError('No se pudo leer el archivo de imagen seleccionado.', `${ID}.invalid`)
  if (st.size <= 0) throw new PlatformError('La imagen seleccionada está vacía.', `${ID}.invalid`)
  if (st.size > MAX_SERIES_IMAGE_BYTES) {
    throw new PlatformError(`La imagen pesa ${(st.size / 1048576).toFixed(2)} MB y supera el límite de 8 MB.`, `${ID}.too_large`, 413)
  }
  const buffer = await fs.promises.readFile(filePath)
  if (!buffer.length || buffer.length > MAX_SERIES_IMAGE_BYTES) {
    throw new PlatformError(`La imagen pesa ${(buffer.length / 1048576).toFixed(2)} MB y supera el límite de 8 MB.`, `${ID}.too_large`, 413)
  }
  return withSession(async (session) => {
    const purpose = cleanKind === 'banner' ? 'series_banner' : 'series_cover'
    try {
      const ticket = await presignUploads(session, {
        purpose,
        contentType: mime,
        sizeBytes: buffer.length,
        filename: path.basename(filePath),
      }, signal)
      await putFileToPresignedUrl(ticket.uploadUrl, ticket.headers, buffer, signal, session.baseUrl)
      diagnostics.info(ID, `Imagen (${cleanKind}) subida directamente a R2 (${(buffer.length / 1024).toFixed(0)} KB).`)
      return {
        stagedToken: String(ticket.stagedToken),
        kind: cleanKind,
        expiresInSeconds: Number(ticket.expiresInSeconds) || 600,
      }
    } catch (err) {
      if (signal?.aborted || err?.code === 'cancelled' || err?.code === `${ID}.session_expired` || err?.code === `${ID}.forbidden`) {
        throw err
      }
      if (buffer.length > MAX_FALLBACK_SERIES_IMAGE_BYTES) {
        const label = cleanKind === 'cover' ? 'la portada' : 'el banner'
        throw new PlatformError(
          `No se pudo subir ${label} directamente a R2 (${err.message}). El respaldo multipart solo admite hasta 3.0 MB.`,
          err.code || `${ID}.upload_failed`,
          err.status || 0,
          { traceId: err.traceId || null },
        )
      }
      diagnostics.warn(ID, `Subida directa de ${cleanKind} no disponible; usando fallback multipart.`)
    }

    const parts = [
      { name: 'kind', value: cleanKind },
      await filePart('file', { path: filePath, name: path.basename(filePath), type: mime }, path.basename(filePath), mime),
    ]
    const { body, res } = await request({ session, method: 'POST', path: SERIES_IMAGES_PATH, form: multipart(parts), signal, raw: true, retry: false })
    const headerTrace = res?.headers?.get?.('x-trace-id') || null
    if (!body || body.ok === false) {
      const traceId = errorTraceOf(body) || headerTrace
      throw new PlatformError(body?.error?.message || `No se pudo subir ${cleanKind === 'cover' ? 'la portada' : 'el banner'}.`, `${ID}.upload_failed`, res?.status || 0, { traceId })
    }
    const d = body.data && typeof body.data === 'object' ? body.data : body
    if (!d?.stagedToken) {
      throw new PlatformError('NoneOne no devolvió el token temporal de la imagen.', `${ID}.bad_response`, 0, { traceId: headerTrace })
    }
    diagnostics.info(ID, `Imagen (${cleanKind}) preparada en NoneOne (${(buffer.length / 1024).toFixed(0)} KB).`)
    return {
      stagedToken: String(d.stagedToken),
      kind: cleanKind,
      previewUrl: resolveHttpUrl(d.previewUrl, session.baseUrl),
      expiresInSeconds: Number(d.expiresInSeconds) || 1800,
    }
  })
}

async function createSeries(payload = {}, signal) {
  const title = String(payload.title || '').trim()
  const description = String(payload.description ?? payload.synopsis ?? '').trim()
  if (!title) throw new PlatformError('El título principal es obligatorio.', `${ID}.invalid`)
  if (!description) throw new PlatformError('La descripción / sinopsis es obligatoria.', `${ID}.invalid`)

  const alt = payload.altTitles && typeof payload.altTitles === 'object' && !Array.isArray(payload.altTitles)
    ? {
      kanji: String(payload.altTitles.kanji || '').trim() || null,
      romaji: String(payload.altTitles.romaji || '').trim() || null,
      en: String(payload.altTitles.en || '').trim() || null,
      es: String(payload.altTitles.es || '').trim() || null,
    }
    : undefined

  const genres = Array.isArray(payload.genres) ? payload.genres.map(String).filter(Boolean)
    : Array.isArray(payload.genreSlugs) ? payload.genreSlugs.map(String).filter(Boolean) : []

  const releaseYearRaw = payload.releaseYear != null && payload.releaseYear !== '' ? Number(payload.releaseYear) : null
  const releaseYear = Number.isInteger(releaseYearRaw) && releaseYearRaw >= 1900 && releaseYearRaw <= 2100 ? releaseYearRaw : null

  const bodyPayload = {
    title,
    description,
    ...(alt ? { altTitles: alt } : {}),
    ...(payload.slug ? { slug: String(payload.slug).trim() } : {}),
    type: String(payload.type || 'MANGA').trim().toUpperCase(),
    status: String(payload.status || 'ONGOING').trim().toUpperCase(),
    demographic: payload.demographic ? String(payload.demographic).trim().toUpperCase() : null,
    defaultReaderMode: String(payload.defaultReaderMode || 'SINGLE_PAGE').trim().toUpperCase(),
    genres,
    author: String(payload.author || '').trim() || null,
    artist: String(payload.artist || '').trim() || null,
    releaseYear,
    isAdult: Boolean(payload.isAdult),
    ...(payload.coverStagedToken ? { coverStagedToken: String(payload.coverStagedToken) } : {}),
    ...(payload.bannerStagedToken ? { bannerStagedToken: String(payload.bannerStagedToken) } : {}),
  }

  return withSession(async (session) => {
    const { body, res } = await request({ session, method: 'POST', path: SERIES_PATH, json: bodyPayload, signal, raw: true, retry: false })
    const headerTrace = res?.headers?.get?.('x-trace-id') || null
    if (!body || body.ok === false) {
      const traceId = errorTraceOf(body) || headerTrace
      throw new PlatformError(body?.error?.message || `${LABEL} no creó la obra.`, `${ID}.create_failed`, res?.status || 0, { traceId, serverMessage: body?.error?.message || null })
    }
    const d = body.data && typeof body.data === 'object' ? body.data : (body.series || body)
    const traceId = d.traceId || headerTrace || null
    const series = normSeries(d, session.baseUrl)
    diagnostics.info(ID, `Obra enviada a aprobación en NoneOne: "${series.title}" (estado: ${series.approvalStatus || 'PENDING'}${traceId ? ` · traceId: ${traceId}` : ''}).`)
    return {
      ...series,
      approvalStatus: series.approvalStatus || 'PENDING',
      isPublished: false,
      traceId,
    }
  })
}

async function listGenres() {
  return withSession(async (session) => (await fetchCatalog(session)).genres)
}

async function listChapters() {
  return []
}

async function createWork(session, _user, fields, images = {}) {
  const meta = {
    title: String(fields.title || '').trim(),
    slug: String(fields.slug || '').trim() || null,
    altTitles: asList(fields.altTitles).map(String),
    synopsis: String(fields.synopsis || fields.description || '').trim(),
    type: String(fields.type || 'MANGA').trim().toUpperCase(),
    status: String(fields.status || 'ONGOING').trim().toUpperCase(),
    defaultReaderMode: String(fields.defaultReaderMode || 'CASCADE').trim().toUpperCase(),
    genreSlugs: asList(fields.genreSlugs || fields.genres).map(String),
    author: String(fields.author || '').trim() || null,
    artist: String(fields.artist || '').trim() || null,
    releaseYear: Number(fields.releaseYear || 0) || null,
  }
  if (!meta.title) throw new PlatformError('El título es obligatorio.', `${ID}.invalid`)
  const parts = [{ name: 'meta', value: JSON.stringify(meta) }]
  if (images.cover?.path) parts.push(await filePart('cover', images.cover))
  const body = await request({ session, method: 'POST', path: SERIES_PATH, form: multipart(parts) })
  if (!body?.ok) {
    throw new PlatformError(body?.error?.message || `${LABEL} no creó la obra.`, `${ID}.create_failed`, 0, { serverMessage: body?.error?.message || null })
  }
  const series = normSeries(body.series || body.data?.series || body.data || {})
  return { ...series, id: series.id }
}

/* ---------- Subida de capítulos ---------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Errores que merece la pena reintentar (red caída, 5xx, 408/429); el resto se informa tal cual. */
const transient = (err) => err.code === 'network' || err.code === 'timeout' || [408, 429, 500, 502, 503, 504].includes(err.status)

async function postJson(session, path, payload, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      let res
      try {
        res = await fetch(`${session.baseUrl}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.apiKey}`,
            'X-CapiDeck-Key': session.apiKey,
          },
          body: JSON.stringify(payload),
          signal,
        })
      } catch (err) {
        if (signal?.aborted) throw err
        throw new PlatformError(`No se pudo conectar con ${LABEL}. Revisa tu conexión.`, 'network', 0)
      }
      const body = await res.json().catch(() => null)
      const traceId = errorTraceOf(body) || res.headers?.get?.('x-trace-id') || null
      if (!res.ok || !body?.ok) {
        const msg = body?.error?.message || `${LABEL} respondió HTTP ${res.status}.`
        throw new PlatformError(msg, res.status === 401 ? `${ID}.session_expired` : `${ID}.upload_failed`, res.status, { serverMessage: body?.error?.message || null, traceId })
      }
      return body.data || body
    } catch (err) {
      if (attempt >= 2 || !transient(err) || signal?.aborted) throw err
      diagnostics.warn(ID, `${path}: ${err.message} Reintento ${attempt + 1}.`)
      await sleep(800 * 2 ** attempt)
    }
  }
}

const tooBig = (mb, extra = '') => new PlatformError(
  `Paquete demasiado grande para NoneOne (${mb} MB en una petición). Baja la calidad o el ancho de las páginas.${extra}`, `${ID}.too_large`, 413)

/** Capítulos a medias: si una tanda falla, el reintento sigue desde ahí con el mismo uploadId. */
const resumable = new Map() // clave del capítulo → { uploadId, nextBatch }
const chapterKey = (session, workId, chapter, files) =>
  [session.baseUrl, workId, Number(chapter.number), files.map((f) => `${f.name}:${f.size}`).join('|')].join('#')

const extOf = (f) => (/\.[a-z0-9]+$/i.exec(f?.name || f?.path || '') || [''])[0].toLowerCase()

async function tryUploadChapterDirect(session, { workId, chapter, files, width, totalBytes, canFallbackMultipart, signal, onProgress }) {
  const chunks = []
  for (let i = 0; i < files.length; i += DIRECT_BATCH_MAX) {
    chunks.push(files.slice(i, i + DIRECT_BATCH_MAX))
  }

  // Presign del primer lote ANTES de llamar /chapters/init para no crear borradores si /uploads no existe (ej. 404).
  let firstPresign
  try {
    firstPresign = await presignUploads(session, {
      purpose: 'chapter_page',
      files: chunks[0].map((f, idx) => ({
        contentType: normalizeMimeOf(f),
        sizeBytes: Number(f.size),
        filename: `${String(idx + 1).padStart(width, '0')}${extOf(f)}`,
      })),
    }, signal)
  } catch (err) {
    if (signal?.aborted || err?.code === 'cancelled' || err?.code === `${ID}.session_expired` || err?.code === `${ID}.forbidden`) {
      throw err
    }
    diagnostics.warn(ID, 'Subida directa (/uploads) no disponible; usando fallback multipart.')
    return null
  }

  onProgress({ phase: 'upload', doneBytes: 0, totalBytes, done: 0, total: files.length })

  let doneBytes = 0
  let doneCount = 0

  const uploadChunkToR2 = async (chunk, startOffset, tickets) => {
    const tokens = new Array(chunk.length)
    await pool(chunk, DIRECT_PUT_CONCURRENCY, async (f, j) => {
      const globalIndex = startOffset + j
      const ticket = tickets[j]
      onProgress({ phase: 'file', index: globalIndex, status: 'uploading' })
      try {
        const buf = await fs.promises.readFile(f.path)
        await putFileToPresignedUrl(ticket.uploadUrl, ticket.headers, buf, signal, session.baseUrl)
        tokens[j] = String(ticket.stagedToken)
        doneBytes += Number(f.size || buf.length)
        doneCount += 1
        onProgress({ phase: 'file', index: globalIndex, status: 'done' })
        onProgress({ phase: 'upload', doneBytes: Math.min(doneBytes, totalBytes), totalBytes, done: doneCount, total: files.length })
      } catch (err) {
        onProgress({ phase: 'file', index: globalIndex, status: 'error' })
        throw err
      }
    }, signal)
    return tokens
  }

  let firstTokens
  try {
    firstTokens = await uploadChunkToR2(chunks[0], 0, firstPresign.uploads)
  } catch (err) {
    if (signal?.aborted || err?.code === 'cancelled') throw err
    if (canFallbackMultipart) {
      diagnostics.warn(ID, 'Falló la subida directa a R2; usando fallback multipart.')
      return null
    }
    throw err
  }

  const initData = await postJson(session, `${CHAPTERS_PATH}/init`, {
    seriesId: String(workId),
    number: Number(chapter.number),
    volume: chapter.volume != null ? Number(chapter.volume) : null,
    title: String(chapter.title || '').trim() || null,
  }, signal)
  const uploadId = String(initData.uploadId || initData.chapterId || '')
  if (!uploadId) throw new PlatformError('NoneOne no devolvió un uploadId válido en /init.', `${ID}.upload_failed`, 0)

  await postJson(session, `${CHAPTERS_PATH}/${uploadId}/pages`, {
    startIndex: 1,
    stagedTokens: firstTokens,
  }, signal)

  for (let ci = 1; ci < chunks.length; ci++) {
    const chunk = chunks[ci]
    const startOffset = ci * DIRECT_BATCH_MAX
    const startIndex = startOffset + 1
    const presignData = await presignUploads(session, {
      purpose: 'chapter_page',
      chapterId: uploadId,
      files: chunk.map((f, idx) => ({
        contentType: normalizeMimeOf(f),
        sizeBytes: Number(f.size),
        filename: `${String(startIndex + idx).padStart(width, '0')}${extOf(f)}`,
      })),
    }, signal)
    const chunkTokens = await uploadChunkToR2(chunk, startOffset, presignData.uploads)
    await postJson(session, `${CHAPTERS_PATH}/${uploadId}/pages`, {
      startIndex,
      stagedTokens: chunkTokens,
    }, signal)
  }

  const finishData = await postJson(session, `${CHAPTERS_PATH}/${uploadId}/finish`, {
    publishImmediately: !chapter.publishAt,
    ...(chapter.publishAt ? { publishAt: chapter.publishAt } : {}),
    notifyDiscord: false,
  }, signal)

  diagnostics.info(ID, `Capítulo ${chapter.number}: ${files.length} páginas subidas directamente a R2 en ${chunks.length} lote(s).`)
  onProgress({ phase: 'done' })
  return {
    id: String(finishData.chapterId ?? uploadId),
    number: finishData.number ?? Number(chapter.number),
    pagesProcessed: finishData.pagesProcessed ?? files.length,
    seriesId: finishData.seriesId ?? String(workId),
  }
}

async function uploadChapterRaw(session, { workId, chapter, files = [], signal, onProgress = () => {} }) {
  const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0)
  if (totalBytes > MAX_CHAPTER_BYTES) {
    throw new PlatformError(`El capítulo pesa ${Math.round(totalBytes / 1048576)} MB y supera el máximo permitido.`, `${ID}.too_large`, 413)
  }

  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    const size = Number(f?.size || 0)
    if (size > MAX_DIRECT_PAGE_BYTES) {
      throw new PlatformError(`La página ${i + 1} (${f?.name || i + 1}) pesa ${(size / 1048576).toFixed(2)} MB y supera el límite de 10 MB de NoneOne.`, `${ID}.too_large`, 413)
    }
    if (!normalizeMimeOf(f)) {
      throw new PlatformError(`La página ${i + 1} (${f?.name || i + 1}) no tiene un formato permitido (JPEG, PNG o WebP).`, `${ID}.invalid`, 400)
    }
  }

  const width = Math.max(3, String(files.length).length)
  const biggest = files.reduce((m, f) => Math.max(m, f.size || 0), 0)
  const key = chapterKey(session, workId, chapter, files)
  let state = resumable.get(key)

  // Si no hay un envío multipart pendiente de reanudar, intentamos primero subida directa a R2.
  if (!state && files.length > 0) {
    const canFallbackMultipart = totalBytes <= SINGLE_MAX || biggest <= PAGE_MAX
    const directRes = await tryUploadChapterDirect(session, {
      workId,
      chapter,
      files,
      width,
      totalBytes,
      canFallbackMultipart,
      signal,
      onProgress,
    })
    if (directRes) return directRes
  }

  // Flujo rápido en una sola petición para capítulos pequeños (≤ 3,1 MB) — fallback multipart
  if (totalBytes <= SINGLE_MAX) {
    const meta = {
      seriesId: String(workId),
      number: Number(chapter.number),
      volume: chapter.volume != null ? Number(chapter.volume) : null,
      title: String(chapter.title || '').trim() || null,
      publishImmediately: !chapter.publishAt,
      ...(chapter.publishAt ? { publishAt: chapter.publishAt } : {}),
      notifyDiscord: false, // los avisos de Discord los envía CapiDeck
    }
    const parts = [{ name: 'meta', value: JSON.stringify(meta) }]
    for (const [i, f] of files.entries()) {
      const ext = (/\.[a-z0-9]+$/i.exec(f.name || f.path) || [''])[0].toLowerCase()
      parts.push(await filePart('pages', f, `${String(i + 1).padStart(width, '0')}${ext}`))
    }

    onProgress({ phase: 'upload', doneBytes: 0, totalBytes, done: 0, total: files.length })
    let sent = 0
    const body = await request({
      session, method: 'POST', path: CHAPTERS_PATH, form: multipart(parts), signal,
      onBytes: (n) => {
        sent = Math.max(0, sent + n)
        onProgress({ phase: 'upload', doneBytes: Math.min(sent, totalBytes), totalBytes, done: 0, total: files.length })
      },
    }).catch((err) => { throw err.status === 413 ? tooBig((totalBytes / 1048576).toFixed(1)) : err })
    if (!body?.ok) {
      throw new PlatformError(body?.error?.message || `${LABEL} no subió el capítulo.`, `${ID}.upload_failed`, 0, { serverMessage: body?.error?.message || null })
    }
    for (let i = 0; i < files.length; i++) onProgress({ phase: 'file', index: i, status: 'done' })
    onProgress({ phase: 'done' })
    const d = body.data || body
    return { id: String(d.chapterId ?? d.id ?? ''), number: d.number ?? Number(chapter.number), pagesProcessed: d.pagesProcessed ?? files.length, seriesId: d.seriesId ?? String(workId) }
  }

  // Flujo por tandas (< 3.0 MB por petición) para Vercel — fallback multipart
  if (biggest > PAGE_MAX) throw tooBig((biggest / 1048576).toFixed(1), ' Una sola página pasa del límite.')

  const batches = []
  let current = []
  let currentBytes = 0
  for (const f of files) {
    const size = f.size || 0
    if (current.length > 0 && currentBytes + size > BATCH_MAX) {
      batches.push(current)
      current = []
      currentBytes = 0
    }
    current.push(f)
    currentBytes += size
  }
  if (current.length > 0) batches.push(current)
  diagnostics.info(ID, `Capítulo ${chapter.number}: ${files.length} páginas, ${(totalBytes / 1048576).toFixed(1)} MB en ${batches.length} tandas.`)

  if (state) diagnostics.info(ID, `Se continúa desde la tanda ${state.nextBatch + 1} de ${batches.length}.`)

  const init = async () => {
    const initData = await postJson(session, `${CHAPTERS_PATH}/init`, {
      seriesId: String(workId),
      number: Number(chapter.number),
      volume: chapter.volume != null ? Number(chapter.volume) : null,
      title: String(chapter.title || '').trim() || null,
    }, signal)
    const uploadId = String(initData.uploadId || initData.chapterId || '')
    if (!uploadId) throw new PlatformError('NoneOne no devolvió un uploadId válido en /init.', `${ID}.upload_failed`, 0)
    state = { uploadId, nextBatch: 0 }
    resumable.set(key, state)
  }
  if (!state) await init()

  onProgress({ phase: 'upload', doneBytes: 0, totalBytes, done: 0, total: files.length })

  const sizeOf = (b) => b.reduce((n, f) => n + (f.size || 0), 0)
  const startOf = (bi) => batches.slice(0, bi).reduce((n, b) => n + b.length, 0)
  let completedBytes = batches.slice(0, state.nextBatch).reduce((n, b) => n + sizeOf(b), 0)

  try {
    for (let bi = state.nextBatch; bi < batches.length; bi++) {
      const batch = batches[bi]
      const startIndex = startOf(bi) + 1
      const parts = [{ name: 'startIndex', value: String(startIndex) }]
      for (let j = 0; j < batch.length; j++) {
        const f = batch[j]
        const ext = (/\.[a-z0-9]+$/i.exec(f.name || f.path) || [''])[0].toLowerCase()
        parts.push(await filePart('pages', f, `${String(startIndex + j).padStart(width, '0')}${ext}`))
      }
      let batchSent = 0
      let batchBody
      try {
        batchBody = await request({
          session, method: 'POST', path: `${CHAPTERS_PATH}/${state.uploadId}/pages`, form: multipart(parts), signal,
          onBytes: (n) => {
            batchSent = Math.max(0, batchSent + n)
            onProgress({ phase: 'upload', doneBytes: Math.min(completedBytes + batchSent, totalBytes), totalBytes, done: startIndex - 1, total: files.length })
          },
        })
      } catch (err) {
        if (err.status === 413) throw tooBig((sizeOf(batch) / 1048576).toFixed(1))
        throw err
      }
      if (!batchBody?.ok) {
        const serverMessage = batchBody?.error?.message || null
        // Manejar respuestas 403 / PENDING de aprobación en modo SCAN
        if (batchBody?.error?.code === 'pending_approval' || batchBody?.status === 403) {
          // Mostrar el mensaje del servidor en español sin lanzar error crítico
          throw new PlatformError(serverMessage || `${LABEL} requiere aprobación del administrador`, `${ID}.upload_failed`, 0, { serverMessage })
        }
        throw new PlatformError(batchBody?.error?.message || `${LABEL} falló en la tanda desde la página ${startIndex}.`, `${ID}.upload_failed`, 0, { serverMessage })
      }
      completedBytes += sizeOf(batch)
      state.nextBatch = bi + 1
      for (let j = 0; j < batch.length; j++) onProgress({ phase: 'file', index: startIndex - 1 + j, status: 'done' })
    }

    const finishData = await postJson(session, `${CHAPTERS_PATH}/${state.uploadId}/finish`, {
      publishImmediately: !chapter.publishAt,
      ...(chapter.publishAt ? { publishAt: chapter.publishAt } : {}),
      notifyDiscord: false,
    }, signal)
    resumable.delete(key)
    onProgress({ phase: 'done' })
    return {
      id: String(finishData.chapterId ?? state.uploadId),
      number: finishData.number ?? Number(chapter.number),
      pagesProcessed: finishData.pagesProcessed ?? files.length,
      seriesId: finishData.seriesId ?? String(workId),
    }
  } catch (err) {
    // El envío expiró o no existe en el servidor: el próximo intento empieza de cero.
    if ([404, 409, 410].includes(err.status)) resumable.delete(key)
    throw err
  }
}

async function uploadChapter(session, args) {
  const res = await uploadChapterRaw(session, args)
  try { rememberLast(session, args.workId, res?.number ?? args.chapter?.number) } catch { /* solo es una sugerencia */ }
  return res
}

module.exports = {
  ID, LABEL, DEFAULT_BASE, MAX_CHAPTER_BYTES, MAX_SERIES_IMAGE_BYTES, MAX_FALLBACK_SERIES_IMAGE_BYTES, MAX_DIRECT_PAGE_BYTES, DIRECT_BATCH_MAX, lastChapterOf, SINGLE_MAX, BATCH_MAX, PAGE_MAX, normalizeBase,
  status, signIn, signOut, withSession, getMe, linkKey, verifySaved, getCatalog,
  listWorks, searchCatalog, searchSeries, listChapters, listGenres, presignUploads, putFileToPresignedUrl, uploadSeriesImage, createSeries, createWork, uploadChapter,
}