/**
 * ManhwaWeb (api.manhwaweb.com / uploads.manhwaweb.com).
 * Autenticación JWT mediante ventana embebida de Electron (partición persist:manhwaweb-auth),
 * interceptando el header Authorization o leyendo localStorage, guardado cifrado con safeStorage.
 *
 * Flujo de API REST JSON + Multipart:
 *   GET  /rank/mio → usuario (nick) y grupos (grupos2)
 *   GET  /manhwa/buscar_upload?buscar=<query> (fallback /manhwa/library) → catálogo de obras
 *   GET  /comment/see/<obraId> → capítulos y versiones existentes
 *   POST /chapters/upload_vps_new/start → { uploadId }
 *   POST /chapters/upload_vps_new/batch (multipart, lotes de 4) → sube páginas
 *   POST /chapters/upload_vps_new → consolida y finaliza
 *   POST /manhwa/createpublic2 (multipart: data JSON + cover) → crea obra
 */
const fs = require('node:fs')
const { PlatformError, createClient, createPacer, multipart } = require('./http')
const { cancelled } = require('../util')
const diagnostics = require('../diagnostics')

const ID = 'manhwaweb'
const LABEL = 'ManhwaWeb'
const DEFAULT_BASE = 'https://api.manhwaweb.com'
const PORTAL_BASE = 'https://www.manhwaweb.com'
const UPLOADS_URL = 'https://uploads.manhwaweb.com/uploads'
const ORIGIN = 'https://uploads.manhwaweb.com'
const SECRET = 'manhwawebSession'
const USER = 'manhwawebUser'
const CHUNK_SIZE = 4
const MAX_CHAPTER_BYTES = 200 * 1024 * 1024
const MAX_COVER_BYTES = 1 * 1024 * 1024
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const TYPES = [
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'comic', label: 'Cómic' },
  { value: 'novela', label: 'Novela' },
]

const STATUSES = [
  { value: 'publicandose', label: 'Publicándose' },
  { value: 'finalizado', label: 'Finalizado' },
  { value: 'pausado', label: 'Pausado' },
  { value: 'cancelado', label: 'Cancelado' },
]

const DEMOGRAPHIES = [
  { value: 'shonen', label: 'Shonen' },
  { value: 'seinen', label: 'Seinen' },
  { value: 'shojo', label: 'Shojo' },
  { value: 'josei', label: 'Josei' },
]

const GENRES = [
  { id: 1, name: 'Acción' },
  { id: 2, name: 'Romance' },
  { id: 3, name: 'Aventura' },
  { id: 4, name: 'Drama' },
  { id: 5, name: 'Ecchi' },
  { id: 6, name: 'Comedia' },
  { id: 7, name: 'Escolar' },
  { id: 8, name: 'Harem' },
  { id: 9, name: 'Artes Marciales' },
  { id: 10, name: 'Mecha' },
  { id: 11, name: 'Sobrenatural' },
  { id: 12, name: 'Deportes' },
  { id: 13, name: 'Sci-Fi' },
  { id: 14, name: 'Boys Love' },
  { id: 15, name: 'Girls Love' },
  { id: 16, name: 'Magia' },
  { id: 17, name: 'Reencarnación' },
  { id: 18, name: 'Fantasía' },
  { id: 19, name: 'Isekai' },
  { id: 20, name: 'Demonios' },
  { id: 21, name: 'Vampiros' },
  { id: 22, name: 'Militar' },
  { id: 23, name: 'Histórico' },
  { id: 24, name: 'Música' },
  { id: 25, name: 'Tragedia' },
  { id: 26, name: 'Policíaco' },
  { id: 27, name: 'Superpoderes' },
  { id: 28, name: 'Videojuegos' },
  { id: 29, name: 'Supervivencia' },
  { id: 30, name: 'Apocalíptico' },
  { id: 31, name: 'Smut' },
  { id: 32, name: 'Horror' },
  { id: 33, name: 'Thriller' },
  { id: 34, name: 'Gore' },
  { id: 35, name: 'Gender Bender' },
  { id: 36, name: 'Harén Inverso' },
  { id: 37, name: 'Maduro' },
  { id: 38, name: 'Cultivo' },
  { id: 39, name: 'Sistema' },
  { id: 40, name: 'Villana' },
  { id: 41, name: 'Regresión' },
  { id: 42, name: 'Recuentos de la vida' },
  { id: 43, name: 'Psicológico' },
  { id: 44, name: 'Familia' },
  { id: 45, name: 'Venganza' },
  { id: 46, name: 'Misterio' },
]

