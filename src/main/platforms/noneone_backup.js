/** NoneOne (plataforma propia del scan, API unificada).
 *  No usa usuario y contraseÃ±a: se conecta con la URL base del servidor y una API key que se manda en la
 *  cabecera X-CapiDeck-Key. La Â«sesiÃ³nÂ» es { baseUrl, apiKey }, guardada cifrada como las de las otras plataformas.
 *
 *  Endpoints:
 *    GET  {baseUrl}/api/integrations/capideck/series   â†’ { ok, series, genres }  (tambiÃ©n acepta { data: { series, genres } })
 *    POST {baseUrl}/api/integrations/capideck/series   â†’ { ok, series }          (multipart: meta + cover)
 *    POST {baseUrl}/api/integrations/capideck/chapters â†’ { ok, chapterId, â€¦ }    (multipart: meta + una parte Â«pagesÂ» por pÃ¡gina, o un Â«zipÂ»)
 *
 *  Errores: { ok: false, error: { code, message } }.
 */
const { PlatformError, createClient, createPacer, multipart, filePart } = require('./http')
const diagnostics = require('../diagnostics')

const ID = 'noneone'
const LABEL = 'NoneOne'
const DEFAULT_BASE = 'http://localhost:3000'
const SECRET = 'noneoneSession'
const USER = 'noneoneUser'
const SERIES_PATH = '/api/integrations/capideck/series'
const CHAPTERS_PATH = '/api/integrations/capideck/chapters'
const MAX_CHAPTER_BYTES = 200 * 1024 * 1024
const SINGLE_MAX = 3.5 * 1024 * 1024 // 3.5 MB: límite para envío único
const BATCH_MAX = 3.0 * 1024 * 1024 // 3.0 MB: tamaño máximo por lote en envío por tandas




const store = () => require('../store')
let loggedShape = false

/* ---------- SesiÃ³n: URL base + API key ---------- */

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
    if (baseUrl && typeof s.apiKey === 'string' && s.apiKey) return { baseUrl, apiKey: s.apiKey }
  } catch { /* sesiÃ³n daÃ±ada: se trata como si no hubiera */ }
  return null
}

const currentSession = () => decodeSession(store().getSecret(SECRET))
const saveSession = (s) => store().setSecret(SECRET, JSON.stringify({ baseUrl: s.baseUrl, apiKey: s.apiKey }))

// La URL de la peticiÃ³n en curso: la de la sesiÃ³n guardada o la que se estÃ¡ probando al iniciar sesiÃ³n.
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

/* ---------- NormalizaciÃ³n ---------- */

const COVER_KEYS = ['coverUrl', 'cover', 'coverImage', 'coverImageUrl', 'coverPath', 'cover_url', 'cover_image', 'image', 'imageUrl', 'imagen', 'poster', 'posterUrl', 'thumbnail', 'thumbnailUrl']

/** La portada puede venir como URL completa, ruta del propio servidor u objeto { url }. */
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

