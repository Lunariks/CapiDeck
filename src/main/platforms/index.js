/**
 * Plataformas a las que se puede subir: Capibara (API key por scan) y Mangation (sesión con usuario
 * y contraseña). Aquí está lo que cada una permite (la interfaz oculta lo demás) y la
 * subida a varias a la vez:
 *   - las páginas se leen una vez; la conversión a WebP (solo Mangation) se hace una vez;
 *   - Capibara empieza a subir mientras se convierten las páginas de las otras;
 *   - cada plataforma lleva su propio ritmo y sus reintentos; si una falla, las demás siguen, y al
 *     reintentar solo se vuelve a subir a la que falló;
 *   - antes de subir a una plataforma secundaria se mira (con caché corta) si el capítulo ya estaba.
 */
const api = require('../api')
const joints = require('../joints')
const capibaraUpload = require('../upload')
const mangation = require('./mangation')
const lectorxd = require('./lectorxd')
const mangadex = require('./mangadex')
const manhwaweb = require('./manhwaweb')
const noneone = require('./noneone')
const fs = require('node:fs')
const { imageSize, TYPES } = require('../utils/mangadex-validator')
// El convertidor usa Electron: se carga solo cuando hace falta (y las pruebas no lo necesitan).
const webp = () => require('../webp')
const { describeFile } = require('../files')
const { cancelled } = require('../util')
const credits = require('../credits')
const { packPages } = require('../utils/noneone-pack')
const diagnostics = require('../diagnostics')
const announce = require('../announce')

const IDS = ['capibara', 'mangation', 'lectorxd', 'mangadex', 'manhwaweb', 'noneone']
const LABELS = { capibara: 'Capibara', mangation: 'Mangation', lectorxd: 'LectorXD', mangadex: 'MangaDex', manhwaweb: 'ManhwaWeb', noneone: 'NoneOne' }
const remote = { mangation, lectorxd, mangadex, manhwaweb, noneone }
const EXISTING_TTL = 2 * 60e3

const isId = (p) => IDS.includes(p)
const isRemote = (p) => Boolean(remote[p])
const assertId = (p) => { if (!isId(p)) throw new Error('Plataforma no válida.'); return p }

/** Lo que la interfaz necesita saber de cada plataforma. */
function info() {
  return {
    capibara: {
      types: [], statuses: [], demographies: [],
      maxGenres: 0, maxTitle: 0, maxDescription: 0,
      maxCoverBytes: 0, maxChapterBytes: 0,
    },
    mangation: {
      types: mangation.TYPES, statuses: mangation.STATUSES, demographies: mangation.DEMOGRAPHIES,
      maxGenres: mangation.MAX_GENRES, maxTitle: mangation.MAX_TITLE, maxDescription: mangation.MAX_DESCRIPTION,
      maxCoverBytes: mangation.MAX_COVER_BYTES, maxChapterBytes: mangation.MAX_CHAPTER_BYTES,
    },
    lectorxd: {},
    mangadex: {
      maxChapterBytes: 300 * 1024 * 1024,
    },
    manhwaweb: {
      types: manhwaweb.TYPES, statuses: manhwaweb.STATUSES, demographies: manhwaweb.DEMOGRAPHIES,
      maxGenres: 30, maxTitle: 200, maxDescription: 5000,
      maxCoverBytes: manhwaweb.MAX_COVER_BYTES, maxChapterBytes: manhwaweb.MAX_CHAPTER_BYTES,
      maxPageBytes: manhwaweb.MAX_PAGE_BYTES,
    },
    noneone: {
      types: [], statuses: [], demographies: [],
      maxGenres: 0, maxTitle: 0, maxDescription: 0,
      maxCoverBytes: 0, maxChapterBytes: 0,
    },
  }
}

const sessions = () => ({ mangation: mangation.status(), lectorxd: lectorxd.status(), mangadex: mangadex.status(), manhwaweb: manhwaweb.status(), noneone: noneone.status() })

/* ---------- Lecturas ---------- */

/** Capibara: las obras del scan y, después, los joints donde es miembro (si fallan, solo las obras). */
async function capibaraWorks(key) {
  const [own, shared] = await Promise.all([
    api.requestAll(key, '/works?limit=50'),
    joints.list(key).catch((err) => { diagnostics.warn('joints', `No se pudieron leer los joints: ${err.message}`); return [] }),
  ])
  return [...own, ...shared]
}

