/** 
 * ManhwaWeb: sesión embebida (BrowserWindow partición persistente), 
 * búsqueda de obras/grupos y subida de capítulos.
 * 
 * URLs: 
 *   - Portal: https://www.manhwaweb.com/
 *   - Subidas: https://uploads.manhwaweb.com/uploads
 * 
 * Autenticación: ventana de Electron con partición 'persist:manhwaweb-auth',
 * se capturan las cookies/tokens de sesión (nombre de usuario visible en cabecera)
 * y se mantiene la sesión activa entre www.manhwaweb.com y uploads.manhwaweb.com.
 */

const fs = require('node:fs')
const { PlatformError, createClient, createPacer, multipart } = require('./http')
const { cancelled, withTimeout } = require('../util')
const diagnostics = require('../diagnostics')

const ID = 'manhwaweb'
const LABEL = 'ManhwaWeb'
const PORTAL_BASE = 'https://www.manhwaweb.com'
const UPLOADS_BASE = 'https://uploads.manhwaweb.com/uploads'
const ORIGIN = 'https://www.manhwaweb.com'
const SECRET = 'manhwawebSession'
const USER = 'manhwawebUser'
const CHUNK_SIZE = 4
const MAX_CHAPTER_BYTES = 200 * 1024 * 1024
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

let base = PORTAL_BASE

const store = () => require('../store')

function parseCookieHeader(cookieStr) {
  const map = new Map()
  for (const part of String(cookieStr || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) map.set(k, v)
  }
  return map
}

function serializeCookies(map) {
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

function mergeSetCookies(currentCookie, res) {
  const list = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean)
  if (!list.length) return null
  const map = parseCookieHeader(currentCookie)
  let changed = false
  for (const line of list) {
    const pair = line.split(';')[0]
    const idx = pair.indexOf('=')
    if (idx <= 0) continue
    const k = pair.slice(0, idx).trim()
    const v = pair.slice(idx + 1).trim()
    if (['auth_session', 'has_session', 'cf_clearance', 'manhwaweb_user'].includes(k)) {
      if (!v) {
        if (map.delete(k)) changed = true
      } else if (map.get(k) !== v) {
        map.set(k, v)
        changed = true
      }
    }
  }
  return changed ? serializeCookies(map) : null
}

function encodeSession(session) {
  return JSON.stringify({ cookie: session.cookie, userAgent: session.userAgent || BROWSER_UA })
}

function decodeSession(raw) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.cookie === 'string' && parsed.cookie) {
      return { cookie: parsed.cookie, userAgent: parsed.userAgent || BROWSER_UA }
    }
  } catch {
    if (typeof raw === 'string' && raw.includes('=')) return { cookie: raw, userAgent: BROWSER_UA }
  }
  return null
}

const currentSession = () => decodeSession(store().getSecret(SECRET))
const sessionHolder = { save: null }

sessionHolder.save = (session) => {
  if (!session || !session.cookie) store().deleteSecret(SECRET)
  else store().setSecret(SECRET, encodeSession(session))
}

/* ---------- Búsqueda y catálogo de obras ---------- */

