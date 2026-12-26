/**
 * Plataformas: cuál está activa (cambia obras, formularios y tema), la sesión de Mangation,
 * sus obras y capítulos, crear obras y arreglar capítulos subidos. Capibara sigue usando sus canales
 * (api:*, chapter:*, works:*); aquí solo se le leen obras y capítulos para la subida a varias.
 */
const { dialog } = require('electron')
const store = require('../store')
const platforms = require('../platforms')
const lectorxd = require('../platforms/lectorxd')
const mangadex = require('../platforms/mangadex')
const manhwaweb = require('../platforms/manhwaweb')
const noneone = require('../platforms/noneone')
const mainWindow = require('../window')
const { describeFile, MAX_IMAGE_BYTES, IMAGE_EXTS } = require('../files')
const { handle, requireKey, tasks } = require('./core')

// Solo se aceptan imágenes de obra elegidas con el diálogo de la app (no rutas cualesquiera).
const pickedImages = new Set()

const PAUSED = new Set(['mangadex'])

const current = () => {
  const saved = store.get('platform')
  return platforms.isId(saved) && !PAUSED.has(saved) ? saved : 'capibara'
}
const sessionsChanged = () => mainWindow.sendAll('platform:sessions', platforms.sessions())

function assertRemote(platform) {
  if (!platforms.isRemote(platform)) throw new Error('Plataforma no válida.')
  return platform
}

