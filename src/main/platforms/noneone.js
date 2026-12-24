/** NoneOne (plataforma propia del scan, API unificada).
 *  No usa usuario y contraseña: se conecta con la URL base del servidor y una API key que se manda en la
 *  cabecera X-CapiDeck-Key. La «sesión» es { baseUrl, apiKey }, guardada cifrada como las de las otras plataformas.
 *
 *  Endpoints:
 *    GET  {baseUrl}/api/integrations/capideck/series              → { ok, series, genres }
 *    POST {baseUrl}/api/integrations/capideck/series              → { ok, series } (multipart: meta + cover)
 *    POST {baseUrl}/api/integrations/capideck/chapters            → { ok, chapterId, … } (<= 3.5 MB)
 *    POST {baseUrl}/api/integrations/capideck/chapters/init       → { ok, data: { uploadId, chapterId } }
 *    POST {baseUrl}/api/integrations/capideck/chapters/:id/pages  → { ok, data: { pagesProcessed } }
 *    POST {baseUrl}/api/integrations/capideck/chapters/:id/finish → { ok, data: { chapterId, ... } }
 *
 *  Errores: { ok: false, error: { code, message } }.
 */
const { PlatformError, createClient, createPacer, multipart, filePart } = require('./http')
const diagnostics = require('../diagnostics')

const ID = 'noneone'
const LABEL = 'NoneOne'
const DEFAULT_BASE = 'https://www.noneonescan.xyz'
const SECRET = 'noneoneSession'
const USER = 'noneoneUser'
const SERIES_PATH = '/api/integrations/capideck/series'
const CHAPTERS_PATH = '/api/integrations/capideck/chapters'
const MAX_CHAPTER_BYTES = 200 * 1024 * 1024
const SINGLE_MAX = 3.1 * 1024 * 1024 // un solo envío: el cuerpo completo debe quedar bajo ~3.5 MB (límite de Vercel 4,5 MB)
const PAGE_MAX = 3.5 * 1024 * 1024 // una sola página nunca debe pasar de esto
const BATCH_MAX = 3.0 * 1024 * 1024 // 3.0 MB: tamaño máximo por lote en envío por tandas

const store = () => require('../store')
let loggedShape = false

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
  auth: (session) => ({ 'X-CapiDeck-Key': session.apiKey }),
})
const request = client.request

/* ---------- Normalización ---------- */

const COVER_KEYS = [
  'coverUrl', 'cover', 'coverImage', 'coverImageUrl', 'coverPath',
  'cover_url', 'cover_image', 'image', 'imageUrl', 'imagen',
  'poster', 'posterUrl', 'thumbnail', 'thumbnailUrl',
]

