/**
 * Notificaciones nativas de escritorio (Electron Notification) cuando CapiDeck está en segundo plano
 * o minimizado en la bandeja del sistema. Respeta la preferencia `desktopNotifications` de Ajustes
 * y evita saturar si la ventana principal ya está enfocada.
 */
const path = require('node:path')
const diagnostics = require('./diagnostics')

const ICON_PATH = path.join(__dirname, '..', 'renderer', 'assets', 'icon.png')
const APP_USER_MODEL_ID = 'com.lunarik.capideck'

let deps = null
const notifiedLateIds = new Set()

const getStore = () => deps?.store || require('./store')
const getWindowApi = () => deps?.window || require('./window')
const getNotificationCtor = () => {
  if (deps && 'Notification' in deps) return deps.Notification
  try { return require('electron').Notification } catch { return null }
}

function setDeps(next) {
  deps = next || null
  notifiedLateIds.clear()
}

function isEnabled() {
  try {
    return getStore().get('desktopNotifications') !== false
  } catch {
    return true
  }
}

function isWindowFocused() {
  if (deps?.isFocused) return Boolean(deps.isFocused())
  try {
    return Boolean(getWindowApi().isFocused?.())
  } catch {
    return false
  }
}

function shouldNotify({ force = false } = {}) {
  if (!isEnabled()) return false
  const Ctor = getNotificationCtor()
  if (!Ctor || (typeof Ctor.isSupported === 'function' && !Ctor.isSupported())) return false
  if (!force && isWindowFocused()) return false
  return true
}

function notify({ title, body = '', force = false, onClick = null } = {}) {
  if (!title || !shouldNotify({ force })) return false
  const Ctor = getNotificationCtor()
  try {
    const n = new Ctor({
      title: String(title).slice(0, 120),
      body: String(body || '').slice(0, 240),
      icon: ICON_PATH,
    })
    if (typeof n.on === 'function') {
      n.on('click', () => {
        try { getWindowApi().focus?.() } catch { /* noop */ }
        if (typeof onClick === 'function') onClick()
      })
    }
    n.show()
    return true
  } catch (err) {
    diagnostics.warn('notify', `No se pudo mostrar la notificación: ${err.message}`)
    return false
  }
}

/** Notificación al completar una subida individual o un lote. */
function notifyUploadComplete({ platformLabel = '', workTitle = '', chapterLabel = '', ok = 1, failed = 0, scheduled = false, batch = false } = {}) {
  const platText = platformLabel ? ` en ${platformLabel}` : ''
  if (!batch) {
    const title = scheduled ? `Capítulo programado${platText}` : `Capítulo subido${platText}`
    const body = [workTitle, chapterLabel].filter(Boolean).join(' · ')
    return notify({ title, body })
  }
  const title = failed > 0
    ? `Lote terminado con errores${platText}`
    : (scheduled ? `Lote programado${platText}` : `Lote subido${platText}`)
  const summary = [`${ok} ${ok === 1 ? 'capítulo' : 'capítulos'}`, failed > 0 ? `${failed} con error` : ''].filter(Boolean).join(' · ')
  const body = [workTitle, summary].filter(Boolean).join(' — ')
  return notify({ title, body })
}

/** Notificación cuando se dispara un aviso de Discord programado. */
function notifyScheduledAnnouncement({ workTitle = '', chapters = '', error = '' } = {}) {
  if (error) {
    return notify({
      title: 'Error en aviso programado de Discord',
      body: `${workTitle || 'Obra'}${chapters ? ` (${chapters})` : ''}: ${error}`,
    })
  }
  return notify({
    title: 'Aviso de Discord enviado',
    body: `${workTitle || 'Obra'}${chapters ? ` · Cap. ${chapters}` : ''}`,
  })
}

/** Avisa una sola vez por cada conjunto nuevo de anuncios atrasados pendientes de revisión en Ajustes. */
function notifyLateAnnouncements(items = []) {
  const fresh = (Array.isArray(items) ? items : []).filter((a) => a?.id && !notifiedLateIds.has(a.id))
  if (!fresh.length) return false
  for (const a of fresh) notifiedLateIds.add(a.id)
  const n = fresh.length
  const title = n === 1 ? '1 aviso de Discord atrasado' : `${n} avisos de Discord atrasados`
  const body = 'Revísalo en Ajustes → Discord para enviarlo o cancelarlo.'
  return notify({ title, body })
}

function clearLateTracking(id) {
  if (id) notifiedLateIds.delete(id)
  else notifiedLateIds.clear()
}

module.exports = {
  APP_USER_MODEL_ID,
  isEnabled,
  shouldNotify,
  notify,
  notifyUploadComplete,
  notifyScheduledAnnouncement,
  notifyLateAnnouncements,
  clearLateTracking,
  setDeps,
}