function extractProjectOptions(html) {
  const searchBlock = /id=['"]mangaSearchResults['"][^>]*>([\s\S]*?)(?:<\/div>\s*(?:<\/div>|<script|<section|$)|<form\b)/i.exec(html)?.[1] || html
  const optionRe = /<div\b([^>]*class=['"][^'"]*project-option[^'"]*['"][^>]*)>([\s\S]*?)(?=<div\b[^>]*class=['"][^'"]*project-option|<\/section>|<script|<form\b|$)/gi
  const items = []
  const coversByTitle = new Map()
  let m
  while ((m = optionRe.exec(searchBlock))) {
    const attrs = m[1]
/* ---------- Validación de dimensiones de imagen ---------- */

function validateChapterImage(filePath) {
  const dims = readImageDimensions(filePath)
  const width = dims.width || 0
  const height = dims.height || 0
  
  if (width < 500) {
    throw new PlatformError(`La imagen tiene ancho ${width}px, el mínimo es 500px.`, `${ID}.image_too_small`)
  }
  if (height > 50000) {
    throw new PlatformError(`La imagen tiene altura ${height}px, el máximo es 50000px.`, `${ID}.image_too_large`)
  }
  
  try {
    const stat = fs.statSync(filePath)
    const sizeMB = stat.size / (1024 * 1024)
    if (sizeMB > 18) {
      throw new PlatformError(`La imagen pesa ${Math.round(sizeMB)} MB, el máximo es 18 MB por imagen.`, `${ID}.image_too_large_file`)
    }
/* ---------- Crear obra ---------- */

async function createWork(data) {
  return withSession(async (session, user) => {
    const { title, associatedNames, type, demographic, description, status, contentRating, visibility, groupId, tags, cover } = data
    const slug = data.groupId || user?.activeGroup || session?.groupSlug || ''
    const group = user?.groups?.find((g) => g.slug === slug)
    if (group?.id == null) throw new PlatformError('No se encontró el ID de tu grupo. Cierra sesión en ManhwaWeb y vuelve a entrar.', `${ID}.no_group`)

    const API = { ongoing: 'en_emision', safe: 'seguro', draft: 'borrador' }
    const form = multipart([
      { name: 'title', value: String(title || '').trim() },
      ...(associatedNames ? [{ name: 'associatedNames', value: String(associatedNames) }] : []),
      { name: 'type', value: type || 'manhwa' },
      { name: 'demographic', value: demographic || '' },
      { name: 'description', value: String(description || '').trim() },
      { name: 'status', value: API[status] || status },
      { name: 'contentRating', value: API[contentRating] || contentRating },
      { name: 'visibility', value: API[visibility] || visibility },
      { name: 'groupId', value: String(group.id) },
      ...(tags != null ? [{ name: 'tags', value: String(tags) }] : []),
      ...(cover ? [{ name: 'cover', path: cover.path, size: cover.size || (cover.path ? (() => { try { return fs.statSync(cover.path).size } catch { return 0 } })() : 0), filename: cover.name || '', type: cover.type }] : []),
    ])
    const body = await request({ session, method: 'POST', path: `/api/mangas/create`, form })
    return body
  })
}

/* ---------- Autenticación OAuth + Cloudflare en Electron ---------- */

let authWin = null

async function signIn() {
  const { BrowserWindow, session: electronSession } = require('electron')
  const mainWindow = require('../window')

  if (authWin && !authWin.isDestroyed()) {
    authWin.focus()
    throw new PlatformError('Ya hay una ventana de inicio de sesión abierta.', `${ID}.auth_busy`)
  }
/* ---------- Módulo ---------- */

module.exports = {
  ID,
  LABEL,
  PORTAL_BASE,
  UPLOADS_BASE,
  listWorks,
  fetchMe,
  status,
  signIn,
  signOut,
  withSession,
  createWork,
  uploadChapter,
  listGenres,
  normUser,
  normWork,
  normChapter,
  validateChapterImage,
  extractProjectOptions,
  parseWorksFromHtml,
}

  const ses = electronSession.fromPartition('persist:manhwaweb-auth')
  const parent = mainWindow.getWindow()

  return new Promise((resolve, reject) => {
    let settled = false
    let checking = false
    let recheck = false
    let timer = null

    const cleanup = () => {
      clearTimeout(timer)
      ses.cookies.removeListener('changed', scheduleCheck)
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

    const tryVerify = async () => {
      if (settled) return
      if (checking) { recheck = true; return }
      checking = true
      try {
        const cookies = await ses.cookies.get({ url: base })
        const byName = new Map(cookies.map((c) => [c.name, c.value]))
        if (!byName.get('auth_session')) return

        const picked = ['auth_session', 'has_session', 'cf_clearance', 'manhwaweb_user']
          .filter((k) => byName.get(k))
          .map((k) => `${k}=${byName.get(k)}`)
        const cookieStr = picked.join('; ')
        const candidate = { cookie: cookieStr, userAgent: BROWSER_UA }

        const user = await fetchMe(candidate)
        sessionHolder.save(candidate)
        store().set(USER, user)
        diagnostics.info(ID, `Sesión iniciada como ${user.name || user.username || user.email || 'usuario'}.`)
        done(resolve, status())
      } catch (err) {
        if (settled) return
        diagnostics.error(ID, `Error en señal de sesión: ${err.message}`)
        done(reject, err)
      }
    }

    const scheduleCheck = () => {
      if (settled) return
      tryVerify()
    }

    timer = setInterval(scheduleCheck, 2000)

    const win = new BrowserWindow({
      width: 1000,
      height: 600,
      show: false,
      webPreferences: {
        partition: 'persist:manhwaweb-auth',
        sandbox: false,
      },
    })

    authWin = win
    win.loadURL(base)
    win.show()

    win.on('closed', () => {
      authWin = null
      cleanup()
      reject(new PlatformError('El usuario cerró la ventana de inicio de sesión.', `${ID}.auth_cancelled`))
    })

    win.webContents.on('did-navigate', () => {
      clearInterval(timer)
      scheduleCheck()
    })

    setTimeout(() => {
      scheduleCheck()
    }, 1000)
  })
}

function status() {
  const session = currentSession()
  const user = session?.cookie ? { loggedIn: true, user: { id: null, username: 'usuario de ManhwaWeb', groups: [], activeGroup: null } } : { loggedIn: false, user: null, expiresAt: null }
  return user
}

function signOut() {
  store().deleteSecret(SECRET)
  store().set(USER, null)
  return true
}

async function withSession(fn) {
  const session = currentSession()
  const user = session?.cookie ? await normUser({ user: { groups: [], activeGroup: null } }) : { id: null, username: null, email: null, groups: [], activeGroup: null }
  return fn({ ...session, user }, user)
}

/* ---------- Formato de ciudad de México ---------- */

function toMexicoCityLocal(isoString) {
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return String(isoString || '').slice(0, 16)
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Mexico_City',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d)
  const get = (t) => parts.find((p) => p.type === t)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}
  } catch {
    // Si no se puede leer el tamaño, se continuará y fallará en la subida
  }
  
  return dims
}

/* ---------- Géneros ---------- */

const listGenres = () =>
  ['Acción', 'Aventura', 'Comedia', 'Drama', 'Ecchi', 'Escolar', 'Fantasia', 
   'Harem', 'Josei', 'Kodomo', 'Martial Arts', 'Mecha', 'Misterio', 
   'Parodia', 'Shojo', 'Shonen', 'Slice of Life', 'Supernatural', 
   'Tragedia', 'Yuri', 'Yaoi']
    const inner = m[2]
    const btnMatch = /<button\b([^>]*class=['"][^'"]*project-select[^'"]*['"][^>]*)>([\s\S]*?)<\/button>/i.exec(inner)
    const allAttrs = `${attrs} ${btnMatch?.[1] || ''}`
    const id = /(?:data-manga-id|data-id|data-value|value)=['"](\d+)['"]/i.exec(allAttrs)?.[1]
      || /onclick=['"][^'"]*?(\d+)/i.exec(allAttrs)?.[1] || null
    const rawTitle = /(?:data-title|data-name)=['"]([^'"]+)['"]/i.exec(allAttrs)?.[1] || btnMatch?.[2] || ''
    const cleanTitle = decodeHtml(rawTitle).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    const imgSrc = /<img\b[^>]*\bsrc=['"]([^'"]+)['"]/i.exec(inner)?.[1] || null
    const coverUrl = imgSrc ? decodeHtml(imgSrc) : null
    if (cleanTitle && coverUrl) coversByTitle.set(cleanTitle.toLowerCase(), coverUrl)
    if (id && cleanTitle) items.push({ id, title: cleanTitle, coverUrl })
  }
  return { items, coversByTitle }
}

function parseWorksFromHtml(html) {
  const works = []
  const seen = new Set()
  const { items: domItems, coversByTitle } = extractProjectOptions(html)

  const add = (m) => {
    const cleanId = String(m?.id ?? m?.mangaId ?? m?.slug ?? '').trim()
    const cleanTitle = decodeHtml(m?.title ?? m?.name ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    if (!cleanId || !cleanTitle || seen.has(cleanId)) return
    seen.add(cleanId)
    const rawCover = m?.coverImage || m?.coverUrl || m?.cover || m?.cover_url || m?.image || m?.imageUrl || m?.image_url || m?.thumbnail || m?.poster || null
    const fallbackCover = coversByTitle.get(cleanTitle.toLowerCase()) || null
    works.push({
      id: cleanId,
      mangaId: Number.isFinite(Number(cleanId)) ? Number(cleanId) : (m?.mangaId ?? cleanId),
      title: cleanTitle,
      slug: m?.slug || cleanId,
      type: m?.type || null,
      coverImage: rawCover || fallbackCover || '',
    })
  }

  const attrMatch = /\bdata-default-mangas=(?:"([^"]*)"|'([^']*)')/i.exec(html)
  if (attrMatch) {
    const rawJson = decodeHtml(attrMatch[1] ?? attrMatch[2] ?? '')
    try {
      const list = JSON.parse(rawJson)
      if (Array.isArray(list)) {
        for (const item of list) add(item)
        if (works.length) return works
      }
    } catch {
      // Si falla el JSON, continúa con el fallback de DOM
    }
  }

  for (const item of domItems) add(item)
  return works
}

async function listWorks(session, user, signal) {
  let u = user
  if (!u?.activeGroup && !u?.groups?.length) {
    u = await fetchMe(session, signal)
    store().set(USER, u)
  }
  const groupSlug = groupOf(u)
  const html = await fetchHtml(session, `/grupos/${encodeURIComponent(groupSlug)}/subir`, signal)
  const works = parseWorksFromHtml(html)
  if (!works.length) {
    diagnostics.warn(ID, `No se encontraron series en /grupos/${groupSlug}/subir.`)
  }
  return works
}

/* ---------- API ---------- */

async function fetchMe(session, signal) {
  const body = await request({ session, path: '/api/user/me', signal })
  const u = body?.user || body?.data?.user || body
  if (!u || (u.id == null && !u.username && !u.email && !u.name)) {
    throw new PlatformError('ManhwaWeb no devolvió un usuario autenticado.', `${ID}.session_expired`, 401)
  }
  return { id: u.id || null, username: u.username || null, email: u.email || null, groups: [], activeGroup: null }
}

function groupOf(user) {
  const slug = user?.activeGroup || user?.groups?.[0]?.slug
  if (!slug) throw new PlatformError('Tu cuenta de ManhwaWeb no pertenece a ningún grupo para subir capítulos.', `${ID}.no_group`)
  return slug
}
const client = createClient({
  id: ID,
  label: LABEL,
  base: () => base,
  origin: ORIGIN,
  pacer: createPacer({ concurrency: 3, minGapMs: 150 }),
  auth: (session) => ({
    Cookie: session.cookie,
    'User-Agent': session.userAgent || BROWSER_UA,
    ...(session.referer ? { Referer: session.referer } : { Referer: `${base}/` }),
  }),
  classify: (res) => {
    if (res.status === 403) {
      return new PlatformError(
        'Tu sesión o verificación de ManhwaWeb venció. Inicia sesión de nuevo.',
        `${ID}.session_expired`,
        403,
      )
    }
    return null
  },
  onResponse: (res, session) => {
    if (!session?.cookie) return
    const updated = mergeSetCookies(session.cookie, res)
    if (updated && sessionHolder.save) sessionHolder.save({ ...session, cookie: updated })
  },
})

const request = client.request

function decodeHtml(str) {
  return String(str || '').replace(/&(quot|#34|#x22|apos|#39|#x27|amp|lt|gt|#(\d+));/gi, (_, ent, dec) => {
    if (dec) return String.fromCharCode(Number(dec))
    switch (ent.toLowerCase()) {
      case 'quot': case '#34': case '#x22': return '"'
      case 'apos': case '#39': case '#x27': return "'"
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      default: return _
    }
  })
}