async function works(platform, key) {
  if (assertId(platform) === 'capibara') return capibaraWorks(key())
  return remote[platform].withSession((s, user) => remote[platform].listWorks(s, user))
}

async function chapters(platform, workId, key) {
  if (assertId(platform) === 'capibara') {
    if (joints.isJointId(workId)) return joints.chapters(key(), workId)
    return api.requestAll(key(), `/works/${Number(workId)}/chapters?limit=100&order=desc`)
  }
  const list = await remote[platform].withSession((s) => remote[platform].listChapters(s, String(workId)))
  rememberExisting(platform, workId, list)
  return list
}

/* ---------- ¿Ya existe el capítulo? (plataformas secundarias) ---------- */

const existing = new Map() // `${platform}|${workId}` -> { at, numbers: Set }

function rememberExisting(platform, workId, list) {
  existing.set(`${platform}|${workId}`, { at: Date.now(), numbers: new Set(list.map((c) => Number(c.number))) })
}

async function alreadyThere(platform, workId, number, signal) {
  const k = `${platform}|${workId}`
  let e = existing.get(k)
  if (!e || Date.now() - e.at > EXISTING_TTL) {
    const list = await remote[platform].withSession((s) => remote[platform].listChapters(s, String(workId), signal))
    rememberExisting(platform, workId, list)
    e = existing.get(k)
  }
  return e.numbers.has(Number(number))
}

const markUploaded = (platform, workId, number) => existing.get(`${platform}|${workId}`)?.numbers.add(Number(number))

/* ---------- Subida ---------- */

/** Lo que entiende cada plataforma del capítulo (lo que no tiene, se omite). */
function chapterFor(platform, chapter) {
  if (platform === 'capibara') return chapter
  return {
    number: Number(chapter.number),
    title: chapter.title || null,
    volume: chapter.volume != null ? chapter.volume : null,
    ...(chapter.publishAt ? { publishAt: chapter.publishAt } : {}),
  }
}

/**
 * Agrega el avance de varias plataformas en eventos con la misma forma que los de una sola, más
 * { phase: 'platform', platform, status, percent } para la línea de cada una.
 */
function progressMixer(targets, count, totalBytes, emit) {
  const multi = targets.length > 1
  const pct = Object.fromEntries(targets.map((t) => [t.platform, 0]))
  const files = Object.fromEntries(targets.map((t) => [t.platform, new Array(count).fill('pending')]))
  const shown = new Array(count).fill(null)
  const stage = {} // plataforma → converting | uploading | done | skipped | error
  let last = 0

  const overall = (force) => {
    const now = Date.now()
    if (!force && now - last < 120) return
    last = now
    const values = Object.values(pct)
    const p = values.reduce((a, b) => a + b, 0) / values.length
    const done = shown.filter((s) => s === 'done').length
    emit({ phase: 'upload', doneBytes: Math.round(p * totalBytes), totalBytes, done, total: count })
  }
  const combine = (i) => {
    const all = targets.map((t) => files[t.platform][i])
    const s = all.includes('error') ? 'error' : all.every((x) => x === 'done') ? 'done' : all.some((x) => x === 'uploading' || x === 'sent') ? 'uploading' : null
    if (s && s !== shown[i]) { shown[i] = s; emit({ phase: 'file', index: i, status: s }) }
  }

  return {
    /** onProgress para una plataforma; convertShare: parte de su barra que corresponde a convertir. */
    for(platform, { convertShare = 0 } = {}) {
      if (!multi) return emit // con una sola plataforma, los eventos pasan tal cual
      return (p) => {
        if (p.phase === 'upload' && p.totalBytes) {
          pct[platform] = convertShare + (1 - convertShare) * Math.min(1, p.doneBytes / p.totalBytes)
          if (multi) emit({ phase: 'platform', platform, status: 'uploading', percent: pct[platform] })
          overall()
        } else if (p.phase === 'file') {
          files[platform][p.index] = p.status === 'sent' ? 'uploading' : p.status
          combine(p.index)
        } else if (p.phase === 'done') {
          pct[platform] = 1
          overall(true)
        } else if (!multi || ['create', 'sign', 'verify', 'prepare'].includes(p.phase)) {
          emit({ ...p, platform })
        }
      }
    },
    converted(platform, done) {
      if (!multi) return emit({ phase: 'convert', done, total: count })
      if (stage[platform] !== 'converting') return // ya terminó, se omitió o aún no le toca
      pct[platform] = Math.max(pct[platform], convertShareOf(platform) * (done / count))
      emit({ phase: 'platform', platform, status: 'converting', percent: pct[platform] })
      overall()
    },
    status(platform, status, extra = {}) {
      if (!multi) return
      stage[platform] = status
      if (status === 'done' || status === 'skipped') {
        pct[platform] = 1
        files[platform].fill('done')
        for (let i = 0; i < count; i++) combine(i)
      }
      emit({ phase: 'platform', platform, status, percent: pct[platform], ...extra })
      overall(true)
    },
  }
}
const CONVERT_SHARE = 0.3
const convertShareOf = (p) => (p === 'capibara' ? 0 : CONVERT_SHARE)

