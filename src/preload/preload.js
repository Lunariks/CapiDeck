const { contextBridge, ipcRenderer, webUtils } = require('electron')

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args)

contextBridge.exposeInMainWorld('capi', {
  settings: {
    setTheme: (theme, resolved) => invoke('settings:setTheme', theme, resolved),
    get: () => invoke('settings:get'),
    setHardwareAcceleration: (on) => invoke('settings:setHardwareAcceleration', on),
    relaunch: () => invoke('app:relaunch'),
    setConversionFormat: (format) => invoke('settings:setConversionFormat', format),
    // Ventana aparte con las notas de la versión instalada.
    openWhatsNew: () => invoke('whatsnew:open'),
    // Cambios hechos en otra ventana de la app.
    onThemeChanged: (cb) => ipcRenderer.on('theme:changed', (_e, t) => cb(t)),
    // Webhook de Discord
    setCloseAction: (action) => invoke('settings:setCloseAction', action),
    // «X» de la ventana: la app pregunta qué hacer; la respuesta vuelve con closeChoice.
    onCloseRequested: (cb) => ipcRenderer.on('app:closeRequested', () => cb()),
    closeChoice: (action, remember) => invoke('app:closeChoice', action, remember),
    setDiscordWebhookUrl: (url) => invoke('settings:setDiscordWebhookUrl', url),
    setDiscordStyle: (style) => invoke('settings:setDiscordStyle', style),
    setCreditsDefault: (on) => invoke('settings:setCreditsDefault', on),
    setDesktopNotifications: (on) => invoke('settings:setDesktopNotifications', on),
  },
  credits: {
    list: (filter) => invoke('credits:list', filter),
    pick: (opts) => invoke('credits:pick', opts),
    add: (paths, opts) => invoke('credits:add', paths, opts),
    saveGenerated: (payload) => invoke('credits:saveGenerated', payload),
    updatePosition: (id, pos, filter) => invoke('credits:updatePosition', id, pos, filter),
    remove: (id, filter) => invoke('credits:remove', id, filter),
    move: (id, delta, filter) => invoke('credits:move', id, delta, filter),
    listPresets: (filter) => invoke('credits:listPresets', filter),
    savePreset: (payload) => invoke('credits:savePreset', payload),
    deletePreset: (id, filter) => invoke('credits:deletePreset', id, filter),
    getDefaultLinks: (scopeKey) => invoke('credits:getDefaultLinks', scopeKey),
    saveDefaultLinks: (payload) => invoke('credits:saveDefaultLinks', payload),
    download: (payload) => invoke('credits:download', payload),
    pickImage: () => invoke('credits:pickImage'),
    fetchImage: (url) => invoke('credits:fetchImage', url),
  },
  discord: {
    flush: () => invoke('discord:flush'),
    pending: () => invoke('discord:pending'),
    cancel: (id) => invoke('discord:cancel', id),
    sendNow: (id) => invoke('discord:sendNow', id),
  },
  // Scans registrados: la interfaz nunca recibe las claves, solo sus datos públicos.
  profiles: {
    list: () => invoke('profiles:list'),
    add: (key) => invoke('profiles:add', key),
    setActive: (id) => invoke('profiles:setActive', id),
    remove: (id) => invoke('profiles:remove', id),
    verify: (id) => invoke('profiles:verify', id),
    onChanged: (cb) => ipcRenderer.on('profiles:changed', (_e, s) => cb(s)),
  },
  system: {
    prefersDark: () => invoke('system:prefersDark'),
    onThemeChanged: (cb) => ipcRenderer.on('system:themeChanged', (_e, dark) => cb(dark)),
    openExternal: (url) => invoke('shell:open', url),
    testDiscordWebhook: (webhookUrl) => invoke('system:testDiscordWebhook', webhookUrl),
    notifyUpload: (payload) => invoke('system:notifyUpload', payload),
  },
  api: {
    me: () => invoke('api:me'),
    works: () => invoke('api:works'),
    chapters: (workId) => invoke('api:chapters', workId),
  },
  // Plataforma activa (Capibara o Mangation) y la sesión de Mangation.
  platform: {
    state: () => invoke('platform:state'),
    setActive: (platform) => invoke('platform:setActive', platform),
    signIn: (platform, creds) => invoke('platform:signIn', platform, creds),
    signOut: (platform) => invoke('platform:signOut', platform),
    setGroup: (platform, groupSlug) => invoke('platform:setGroup', platform, groupSlug),
    works: (platform) => invoke('platform:works', platform),
    chapters: (platform, workId) => invoke('platform:chapters', platform, workId),
    genres: (platform) => invoke('platform:genres', platform),
    pickImage: (kind) => invoke('platform:pickImage', kind),
    createWork: (platform, fields, images) => invoke('platform:createWork', platform, fields, images),
    searchCatalog: (session, query) => invoke('platform:searchCatalog', session, query),
    mangadexGroups: (query) => invoke('mangadex:groups', query),
    mangadexUploadChapter: (payload) => invoke('mangadex:uploadChapter', payload),
    linkWork: (session, { mangaId }) => invoke('platform:linkWork', session, { mangaId }),
    deleteChapter: (platform, workId, chapterId) => invoke('platform:deleteChapter', platform, workId, chapterId),
    onChanged: (cb) => ipcRenderer.on('platform:changed', (_e, s) => cb(s)),
    onSessions: (cb) => ipcRenderer.on('platform:sessions', (_e, s) => cb(s)),
  },
  // Integración dedicada de NoneOne (Scan API Key + catálogo + creación de obras).
  noneone: {
    link: (opts) => invoke('noneone:link', opts),
    verify: () => invoke('noneone:verify'),
    unlink: () => invoke('noneone:unlink'),
    me: () => invoke('noneone:me'),
    catalog: () => invoke('noneone:catalog'),
    searchSeries: (query, limit) => invoke('noneone:searchSeries', query, limit),
    pickImage: (kind) => invoke('noneone:pickImage', kind),
    uploadSeriesImage: (kind, filePath) => invoke('noneone:uploadSeriesImage', kind, filePath),
    createSeries: (payload) => invoke('noneone:createSeries', payload),
  },
  // Crear obras nuevas (la clave necesita works:write).
  works: {
    catalog: () => invoke('works:catalog'),
    searchBase: (q) => invoke('works:searchBase', q),
    searchAuthors: (q) => invoke('works:searchAuthors', q),
    pickImage: (kind) => invoke('works:pickImage', kind),
    create: (input) => invoke('works:create', input),
    // Una obra creada en otra ventana: hay que recargar la lista.
    onChanged: (cb) => ipcRenderer.on('works:changed', (_e, w) => cb(w)),
  },
  // Actualizaciones desde los releases de GitHub: { status, kind, version, percent, download, url, … }
  update: {
    state: () => invoke('update:state'),
    check: () => invoke('update:check'),
    install: () => invoke('update:install'),
    onState: (cb) => ipcRenderer.on('update:state', (_e, s) => cb(s)),
  },
  // Joints: versiones de cada número (cuál se muestra) y papelera. id: «joint:<id>».
  joint: {
    view: (id) => invoke('joint:view', id),
    trash: (id) => invoke('joint:trash', id),
    show: (id, number, chapterId) => invoke('joint:show', id, number, chapterId),
    release: (id, number) => invoke('joint:release', id, number),
  },
  // Arreglos de un capítulo ya subido.
  chapter: {
    setNumber: (chapterId, number) => invoke('chapter:setNumber', chapterId, number),
    publish: (chapterId, opts) => invoke('chapter:publish', chapterId, opts),
    trash: (chapterId) => invoke('chapter:trash', chapterId),
    restore: (chapterId) => invoke('chapter:restore', chapterId),
  },
  files: {
    pathFor: (file) => webUtils.getPathForFile(file),
    resolve: (paths) => invoke('files:resolve', paths),
    pick: (mode) => invoke('files:pick', mode),
    resolveChapters: (paths) => invoke('files:resolveChapters', paths),
    // mode 'archives': elegir comprimidos en vez de carpetas.
    pickChapters: (mode) => invoke('files:pickChapters', mode),
    // Avance de la conversión de PSD: { done, total } y al final { finished: true }.
    onPsdProgress: (cb) => ipcRenderer.on('psd:progress', (_e, p) => cb(p)),
    // Avance al abrir comprimidos: { name, percent } y al final { finished: true }.
    onArchiveProgress: (cb) => ipcRenderer.on('archive:progress', (_e, p) => cb(p)),
  },
  // Registro de diagnóstico (Ajustes → Diagnóstico).
  diagnostics: {
    list: (minLevel) => invoke('diag:list', minLevel),
    copy: (minLevel) => invoke('diag:copy', minLevel),
    clear: () => invoke('diag:clear'),
    openFolder: () => invoke('diag:openFolder'),
    reportError: (entry) => invoke('diag:renderer', entry),
  },
  upload: {
    start: (payload) => invoke('chapter:upload', payload),
    mangadex: (payload) => invoke('mangadex:uploadChapter', payload),
    cancel: () => invoke('chapter:cancel'),
    keepOnly: (paths) => invoke('upload:keepOnly', paths),
    onProgress: (cb) => {
      const listener = (_e, p) => cb(p)
      ipcRenderer.on('upload:progress', listener)
      return () => ipcRenderer.removeListener('upload:progress', listener)
    },
  },
  // Importar capítulos de otra web (motor de HaruNeko).
  import: {
    // Ventana aparte con la pantalla de importar; al terminar entrega los capítulos a la principal.
    openWindow: () => invoke('import:openWindow'),
    closeWindow: () => invoke('import:closeWindow'),
    handoff: (payload) => invoke('import:handoff', payload),
    onHandoff: (cb) => ipcRenderer.on('import:handoff', (_e, p) => cb(p)),
    identify: (url) => invoke('import:identify', url),
    open: (url, websiteId) => invoke('import:open', url, websiteId),
    download: (payload) => invoke('import:download', payload),
    cancel: () => invoke('import:cancel'),
    release: (key) => invoke('import:release', key),
    // Verificación de Cloudflare en el navegador del usuario: { status: 'open' | 'done' | 'error', site, browser, error }
    onVerify: (cb) => ipcRenderer.on('import:verify', (_e, p) => cb(p)),
    onProgress: (cb) => {
      const listener = (_e, p) => cb(p)
      ipcRenderer.on('import:progress', listener)
      return () => ipcRenderer.removeListener('import:progress', listener)
    },
  },
  // Descargar capítulos de las obras del scan activo.
  download: {
    folder: () => invoke('download:folder'),
    pickFolder: () => invoke('download:pickFolder'),
    start: (payload) => invoke('download:start', payload),
    cancel: () => invoke('download:cancel'),
    open: (dir) => invoke('download:open', dir),
    onProgress: (cb) => {
      const listener = (_e, p) => cb(p)
      ipcRenderer.on('download:progress', listener)
      return () => ipcRenderer.removeListener('download:progress', listener)
    },
  },
})