let base = (process.defaultApp && process.env.CAPI_MANHWAWEB_BASE) || DEFAULT_BASE

const store = () => require('../store')

/* ---------- Sesión JWT ---------- */

function encodeSession(session) {
  return JSON.stringify({ token: session.token, userAgent: session.userAgent || BROWSER_UA })
}

function decodeSession(raw) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.token === 'string' && parsed.token) {
      return { token: parsed.token, userAgent: parsed.userAgent || BROWSER_UA }
    }
  } catch {
    if (typeof raw === 'string' && raw.length > 10) {
      return { token: raw.replace(/^Bearer\s+/i, '').trim(), userAgent: BROWSER_UA }
    }
  }
  return null
}

const currentSession = () => decodeSession(store().getSecret(SECRET))
const sessionHolder = { save: null }

sessionHolder.save = (session) => {
  if (!session || !session.token) store().deleteSecret(SECRET)
  else store().setSecret(SECRET, encodeSession(session))
}

/**
 * Red de Chromium (net.fetch) en vez del fetch de Node: en algunas redes (proxy, antivirus, VPN) Node
 * no llega a ManhwaWeb («No se pudo conectar») y Chromium sí, igual que el navegador del usuario.
 * net.fetch calcula solo el Content-Length y no admite cuerpos en flujo: el formulario se junta en memoria
 * (son tandas de pocas páginas).
 */
async function chromiumFetch(url, { headers = {}, body, duplex, ...opts } = {}) {
  let net = null
  try { ({ net } = require('electron')) } catch { /* sin Electron (pruebas) */ }
  if (!net?.fetch) return fetch(url, { ...opts, headers, body, ...(duplex ? { duplex } : {}) })
  const { 'Content-Length': _length, ...rest } = headers
  let payload = body
  if (payload && typeof payload !== 'string' && !Buffer.isBuffer(payload)) {
    const chunks = []
    for await (const chunk of payload) chunks.push(Buffer.from(chunk))
    payload = Buffer.concat(chunks)
  }
  return net.fetch(url, { ...opts, headers: rest, body: payload })
}

const client = createClient({
  id: ID,
  label: LABEL,
  base: () => base,
  fetch: chromiumFetch,
  origin: ORIGIN,
  pacer: createPacer({ concurrency: 3, minGapMs: 120 }),
  auth: (session) => ({
    Authorization: `Bearer ${session.token}`,
    'User-Agent': session.userAgent || BROWSER_UA,
  }),
  classify: (res) => {
    if (res.status === 401) {
      return new PlatformError(
        'Tu sesión de ManhwaWeb venció. Inicia sesión de nuevo.',
        `${ID}.session_expired`,
        401,
      )
    }
    return null
  },
})

const request = client.request

/* ---------- Normalización de datos ---------- */

const pickNumber = (...vals) => {
  for (const v of vals) {
    if (v != null && v !== '' && Number.isFinite(Number(v))) return Number(v)
  }
  return null
}

function normGroups(body) {
  const raw = Array.isArray(body?.grupos2)
    ? body.grupos2
    : Array.isArray(body?.grupos)
      ? body.grupos
      : Array.isArray(body?.groups)
        ? body.groups
        : []
  const seen = new Set()
  const out = []
  for (const g of raw) {
    if (!g || typeof g !== 'object') continue
    const id = g._id != null ? String(g._id) : (g.id != null ? String(g.id) : null)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      slug: id,
      name: g.name || g.nombre || id,
      tipo: g.tipo || 'uploader',
      banner: g.banner || null,
    })
  }
  return out
}

