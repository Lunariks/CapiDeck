/**
 * Avisos de capítulos en Discord:
 *   - record(): anota cada capítulo subido (por plataforma);
 *   - flush(): al terminar la tanda, junta un aviso por obra y fecha, y lo envía o lo programa;
 *   - tick(): envía los programados a su hora (solo con la app abierta). Los atrasados no se envían
 *     solos: se decide en Ajustes, para no mencionar al rol horas tarde sin saberlo.
 * Un fallo aquí nunca afecta a la subida.
 */
const crypto = require('node:crypto')
const discord = require('./discord')
const diagnostics = require('./diagnostics')
const notifications = require('./notifications')

const KEY = 'announcements'
const COVER_CACHE_KEY = 'workCovers'
const LATE_MS = 10 * 60e3
const TICK_MS = 30e3
const NAMES = { capibara: 'CapibaraTraductor', lectorxd: 'LectorXD', mangation: 'Mangation', mangadex: 'MangaDex', manhwaweb: 'ManhwaWeb', noneone: 'NoneOne' }
const FORMATS = { manga: 'Manga', manhwa: 'Manhwa', manhua: 'Manhua', oneshot: 'Oneshot' }
const STATUSES = { ongoing: 'En emisión', en_emision: 'En emisión', completed: 'Finalizado', finalizado: 'Finalizado', hiatus: 'En pausa' }

// El almacén usa Electron: se carga solo cuando hace falta (y las pruebas pueden sustituirlo).
let deps = null
const store = () => deps?.store || require('./store')
const setDeps = (d) => { deps = d; coverMemory.clear() }

let uploaded = []
const coverMemory = new Map()
const queue = () => store().get(KEY) || []
const save = (list) => store().set(KEY, list)

function normalizeCoverUrl(raw) {
  let s = String(raw || '').trim()
  if (!s) return ''
  if (s.startsWith('//')) s = `https:${s}`
  return /^https:\/\/\S+$/i.test(s) ? s : ''
}

function cacheCover(platform, workId, rawUrl) {
  const url = normalizeCoverUrl(rawUrl)
  if (!platform || workId == null || !url) return ''
  const key = `${platform}:${workId}`
  coverMemory.set(key, url)
  try {
    const saved = store().get(COVER_CACHE_KEY)
    const map = saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...saved } : {}
    if (map[key] !== url) {
      map[key] = url
      store().set(COVER_CACHE_KEY, map)
    }
  } catch { /* sin almacén disponible */ }
  return url
}

function getCachedCover(platform, workId) {
  if (!platform || workId == null) return ''
  const key = `${platform}:${workId}`
  const mem = coverMemory.get(key)
  if (mem) return mem
  try {
    const saved = store().get(COVER_CACHE_KEY)
    const url = normalizeCoverUrl(saved?.[key])
    if (url) {
      coverMemory.set(key, url)
      return url
    }
  } catch { /* sin almacén disponible */ }
  return ''
}

function record(entry) {
  if (entry?.cover) cacheCover(entry.platform, entry.workId, entry.cover)
  if (store().get('discordWebhookUrl')) uploaded.push(entry)
}

/** Un aviso por obra y hora de publicación. */
function group(entries, now = Date.now()) {
  const groups = new Map()
  for (const e of entries) {
    const at = Date.parse(e.publishAt || '')
    const sendAt = at > now ? at : null
    const key = `${e.workTitle}|${sendAt || ''}`
    if (!groups.has(key)) groups.set(key, { workTitle: e.workTitle, sendAt, note: e.note || '', entries: [] })
    groups.get(key).entries.push(e)
  }
  return [...groups.values()]
}

/** Enlace al capítulo (si es uno) o a la obra (si son varios). Sin datos suficientes, solo el nombre. */
function linkFor(platform, work, numbers, ctx, own = []) {
  // MangaDex: la subida devuelve el enlace del capítulo; con varios, el de la obra.
  if (platform === 'mangadex') return (own.length === 1 && own[0].url) || `https://mangadex.org/title/${encodeURIComponent(own[0]?.workId)}`
  const one = numbers.length === 1 ? numbers[0] : null
  const slug = work?.slug && !/^\d+$/.test(work.slug) ? encodeURIComponent(work.slug) : null
  if (platform === 'capibara') {
    const base = work?.joint ? work.url : slug && ctx.scan ? `https://capibaratraductor.com/${ctx.scan}/manga/${slug}` : null
    return base ? `${base}${one != null ? `/chapters/${one}` : ''}` : ''
  }
  // ManhwaWeb: enlace a la ficha de la obra (no hay un enlace de capítulo conocido).
  if (platform === 'manhwaweb' && work?.id) return `https://manhwaweb.com/manhwa/${encodeURIComponent(work.id)}`
  // NoneOne: capítulo → /read/<id>; obra → /series/<slug>; sin datos, la portada del sitio.
  if (platform === 'noneone') {
    const base = String(ctx.baseUrl || 'https://www.noneonescan.xyz').replace(/\/+$/, '')
    const chapterId = one != null || own.length === 1 ? own[0]?.chapterId : null
    if (chapterId && numbers.length === 1) return `${base}/read/${encodeURIComponent(chapterId)}`
    return slug ? `${base}/series/${slug}` : base
  }
  if (platform === 'lectorxd' && slug) {
    return `https://lectorxd.com/manga/${slug}${one != null ? `/leer/${one}${ctx.group ? `?g=${ctx.group}` : ''}` : ''}`
  }
  return ''
}

