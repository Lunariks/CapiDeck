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

const current = () => (platforms.isId(store.get('platform')) ? store.get('platform') : 'capibara')
const sessionsChanged = () => mainWindow.sendAll('platform:sessions', platforms.sessions())

function assertRemote(platform) {
  if (!platforms.isRemote(platform)) throw new Error('Plataforma no válida.')
  return platform
}

function register() {
  handle('platform:state', async () => ({ active: current(), sessions: platforms.sessions(), info: platforms.info() }))

  handle('platform:setActive', async (platform) => {
    if (!platforms.isId(platform)) throw new Error('Plataforma no válida.')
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

  handle('platform:works', withSessions(async (platform) => {
  if (platform === 'noneone') {
    const key = requireKey()
    return noneone.listSeriesAndGenres(key)
  }
  return platforms.works(platform, requireKey)
}))

  handle('platform:chapters', withSessions(async (platform, workId) => {
    if (platform === 'noneone') {
      const key = requireKey()
      // NoneOne upload chapter needs seriesId and chapter data
      // This will be handled through the createWork/chapter flow
      return { ok: true, message: 'Use NoneOne chapter upload flow' }
    }
    return platforms.chapters(platform, workId, requireKey)
  }))

  handle('platform:genres', withSessions((platform) => {
    if (platform === 'noneone') {
      return noneone.listSeriesAndGenres(requireKey()).then((r) => r.genres)
    }
    return platforms.genres(assertRemote(platform))
  }))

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
    if (platform === 'mangadex') {
      return mangadex.searchManga(query)
    }
    if (platform === 'manhwaweb') {
      return manhwaweb.searchCatalog(query)
    }
    const res = await lectorxd.searchCatalog(query)
    return res
  }))

  handle('platform:linkWork', withSessions(async (platform, { mangaId }) => {
    const res = await lectorxd.linkWork({ mangaId })
    return res
  }))

  handle('platform:deleteChapter', withSessions((platform, workId, chapterId) =>
    platforms.deleteChapter(assertRemote(platform), String(workId), String(chapterId))))
}

module.exports = { register }
