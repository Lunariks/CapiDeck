/**
 * Trabajos largos: subir un capítulo, descargar capítulos del scan e importar de otra web.
 * Cada uno corre de a uno (tasks) y manda su avance a la interfaz. «Importar de web» vive en su
 * propia ventana: al terminar, entrega los capítulos a la principal («Varios capítulos»).
 */
const path = require('node:path')
const { app, dialog, shell } = require('electron')
const store = require('../store')
const announce = require('../announce')
const mangadex = require('../platforms/mangadex')
const manhwaweb = require('../platforms/manhwaweb')
const importer = require('../importer')
const mainWindow = require('../window')
const { keepOnly } = require('../upload')
const platforms = require('../platforms')
const { downloadChapters } = require('../download')
const { handle, requireKey, tasks } = require('./core')

const FORMATS = ['original', 'jpg', 'png']
const PACKS = ['folder', 'cbz', 'zip']
// Solo se abren en el explorador carpetas creadas por una descarga.
const openableDirs = new Set()

const defaultDownloadDir = () => store.get('downloadDir') || path.join(app.getPath('downloads'), 'CapiDeck')

function registerUpload() {
  // payload: { platform, workId, chapter, files, also: [{ platform, workId }] } (also: subir a la vez a otras plataformas).
  handle('chapter:upload', async (payload = {}) => {
    const main = { platform: platforms.isId(payload.platform) ? payload.platform : 'capibara', workId: payload.workId }
    const also = (Array.isArray(payload.also) ? payload.also : []).filter((t) => platforms.isId(t?.platform) && t.platform !== main.platform && t.workId != null)
    return tasks.upload.run((signal) => platforms.upload(
      {
        chapter: payload.chapter,
        files: payload.files,
        targets: [main, ...also],
        workTitle: String(payload.workTitle || ''),
        workCover: String(payload.workCover || ''),
        announce: Boolean(payload.announce),
        note: String(payload.note || ''),
        credits: Boolean(payload.credits),
        creditSheets: Array.isArray(payload.creditSheets) ? payload.creditSheets : null,
        creditsUi: payload.creditsUi,
      },
      { key: requireKey, signal, onProgress: (p) => mainWindow.send('upload:progress', p) }))
  })
  // Canal dedicado para subir capítulos a MangaDex (sin creación de obra, con rollback).
  handle('mangadex:uploadChapter', async (payload = {}) => {
    const workId = payload.workId ?? payload.mangaId
    return tasks.upload.run((signal) => platforms.upload(
      {
        chapter: payload.chapter,
        files: payload.files,
        targets: [{ platform: 'mangadex', workId }],
        workTitle: String(payload.workTitle || ''),
        workCover: String(payload.workCover || ''),
        announce: Boolean(payload.announce),
        note: String(payload.note || ''),
        credits: Boolean(payload.credits),
        creditSheets: Array.isArray(payload.creditSheets) ? payload.creditSheets : null,
        creditsUi: payload.creditsUi,
      },
      { key: requireKey, signal, onProgress: (p) => mainWindow.send('upload:progress', p) }))
  })
  // Al terminar una tanda se envían (o programan) los avisos de Discord.
  handle('discord:flush', () => announce.flush(async (platform, workId, title) => {
    // La obra de MangaDex puede no estar entre las seguidas: se pide por su id.
    if (platform === 'mangadex') return { work: await mangadex.mangaCard(workId) }
    let work = (await platforms.works(platform, requireKey)).find((w) => String(w.id) === String(workId))
    // ManhwaWeb solo lista una parte de las obras: si falta la obra o su portada, se busca por ID y luego por título.
    if (platform === 'manhwaweb' && (!work || !(work.coverUrl || work.cover))) {
      for (const q of [String(workId || ''), String(title || '')].filter(Boolean)) {
        const found = (await manhwaweb.searchCatalog(q).catch(() => [])).find((w) => String(w.id) === String(workId))
        if (found) {
          work = work ? { ...found, ...work, cover: work.cover || found.cover, coverUrl: work.coverUrl || found.coverUrl } : found
          if (work.coverUrl || work.cover) break
        }
      }
    }
    if (platform === 'capibara') return { work, scan: store.getProfile(store.get('activeScanId'))?.slug }
    if (platform === 'noneone') return { work, baseUrl: platforms.sessions().noneone?.user?.baseUrl }
    const user = platform === 'lectorxd' ? platforms.sessions().lectorxd?.user : null
    return { work, group: user?.groups?.find((g) => g.slug === user.activeGroup)?.id }
  }))
  handle('discord:pending', () => announce.list())
  handle('discord:cancel', (id) => announce.cancel(String(id)))
  handle('discord:sendNow', (id) => announce.sendNow(String(id)))
  handle('chapter:cancel', async () => tasks.upload.cancel())
  // Al terminar una tanda: se olvidan las claves subidas salvo las de estos archivos (capítulos por reintentar).
  handle('upload:keepOnly', async (paths) => keepOnly(Array.isArray(paths) ? paths : []))
}