function normUser(body = {}, prevActiveGroup = null) {
  const u = body?.user || body?.data || body || {}
  const groups = normGroups(u)
  const activeGroup = (prevActiveGroup && groups.some((g) => g.slug === String(prevActiveGroup) || g.id === String(prevActiveGroup)))
    ? String(prevActiveGroup)
    : (groups[0]?.id || null)
  return {
    id: u.public || u._id || u.id || u.nick || null,
    name: u.nick || u.name || u.username || null,
    username: u.nick || u.username || null,
    avatar: u.foto_ || u.avatar || null,
    level: u.level || null,
    groups,
    activeGroup,
  }
}

function normWork(item) {
  const id = String(item?._id ?? item?.real_id ?? item?.id ?? item?.slug ?? '').trim()
  const title = String(item?.name_esp || item?.the_real_name || item?.title || item?.name || '').trim()
  const rawCover = [item?._imagen, item?.cover, item?.coverUrl, item?.imagen, item?.image, item?.img, item?.portada, item?._portada, item?.foto, item?.thumbnail]
    .find((v) => typeof v === 'string' && v.trim())
  let cover = rawCover ? rawCover.trim() : null
  if (cover && cover.startsWith('//')) cover = `https:${cover}`
  if (cover && !/^https?:\/\//i.test(cover)) cover = null // ruta relativa: sin dominio conocido no se puede mostrar
  const lastChapter = pickNumber(item?._numero_cap, item?.numero_cap_esp, item?.numero_cap, item?.numero, item?.ultimo_cap, item?._ultimo_cap,
    item?.ultimoCap, item?.last_chapter, item?.lastChapter, item?.chapters, item?.total_caps, item?.caps)
  return {
    id,
    slug: id,
    title,
    cover,
    coverUrl: cover,
    lastChapter,
    chapters: lastChapter,
    type: item?._tipo || item?.type || null,
    status: item?._status || item?.status || null,
    adult: item?._erotico === 'si' || Boolean(item?.adult),
  }
}

function normChapter(c, workId = '') {
  const number = Number(c?.chapter ?? c?.number)
  const versions = Array.isArray(c?.versions) ? c.versions : []
  return {
    id: String(c?._id || c?.id || `${workId}-${number}`),
    number,
    title: c?.title || '',
    state: 'published',
    versions,
    createdAt: c?.createdAt || c?.date || null,
  }
}

function groupIdOf(user) {
  const id = user?.activeGroup || user?.groups?.[0]?.id || user?.groups?.[0]?.slug
  if (!id) {
    throw new PlatformError('Tu cuenta de ManhwaWeb no tiene ningún grupo de uploader asociado.', `${ID}.no_group`)
  }
  return String(id)
}

/* ---------- API: Perfil, Obras y Capítulos ---------- */

async function fetchMe(session, signal) {
  const body = await request({ session, method: 'GET', path: '/rank/mio', signal })
  if (!body || (!body.nick && !body.public && !body._id)) {
    throw new PlatformError('ManhwaWeb no devolvió un usuario autenticado.', `${ID}.session_expired`, 401)
  }
  return normUser(body, store().get(USER)?.activeGroup || null)
}

function extractWorksArray(body) {
  if (Array.isArray(body)) return body
  if (Array.isArray(body?.data)) return body.data
  if (Array.isArray(body?.manhwas)) return body.manhwas
  if (Array.isArray(body?.results)) return body.results
  for (const key of ['items', 'list', 'mangas', 'obras', 'rows']) if (Array.isArray(body?.[key])) return body[key]
  if (body && typeof body === 'object') {
    const first = Object.values(body).find((v) => Array.isArray(v) && v.length && typeof v[0] === 'object')
    if (first) return first
  }
  return []
}

async function queryCatalog(session, query, signal) {
  const q = encodeURIComponent(String(query || '').trim())
  let raw = []
  try {
    const body = await request({ session, method: 'GET', path: `/manhwa/buscar_upload?buscar=${q}`, signal })
    raw = extractWorksArray(body)
    if (!raw.length) diagnostics.info(ID, `buscar_upload sin obras (respuesta: ${Array.isArray(body) ? 'lista' : Object.keys(body || {}).slice(0, 8).join(', ') || typeof body}).`)
  } catch (err) {
    if (err.code === 'cancelled' || err.code === `${ID}.session_expired`) throw err
    diagnostics.warn(ID, `buscar_upload falló (${err.message}); intentando library.`)
  }

  if (!raw.length) {
    const libPath = `/manhwa/library?buscar=${q}&estado=&tipo=&erotico=&demografia=&order_item=alfabetico&order_dir=desc&page=0&generes=`
    const libBody = await request({ session, method: 'GET', path: libPath, signal })
    raw = extractWorksArray(libBody)
  }

  const seen = new Set()
  const out = []
  let sampled = false
  for (const item of raw) {
    const w = normWork(item)
    if (!sampled) { sampled = true; diagnostics.info(ID, `Campos de una obra: ${Object.keys(item || {}).slice(0, 25).join(', ')}${w.coverUrl ? '' : ' · sin portada utilizable'}.`) }
    if (!w.id || !w.title || seen.has(w.id)) continue
    seen.add(w.id)
    out.push(w)
  }
  diagnostics.info(ID, `Obras${q ? ` para «${decodeURIComponent(q)}»` : ''}: ${out.length}${out[0] ? ` · portada ${out[0].coverUrl ? String(out[0].coverUrl).slice(0, 60) : 'sin dato'}` : ''}.`)
  return out
}

async function listWorks(session, _user, signal) {
  return queryCatalog(session, '', signal)
}

function searchCatalog(query, signal) {
  return withSession((session) => queryCatalog(session, query, signal))
}

async function listChapters(session, workId, signal) {
  const body = await request({ session, method: 'GET', path: `/comment/see/${encodeURIComponent(String(workId))}`, signal })
  const raw = Array.isArray(body?.chapters) ? body.chapters : []
  return raw
    .map((c) => normChapter(c, workId))
    .filter((c) => Number.isFinite(c.number))
    .sort((a, b) => a.number - b.number)
}

/* ---------- Subida de capítulos (3 pasos: start → batch → finish) ---------- */

const cleanServerText = (value) => String(value || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

const isDuplicateChapter = (status, msg, code) => status === 409
  || code === 'api.chapter_exists'
  || code === `${ID}.conflict`
  || /ya existe|ya fue publicado|already exists|duplicate|duplicad/i.test(msg)

function formatStageError(err, stage, chapterNumber) {
  if (err.code === 'cancelled' || err.code === `${ID}.session_expired` || err.code === 'api.rate_limited') return err
  const rawMsg = cleanServerText(err.serverMessage || err.message)
  if (isDuplicateChapter(err.status, rawMsg, err.code)) {
    return new PlatformError(
      `[${stage}] El capítulo ${chapterNumber} ya existe en ManhwaWeb.${rawMsg ? ` Detalle: ${rawMsg}` : ''}`,
      'api.chapter_exists',
      err.status || 409,
      { platform: ID },
    )
  }
  const httpTag = err.status ? ` (HTTP ${err.status})` : ''
  const msg = rawMsg.startsWith(`[${stage}]`) ? rawMsg : `[${stage}]${httpTag} ${rawMsg || 'ManhwaWeb rechazó la subida.'}`
  return new PlatformError(msg, err.code || 'http_error', err.status || 0, { platform: ID })
}

async function uploadChapter(session, { user, workId, chapter, files, signal, onProgress = () => {} }) {
  const totalBytes = files.reduce((s, f) => s + f.size, 0)
  if (totalBytes > MAX_CHAPTER_BYTES) {
    throw new PlatformError(`El capítulo pesa ${Math.round(totalBytes / 1048576)} MB y supera el máximo permitido.`, `${ID}.too_large`, 413)
  }

  const grupo = groupIdOf(user)

  // Paso 1: Iniciar subida (/chapters/upload_vps_new/start)
  onProgress({ phase: 'create' })
  let startBody
  try {
    startBody = await request({
      session,
      method: 'POST',
      path: '/chapters/upload_vps_new/start',
      json: {
        _id: String(workId),
        chapter: Number(chapter.number),
        grupo,
        joint: 'no',
        mensaje: String(chapter.title || '').trim(),
        totalImages: files.length,
        totalPreviews: 0,
      },
      signal,
    })
  } catch (err) {
    if (signal?.aborted) throw cancelled('Subida cancelada.')
    throw formatStageError(err, 'Inicio', chapter.number)
  }

  const uploadId = startBody?.uploadId ?? startBody?.data?.uploadId ?? startBody?.id
  if (!uploadId) {
    throw new PlatformError('[Inicio] ManhwaWeb no devolvió uploadId al iniciar la subida.', `${ID}.bad_response`)
  }

  // Paso 2: Subida por lotes de 4 imágenes (/chapters/upload_vps_new/batch)
  let doneBytes = 0
  let fileIdx = 0
  let fileLeft = files[0]?.size ?? 0
  onProgress({ phase: 'upload', doneBytes: 0, totalBytes, done: 0, total: files.length })
  if (files.length) onProgress({ phase: 'file', index: 0, status: 'uploading' })

  for (let startIndex = 0; startIndex < files.length; startIndex += CHUNK_SIZE) {
    const slice = files.slice(startIndex, startIndex + CHUNK_SIZE)
    const chunkBaseBytes = doneBytes
    const onBytes = (n) => {
      if (n < 0) {
        doneBytes = chunkBaseBytes
        fileIdx = startIndex
        fileLeft = slice[0]?.size ?? 0
      } else {
        doneBytes += n
        fileLeft -= n
        while (fileLeft <= 0 && fileIdx < startIndex + slice.length) {
          onProgress({ phase: 'file', index: fileIdx, status: 'sent' })
          fileIdx++
          fileLeft += files[fileIdx]?.size ?? 0
          if (fileIdx < files.length) onProgress({ phase: 'file', index: fileIdx, status: 'uploading' })
        }
      }
      onProgress({ phase: 'upload', doneBytes, totalBytes, done: fileIdx, total: files.length })
    }

    const form = multipart([
      { name: 'uploadId', value: String(uploadId) },
      { name: 'type', value: 'images' },
      { name: 'startIndex', value: String(startIndex) },
      ...slice.map((f) => ({ name: 'files', path: f.path, size: f.size, filename: f.name, type: f.type })),
    ])

    try {
      await request({
        session,
        method: 'POST',
        path: '/chapters/upload_vps_new/batch',
        form,
        onBytes,
        signal,
        timeoutMs: 10 * 60e3,
      })
    } catch (err) {
      if (signal?.aborted) throw cancelled('Subida cancelada.')
      files.forEach((_, i) => i >= fileIdx && onProgress({ phase: 'file', index: i, status: 'error' }))
      throw formatStageError(err, 'Subida de páginas', chapter.number)
    }
  }

  // Paso 3: Consolidar y finalizar (/chapters/upload_vps_new)
  let finishBody
  try {
    finishBody = await request({
      session,
      method: 'POST',
      path: '/chapters/upload_vps_new',
      json: { uploadId: String(uploadId) },
      signal,
      timeoutMs: 2 * 60e3,
    })
  } catch (err) {
    if (signal?.aborted) throw cancelled('Subida cancelada.')
    throw formatStageError(err, 'Finalizar', chapter.number)
  }

  files.forEach((_, i) => onProgress({ phase: 'file', index: i, status: 'done' }))
  onProgress({ phase: 'done' })
  const finalId = finishBody?._id ?? finishBody?.id ?? finishBody?.chapterId ?? uploadId
  return { id: String(finalId), number: Number(chapter.number), pages: files.length }
}

/* ---------- Crear obra y Géneros ---------- */

const listGenres = () => GENRES

async function createWork(session, _user, fields = {}, images = {}) {
  const title = String(fields.title || '').trim()
  if (!title) throw new PlatformError('El título es obligatorio.', `${ID}.invalid`)

  const cover = images?.cover || null
  if (cover?.size && cover.size > MAX_COVER_BYTES) {
    throw new PlatformError('La portada supera el máximo de 1 MB permitido por ManhwaWeb.', `${ID}.cover_too_large`, 400)
  }

  const othersName = Array.isArray(fields.associatedNames)
    ? fields.associatedNames.map((s) => String(s).trim()).filter(Boolean)
    : String(fields.associatedNames || '')
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean)

  const categories = Array.isArray(fields.genres)
    ? fields.genres.map(Number).filter((n) => Number.isFinite(n))
    : []

  const dataPayload = {
    name_esp: title,
    others_name: othersName,
    autor: Array.isArray(fields.autor) ? fields.autor : [],
    artista: Array.isArray(fields.artista) ? fields.artista : [],
    _sinopsis: String(fields.description || '').trim(),
    _tipo: fields.type || 'manhwa',
    _plataforma: 'manual',
    _erotico: fields.adult ? 'si' : 'no',
    _status: fields.status || 'publicandose',
    _categoris: categories,
    _demografi: fields.demography || 'shonen',
  }

  const coverSize = cover
    ? (cover.size || (cover.path ? (() => { try { return fs.statSync(cover.path).size } catch { return 0 } })() : 0))
    : 0

  const form = multipart([
    { name: 'data', value: JSON.stringify(dataPayload) },
    ...(cover?.path ? [{ name: 'cover', path: cover.path, size: coverSize, filename: cover.name || 'cover.jpg', type: cover.type || 'image/jpeg' }] : []),
  ])

  const body = await request({ session, method: 'POST', path: '/manhwa/createpublic2', form, timeoutMs: 2 * 60e3 })
  const id = body?._id ?? body?.id ?? body?.data?._id ?? body?.data?.id ?? null
  return { ...(body && typeof body === 'object' ? body : {}), id }
}

/* ---------- Autenticación JWT en Electron ---------- */

let authWin = null

function extractBearerToken(headerValue) {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue
  if (typeof raw !== 'string') return null
  const m = /^Bearer\s+(.+)$/i.exec(raw.trim())
  if (!m) return null
  const token = m[1].trim()
  if (!token || token === 'null' || token === 'undefined') return null
  return token
}

function parseJwtFromLocalStorage(entries) {
  if (!entries || typeof entries !== 'object') return null
  const priority = ['token', 'jwt', 'auth_token', 'access_token', 'manhwaweb_token']
  for (const key of priority) {
    const val = entries[key]
    if (typeof val === 'string' && val.split('.').length === 3 && val.length > 20) {
      return val.replace(/^"|"$/g, '').trim()
    }
  }
  for (const val of Object.values(entries)) {
    if (typeof val !== 'string') continue
    const clean = val.replace(/^"|"$/g, '').trim()
    if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(clean)) return clean
  }
  return null
}