/** Junta portada, enlaces y datos de la obra. `lookup(platform, workId)` → { work, scan, group }. */
async function compose(item, lookup) {
  const chapters = [...new Map(item.entries.map((e) => [`${e.extra ? 'x' : ''}${Number(e.number)}`,
    { number: Number(e.number), extra: Boolean(e.extra), ...(e.oneshot ? { oneshot: true } : {}) }])).values()]
  const links = []
  const data = { workTitle: item.workTitle, note: item.note, chapters, links, cover: '', format: '', status: '' }
  for (const platform of Object.keys(NAMES)) {
    const own = item.entries.filter((e) => e.platform === platform)
    if (!own.length) continue
    const ctx = await lookup(platform, own[0].workId, item.workTitle).catch(() => ({}))
    const numbers = own.filter((e) => !e.extra && !e.oneshot).map((e) => Number(e.number))
    // Si en esta plataforma no quedaron todos, el enlace dice cuáles.
    const partial = own.length < chapters.length && numbers.length ? ` (Cap. ${discord.joinNumbers(numbers)})` : ''
    links.push({ name: NAMES[platform] + partial, url: linkFor(platform, ctx.work, own.some((e) => e.extra) ? [] : numbers, ctx, own) })
    const resolvedCover = normalizeCoverUrl(ctx.work?.coverUrl || ctx.work?.cover)
      || normalizeCoverUrl(own.find((e) => e.cover)?.cover)
      || getCachedCover(platform, own[0].workId)
    if (resolvedCover) cacheCover(platform, own[0].workId, resolvedCover)
    data.cover ||= resolvedCover
    data.format ||= FORMATS[String(ctx.work?.type || '').toLowerCase()] || ''
    data.status ||= STATUSES[String(ctx.work?.status || '').toLowerCase()] || ''
  }
  return data
}

async function deliver(data) {
  await discord.send(store().get('discordWebhookUrl'), discord.buildMessage(data, store().get('discordStyle')))
}

/** Al terminar la subida: envía o programa lo anotado. */
async function flush(lookup) {
  const entries = uploaded
  uploaded = []
  const result = { sent: 0, scheduled: 0, failed: 0 }
  for (const item of group(entries)) {
    const pending = { id: crypto.randomUUID(), sendAt: item.sendAt || Date.now(), data: null }
    try {
      pending.data = await compose(item, lookup)
      if (item.sendAt) {
        save([...queue(), pending])
        result.scheduled++
      } else {
        await deliver(pending.data)
        result.sent++
      }
    } catch (err) {
      diagnostics.warn('webhook', `No se pudo avisar de «${item.workTitle}»: ${err.message}`)
      if (pending.data) save([...queue(), { ...pending, error: err.message }])
      result.failed++
    }
  }
  return result
}

const isLate = (a, now = Date.now()) => Boolean(a.error) || now - a.sendAt > LATE_MS

const list = () => queue().map((a) => ({
  id: a.id, sendAt: a.sendAt, workTitle: a.data.workTitle, chapters: a.data.chapters.every((c) => c.oneshot) ? 'Oneshot' : discord.joinNumbers(a.data.chapters.map((c) => c.number)),
  late: isLate(a), error: a.error || '',
})).sort((a, b) => a.sendAt - b.sendAt)

const cancel = (id) => {
  notifications.clearLateTracking(id)
  save(queue().filter((a) => a.id !== id))
}

/** Se quita de la lista antes de enviar (no se manda dos veces); si falla, vuelve con el error. */
async function sendNow(id) {
  const item = queue().find((a) => a.id === id)
  if (!item) return
  cancel(id)
  try {
    await deliver(item.data)
  } catch (err) {
    save([...queue(), { ...item, error: err.message }])
    throw err
  }
}

async function tick(now = Date.now()) {
  const current = queue()
  const lateItems = []
  for (const a of current) {
    if (isLate(a, now)) {
      lateItems.push(a)
      continue
    }
    if (a.sendAt > now) continue
    const chSummary = a.data?.chapters?.every((c) => c.oneshot)
      ? 'Oneshot'
      : discord.joinNumbers((a.data?.chapters || []).map((c) => c.number))
    try {
      await sendNow(a.id)
      notifications.notifyScheduledAnnouncement({ workTitle: a.data?.workTitle || '', chapters: chSummary })
    } catch (err) {
      diagnostics.warn('webhook', `No se pudo enviar el aviso programado: ${err.message}`)
      notifications.notifyScheduledAnnouncement({ workTitle: a.data?.workTitle || '', chapters: chSummary, error: err.message })
    }
  }
  if (lateItems.length) notifications.notifyLateAnnouncements(lateItems)
}

function start() {
  setInterval(() => tick(), TICK_MS).unref?.()
  tick()
}

module.exports = { record, flush, list, cancel, sendNow, tick, start, group, compose, setDeps }
