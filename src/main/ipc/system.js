/** Tema, ajustes, enlaces externos, actualizaciones y novedades. */
const { app, nativeTheme, shell } = require('electron')
const store = require('../store')
const updater = require('../updater')
const mainWindow = require('../window')
const whatsnew = require('../whatsnew')
const { handle, tasks } = require('./core')

const BUSY = 'Espera a que termine la subida, la descarga o la importación en curso.'

/** Envía un mensaje a un webhook de Discord con un Embed notificando el capítulo subido. */
async function sendDiscordWebhook(webhookUrl, chapterData) {
  if (!webhookUrl) return { ok: false, error: 'URL de webhook vacía' }
  try {
    // Construye el embed omitiendo el campo 'url' si no es una URL válida.
    // Discord rechaza la petición (400) si el campo url del embed está vacío o no empieza con http:// o https://
    const embed = {
      title: '📖 Nuevo capítulo subido',
      description: `${chapterData.workTitle} — Capítulo ${chapterData.chapterNumber}`,
      fields: [
        { name: 'Grupo', value: chapterData.group || '—', inline: true },
        { name: 'Número', value: String(chapterData.chapterNumber), inline: true },
      ],
      timestamp: new Date().toISOString(),
    }
    // Solo añadimos el campo 'url' si chapterData.chapterUrl es una cadena no vacía
    // que empiece con http:// o https://
    if (chapterData.chapterUrl && typeof chapterData.chapterUrl === 'string' && (chapterData.chapterUrl.startsWith('http://') || chapterData.chapterUrl.startsWith('https://'))) {
      embed.url = chapterData.chapterUrl
    }
    const payload = { embeds: [embed] }
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      const errText = await res.text()
      // Si Discord devolvió 400, incluye el mensaje de error de Discord para depuración
      if (res.status === 400) {
        return { ok: false, error: `Error 400 de Discord: ${errText}. Verifica que la URL del webhook sea válida y el embed no tenga campos inválidos.` }
      }
      return { ok: false, error: `Discord respondió ${res.status}: ${errText}` }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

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

  handle('settings:setDiscordWebhookUrl', async (url) => {
    store.set('discordWebhookUrl', url)
    return true
  })

  handle('system:sendDiscordWebhook', async (_, webhookUrl, chapterData) => {
    return await sendDiscordWebhook(webhookUrl, chapterData)
  })

  handle('system:testDiscordWebhook', async (_, webhookUrl) => {
    return await sendDiscordWebhook(webhookUrl, {
      workTitle: 'Prueba',
      chapterNumber: 0,
      chapterUrl: undefined,
      group: 'Prueba de integración'
    })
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

module.exports = { register, sendDiscordWebhook }
