/** Tema, ajustes, enlaces externos, actualizaciones y novedades. */
const { app, nativeTheme, shell } = require('electron')
const store = require('../store')
const updater = require('../updater')
const mainWindow = require('../window')
const whatsnew = require('../whatsnew')
const { handle, tasks } = require('./core')
const discord = require('../discord')
const notifications = require('../notifications')

const BUSY = 'Espera a que termine la subida, la descarga o la importación en curso.'

function register() {
  handle('settings:setTheme', async (theme, resolved) => {
    store.set('theme', theme)
    store.set('resolvedTheme', resolved)
    mainWindow.applyTheme(resolved)
    mainWindow.sendAll('theme:changed', { theme, resolved })
    return true
  })

  /** hardwareAcceleration: lo elegido (se aplica al reiniciar); gpu: si esta sesión la está usando. */
  handle('settings:get', async () => ({
    hardwareAcceleration: store.get('hardwareAcceleration') !== false,
    gpu: app.isHardwareAccelerationEnabled(),
    version: app.getVersion(),
    conversionFormat: store.get('conversionFormat') === 'png' ? 'png' : 'webp',
    discordWebhookUrl: store.get('discordWebhookUrl') || '',
    closeAction: ['tray', 'quit'].includes(store.get('closeAction')) ? store.get('closeAction') : 'ask',
    discordStyle: discord.style(store.get('discordStyle')),
    creditsDefault: store.get('creditsDefault') !== false,
    desktopNotifications: store.get('desktopNotifications') !== false,
  }))
  handle('settings:setHardwareAcceleration', async (on) => {
    store.set('hardwareAcceleration', Boolean(on))
    return true
  })
  /** Formato de las páginas convertidas: 'webp' o 'png'. */
  handle('settings:setConversionFormat', async (format) => {
    store.set('conversionFormat', format === 'png' ? 'png' : 'webp')
    return true
  })

  /** Qué hace la «X»: 'ask' (preguntar), 'tray' (segundo plano) o 'quit' (cerrar). */
  handle('settings:setCloseAction', async (action) => {
    store.set('closeAction', ['tray', 'quit'].includes(action) ? action : 'ask')
    return true
  })
  handle('app:closeChoice', async (action, remember) => {
    mainWindow.resolveClose(action, Boolean(remember))
    return true
  })

  handle('settings:setDiscordWebhookUrl', async (url) => {
    store.set('discordWebhookUrl', url)
    return true
  })

  handle('settings:setCreditsDefault', async (on) => {
    store.set('creditsDefault', Boolean(on))
    return true
  })

  handle('settings:setDesktopNotifications', async (on) => {
    store.set('desktopNotifications', Boolean(on))
    return true
  })

  handle('system:notifyUpload', async (payload = {}) => notifications.notifyUploadComplete(payload || {}))

  handle('settings:setDiscordStyle', async (style) => {
    store.set('discordStyle', discord.style(style || {}))
    return true
  })
  handle('system:testDiscordWebhook', async (url) => {
    await discord.sendTest(url, store.get('discordStyle'))
    return true
  })
  // Reinicia la app (p. ej. para aplicar la aceleración gráfica), nunca a mitad de un trabajo.
  handle('app:relaunch', async () => {
    if (Object.values(tasks).some((t) => t.busy)) throw new Error(BUSY)
    app.relaunch()
    app.quit()
    return true
  })

  handle('system:prefersDark', async () => nativeTheme.shouldUseDarkColors)
  nativeTheme.on('updated', () => mainWindow.sendAll('system:themeChanged', nativeTheme.shouldUseDarkColors))

  // Solo enlaces https: nunca rutas locales ni otros protocolos.
  handle('shell:open', async (url) => {
    if (/^https:\/\//.test(url)) await shell.openExternal(url)
    return true
  })

  // Ventana «Novedades» (notas del release de la versión instalada).
  handle('whatsnew:open', async () => { whatsnew.open(mainWindow.getWindow()); return true })
  handle('whatsnew:data', async () => whatsnew.data())
  handle('whatsnew:close', async () => { whatsnew.close(); return true })

  handle('update:state', async () => updater.state())
  handle('update:check', async () => updater.check({ manual: true }))
  handle('update:install', async () => updater.install())
}

module.exports = { register }