async function signIn() {
  const { BrowserWindow, session: electronSession } = require('electron')
  const mainWindow = require('../window')

  if (authWin && !authWin.isDestroyed()) {
    authWin.focus()
    throw new PlatformError('Ya hay una ventana de inicio de sesión abierta.', `${ID}.auth_busy`)
  }

  const ses = electronSession.fromPartition('persist:manhwaweb-auth')
  const parent = mainWindow.getWindow()

  return new Promise((resolve, reject) => {
    let settled = false
    let checking = false
    let capturedToken = null
    let timer = null
    let poll = null
    const seenHosts = new Set()
    let lastNote = ''
    const note = (msg) => { if (msg !== lastNote) { lastNote = msg; diagnostics.info(ID, msg) } }

    const cleanup = () => {
      clearTimeout(timer)
      clearInterval(poll)
      try {
        ses.webRequest.onBeforeSendHeaders({ urls: ['https://*.manhwaweb.com/*'] }, null)
      } catch { /* noop */ }
      if (authWin && !authWin.isDestroyed()) {
        const w = authWin
        authWin = null
        w.close()
      } else {
        authWin = null
      }
    }

    const done = (fn, arg) => {
      if (settled) return
      settled = true
      cleanup()
      fn(arg)
    }

    const tryVerify = async (tokenHint = null) => {
      if (settled || checking) return
      checking = true
      try {
        let token = tokenHint || capturedToken
        if (!token && authWin && !authWin.isDestroyed()) {
          try {
            const storage = await authWin.webContents.executeJavaScript(
              '(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; })()',
              true,
            )
            token = parseJwtFromLocalStorage(storage)
            if (!token) note(`Sesión: sin token en localStorage (claves: ${Object.keys(storage).slice(0, 12).join(', ') || 'ninguna'}).`)
          } catch { /* ventana aún cargando */ }
        }
        if (!token) return

        const candidate = { token, userAgent: BROWSER_UA }
        const user = await fetchMe(candidate)
        sessionHolder.save(candidate)
        store().set(USER, user)
        diagnostics.info(ID, `Sesión iniciada como ${user.name || user.username || 'usuario'}.`)
        done(resolve, status())
      } catch (err) {
        // Se registra también el 401/403: antes se ignoraban y no había forma de saber por qué no entraba.
        note(`Sesión: la verificación con ${DEFAULT_BASE} falló (${err.status || 'sin respuesta'}): ${err.message}`)
      } finally {
        checking = false
      }
    }

    const scheduleCheck = () => {
      if (settled) return
      clearTimeout(timer)
      timer = setTimeout(() => tryVerify(), 350)
    }

    // El token puede viajar a cualquier subdominio de manhwaweb.com, no solo a api.
    ses.webRequest.onBeforeSendHeaders({ urls: ['https://*.manhwaweb.com/*'] }, (details, callback) => {
      const headers = details.requestHeaders || {}
      const token = extractBearerToken(headers.Authorization || headers.authorization)
      if (token) {
        const host = new URL(details.url).host
        if (!seenHosts.has(host)) { seenHosts.add(host); diagnostics.info(ID, `Sesión: la página envía un token a ${host}.`) }
      }
      if (token && token !== capturedToken) {
        capturedToken = token
        setImmediate(() => tryVerify(token))
      }
      callback({ requestHeaders: headers })
    })

    const w = new BrowserWindow({
      width: 560,
      height: 760,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      modal: false,
      title: 'Iniciar sesión en ManhwaWeb',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:manhwaweb-auth',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    authWin = w
    w.removeMenu()
    w.webContents.setUserAgent(BROWSER_UA)
    w.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) w.loadURL(url, { userAgent: BROWSER_UA })
      return { action: 'deny' }
    })

    w.webContents.on('did-finish-load', scheduleCheck)
    w.webContents.on('did-navigate', scheduleCheck)
    w.webContents.on('did-navigate-in-page', scheduleCheck)
    // Iniciar sesión en una SPA no siempre navega: se revisa cada par de segundos mientras la ventana siga abierta.
    poll = setInterval(scheduleCheck, 2500)
    w.on('closed', () => {
      authWin = null
      if (!settled) done(reject, cancelled('Inicio de sesión cancelado.'))
    })

    w.loadURL(UPLOADS_URL, { userAgent: BROWSER_UA })
  })
}