function register() {
  handle('platform:state', async () => ({ active: current(), sessions: platforms.sessions(), info: platforms.info() }))

  handle('platform:setActive', async (platform) => {
    if (!platforms.isId(platform)) throw new Error('Plataforma no válida.')
    if (PAUSED.has(platform)) throw new Error('MangaDex no está disponible por el momento.')
    if (tasks.upload.busy) throw new Error('Hay una subida en curso: espera a que termine para cambiar de plataforma.')
    store.set('platform', platform)
    mainWindow.sendAll('platform:changed', { active: platform })
    return { active: platform, sessions: platforms.sessions() }
  })

  handle('platform:signIn', async (platform, creds = {}) => {
    const res = await platforms.signIn(assertRemote(platform), {
      username: String(creds.username || ''),
      password: String(creds.password || ''),
      clientId: String(creds.clientId || ''),
      clientSecret: String(creds.clientSecret || ''),
    })
    sessionsChanged()
    return res
  })
  handle('platform:signOut', async (platform) => {
    if (tasks.upload.busy) throw new Error('Hay una subida en curso: espera a que termine para cerrar la sesión.')
    platforms.signOut(assertRemote(platform))
    sessionsChanged()
    return true
  })
  handle('platform:setGroup', async (platform, groupSlug) => {
    if (tasks.upload.busy) throw new Error('Hay una subida en curso: espera a que termine para cambiar de grupo.')
    const res = platforms.setGroup(assertRemote(platform), String(groupSlug || ''))
    sessionsChanged()
    return res
  })

  // Si una petición dice que la sesión venció, la interfaz pide entrar de nuevo.
  const withSessions = (fn) => async (...args) => {
    try {
      return await fn(...args)
    } catch (err) {
      if (/session_expired$/.test(err.code || '')) sessionsChanged()
      throw err
    }
  }

  handle('platform:works', withSessions((platform) => platforms.works(platform, requireKey)))

  handle('platform:chapters', withSessions((platform, workId) => platforms.chapters(platform, workId, requireKey)))

  handle('platform:genres', withSessions((platform) => platforms.genres(assertRemote(platform))))

  handle('platform:pickImage', async (kind) => {
    const res = await dialog.showOpenDialog(mainWindow.getWindow(), {
      title: 'Elige la portada de la obra',
      properties: ['openFile'],
      filters: [{ name: 'Imágenes', extensions: IMAGE_EXTS }],
    })
    if (res.canceled || !res.filePaths[0]) return null
    const f = await describeFile(res.filePaths[0])
    if (!f) throw new Error('Ese archivo no es una imagen compatible.')
    if (f.size > MAX_IMAGE_BYTES) throw new Error('La imagen pesa más de 40 MB.')
    pickedImages.add(f.path)
    return { path: f.path, name: f.name, type: f.type, size: f.size, url: f.url }
  })

  handle('platform:createWork', withSessions(async (platform, fields = {}, images = {}) => {
    if (platform === 'mangadex') {
      throw new Error('MangaDex no permite crear obras desde CapiDeck. Selecciona una obra existente por título, URL o UUID.')
    }
    if (platform === 'lectorxd') {
      const data = {
        title: fields.title || '',
        associatedNames: fields.associatedNames,
        type: fields.type || 'manga',
        demographic: fields.demography || '',
        description: fields.description || '',
        status: fields.status || 'ongoing',
        contentRating: fields.contentRating || 'safe',
        visibility: fields.visibility || 'public',
        groupId: fields.groupId || '',
        tags: fields.genres?.length ? JSON.stringify(fields.genres.map(String)) : undefined,
      }
      const coverPath = images?.cover?.path
      if (coverPath) {
        if (!pickedImages.has(coverPath)) throw new Error('Vuelve a elegir la imagen de la obra.')
        const f = await describeFile(coverPath)
        if (!f) throw new Error('La imagen de la obra no es válida.')
        data.cover = { path: f.path, name: f.name, type: f.type, size: f.size }
      }
      const body = await lectorxd.createWork(data)
      const id = body?.manga?.id ?? body?.data?.id ?? body?.id
      mainWindow.sendAll('works:changed', { id, platform })
      return { ...body, id }
    }
    const imgs = {}
    for (const kind of ['cover']) {
      const p = images?.[kind]?.path
      if (!p) continue
      if (!pickedImages.has(p)) throw new Error('Vuelve a elegir la imagen de la obra.')
      imgs[kind] = { path: p }
    }
    const res = await platforms.createWork(assertRemote(platform), fields, imgs)
    mainWindow.sendAll('works:changed', { id: res.id, platform })
    return res
  }))

  handle('mangadex:groups', (query) => mangadex.findGroups(String(query || '')))

  handle('platform:searchCatalog', withSessions(async (platform, query) => {
    const target = platforms.isId(platform) ? platform : current()
    if (target === 'mangadex') return mangadex.searchManga(query)
    if (target === 'manhwaweb') return manhwaweb.searchCatalog(query)
    if (target === 'noneone') return noneone.searchCatalog(query)
    if (target === 'lectorxd') return lectorxd.searchCatalog(query)
    const list = await platforms.works(target, requireKey)
    const q = String(query || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    if (!q) return list
    return list.filter((w) => `${w.title || ''} ${w.alternativeTitle || ''} ${w.slug || ''} ${w.id || ''}`
      .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q))
  }))

  handle('platform:linkWork', withSessions(async (platform, { mangaId }) => {
    const res = await lectorxd.linkWork({ mangaId })
    return res
  }))

  handle('platform:deleteChapter', withSessions((platform, workId, chapterId) =>
    platforms.deleteChapter(assertRemote(platform), String(workId), String(chapterId))))

  /* ---------- NoneOne: vinculación de Scan API Key y creación de obras ---------- */

  handle('noneone:link', async (opts = {}) => {
    const res = await noneone.linkKey({
      apiKey: String(opts?.apiKey || ''),
      baseUrl: opts?.baseUrl ? String(opts.baseUrl) : undefined,
    })
    sessionsChanged()
    return res
  })

  handle('noneone:verify', async () => {
    const res = await noneone.verifySaved({ throwOnError: false })
    sessionsChanged()
    return res
  })

  handle('noneone:unlink', async () => {
    if (tasks.upload.busy) throw new Error('Hay una subida en curso: espera a que termine para desvincular NoneOne.')
    noneone.signOut()
    sessionsChanged()
    return { loggedIn: false, user: null, expiresAt: null }
  })

  handle('noneone:me', withSessions(() => noneone.getMe()))

  handle('noneone:catalog', withSessions(() => noneone.getCatalog()))

  handle('noneone:searchSeries', withSessions((query, limit) => noneone.searchSeries(query, limit)))

  handle('noneone:pickImage', async (kind) => {
    const label = kind === 'banner' ? 'el banner' : 'la portada'
    const res = await dialog.showOpenDialog(mainWindow.getWindow(), {
      title: `Elige ${label} de la obra (máx. 8 MB)`,
      properties: ['openFile'],
      filters: [{ name: 'Imágenes compatibles (JPEG, PNG, WebP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    })
    if (res.canceled || !res.filePaths[0]) return null
    const f = await describeFile(res.filePaths[0])
    if (!f || !['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
      throw new Error('Solo se permiten imágenes JPEG, PNG o WebP.')
    }
    if (f.size > noneone.MAX_SERIES_IMAGE_BYTES) {
      throw new Error(`La imagen pesa ${(f.size / 1048576).toFixed(2)} MB y supera el límite de 8 MB de NoneOne.`)
    }
    pickedImages.add(f.path)
    return { path: f.path, name: f.name, type: f.type, size: f.size, url: f.url }
  })

  handle('noneone:uploadSeriesImage', withSessions(async (kind, filePath) => {
    if (!filePath || !pickedImages.has(filePath)) {
      throw new Error('Vuelve a elegir la imagen desde el botón de selección.')
    }
    return noneone.uploadSeriesImage(kind, filePath)
  }))

  handle('noneone:createSeries', withSessions(async (payload = {}) => {
    const res = await noneone.createSeries(payload)
    mainWindow.sendAll('works:changed', { id: res.id, platform: 'noneone' })
    return res
  }))
}

module.exports = { register }