function registerDownload() {
  handle('download:folder', async () => defaultDownloadDir())

  handle('download:pickFolder', async () => {
    const res = await dialog.showOpenDialog(mainWindow.getWindow(), {
      title: 'Carpeta donde guardar los capítulos',
      defaultPath: defaultDownloadDir(),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (res.canceled) return null
    store.set('downloadDir', res.filePaths[0])
    return res.filePaths[0]
  })

  handle('download:start', async ({ work, chapters, dest, format, pack } = {}) => {
    if (!work?.id || !Array.isArray(chapters) || !chapters.length) throw new Error('Elige los capítulos a descargar.')
    const key = requireKey()
    const list = chapters.map((c) => ({
      id: Number(c.id), number: c.number, volumeNumber: c.volumeNumber ?? null, title: c.title || '',
      pages: Number.isInteger(c.pages) ? c.pages : null,
      extra: c.extra === true, extraNumber: c.extra === true && Number.isFinite(Number(c.extraNumber)) ? Number(c.extraNumber) : null,
    })).filter((c) => Number.isInteger(c.id))
    return tasks.download.run(async (signal) => {
      const summary = await downloadChapters({
        key,
        work: { id: Number(work.id), title: String(work.title || '') },
        chapters: list,
        dest: typeof dest === 'string' && path.isAbsolute(dest) ? dest : defaultDownloadDir(),
        format: FORMATS.includes(format) ? format : 'jpg',
        pack: PACKS.includes(pack) ? pack : 'folder',
        signal,
        onProgress: (p) => {
          if (p.dir) openableDirs.add(p.dir)
          mainWindow.send('download:progress', p)
        },
      })
      openableDirs.add(summary.workDir)
      return summary
    })
  })

  handle('download:cancel', async () => tasks.download.cancel())

  handle('download:open', async (dir) => {
    if (!openableDirs.has(dir)) throw new Error('Carpeta no disponible.')
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
    return true
  })
}

function registerImport() {
  // Si se cierra la ventana a mitad de una importación, la importación se cancela.
  handle('import:openWindow', async () => { mainWindow.openImportWindow({ onClosed: () => tasks.import.cancel() }); return true })
  handle('import:closeWindow', async () => { mainWindow.closeImportWindow(); return true })
  /** Capítulos ya bajados: la ventana principal los agrega a «Varios capítulos» para revisarlos. */
  handle('import:handoff', async (payload) => {
    const dirs = Array.isArray(payload?.dirs) ? payload.dirs.map(String) : []
    if (!dirs.length) throw new Error('No hay capítulos que pasar a «Varios capítulos».')
    mainWindow.send('import:handoff', {
      dirs,
      // Capibara usa ids numéricos; Mangation, texto.
      workId: typeof payload.workId === 'number' ? payload.workId : String(payload.workId ?? ''),
      interval: Math.max(0, Math.floor(Number(payload.interval) || 0)),
      unit: ['minutes', 'hours', 'days'].includes(payload.unit) ? payload.unit : 'minutes',
    })
    mainWindow.focus()
    return true
  })

  handle('import:identify', async (url) => importer.identify(url))
  handle('import:open', async (url, websiteId) => importer.open(url, websiteId))

  handle('import:download', async ({ key, workTitle, chapters } = {}) => {
    if (!key || !Array.isArray(chapters) || !chapters.length) throw new Error('Elige los capítulos a importar.')
    if (tasks.upload.busy) throw new Error('Hay una subida en curso: espera a que termine para importar más capítulos.')
    return tasks.import.run((signal) => importer.download({
      key: String(key),
      workTitle: String(workTitle || ''),
      chapters: chapters.map((c) => ({
        index: Number(c.index), number: c.number, volumeNumber: c.volumeNumber ?? null, title: String(c.title || '').slice(0, 256),
      })).filter((c) => Number.isInteger(c.index) && c.number != null),
      signal,
      onProgress: (p) => mainWindow.sendAll('import:progress', p),
    }))
  })

  handle('import:cancel', async () => tasks.import.cancel())
  handle('import:release', async (key) => importer.release(String(key)))
}

function register() {
  registerUpload()
  registerDownload()
  registerImport()
}

module.exports = { register }