function pickCover(s) {
  for (const k of COVER_KEYS) {
    const raw = s?.[k]
    const v = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.url || raw.src || raw.path : ''
    if (typeof v !== 'string' || !v.trim()) continue
    try {
      const url = new URL(v.trim(), `${base()}/`)
      if (/^https?:$/.test(url.protocol)) return url.href
    } catch { /* se prueba con el siguiente campo */ }
  }
  return null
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

function normSeries(s) {
  const id = String(s?.id ?? s?.slug ?? '')
  const cover = pickCover(s)
  const last = lastChapterOf(s)
  return {
    id,
    slug: s?.slug || id,
    title: String(s?.title || s?.name || '').trim(),
    cover,
    coverUrl: cover,
    lastChapter: Number.isFinite(last) ? last : null,
    chapters: Number.isFinite(last) ? last : null,
    type: s?.type || null,
    status: s?.status || null,
    adult: false,
  }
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
  const logo = info.scanLogo || null
  const baseLabel = username ? `@${username}` : (displayName || host)
  const scopeLabel = scope === 'SCAN' && scanName ? ` · Scan: ${scanName}` : (scope === 'ADMIN' && username ? ' · Admin' : '')
  return {
    id: username || host,
    name: `${baseLabel}${scopeLabel}`,
    username,
    scanName,
    scope,
    baseUrl,
    logo,
    avatar: logo,
  }
}

async function fetchCatalog(session, signal) {
  const body = await request({ session, method: 'GET', path: SERIES_PATH, signal })
  if (!body || body.ok === false || typeof body !== 'object') {
    const msg = body?.error?.message || `${LABEL} no respondió con datos válidos.`
    throw new PlatformError(msg, `${ID}.bad_response`, 0, { serverMessage: body?.error?.message || null })
  }
  const data = body.data && typeof body.data === 'object' ? body.data : body
  const scope = (data.scope || 'ADMIN').toUpperCase()
  const scanName = data.scanName || null
  const username = data.username || null
  const userDisplayName = data.userDisplayName || null
  const scanLogo = pickScanLogo(data, session.baseUrl)

  const active = currentSession()
  if (active && active.apiKey === session.apiKey && active.baseUrl === session.baseUrl) {
    saveSession({ baseUrl: active.baseUrl, apiKey: active.apiKey, scope, scanName })
    store().set(USER, buildNoneOneUser(active.baseUrl, { scope, scanName, username, userDisplayName, scanLogo }))
  }

  const rawSeries = asList(data.series)
  if (rawSeries[0] && !loggedShape) {
    loggedShape = true
    const c = pickCover(rawSeries[0])
    diagnostics.info(ID, `Campos de una obra: ${Object.keys(rawSeries[0]).slice(0, 25).join(', ')} · portada ${c ? c.slice(0, 80) : 'sin dato utilizable'}.`)
  }
  return {
    series: rawSeries.map(normSeries).filter((s) => s.id),
    genres: asList(data.genres).map(normGenre),
    scope,
    scanName,
    username,
    userDisplayName,
  }
}

/* ---------- Cuenta ---------- */

function status() {
  const session = currentSession()
  return {
    loggedIn: Boolean(session),
    user: session ? store().get(USER) || { name: new URL(session.baseUrl).host, baseUrl: session.baseUrl } : null,
    expiresAt: null,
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
      throw new PlatformError('NoneOne rechazó la API key. Revisa que sea la de CapiDeck y que esté activa.', `${ID}.invalid`, err.status)
    }
    if (err.code === 'network' || err.code === 'timeout') {
      throw new PlatformError(`No se pudo conectar con ${baseUrl}. Revisa la URL y que el servidor esté en marcha.`, err.code, 0)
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
    if (err.code === `${ID}.session_expired`) signOut()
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

async function searchCatalog(query, signal) {
  const q = String(query || '').trim().toLowerCase()
  const all = await withSession((session) => listWorks(session, null, signal))
  return q ? all.filter((w) => w.title.toLowerCase().includes(q) || w.slug.toLowerCase().includes(q)) : all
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
          headers: { 'Content-Type': 'application/json', 'X-CapiDeck-Key': session.apiKey },
          body: JSON.stringify(payload),
          signal,
        })
      } catch (err) {
        if (signal?.aborted) throw err
        throw new PlatformError(`No se pudo conectar con ${LABEL}. Revisa tu conexión.`, 'network', 0)
      }
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.ok) {
        const msg = body?.error?.message || `${LABEL} respondió HTTP ${res.status}.`
        throw new PlatformError(msg, res.status === 401 ? `${ID}.session_expired` : `${ID}.upload_failed`, res.status, { serverMessage: body?.error?.message || null })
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

async function uploadChapterRaw(session, { workId, chapter, files = [], signal, onProgress = () => {} }) {
  const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0)
  if (totalBytes > MAX_CHAPTER_BYTES) {
    throw new PlatformError(`El capítulo pesa ${Math.round(totalBytes / 1048576)} MB y supera el máximo permitido.`, `${ID}.too_large`, 413)
  }

  const width = Math.max(3, String(files.length).length)

  // Flujo rápido en una sola petición para capítulos pequeños (≤ 3,1 MB)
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

  // Flujo por tandas (< 3.0 MB por petición) para Vercel
  const biggest = files.reduce((m, f) => Math.max(m, f.size || 0), 0)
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

  const key = chapterKey(session, workId, chapter, files)
  let state = resumable.get(key)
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
  ID, LABEL, MAX_CHAPTER_BYTES, lastChapterOf, SINGLE_MAX, BATCH_MAX, PAGE_MAX, normalizeBase,
  status, signIn, signOut, withSession,
  listWorks, searchCatalog, listChapters, listGenres, createWork, uploadChapter,
}