/**
 * Sube un capítulo a una o varias plataformas.
 * payload: { chapter, files: [{path, single}], targets: [{ platform, workId }] }
 * Con una sola plataforma devuelve su resultado (o lanza su error, igual que antes). Con varias,
 * devuelve { ...resultado de la primera, results: { [plataforma]: { ok, data | error } } } o lanza
 * el error de la primera que falló con `results` (para reintentar solo esas).
 */
async function upload(payload, { key, signal, onProgress = () => {} }) {
  const targets = (Array.isArray(payload.targets) ? payload.targets : []).filter((t) => isId(t?.platform) && t.workId != null)
  if (!targets.length) throw new Error('Elige la obra a la que se sube el capítulo.')
  if (new Set(targets.map((t) => t.platform)).size !== targets.length) throw new Error('Cada plataforma solo puede ir una vez.')
  let entries = (payload.files || []).map((f) => (typeof f === 'string' ? { path: f, single: false } : { path: String(f.path), single: Boolean(f.single) }))
  // Hojas de créditos (inicio y finales): se aplican respetando el orden y la posición antes de convertir a WebP.
  const chapter = payload.chapter || {}
  const label = `${chapter.extra ? 'Extra' : 'Cap'} ${chapter.number}`
  const isMdExternalOnly = targets.length === 1
    && targets[0].platform === 'mangadex'
    && entries.length === 0
    && Boolean(String((chapter.mangadex || chapter)?.externalUrl ?? '').trim())
  const customSheets = Array.isArray(payload.creditSheets)
    ? payload.creditSheets.filter((s) => s && credits.isSafeCreditPath(s.path))
    : null
  if (isMdExternalOnly) {
    diagnostics.info('mangadex', `${label}: capítulo con enlace externo sin páginas locales; se omiten hojas de créditos.`)
  } else if (payload.credits) {
    const resolvedSheets = customSheets && customSheets.length ? customSheets : credits.list()
    entries = credits.applyCredits(entries, resolvedSheets)
    diagnostics.info('credits', resolvedSheets.length ? `${label}: +${resolvedSheets.length} hoja(s) de créditos aplicada(s).` : `${label}: créditos activado pero no hay hojas válidas.`)
  } else {
    diagnostics.info('credits', `${label}: hojas de créditos desactivadas para esta subida (interruptor: ${JSON.stringify(payload.creditsUi ?? null)}).`)
  }

  onProgress({ phase: 'prepare' })
  const pages = isMdExternalOnly ? [] : await capibaraUpload.readFiles(entries.map((e) => e.path))
  const mixer = progressMixer(targets, entries.length, pages.reduce((n, f) => n + f.size, 0), onProgress)
  let conversion = null
  const converted = () => {
    // Si todas ya están en el formato elegido no hace falta abrir el convertidor.
    if (!conversion && pages.every((f) => f.type === `image/${webp().outputFormat()}`)) {
      conversion = Promise.resolve(pages.map((f) => {
        const original = { path: f.path, name: f.name, type: f.type, size: f.size }
        return { ...original, converted: false, original, smaller: true }
      }))
    }
    if (!conversion) {
      let done = 0
      conversion = webp().convertAll(pages, {
        signal,
        onFile: () => { done++; for (const t of targets) if (t.platform !== 'capibara') mixer.converted(t.platform, done) },
      })
    }
    return conversion
  }

  // Se anota lo subido; el aviso sale al terminar la tanda (announce.flush).
  const targetOf = Object.fromEntries(targets.map((t) => [t.platform, t.workId]))
  const notify = (platform, extra = {}) => {
    if (!payload.announce) return
    try {
      announce.record({
        platform,
        workId: targetOf[platform],
        workTitle: payload.workTitle,
        cover: payload.workCover || '',
        note: payload.note,
        number: chapter.number,
        extra: Boolean(chapter.extra),
        publishAt: chapter.publishAt || null,
        ...extra,
      })
    } catch (err) {
      diagnostics.warn('webhook', `No se pudo anotar el aviso: ${err.message}`)
    }
  }

  /** MangaDex no admite WebP: lo que no sea JPEG, PNG o GIF se pasa a PNG. */
  const mangadexPages = async () => {
    const out = []
    for (const [i, f] of pages.entries()) {
      if (signal?.aborted) throw cancelled()
      const page = TYPES.includes(f.type) ? f : await webp().toWebp(f, { format: 'png' }, signal)
      out.push({ ...page, ...imageSize(await fs.promises.readFile(page.path)) })
      onProgress({ phase: 'convert', done: i + 1, total: pages.length })
    }
    return out
  }

  const run = async (t) => {
    const { platform } = t
    const report = mixer.for(platform, { convertShare: convertShareOf(platform) })
    if (platform === 'capibara') {
      mixer.status(platform, 'uploading')
      // Capibara usa ids numéricos; un joint llega como «joint:<id>».
      const workId = joints.isJointId(t.workId) ? t.workId : Number(t.workId)
      const data = await capibaraUpload.uploadChapter(key(), { workId, chapter, files: entries }, { signal, onProgress: report })
      notify(platform)
      return data
    }
    if (platform === 'mangadex') {
      // Va sola: tiene su propio formulario (grupos, idioma y condiciones).
      if (targets.length > 1) throw new Error('MangaDex se sube por separado.')
      const rawMd = chapter.mangadex || chapter
      const mdChapter = {
        oneshot: Boolean(rawMd.oneshot),
        volume: rawMd.volume != null && String(rawMd.volume).trim() !== '' ? String(rawMd.volume).trim() : (rawMd.volumeNumber != null ? String(rawMd.volumeNumber) : ''),
        chapter: rawMd.chapter != null ? String(rawMd.chapter).trim() : (rawMd.number != null && !rawMd.oneshot ? String(rawMd.number).trim() : ''),
        title: rawMd.title != null ? String(rawMd.title).trim() : '',
        translatedLanguage: String(rawMd.translatedLanguage || '').trim(),
        groups: Array.isArray(rawMd.groups) ? rawMd.groups : [],
        externalUrl: rawMd.externalUrl != null ? String(rawMd.externalUrl).trim() : '',
        publishAt: rawMd.publishAt || null,
        accepted: Boolean(rawMd.accepted),
      }
      const data = await mangadex.withSession(async (session) => mangadex.uploadChapter(session, {
        workId: String(t.workId),
        chapter: mdChapter,
        files: await mangadexPages(),
        signal,
        onProgress: report,
      }))
      diagnostics.info(platform, `Capítulo → obra ${t.workId}: subido (id ${data.id}).`)
      notify(platform, { number: data.number, oneshot: data.number == null, url: data.url, publishAt: mdChapter.publishAt || (data.publishAt ? `${data.publishAt}Z` : null) })
      return data
    }
    if (chapter.extra) {
      mixer.status(platform, 'skipped', { reason: 'no tiene extras' })
      return { skipped: true, reason: `${LABELS[platform]} no tiene extras.` }
    }
    const mod = remote[platform]
    return mod.withSession(async (session, user) => {
      if (targets.length > 1 && await alreadyThere(platform, t.workId, chapter.number, signal).catch(() => false)) {
        diagnostics.info(platform, `${label} ya estaba en la obra ${t.workId}: se omite.`)
        mixer.status(platform, 'skipped', { reason: 'ya estaba' })
        return { skipped: true, reason: 'Ya estaba subido.', number: Number(chapter.number) }
      }
      mixer.status(platform, 'converting')
      let files
      if (platform === 'noneone') {
        // NoneOne (Vercel) limita cada petición: WebP calidad 0.8, ancho ≤ 1800 px, y cada página bajo el límite.
        let done = 0
        files = await packPages(pages, {
          convertAll: (...a) => webp().convertAll(...a),
          toWebp: (...a) => webp().toWebp(...a),
          signal,
          onFile: () => mixer.converted(platform, ++done),
          log: (m) => diagnostics.info(platform, m),
        })
      } else {
        const webps = await converted()
        // Mangation / ManhwaWeb reciben lo que pese menos: el WebP o el original.
        files = webps.map((w) => (!w.smaller ? { ...w.original, converted: false } : w))
        if (platform === 'manhwaweb') {
          files = await manhwaweb.ensurePagesUnderLimit(files, {
            toWebp: (...a) => webp().toWebp(...a),
            signal,
            limit: manhwaweb.MAX_PAGE_BYTES,
            log: (m) => diagnostics.info(platform, `${label}: ${m}`),
          })
        }
      }
      mixer.status(platform, 'uploading')
      const data = await mod.uploadChapter(session, { user, workId: String(t.workId), chapter: chapterFor(platform, chapter), files, signal, onProgress: report })
      markUploaded(platform, t.workId, chapter.number)
      diagnostics.info(platform, `${label} → obra ${t.workId}: subido (id ${data.id}).`)
      notify(platform, platform === 'noneone' ? { chapterId: data.id } : {})
      return data
    })
  }

  const settled = await Promise.allSettled(targets.map((t) => run(t).then((data) => {
    mixer.status(t.platform, data?.skipped ? 'skipped' : 'done')
    return data
  }, (err) => {
    if (err.code !== 'cancelled') mixer.status(t.platform, 'error', { message: err.message })
    throw err
  })))

  if (targets.length === 1) {
    if (settled[0].status === 'rejected') throw settled[0].reason
    onProgress({ phase: 'done' })
    return settled[0].value
  }

  const results = {}
  settled.forEach((s, i) => {
    const p = targets[i].platform
    results[p] = s.status === 'fulfilled' ? { ok: true, data: s.value } : { ok: false, error: errorInfo(s.reason) }
  })
  const failures = settled.map((s, i) => (s.status === 'rejected' ? { err: s.reason, platform: targets[i].platform } : null)).filter(Boolean)
  if (failures.length) {
    // Si alguna se canceló, se reporta como cancelación; si no, el error que más importa (un límite
    // con espera primero, para que la tanda se pause y siga).
    const pick = failures.find((f) => f.err.code === 'cancelled') || failures.find((f) => f.err.code === 'api.rate_limited') || failures[0]
    const err = pick.err
    if (failures.length < targets.length && err.code !== 'cancelled') err.message = `${LABELS[pick.platform]}: ${err.message}`
    err.platform = pick.platform
    err.results = results
    throw err
  }
  onProgress({ phase: 'done' })
  const first = results[targets[0].platform].data
  return { ...first, results }
}