function normSeries(s) {
  const id = String(s?.id ?? s?.slug ?? '')
  const cover = pickCover(s)
  const last = Number(s?.lastChapter ?? s?.chapterCount ?? s?.chaptersCount)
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

/** GET de obras y gÃ©neros; valida tambiÃ©n que la key sirva. */
async function fetchCatalog(session, signal) {
  const body = await request({ session, method: 'GET', path: SERIES_PATH, signal })
  if (!body || body.ok === false || typeof body !== 'object') {
    const msg = body?.error?.message || `${LABEL} no respondiÃ³ con datos vÃ¡lidos.`
    throw new PlatformError(msg, `${ID}.bad_response`, 0, { serverMessage: body?.error?.message || null })
  }
  const data = body.data && typeof body.data === 'object' ? body.data : body
  const rawSeries = asList(data.series)
  if (rawSeries[0] && !loggedShape) {
    loggedShape = true
    const c = pickCover(rawSeries[0])
    diagnostics.info(ID, `Campos de una obra: ${Object.keys(rawSeries[0]).slice(0, 25).join(', ')} Â· portada ${c ? c.slice(0, 80) : 'sin dato utilizable'}.`)
  }
  return { series: rawSeries.map(normSeries).filter((s) => s.id), genres: asList(data.genres).map(normGenre) }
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

/** creds: { username: URL base, password: API key } (los campos del formulario de cuenta). */
async function signIn({ username, password } = {}) {
  const baseUrl = normalizeBase(username)
  const apiKey = String(password || '').trim()
  if (!baseUrl) throw new PlatformError('Escribe la URL base de NoneOne, por ejemplo https://noneone.com.', `${ID}.invalid`)
  if (!apiKey) throw new PlatformError('Escribe la API key de NoneOne.', `${ID}.invalid`)
  baseOverride = baseUrl
  let catalog
  try {
    catalog = await fetchCatalog({ baseUrl, apiKey })
  } catch (err) {
    if (err.code === `${ID}.session_expired` || err.code === `${ID}.forbidden`) {
      throw new PlatformError('NoneOne rechazÃ³ la API key. Revisa que sea la de CapiDeck y que estÃ© activa.', `${ID}.invalid`, err.status)
    }
    if (err.code === 'network' || err.code === 'timeout') {
      throw new PlatformError(`No se pudo conectar con ${baseUrl}. Revisa la URL y que el servidor estÃ© en marcha.`, err.code, 0)
    }
    throw err
  } finally {
    baseOverride = null
  }
  saveSession({ baseUrl, apiKey })
  const user = { id: new URL(baseUrl).host, name: new URL(baseUrl).host, baseUrl }
  store().set(USER, user)
  diagnostics.info(ID, `Conectado a ${baseUrl} (${catalog.series.length} obras).`)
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

/* ---------- Obras, gÃ©neros y capÃ­tulos ---------- */

async function listWorks(session, _user, signal) {
  return (await fetchCatalog(session, signal)).series
}

/** El selector busca en la lista ya cargada; NoneOne no tiene bÃºsqueda aparte. */
async function searchCatalog(query, signal) {
  const q = String(query || '').trim().toLowerCase()
  const all = await withSession((session) => listWorks(session, null, signal))
  return q ? all.filter((w) => w.title.toLowerCase().includes(q) || w.slug.toLowerCase().includes(q)) : all
}

async function listGenres() {
  return withSession(async (session) => (await fetchCatalog(session)).genres)
}

/** La API de NoneOne no lista capÃ­tulos: se devuelve vacÃ­o (la subida no puede saber si ya existÃ­a). */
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
  if (!meta.title) throw new PlatformError('El tÃ­tulo es obligatorio.', `${ID}.invalid`)
  const parts = [{ name: 'meta', value: JSON.stringify(meta) }]
  if (images.cover?.path) parts.push(await filePart('cover', images.cover))
  const body = await request({ session, method: 'POST', path: SERIES_PATH, form: multipart(parts) })
  if (!body?.ok) {
    throw new PlatformError(body?.error?.message || `${LABEL} no creÃ³ la obra.`, `${ID}.create_failed`, 0, { serverMessage: body?.error?.message || null })
  }
  const series = normSeries(body.series || body.data?.series || body.data || {})
  return { ...series, id: series.id }
}

/* ---------- Subida de capÃ­tulos ---------- */

async function uploadChapter(session, { workId, chapter, files = [], signal, onProgress = () => {} }) {
  const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0)
  if (totalBytes > MAX_CHAPTER_BYTES) {
    throw new PlatformError(`El capÃ­tulo pesa ${Math.round(totalBytes / 1048576)} MB y supera el mÃ¡ximo permitido.`, `${ID}.too_large`, 413)
  }
  const meta = {
    seriesId: String(workId),
    number: Number(chapter.number),
    volume: chapter.volume != null ? Number(chapter.volume) : null,
    title: String(chapter.title || '').trim() || null,
    publishImmediately: !chapter.publishAt,
    ...(chapter.publishAt ? { publishAt: chapter.publishAt } : {}),
    notifyDiscord: false, // los avisos de Discord los envÃ­a CapiDeck
  }
  const parts = [{ name: 'meta', value: JSON.stringify(meta) }]
  // El servidor espera todas las pÃ¡ginas en el campo Â«pagesÂ» (o un solo Â«zipÂ»), en orden de lectura.
  // El nombre lleva el nÃºmero de orden por si ordena por nombre de archivo.
  const width = Math.max(3, String(files.length).length)
  for (const [i, f] of files.entries()) {
    const ext = (/\.[a-z0-9]+$/i.exec(f.name || f.path) || [''])[0].toLowerCase()
    parts.push(await filePart('pages', f, `${String(i + 1).padStart(width, '0')}${ext}`))
  }

  onProgress({ phase: 'upload', doneBytes: 0, totalBytes, done: 0, total: files.length })
  let sent = 0
  let body
  try {
    body = await request({
      session, method: 'POST', path: CHAPTERS_PATH, form: multipart(parts), signal,
      onBytes: (n) => { sent = Math.max(0, sent + n); onProgress({ phase: 'upload', doneBytes: Math.min(sent, totalBytes), totalBytes, done: 0, total: files.length }) },
    })
  } catch (err) {
    if (err.status !== 413) throw err
    // El servidor (o su hosting) limita el tamaÃ±o de cada peticiÃ³n: el capÃ­tulo entero va en una sola.
    const mb = (totalBytes / 1048576).toFixed(1)
    const vercel = /\.vercel\.app$/i.test(new URL(session.baseUrl).hostname)
    throw new PlatformError(
      `NoneOne rechazÃ³ el capÃ­tulo por tamaÃ±o (${mb} MB en una sola peticiÃ³n).${vercel ? ' Vercel solo admite 4,5 MB por peticiÃ³n.' : ''} El servidor necesita aceptar la subida por partes o directa al almacenamiento.`,
      `${ID}.too_large`, 413, { serverMessage: err.serverMessage || null })
  }
  if (!body?.ok) {
    throw new PlatformError(body?.error?.message || `${LABEL} no subiÃ³ el capÃ­tulo.`, `${ID}.upload_failed`, 0, { serverMessage: body?.error?.message || null })
  }
  for (let i = 0; i < files.length; i++) onProgress({ phase: 'file', index: i, status: 'done' })
  onProgress({ phase: 'done' })
  const d = body.data || body
  return { id: String(d.chapterId ?? d.id ?? ''), number: d.number ?? Number(chapter.number), pagesProcessed: d.pagesProcessed ?? files.length, seriesId: d.seriesId ?? String(workId) }
}

module.exports = {
  ID, LABEL, MAX_CHAPTER_BYTES, normalizeBase,
  status, signIn, signOut, withSession,
  listWorks, searchCatalog, listChapters, listGenres, createWork, uploadChapter,
}


