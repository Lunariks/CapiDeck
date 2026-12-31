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
/**
 * LectorXD (lectorxd.com). Autenticación por OAuth (Google/Discord) + Cloudflare (cf_clearance)
 * mediante ventana de Electron, y subida de capítulos en múltiples pasos:
 *   GET  /api/user/me → usuario y grupos (p. ej. noneone-scan)
 *   GET  /api/groups/:groupSlug/mangas → series del grupo (con fallback a /api/mangas)
 *   GET  /api/mangas/:mangaId/chapters → capítulos existentes
 *   POST /api/groups/:groupSlug/upload-chapter (multipart):
 *     1) action=init (mangaId, chapter, title?) → { chapterId }
 *     2) action=chunk (chapterId, startIndex, pages[]) en lotes de 4 → { pageUrls, pageDimensions }
 *     3) action=finish (chapterId, pageUrls, pageDimensions, mangaId, chapter, title?) → { chapter }
 *
 * Sesión: cookies (auth_session, has_session, cf_clearance) + User-Agent guardados cifrados
 * en store. Ante 401 o 403 se marca la sesión como vencida para reautenticar.
 */
const fs = require('node:fs')
const { PlatformError, createClient, createPacer, multipart } = require('./http')
const { cancelled, withTimeout } = require('../util')
const diagnostics = require('../diagnostics')

const ID = 'lectorxd'
const LABEL = 'LectorXD'
const DEFAULT_BASE = 'https://lectorxd.com'
const ORIGIN = 'https://lectorxd.com'
const SECRET = 'lectorxdSession'
const USER = 'lectorxdUser'
const CHUNK_SIZE = 4
const MAX_CHAPTER_BYTES = 250 * 1024 * 1024
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

let base = (process.defaultApp && process.env.CAPI_LECTORXD_BASE) || DEFAULT_BASE

const store = () => require('../store')

/* ---------- Cookies y sesión ---------- */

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
    if (['auth_session', 'has_session', 'cf_clearance'].includes(k)) {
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
    // Compatibilidad si se guardó solo el string de cookie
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
        'Tu sesión o verificación de LectorXD venció. Inicia sesión de nuevo.',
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

async function fetchHtml(session, path, signal, { throwOnAuth = true } = {}) {
  let res
  try {
    res = await fetch(base + path, {
      method: 'GET',
      signal: withTimeout(signal, 60e3),
      redirect: 'follow',
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es',
        Cookie: session.cookie,
        'User-Agent': session.userAgent || BROWSER_UA,
        Referer: `${base}/`,
      },
    })
  } catch (err) {
    if (signal?.aborted) throw cancelled()
    const timeout = err.name === 'TimeoutError'
    throw new PlatformError(
      timeout ? `${LABEL} tardó demasiado en responder.` : `No se pudo conectar con ${LABEL}. Revisa tu conexión.`,
      timeout ? 'timeout' : 'network',
      0,
    )
  }
  const updated = mergeSetCookies(session.cookie, res)
  if (updated && sessionHolder.save) sessionHolder.save({ ...session, cookie: updated })
  if (res.status === 401 || res.status === 403 || (res.url && /\/login(?:\?|$|\/)/.test(res.url))) {
    if (!throwOnAuth) return null
    throw new PlatformError('Tu sesión o verificación de LectorXD venció. Inicia sesión de nuevo.', `${ID}.session_expired`, res.status || 401)
  }
  if (!res.ok) {
    if (!throwOnAuth) return null
    throw new PlatformError(`${LABEL} respondió con un error (HTTP ${res.status}).`, 'http_error', res.status)
  }
  return res.text()
}

