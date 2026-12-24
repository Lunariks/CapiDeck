'use strict'

/* =========================================================
   Ajustes de la app (botón de la barra superior).
   La aceleración gráfica se aplica al reiniciar: Electron solo
   deja cambiarla al arrancar.
   ========================================================= */
const prefs = { gpu: true, gpuActive: true, conversionFormat: 'webp', discordWebhookUrl: '', closeAction: 'ask', trayWanted: true, desktopNotifications: true }

function renderPrefs() {
  $('#prefGpu').checked = prefs.gpu
  $('#prefConversionFormat').value = prefs.conversionFormat
  $('#prefDiscordWebhook').value = prefs.discordWebhookUrl || ''
  $('#prefCloseAsk').checked = prefs.closeAction === 'ask'
  $('#prefTray').checked = prefs.closeAction === 'ask' ? prefs.trayWanted : prefs.closeAction === 'tray'
  if ($('#prefDesktopNotifications')) $('#prefDesktopNotifications').checked = prefs.desktopNotifications !== false
  const pending = prefs.gpu !== prefs.gpuActive
  $('#prefGpuState').className = `hint${pending ? ' warn' : ''}`
  $('#prefGpuState').textContent = pending
    ? `Se ${prefs.gpu ? 'activará' : 'desactivará'} al reiniciar la app.`
    : `Ahora está ${prefs.gpuActive ? 'activada' : 'desactivada'}.`
  $('#prefsRelaunch').hidden = !pending
}

async function openPrefs() {
  const res = await window.capi.settings.get()
  if (!res.ok) return toast('error', 'No se pudieron leer los ajustes', res.error.message)
  prefs.gpu = res.data.hardwareAcceleration
  prefs.gpuActive = res.data.gpu
  prefs.conversionFormat = res.data.conversionFormat || 'webp'
  prefs.discordWebhookUrl = res.data.discordWebhookUrl || ''
  prefs.closeAction = res.data.closeAction || 'ask'
  prefs.desktopNotifications = res.data.desktopNotifications !== false
  fillDiscordStyle(res.data.discordStyle || {})
  $('#prefCreditsDefault').checked = res.data.creditsDefault !== false
  refreshCredits()
  renderDiscordPending()
  // La versión instalada: sirve para reportar fallas.
  if (res.data.version) $('#prefsNewsDesc').textContent = `Qué trae la versión que tienes instalada: ${res.data.version}.`
  renderPrefs()
  $('#prefDiscordWebhook').type = 'password'
  $('#prefsModal').hidden = false
}

const closePrefs = () => { $('#prefsModal').hidden = true }

async function setGpu(on) {
  const res = await window.capi.settings.setHardwareAcceleration(on)
  if (!res.ok) return toast('error', 'No se pudo guardar el ajuste', res.error.message)
  prefs.gpu = on
  renderPrefs()
}

async function setConversionFormat(format) {
  const res = await window.capi.settings.setConversionFormat(format)
  if (!res.ok) toast('error', 'No se pudo guardar el ajuste', res.error.message)
  else prefs.conversionFormat = format
  renderPrefs()
}

async function relaunchApp() {
  const res = await window.capi.settings.relaunch()
  if (!res.ok) toast('warn', 'Todavía no se puede reiniciar', res.error.message, 7000)
}

/** Al cerrar la ventana (con el ajuste en «Preguntar»): segundo plano o cerrar el programa. */
function initCloseChoice() {
  const modal = $('#closeModal')
  const choose = (action) => {
    modal.hidden = true
    window.capi.settings.closeChoice(action, $('#closeRemember').checked)
  }
  window.capi.settings.onCloseRequested(() => { $('#closeRemember').checked = false; modal.hidden = false; $('#closeTray').focus() })
  $('#closeTray').addEventListener('click', () => choose('tray'))
  $('#closeQuit').addEventListener('click', () => choose('quit'))
  $('#closeCancel').addEventListener('click', () => { modal.hidden = true })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) modal.hidden = true })
  // Dos interruptores: «Preguntar» manda; si no, el de segundo plano decide entre bandeja y cerrar.
  const saveClose = async () => {
    prefs.trayWanted = $('#prefTray').checked
    const action = $('#prefCloseAsk').checked ? 'ask' : prefs.trayWanted ? 'tray' : 'quit'
    const res = await window.capi.settings.setCloseAction(action)
    if (!res.ok) toast('error', 'No se pudo guardar el ajuste', res.error.message)
    else prefs.closeAction = action
    renderPrefs()
  }
  $('#prefTray').addEventListener('change', saveClose)
  $('#prefCloseAsk').addEventListener('change', saveClose)
}

function initSettings() {
  initCloseChoice()
  // Para que los textos de progreso digan el formato elegido aunque no se abra Ajustes.
  window.capi.settings.get().then((res) => { if (res.ok) prefs.conversionFormat = res.data.conversionFormat || 'webp' })
  $('#prefsBtn').addEventListener('click', openPrefs)
  $('#prefsClose').addEventListener('click', closePrefs)
  $('#prefsDone').addEventListener('click', closePrefs)
  $('#prefGpu').addEventListener('change', (e) => setGpu(e.target.checked))
  $('#prefsRelaunch').addEventListener('click', relaunchApp)
  $('#prefsNews').addEventListener('click', () => { closePrefs(); window.capi.settings.openWhatsNew() })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#prefsModal').hidden) closePrefs() })
  $('#prefConversionFormat').addEventListener('change', (e) => setConversionFormat(e.target.value))
  $('#prefDesktopNotifications')?.addEventListener('change', async (e) => {
    prefs.desktopNotifications = e.target.checked
    const res = await window.capi.settings.setDesktopNotifications(e.target.checked)
    if (!res.ok) toast('error', 'No se pudo guardar el ajuste', res.error.message)
  })
  initDiscord()
  initCredits()

  $('#testDiscordWebhookBtn').addEventListener('click', async () => {
    const webhookUrl = $('#prefDiscordWebhook').value.trim()
    if (!webhookUrl) {
      toast('warn', 'No hay URL de webhook', 'Por favor ingresa una URL de webhook de Discord primero.', 5000)
      return
    }
    try {
      const res = await window.capi.system.testDiscordWebhook(webhookUrl)
      if (res.ok) {
        toast('success', 'Webhook de prueba', '¡Mensaje enviado exitosamente a Discord!', 5000)
      } else {
        toast('error', 'Error en webhook', res.error.message, 8000)
      }
    } catch (err) {
      toast('error', 'Error al probar webhook', err.message, 5000)
    }
  })
}
