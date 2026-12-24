/**
 * Arranque de CapiDeck: carpeta de datos, una sola instancia, canales IPC, ventana principal y
 * los servicios de fondo (PSD, importación, actualizaciones).
 */
const { app, BrowserWindow, session } = require('electron')
const store = require('./store')
const psd = require('./psd')
const archives = require('./archives')
const webp = require('./webp')
const scrape = require('./scrape')
const importer = require('./importer')
const updater = require('./updater')
const mainWindow = require('./window')
const diagnostics = require('./diagnostics')
const whatsnew = require('./whatsnew')
const notifications = require('./notifications')
const { registerIpc, migrateLegacy } = require('./ipc')

// En Windows, las notificaciones nativas requieren el mismo AppUserModelId del instalador.
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId(notifications.APP_USER_MODEL_ID)
}

// Solo en desarrollo (sin empaquetar): las pruebas usan su propia carpeta de configuración
// para no tocar nunca la del usuario. La app instalada ignora esta variable.
if (!app.isPackaged && process.env.CAPI_USER_DATA_DIR) app.setPath('userData', process.env.CAPI_USER_DATA_DIR)

// Los ajustes se leen antes de que la app esté lista: la aceleración gráfica solo se puede apagar aquí.
store.init(app.getPath('userData'))
// Migración automática de configuración de CapiDeck a CapiDeck
store.migrateConfig()
if (store.get('hardwareAcceleration') === false) app.disableHardwareAcceleration()

// Registro de diagnóstico: lo que pasa y lo que falla, también lo que nadie atrapó.
diagnostics.init(app.getPath('userData'))
diagnostics.info('app', `CapiDeck ${app.getVersion()} iniciado (Electron ${process.versions.electron}, ${process.platform} ${process.arch})`)
process.on('uncaughtException', (err) => diagnostics.error('app', `Error no controlado: ${err.message}`, err))
process.on('unhandledRejection', (err) => diagnostics.error('app', `Promesa rechazada sin controlar: ${err?.message || err}`, err))

// Una sola instancia: abrir el acceso directo otra vez enfoca la ventana existente.
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => mainWindow.focus())

registerIpc()

function openMainWindow() {
  // Las ventanas ocultas del motor de importación no deben mantener viva la app.
  return mainWindow.createWindow({
    onClosed: () => {
      scrape.shutdown()
      if (process.platform !== 'darwin') app.quit()
    },
  })
}

app.whenReady().then(async () => {
  // Las portadas de ManhwaWeb (imgNmw.xyz) solo se sirven si la petición dice venir de su web.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://*.xyz/*'] }, (details, cb) => {
    let host = ''
    try { host = new URL(details.url).hostname } catch { /* URL inválida */ }
    if (!/^img\d*mw\.xyz$/i.test(host)) return cb({ cancel: false })
    cb({ cancel: false, requestHeaders: { ...details.requestHeaders, Referer: 'https://manhwaweb.com/' } })
  })
  require('./announce').start()
  const userData = app.getPath('userData')
  psd.init(userData).catch(() => {})
  archives.init(userData).catch(() => {})
  require('./credits').init(userData)
  importer.init(userData).catch(() => {})
  migrateLegacy()
  let win
  try {
    win = openMainWindow()
  } catch (err) {
    diagnostics.error('app', `No se pudo crear la ventana principal: ${err.message}`, err)
    // Sigue vivo para que el diagnóstico y el registro estén disponibles; no sale en silencio.
    return
  }
  scrape.init(win)
  whatsnew.showIfUpdated(win)
  updater.init((s) => mainWindow.send('update:state', s))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      try { openMainWindow() } catch { /* ya se reportó el error */ }
    }
  })
}).catch((err) => {
  diagnostics.error('app', `Error no controlado al iniciar la app: ${err?.message || err}`, err)
})

app.on('before-quit', () => {
  scrape.shutdown()
  webp.close()
  diagnostics.flush()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
