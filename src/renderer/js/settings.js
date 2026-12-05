'use strict'

/* =========================================================
   Ajustes de la app (botón de la barra superior).
   La aceleración gráfica se aplica al reiniciar: Electron solo
   deja cambiarla al arrancar.
   ========================================================= */
const prefs = { gpu: true, gpuActive: true, conversionFormat: 'webp', discordWebhookUrl: '' }

function renderPrefs() {
  $('#prefGpu').checked = prefs.gpu
  $('#prefConversionFormat').value = prefs.conversionFormat
  $('#prefDiscordWebhook').value = prefs.discordWebhookUrl || ''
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
  // La versión instalada: sirve para reportar fallas.
  if (res.data.version) $('#prefsNewsDesc').textContent = `Qué trae la versión que tienes instalada: ${res.data.version}.`
  renderPrefs()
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

function initSettings() {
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
  $('#prefDiscordWebhook').addEventListener('input', (e) => {
    prefs.discordWebhookUrl = e.target.value.trim()
    window.capi.settings.setDiscordWebhookUrl(prefs.discordWebhookUrl)
      .then(res => { if (!res.ok) toast('error', 'No se pudo guardar el webhook', res.error.message) }
    )
  })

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
        toast('error', 'Error en webhook', `Discord respondió ${res.error || 'desconocido'}`, 5000)
      }
    } catch (err) {
      toast('error', 'Error al probar webhook', err.message, 5000)
    }
  })
}