const decodeHtml = (str) => String(str || '').replace(/&(quot|#34|#x22|apos|#39|#x27|amp|lt|gt|#(\d+));/gi, (_, ent, dec) => {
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

function extractProjectOptions(html) {
  const searchBlock = /id=["']mangaSearchResults["'][^>]*>([\s\S]*?)(?:<\/div>\s*(?:<\/div>|<script|<section|$)|<form\b)/i.exec(html)?.[1] || html
  const optionRe = /<div\b([^>]*class=["'][^"']*\bproject-option\b[^"']*["'][^>]*)>([\s\S]*?)(?=<div\b[^>]*class=["'][^"']*\bproject-option\b|<\/section>|<script|<form\b|$)/gi
  const items = []
  const coversByTitle = new Map()
  let m
  while ((m = optionRe.exec(searchBlock))) {
    const attrs = m[1]
    const inner = m[2]
    const btnMatch = /<button\b([^>]*class=["'][^"']*\bproject-select\b[^"']*["'][^>]*)>([\s\S]*?)<\/button>/i.exec(inner)
    const allAttrs = `${attrs} ${btnMatch?.[1] || ''}`
    const id = /(?:data-manga-id|data-id|data-value|value)=["'](\d+)["']/i.exec(allAttrs)?.[1]
      || /onclick=["'][^"']*?(\d+)/i.exec(allAttrs)?.[1] || null
    const rawTitle = /(?:data-title|data-name)=["']([^"']+)["']/i.exec(allAttrs)?.[1] || btnMatch?.[2] || ''
    const cleanTitle = decodeHtml(rawTitle).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    const imgSrc = /<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(inner)?.[1] || null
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
    works.push(normWork({
      ...m,
      id: cleanId,
      mangaId: Number.isFinite(Number(cleanId)) ? Number(cleanId) : (m?.mangaId ?? cleanId),
      title: cleanTitle,
      slug: m?.slug || cleanId,
      type: m?.type || null,
      coverImage: rawCover || fallbackCover || '',
    }))
  }

  // 1. Fuente principal: atributo data-default-mangas (JSON HTML-escapado) en #create-manga-form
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

  // 2. Fallback: usar los nodos .project-option si tenían id
  for (const item of domItems) add(item)
  return works
}

/* ---------- Dimensiones de imagen (sin dependencias externas) ---------- */

function readImageDimensions(filePath) {
  let fd
  try {
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.alloc(65536)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    if (n < 12) return { width: 0, height: 0 }

    // PNG: 89 50 4E 47 ... IHDR en offset 16 (width, height UInt32BE)
    if (buf.readUInt32BE(0) === 0x89504e47 && n >= 24) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    }

    // WebP: RIFF .... WEBP
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' && n >= 30) {
      const chunk = buf.toString('latin1', 12, 16)
      if (chunk === 'VP8 ' && n >= 30) {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
      }
      if (chunk === 'VP8L' && n >= 25) {
        const b = buf.readUInt32LE(21)
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
      }
      if (chunk === 'VP8X' && n >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
        return { width: w, height: h }
      }
    }

    // JPEG: buscar marcador SOF0..SOF3 (0xFFC0..0xFFC3)
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i + 8 < n) {
        if (buf[i] !== 0xff) { i++; continue }
        const marker = buf[i + 1]
        if (marker === 0xd9 || marker === 0xda) break
        if (marker >= 0xc0 && marker <= 0xc3) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
        }
        const len = buf.readUInt16BE(i + 2)
        if (len < 2) break
        i += 2 + len
      }
    }
  } catch {
    // Si no se pueden leer, se envían en 0
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* noop */ }
  }
  return { width: 0, height: 0 }
}

/* ---------- Normalización de datos ---------- */

const COVER_CDN = 'https://s2.cdnlxd.xyz'

/** Portada de LectorXD. Las rutas relativas viven en el CDN, no en el origen de la web. */
const coverUrlOf = (v) => {
  const x = (typeof v === 'string' ? v : (v?.url || v?.src || '')).trim()
  if (!x) return null
  if (/^https?:\/\//i.test(x) || x.startsWith('data:')) return x
  if (x.startsWith('//')) return `https:${x}`
  return `${COVER_CDN}/${x.replace(/^\/+/, '')}`
}

function normGroups(body) {
  const u = body?.user || body?.data?.user || body || {}
  const raw = body?.groups || u.groups || body?.scans || u.scans || body?.memberships || u.memberships || []
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const item of raw) {
    const g = item?.group || item?.scan || item
    const slug = g?.slug || g?.groupSlug || (g?.id != null ? String(g.id) : null)
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    const rawLogo = g?.fullLogo || g?.logoFull || g?.logoUrl || g?.logo || g?.logo_url || g?.avatarUrl || g?.avatar || g?.imageUrl || g?.image || g?.icon || null
    const logo = rawLogo ? coverUrlOf(rawLogo) : null
    out.push({ slug: String(slug), name: g?.name || g?.title || String(slug), id: g?.id ?? null, logo })
  }
  return out
}

function normUser(body = {}, prevActiveGroup = null) {
  const u = body?.user || body?.data?.user || body || {}
  const groups = normGroups(body)
  const activeGroup = (prevActiveGroup && groups.some((g) => g.slug === prevActiveGroup))
    ? prevActiveGroup
    : (groups[0]?.slug || u.groupSlug || body?.groupSlug || null)
  const rawAvatar = u.avatarUrl || u.avatar || u.imageUrl || u.image || null
  const avatar = rawAvatar ? coverUrlOf(rawAvatar) : null
  const groupLogo = groups.find((g) => g.slug === activeGroup)?.logo || null
  return {
    id: u.id ?? null,
    name: u.name || u.username || u.displayName || null,
    username: u.username || null,
    email: u.email || null,
    avatar,
    logo: groupLogo || avatar || null,
    groups,
    activeGroup,
  }
}

const workMetaById = new Map()

const pickNumber = (...vals) => {
  for (const v of vals) {
    if (v != null && v !== '' && Number.isFinite(Number(v))) return Number(v)
  }
  return null
}

const normWork = (m) => {
  const lastRaw = m.lastChapter?.number ?? m.lastChapter ?? m.last_chapter?.number ?? m.last_chapter ?? m.latestChapter ?? m.latest_chapter
  const hasTotal = m.totalChapters != null && m.totalChapters !== ''
  const chaptersRaw = hasTotal
    ? (Number(m.totalChapters) || 0)
    : (m.chaptersCount ?? m.chapters_count ?? m.total_chapters ?? (Array.isArray(m.chapters) ? m.chapters.length : null))
  return {
    id: String(m.id ?? m.mangaId ?? m.slug),
    mangaId: m.id ?? m.mangaId ?? null,
    title: m.title || m.name || '',
    slug: m.slug || String(m.id ?? ''),
    type: m.type || null,
    status: m.status || null,
    adult: Boolean(m.adult),
    coverUrl: coverUrlOf(m.coverImage || m.coverUrl || m.cover || m.cover_url || m.image || m.imageUrl || ''),
    lastChapter: pickNumber(lastRaw),
    chapters: hasTotal ? (Number(m.totalChapters) || 0) : pickNumber(chaptersRaw),
    updatedAt: m.updatedAt || m.updated_at || m.createdAt || m.created_at || null,
  }
}

const normChapter = (c) => {
  const volume = c.volume != null ? Number(c.volume) : null
  return {
    id: String(c.id),
    number: Number(c.number ?? c.chapter),
    title: c.title || '',
    state: 'published',
    createdAt: c.createdAt || c.publishedAt || null,
    pages: Array.isArray(c.pages) ? c.pages.length : (c.pageCount ?? c.pagesCount ?? null),
    volume: volume != null ? volume : null,
  }
}

/* ---------- Búsqueda y catálogo ---------- */

/** Consulta el catálogo de búsqueda de LectorXD y devuelve mangas normalizados. */
function searchCatalog(query) {
  return withSession(async (session) => {
    const body = await request({ session, method: 'GET', path: `/api/search?q=${encodeURIComponent(String(query || '').trim())}&all=true` })
    const mangas = Array.isArray(body) ? body : (body?.mangas || body?.data || body?.results || body?.list || [])
    return mangas.map((m) => ({
      id: m.id || m.slug || '',
      slug: m.slug || '',
      title: m.title || m.name || '',
      cover: coverUrlOf(m.coverImage || m.coverUrl || m.cover || m.image || ''),
      status: m.status || null,
      type: m.type || null,
    }))
  })
}

/** Solicita permiso de subida o vincula una obra existente en LectorXD. */
function linkWork({ mangaId }) {
  return withSession(async (session, user) => {
    const groupSlug = user?.activeGroup || session?.groupSlug || ''
    const path = `/api/groups/${groupSlug}/manga/${mangaId}/request-permission`
    const { body, res } = await request({ session, method: 'POST', path, raw: true })
    // Un 2xx no basta: se anota lo que contestó LectorXD para verlo en «Ver registro».
    diagnostics.info(ID, `POST ${path}: HTTP ${res.status}`, JSON.stringify(body)?.slice(0, 600))
    if (body?.error || body?.success === false) {
      throw new PlatformError(String(body.error?.message || body.error || body.message || 'LectorXD no aceptó la solicitud.'), `${ID}.link_rejected`, res.status)
    }
    return body
  })
}

/** Géneros del formulario de LectorXD (copia fija: si la web agrega más, hay que actualizar el JSON). */
const listGenres = () => require('./lectorxd-genres.json')

/** Crea una nueva obra en LectorXD con los datos proporcionados. */
async function createWork(data) {
  return withSession(async (session, user) => {
    const { title, associatedNames, type, demographic, description, status, contentRating, visibility, groupId, tags, cover } = data
    const slug = data.groupId || user?.activeGroup || session?.groupSlug || ''
    const group = user?.groups?.find((g) => g.slug === slug)
    if (group?.id == null) throw new PlatformError('No se encontró el ID de tu grupo. Cierra sesión en LectorXD y vuelve a entrar.', `${ID}.no_group`)
    const API = { ongoing: 'en_emision', safe: 'seguro', draft: 'borrador' }
    const form = multipart([
      { name: 'title', value: String(title || '').trim() },
      ...(associatedNames ? [{ name: 'associatedNames', value: String(associatedNames) }] : []),
      { name: 'type', value: type || 'manga' },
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

/* ---------- API ---------- */

async function fetchMe(session, signal) {
  const body = await request({ session, path: '/api/user/me', signal })
  const u = body?.user || body?.data?.user || body
  if (!u || (u.id == null && !u.username && !u.email && !u.name)) {
    throw new PlatformError('LectorXD no devolvió un usuario autenticado.', `${ID}.session_expired`, 401)
  }
  return normUser(body, store().get(USER)?.activeGroup || null)
}

function groupOf(user) {
  const slug = user?.activeGroup || user?.groups?.[0]?.slug
  if (!slug) throw new PlatformError('Tu cuenta de LectorXD no pertenece a ningún grupo para subir capítulos.', `${ID}.no_group`)
  return slug
}

const CHAPTER_NUM = '\\d+(?:[.,]\\d+)?'
const CHAPTER_LABEL = '(?:cap[ií]tulo|capitulo|cap\\.?|chapter|ch\\.?|ep(?:isodio|isode)?)'

/** «3.1» / «3,1» → 3.1; cualquier otra cosa → null. */
function chapterNumber(value) {
  const raw = String(value ?? '').trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

const cleanHtmlText = (value) => decodeHtml(String(value || ''))
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

/** Número dentro de un texto de capítulo: «Capítulo 3.1», «Cap. 3», «Chapter 12»… */
function chapterNumberFromText(text) {
  const m = new RegExp(`\\b${CHAPTER_LABEL}\\s*[:#-]?\\s*(${CHAPTER_NUM})`, 'i').exec(cleanHtmlText(text))
  return m ? chapterNumber(m[1]) : null
}

/**
 * Número de capítulo dentro de una ruta de LectorXD:
 *   /manga/<slug>/leer/3.1      /leer/3.1      /manga/<slug>/capitulo-3
 *   /manga/<slug>/leer/cap-3.1  /manga/<slug>/3   (y las variantes manhwa/manhua/series…)
 */
function chapterNumberFromPath(url, slug = '') {
  const clean = decodeHtml(String(url || ''))
    .replace(/\\\//g, '/')
    .split(/[?#]/, 1)[0]
    .replace(/\/+$/, '')
  if (!clean) return null
  let segments
  try {
    segments = clean.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
  } catch {
    segments = clean.split('/').filter(Boolean)
  }

  const fromSegment = (segment, loose = false) => {
    const direct = chapterNumber(segment)
    if (direct != null) return direct
    const labelled = chapterNumberFromText(segment)
    if (labelled != null) return labelled
    if (!loose) return null
    // «3.1-titulo» o «titulo-3.1»: solo se usa como último recurso dentro de /leer/.
    const leading = new RegExp(`^(${CHAPTER_NUM})(?:[^\\d]|$)`).exec(segment)
    if (leading) return chapterNumber(leading[1])
    const trailing = new RegExp(`(?:^|[^\\d])(${CHAPTER_NUM})$`).exec(segment)
    return trailing ? chapterNumber(trailing[1]) : null
  }

  // Recomendaciones o «últimos capítulos» de otras series: se ignoran si el slug no es el de la obra.
  const typeIdx = segments.findIndex((s) => /^(?:manga|manhwa|manhua|novela|one[_-]?shot|doujinshi|comic|series)$/i.test(s))
  if (slug && typeIdx >= 0 && segments[typeIdx + 1] && segments[typeIdx + 1] !== String(slug)) return null

  // Lo normal: /manga/<slug>/leer/<número> (también /leer/<número>).
  const leer = segments.lastIndexOf('leer')
  if (leer >= 0) {
    for (let i = segments.length - 1; i > leer; i--) {
      const n = fromSegment(segments[i], true)
      if (n != null) return n
    }
  }

  // /manga/<slug>/capitulo-3, /manga/<slug>/3.1…
  const slugIndex = slug ? segments.findIndex((s) => s === String(slug)) : -1
  if (slugIndex >= 0) {
    for (let i = segments.length - 1; i > slugIndex; i--) {
      const n = fromSegment(segments[i])
      if (n != null) return n
    }
  }

  // Cualquier segmento con la etiqueta «capítulo», aunque el slug no coincida.
  for (let i = segments.length - 1; i >= 0; i--) {
    const n = chapterNumberFromText(segments[i])
    if (n != null) return n
  }

  // /manga/<slug>/3.1 sin conocer el slug: el último segmento tras el tipo.
  if (typeIdx >= 0 && segments.length > typeIdx + 2) {
    for (let i = segments.length - 1; i > typeIdx + 1; i--) {
      const n = fromSegment(segments[i], true)
      if (n != null) return n
    }
  }
  return null
}

/** Ruta de otra serie (/manga/otra/…) que aparece en la ficha como recomendación. */
function otherSeriesPath(url, slug) {
  if (!slug) return false
  const clean = decodeHtml(String(url || '')).split(/[?#]/, 1)[0]
  let segments
  try {
    segments = clean.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
  } catch {
    segments = clean.split('/').filter(Boolean)
  }
  const typeIdx = segments.findIndex((s) => /^(?:manga|manhwa|manhua|novela|one[_-]?shot|doujinshi|comic|series)$/i.test(s))
  return typeIdx >= 0 && Boolean(segments[typeIdx + 1]) && segments[typeIdx + 1] !== String(slug)
}

const hrefFromAttrs = (attrs) => {
  const m = /(?:href|data-href|data-url|data-chapter-url)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs || '')
  return m ? (m[1] ?? m[2] ?? '') : ''
}

/**
 * Capítulos publicados en la ficha pública (/manga/<slug>). LectorXD es Astro: la lista completa
 * viaja en un island ({"chapter":"3.1",...}), y en el HTML también hay enlaces /leer/…, filas con
 * data-chapter y textos «Capítulo 3.1». Se aceptan enteros y decimales.
 * Devuelve [{ id, number, title }] ordenado ascendentemente por number.
 */
function parseChaptersFromHtml(html, slug = '') {
  const source = decodeHtml(String(html || '')).replace(/\\\//g, '/')
  if (!source) return []
  const found = new Map() // number → { title }

  const add = (value, title = '') => {
    const n = typeof value === 'number' ? value : chapterNumber(value)
    if (n == null || !Number.isFinite(n) || n < 0) return
    const cleanTitle = cleanHtmlText(title)
    const prev = found.get(n)
    if (!prev || (!prev.title && cleanTitle)) found.set(n, { title: cleanTitle || prev?.title || '' })
  }

  // 1. Lista completa incrustada por Astro: {"chapter":"12","groupId":null}.
  const jsonRe = new RegExp(`["'](?:chapter|chapterNumber|chapter_number|capitulo|cap[ií]tulo)["']\\s*:\\s*["']?(${CHAPTER_NUM})["']?`, 'gi')
  let m
  while ((m = jsonRe.exec(source))) add(m[1])

  // 2. Enlaces y atributos: href, data-href, data-url, data-chapter-url, onclick…
  const attrRe = /\b(?:href|data-[\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
  while ((m = attrRe.exec(source))) {
    const n = chapterNumberFromPath(m[1] ?? m[2] ?? '', slug)
    if (n != null) add(n)
  }

  // 2b. Rutas /leer/… en cualquier parte (onclick, JSON con URLs, etc.). Se captura la ruta
  //     completa cuando incluye el tipo y el slug para poder descartar otras series.
  const leerRe = /\/(?:manga|manhwa|manhua|novela|one[_-]?shot|doujinshi|comic|series)\/[^"'\s<>/]+\/leer\/[^"'\s<>\\)]+|\/leer\/[^"'\s<>\\)]+/gi
  while ((m = leerRe.exec(source))) {
    const n = chapterNumberFromPath(m[0], slug)
    if (n != null) add(n)
  }

  // 3. Atributos data-* de la fila del capítulo.
  const dataRe = /\bdata-(?:chapter|chapter-number|chapter_num|chapter-num|number|num)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
  while ((m = dataRe.exec(source))) {
    const value = m[1] ?? m[2] ?? ''
    const n = chapterNumber(value) ?? chapterNumberFromText(value) ?? chapterNumberFromPath(value, slug)
    if (n != null) add(n)
  }

  // 4. Texto de las anclas de la lista («Capítulo 3.1», «Cap. 3»).
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  while ((m = anchorRe.exec(source))) {
    if (otherSeriesPath(hrefFromAttrs(m[1]), slug)) continue
    const text = cleanHtmlText(m[2])
    if (!new RegExp(CHAPTER_LABEL, 'i').test(text)) continue
    const n = chapterNumberFromText(text)
    if (n != null) add(n, text)
  }

  // 5. Textos visibles de la lista («Capítulo 12.5», «Cap. 3») aunque la fila no tenga enlace.
  //    Se excluyen las anclas de otras series y se quitan etiquetas/scripts para no leer atributos.
  const textHtml = source.replace(/<a\b([^>]*)>[\s\S]*?<\/a>/gi, (whole, attrs) =>
    otherSeriesPath(hrefFromAttrs(attrs), slug) ? ' ' : whole)
  const text = textHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
  const textRe = new RegExp(`\\b${CHAPTER_LABEL}\\s*[:#-]?\\s*(${CHAPTER_NUM})`, 'gi')
  while ((m = textRe.exec(text))) add(m[1])

  // 6. Next.js App Router RSC: bloques self.__next_f.push([...]) con JSON serializado
  //    que incluye {"number":…,"chapterNumber":…,"slug":…,"title":…} o arrays de capítulos.
  const rscRe = /self\.__next_f\.push\(\s*([\s\S]*?)\s*\);?/gi
  while ((m = rscRe.exec(source))) {
    const payload = m[1]
    // Objetos sueltos: {"number":"3.1","chapterNumber":"3.1","slug":"…","title":"…"}
    for (const obj of payload.matchAll(/\{[^{}]*"(?:number|chapterNumber)"[^{}]*\}/g)) {
      try {
        const parsed = JSON.parse(obj[0])
        const n = chapterNumber(parsed.number ?? parsed.chapterNumber)
        if (n != null) {
          const chSlug = parsed.slug || slug
          add(n, parsed.title || '')
          found.set(n, { title: found.get(n)?.title || parsed.title || '' })
        }
      } catch { /* bloque inválido */ }
    }
    // Arrays de capítulos: [{"number":…},{"number":…}]
    for (const arr of payload.matchAll(/\[(\s*\{[\s\S]*?\}(?:\s*,\s*\{[\s\S]*?\})*)\]/g)) {
      try {
        const parsed = JSON.parse(arr[1])
        if (Array.isArray(parsed)) {
          for (const c of parsed) {
            const n = chapterNumber(c.number ?? c.chapterNumber)
            if (n != null) {
              const chSlug = c.slug || slug
              add(n, c.title || '')
              found.set(n, { title: found.get(n)?.title || c.title || '' })
            }
          }
        }
      } catch { /* bloque inválido */ }
    }
  }

  return [...found.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([number, info]) => ({ id: `${slug || 'ch'}-${number}`, number, title: info.title }))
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
  for (const w of works) workMetaById.set(String(w.id), w)
  if (!works.length) {
    diagnostics.warn(ID, `No se encontraron series en /grupos/${groupSlug}/subir.`)
  }
  return works
}

async function listChapters(session, workId, signal) {
  // Solo consultamos la página pública del manga (/manga/<slug>); nunca invalidamos la sesión si falla.
  const meta = workMetaById.get(String(workId))
  const slug = meta?.slug || (!/^\d+$/.test(String(workId)) ? String(workId) : null)
  if (!slug) return []
  try {
    const html = await fetchHtml(session, `/manga/${encodeURIComponent(slug)}`, signal, { throwOnAuth: false })
    if (!html) return []
    return parseChaptersFromHtml(html, slug)
  } catch (err) {
    if (err.code === 'cancelled') throw err
    return []
  }
}

function extractUrlsAndDims(body, sliceFiles, localDims) {
  const rawUrls = Array.isArray(body?.pageUrls) ? body.pageUrls
    : Array.isArray(body?.urls) ? body.urls
      : Array.isArray(body?.files) ? body.files.map((f) => (typeof f === 'string' ? f : f?.url || f?.src))
        : Array.isArray(body?.pages) ? body.pages.map((p) => (typeof p === 'string' ? p : p?.url || p?.src))
          : []
  const urls = rawUrls.filter((u) => typeof u === 'string' && u)
  if (urls.length !== sliceFiles.length) {
    throw new PlatformError('LectorXD no devolvió las URLs de todas las páginas del lote.', `${ID}.bad_response`)
  }
  const rawDims = Array.isArray(body?.pageDimensions) ? body.pageDimensions : Array.isArray(body?.dimensions) ? body.dimensions : null
  const dims = urls.map((src, i) => {
    const d = rawDims?.[i]
    if (d && Number.isFinite(Number(d.width)) && Number.isFinite(Number(d.height))) {
      return { width: Number(d.width), height: Number(d.height), src: d.src || src }
    }
    const local = localDims[i] || { width: 0, height: 0 }
    return { width: local.width, height: local.height, src }
  })
  return { urls, dims }
}

const cleanServerText = (value) => String(value || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

const isGenericHttpMessage = (msg) => !msg || /respondió con un error \(HTTP \d+\)|Error desconocido|Acción inválida|Invalid action|Bad Request/i.test(msg)

const isDuplicateChapter = (status, msg, code) => status === 409
  || code === 'api.chapter_exists'
  || code === `${ID}.conflict`
  || /ya existe|ya fue publicado|already exists|duplicate|duplicad|cap[ií]tulo.{0,40}(existe|publicad|duplic)|chapter.{0,40}(exists|already|duplicate)/i.test(msg)

function formatStageError(err, stage, chapterNumber) {
  if (err.code === 'cancelled' || err.code === `${ID}.session_expired` || err.code === 'api.rate_limited') return err
  const rawMsg = cleanServerText(err.serverMessage || err.message)
  if (isDuplicateChapter(err.status, rawMsg, err.code)) {
    const detail = isGenericHttpMessage(rawMsg) ? '' : ` Detalle: ${rawMsg}`
    return new PlatformError(
      `[${stage}] El capítulo ${chapterNumber} ya existe en LectorXD.${detail}`,
      'api.chapter_exists',
      err.status || 409,
      { platform: ID },
    )
  }
  // En fase de inicio, HTTP 400 con mensaje explícito, genérico o vacío indica capítulo duplicado.
  if (err.status === 400 && (
    /ya existe|already exists|duplicate|duplicad/i.test(rawMsg)
    || (stage === 'Inicio' && (!rawMsg || isGenericHttpMessage(rawMsg)))
  )) {
    return new PlatformError(
      `[${stage}] El capítulo ${chapterNumber} ya existe en LectorXD (HTTP 400)`,
      'api.chapter_exists',
      400,
      { platform: ID },
    )
  }
  const httpTag = err.status ? ` (HTTP ${err.status})` : ''
  const body = rawMsg || 'LectorXD rechazó la subida.'
  const msg = rawMsg.startsWith(`[${stage}]`) ? rawMsg : `[${stage}]${httpTag} ${body}`
  return new PlatformError(msg, err.code || 'http_error', err.status || 0, { platform: ID })
}

/**
 * Sube un capítulo en 3 pasos:
 *   1. action=init (crea chapterId)
 *   2. action=chunk (lotes de CHUNK_SIZE imágenes con startIndex)
 *   3. action=finish (envía pageUrls, pageDimensions, mangaId y chapter)
 */
async function uploadChapter(session, { user, workId, chapter, files, signal, onProgress = () => {} }) {
  const totalBytes = files.reduce((s, f) => s + f.size, 0)
  if (totalBytes > MAX_CHAPTER_BYTES) {
    throw new PlatformError(`El capítulo pesa ${Math.round(totalBytes / 1048576)} MB y supera el máximo permitido.`, `${ID}.too_large`, 413)
  }
  const groupSlug = groupOf(user)
  const uploadPath = `/api/groups/${encodeURIComponent(groupSlug)}/upload-chapter`
  const reqSession = { ...session, referer: `${base}/grupos/${encodeURIComponent(groupSlug)}/subir` }
  const localDims = files.map((f) => readImageDimensions(f.path))

  // 1. Paso previo: crear / inicializar el capítulo para obtener chapterId
  onProgress({ phase: 'create' })
  let initBody = null
  const initFields = [
    { name: 'action', value: 'init' },
    { name: 'mangaId', value: String(workId) },
    { name: 'chapter', value: String(chapter.number) },
    ...(chapter.title ? [{ name: 'title', value: String(chapter.title).trim() }] : []),
    // LectorXD usa scheduledFor en lugar de publishAt (solo cuando se programa; nunca vacío)
    ...(chapter.publishAt ? [{ name: 'scheduledFor', value: toMexicoCityLocal(chapter.publishAt) }] : []),
    // Volumen/tomo del capítulo (solo si viene definido)
    ...(chapter.volume != null && chapter.volume !== '' ? [{ name: 'volume', value: String(chapter.volume) }] : []),
  ]
  try {
    initBody = await request({ session: reqSession, method: 'POST', path: uploadPath, form: multipart(initFields), signal })
  } catch (err) {
    if (signal?.aborted) throw cancelled('Subida cancelada.')
    const msg = cleanServerText(err.serverMessage || err.message)
    if (err.status === 400 || err.status === 422) {
      // HTTP 400/422 con mensaje genérico / vacío al crear capítulo = capítulo ya existente.
      if (isGenericHttpMessage(msg) || !msg || isDuplicateChapter(err.status, msg, err.code)) {
        throw formatStageError(err, 'Inicio', chapter.number)
      }
      // Fallback por si el backend espera action=create en lugar de action=init
      try {
        const createFields = [{ name: 'action', value: 'create' }, ...initFields.slice(1)]
        initBody = await request({ session: reqSession, method: 'POST', path: uploadPath, form: multipart(createFields), signal })
      } catch (err2) {
        if (signal?.aborted) throw cancelled('Subida cancelada.')
        throw formatStageError(err2, 'Inicio', chapter.number)
      }
    } else {
      throw formatStageError(err, 'Inicio', chapter.number)
    }
  }
  const chapterId = initBody?.chapterId ?? initBody?.chapter?.id ?? initBody?.id ?? initBody?.data?.chapterId ?? initBody?.data?.id
  if (chapterId == null) {
    throw new PlatformError('[Inicio] LectorXD no devolvió el id del capítulo al iniciar la subida.', `${ID}.bad_response`)
  }

  // 2. Subida por lotes (action=chunk)
  let doneBytes = 0
  let fileIdx = 0
  let fileLeft = files[0]?.size ?? 0
  onProgress({ phase: 'upload', doneBytes: 0, totalBytes, done: 0, total: files.length })
  if (files.length) onProgress({ phase: 'file', index: 0, status: 'uploading' })

  const allPageUrls = []
  const allPageDims = []

  for (let startIndex = 0; startIndex < files.length; startIndex += CHUNK_SIZE) {
    const slice = files.slice(startIndex, startIndex + CHUNK_SIZE)
    const sliceDims = localDims.slice(startIndex, startIndex + CHUNK_SIZE)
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
      { name: 'action', value: 'chunk' },
      { name: 'chapterId', value: String(chapterId) },
      { name: 'startIndex', value: String(startIndex) },
      ...slice.map((f) => ({ name: 'pages', path: f.path, size: f.size, filename: f.name, type: f.type })),
    ])

    let chunkBody
    try {
      chunkBody = await request({ session: reqSession, method: 'POST', path: uploadPath, form, onBytes, signal, timeoutMs: 10 * 60e3 })
    } catch (err) {
      if (signal?.aborted) throw cancelled('Subida cancelada.')
      files.forEach((_, i) => i >= fileIdx && onProgress({ phase: 'file', index: i, status: 'error' }))
      throw formatStageError(err, 'Subida de páginas', chapter.number)
    }

    const { urls, dims } = extractUrlsAndDims(chunkBody, slice, sliceDims)
    allPageUrls.push(...urls)
    allPageDims.push(...dims)
  }

  // 3. Finalización (action=finish)
  // LectorXD usa publicationMode='schedule' y scheduledFor solo cuando se programa la publicación
  const finishForm = multipart([
    { name: 'action', value: 'finish' },
    { name: 'chapterId', value: String(chapterId) },
    { name: 'pageUrls', value: JSON.stringify(allPageUrls) },
    { name: 'pageDimensions', value: JSON.stringify(allPageDims) },
    { name: 'mangaId', value: String(workId) },
    { name: 'chapter', value: String(chapter.number) },
    ...(chapter.title ? [{ name: 'title', value: String(chapter.title).trim() }] : []),
    ...(chapter.publishAt ? [
      { name: 'publicationMode', value: 'schedule' },
      { name: 'scheduledFor', value: toMexicoCityLocal(chapter.publishAt) },
    ] : []),
    // Volumen/tomo del capítulo (solo si viene definido)
    ...(chapter.volume != null && chapter.volume !== '' ? [{ name: 'volume', value: String(chapter.volume) }] : []),
  ])

  let finishBody
  try {
    finishBody = await request({ session: reqSession, method: 'POST', path: uploadPath, form: finishForm, signal, timeoutMs: 2 * 60e3 })
  } catch (err) {
    if (signal?.aborted) throw cancelled('Subida cancelada.')
    throw formatStageError(err, 'Finalizar', chapter.number)
  }

  files.forEach((_, i) => onProgress({ phase: 'file', index: i, status: 'done' }))
  onProgress({ phase: 'done' })
  const finalId = finishBody?.chapter?.id ?? finishBody?.chapterId ?? finishBody?.id ?? chapterId
  return { id: String(finalId), number: Number(chapter.number), pages: allPageUrls.length }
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

  const ses = electronSession.fromPartition('persist:lectorxd-auth')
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

        const picked = ['auth_session', 'has_session', 'cf_clearance']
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
        // Si Cloudflare bloqueó (403) porque aún falta cf_clearance, esperamos a que complete
        if (err.code !== `${ID}.session_expired` && err.status !== 401 && err.status !== 403) {
          diagnostics.warn(ID, `Verificación OAuth en espera: ${err.message}`)
        }
      } finally {
        checking = false
        if (recheck && !settled) {
          recheck = false
          scheduleCheck()
        }
      }
    }

    const scheduleCheck = () => {
      if (settled) return
      clearTimeout(timer)
      timer = setTimeout(tryVerify, 250)
    }

    const w = new BrowserWindow({
      width: 540,
      height: 740,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      modal: false,
      title: 'Iniciar sesión en LectorXD',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:lectorxd-auth',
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

    ses.cookies.on('changed', scheduleCheck)
    w.webContents.on('did-finish-load', scheduleCheck)
    w.webContents.on('did-navigate', scheduleCheck)
    w.webContents.on('did-navigate-in-page', scheduleCheck)
    w.on('closed', () => {
      authWin = null
      if (!settled) done(reject, cancelled('Inicio de sesión cancelado.'))
    })

    w.loadURL(`${base}/login`, { userAgent: BROWSER_UA })
  })
}

function status() {
  const session = currentSession()
  return { loggedIn: Boolean(session?.cookie), user: session ? store().get(USER) || null : null, expiresAt: null }
}

function signOut() {
  store().deleteSecret(SECRET)
  store().set(USER, null)
  return true
}

function setGroup(groupSlug) {
  const user = store().get(USER)
  if (!user) throw new PlatformError('Inicia sesión en LectorXD para elegir un grupo.', `${ID}.session_expired`, 401)
  const slug = String(groupSlug || '')
  if (!user.groups?.some((g) => g.slug === slug)) throw new PlatformError('Ese grupo no está en tu cuenta de LectorXD.', `${ID}.invalid`)
  const next = { ...user, activeGroup: slug }
  store().set(USER, next)
  return status()
}

async function withSession(fn) {
  const session = currentSession()
  if (!session?.cookie) throw new PlatformError('Inicia sesión en LectorXD para continuar.', `${ID}.session_expired`, 401)
  try {
    return await fn(session, store().get(USER) || {})
  } catch (err) {
    if (err.code === `${ID}.session_expired`) store().deleteSecret(SECRET)
    throw err
  }
}

module.exports = {
  ID, LABEL, CHUNK_SIZE, MAX_CHAPTER_BYTES,
  setBase: (url) => { base = url || DEFAULT_BASE },
  fetchMe, listWorks, listChapters, uploadChapter, searchCatalog, linkWork, createWork, listGenres,
  status, signIn, signOut, setGroup, withSession,
  _readImageDimensions: readImageDimensions,
  _parseWorksFromHtml: parseWorksFromHtml,
  _parseChaptersFromHtml: parseChaptersFromHtml,
  _setSessionSaver: (fn) => { sessionHolder.save = fn },
}