function status() {
  const session = currentSession()
  return {
    loggedIn: Boolean(session?.token),
    user: session ? store().get(USER) || null : null,
    expiresAt: null,
  }
}

function signOut() {
  store().deleteSecret(SECRET)
  store().set(USER, null)
  return true
}

function setGroup(groupId) {
  const user = store().get(USER)
  if (!user) throw new PlatformError('Inicia sesión en ManhwaWeb para elegir un grupo.', `${ID}.session_expired`, 401)
  const id = String(groupId || '')
  const found = user.groups?.find((g) => g.slug === id || g.id === id)
  if (!found) throw new PlatformError('Ese grupo no está en tu cuenta de ManhwaWeb.', `${ID}.invalid`)
  const next = { ...user, activeGroup: found.id }
  store().set(USER, next)
  return status()
}

function listGroups() {
  return store().get(USER)?.groups || []
}

async function withSession(fn) {
  const session = currentSession()
  if (!session?.token) throw new PlatformError('Inicia sesión en ManhwaWeb para continuar.', `${ID}.session_expired`, 401)
  try {
    return await fn(session, store().get(USER) || {})
  } catch (err) {
    if (err.code === `${ID}.session_expired`) store().deleteSecret(SECRET)
    throw err
  }
}

module.exports = {
  ID,
  LABEL,
  PORTAL_BASE,
  UPLOADS_URL,
  CHUNK_SIZE,
  MAX_CHAPTER_BYTES,
  MAX_COVER_BYTES,
  TYPES,
  STATUSES,
  DEMOGRAPHIES,
  setBase: (url) => { base = url || DEFAULT_BASE },
  status,
  signIn,
  signOut,
  withSession,
  fetchMe,
  setGroup,
  listGroups,
  listWorks,
  searchCatalog,
  listChapters,
  uploadChapter,
  createWork,
  listGenres,
  normUser,
  normWork,
  normChapter,
  _setSessionSaver: (fn) => { sessionHolder.save = fn },
}
