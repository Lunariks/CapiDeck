/**
 * Avisos a Discord por webhook al subir un capítulo. Un fallo aquí nunca afecta a la subida.
 * La URL del webhook es secreta (quien la tenga puede publicar en el canal): no se registra.
 */
const diagnostics = require('./diagnostics')

const WEBHOOK = /^https:\/\/((ptb|canary)\.)?discord(app)?\.com\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+(\?.*)?$/
const TIMEOUT_MS = 10e3

const cut = (text, max) => String(text).slice(0, max)

async function send(url, embed) {
  if (!WEBHOOK.test(String(url || ''))) throw new Error('La URL no es un webhook de Discord válido.')
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Sin menciones: un título con «@everyone» no debe avisar a todo el servidor.
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Discord respondió ${res.status}: ${cut(await res.text().catch(() => ''), 200)}`)
}

function chapterEmbed({ workTitle, chapter, platform, url, scheduled }) {
  const number = `${chapter.extra ? 'Extra' : 'Capítulo'} ${chapter.number}`
  return {
    title: scheduled ? '🗓️ Capítulo programado' : '📖 Nuevo capítulo subido',
    description: cut(`${workTitle || 'Obra sin título'} — ${number}`, 2000),
    fields: [{ name: 'Plataforma', value: platform, inline: true }],
    timestamp: new Date().toISOString(),
    ...(/^https?:\/\//.test(url || '') ? { url } : {}),
  }
}

/** Avisa sin lanzar errores ni hacer esperar a quien sube. */
function notifyChapter(webhookUrl, data) {
  if (!webhookUrl) return Promise.resolve()
  return send(webhookUrl, chapterEmbed(data))
    .catch((err) => diagnostics.warn('webhook', `No se pudo avisar a Discord: ${err.message}`))
}

const sendTest = (url) => send(url, {
  title: '✅ Prueba de CapiDeck',
  description: 'El webhook está bien configurado.',
  timestamp: new Date().toISOString(),
})

module.exports = { notifyChapter, sendTest, chapterEmbed }