const errorInfo = (err) => ({ message: err.message, code: err.code || null, status: err.status || null, retryAfter: err.retryAfter ?? null, traceId: err.traceId || null, rollback: err.rollback || null })

/* ---------- Cuenta, obras y capítulos de Mangation ---------- */

const remoteOf = (platform) => {
  if (!remote[platform]) throw new Error('Esa plataforma no usa inicio de sesión.')
  return remote[platform]
}

const signIn = (platform, creds) => remoteOf(platform).signIn(creds)
const signOut = (platform) => remoteOf(platform).signOut()
const setGroup = (platform, groupSlug) => {
  const mod = remoteOf(platform)
  if (!mod.setGroup) throw new Error('Esa plataforma no usa grupos.')
  return mod.setGroup(groupSlug)
}

async function createWork(platform, fields, images) {
  if (platform === 'mangadex') {
    throw new Error('MangaDex no permite crear obras desde CapiDeck. Selecciona una obra existente por título, URL o UUID.')
  }
  const mod = remoteOf(platform)
  const prepared = {}
  for (const kind of ['cover']) {
    const img = images?.[kind]
    if (!img?.path) continue
    const f = await describeFile(img.path)
    if (!f) throw new Error('La imagen de la obra no es válida.')
    // Mangation: la imagen tal cual (≤ 5 MB).
    prepared[kind] = { path: f.path, name: f.name, type: f.type, size: f.size }
  }
  return mod.withSession((s, user) => mod.createWork(s, user, fields, prepared))
}

async function deleteChapter(platform, workId, chapterId) {
  const mod = remoteOf(platform)
  if (typeof mod.deleteChapter !== 'function') {
    throw new Error(`${LABELS[platform] || platform} no permite borrar capítulos desde CapiDeck.`)
  }
  const ok = await mod.withSession((s) => mod.deleteChapter(s, String(workId), chapterId))
  existing.delete(`${platform}|${workId}`)
  return ok
}

const genres = (platform) => (['lectorxd', 'manhwaweb', 'noneone'].includes(platform) ? remoteOf(platform).listGenres() : mangation.listGenres())

module.exports = {
  IDS, LABELS, isId, isRemote, info, sessions, works, chapters, upload, signIn, signOut, setGroup, createWork, deleteChapter, genres,
  _progressMixer: progressMixer,
}
