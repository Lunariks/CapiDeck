const test = require('node:test')
const assert = require('node:assert/strict')
const notifications = require('../src/main/notifications')
const announce = require('../src/main/announce')

function setupMocks({ enabled = true, focused = false } = {}) {
  const shown = []
  let focusCalls = 0
  const data = { desktopNotifications: enabled, discordWebhookUrl: 'https://discord.com/api/webhooks/123/abc-DEF_9', announcements: [] }

  class FakeNotification {
    static isSupported() { return true }
    constructor(opts) {
      this.opts = opts
      this.listeners = {}
    }
    on(ev, fn) { this.listeners[ev] = fn }
    show() { shown.push(this) }
  }

  const state = { focused }
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v } }
  const winApi = { focus: () => { focusCalls++ }, isFocused: () => state.focused }

  notifications.setDeps({ store, window: winApi, Notification: FakeNotification, isFocused: () => state.focused })
  announce.setDeps({ store })

  return { shown, data, state, getFocusCalls: () => focusCalls }
}

test('Notificaciones: respeta preferencia, foco de ventana y clic para enfocar', () => {
  assert.equal(notifications.APP_USER_MODEL_ID, 'com.lunarik.capideck')

  const m1 = setupMocks({ enabled: false, focused: false })
  assert.equal(notifications.notifyUploadComplete({ platformLabel: 'ManhwaWeb', workTitle: 'Obra', chapterLabel: 'Capítulo 5' }), false)
  assert.equal(m1.shown.length, 0)

  const m2 = setupMocks({ enabled: true, focused: true })
  assert.equal(notifications.notifyUploadComplete({ platformLabel: 'ManhwaWeb', workTitle: 'Obra', chapterLabel: 'Capítulo 5' }), false)
  assert.equal(m2.shown.length, 0)

  m2.state.focused = false
  assert.equal(notifications.notifyUploadComplete({ platformLabel: 'ManhwaWeb', workTitle: 'Obra', chapterLabel: 'Capítulo 5' }), true)
  assert.equal(m2.shown.length, 1)
  assert.match(m2.shown[0].opts.title, /Capítulo subido en ManhwaWeb/)
  m2.shown[0].listeners.click()
  assert.equal(m2.getFocusCalls(), 1)
})

test('Notificaciones: resumen de lote y avisos programados/atrasados desde announce.tick', async (t) => {
  const m = setupMocks({ enabled: true, focused: false })
  t.mock.method(global, 'fetch', async () => new Response(null, { status: 204 }))

  assert.equal(notifications.notifyUploadComplete({ platformLabel: 'NoneOne', workTitle: 'Serie', ok: 4, failed: 1, batch: true }), true)
  assert.match(m.shown[0].opts.title, /Lote terminado con errores en NoneOne/)
  assert.match(m.shown[0].opts.body, /4 capítulos · 1 con error/)

  const now = Date.now()
  m.data.announcements = [
    { id: 'due-1', sendAt: now - 1000, data: { workTitle: 'Obra Programada', chapters: [{ number: 10 }], links: [] } },
    { id: 'late-1', sendAt: now - 30 * 60e3, data: { workTitle: 'Obra Atrasada', chapters: [{ number: 1 }], links: [] } },
  ]

  await announce.tick(now)
  assert.ok(m.shown.some((n) => /Aviso de Discord enviado/.test(n.opts.title)))
  assert.ok(m.shown.some((n) => /1 aviso de Discord atrasado/.test(n.opts.title)))

  const countAfterFirstTick = m.shown.length
  await announce.tick(now + 30e3)
  assert.equal(m.shown.length, countAfterFirstTick, 'no repite la notificación del mismo atrasado en cada tick')
})
