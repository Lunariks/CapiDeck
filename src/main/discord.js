/**
 * Mensajes de Discord por webhook: diseño del aviso y envío.
 * La URL del webhook es secreta (quien la tenga puede publicar en el canal): no se registra.
 */
const WEBHOOK = /^https:\/\/((ptb|canary)\.)?discord(app)?\.com\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+(\?.*)?$/
const TIMEOUT_MS = 10e3
const DEFAULTS = { name: '', avatar: '', roleId: '', color: '#ff00ff', footer: '¡No olvides dejar tu reacción!' }

const cut = (text, max) => String(text).slice(0, max)
const isHttps = (url) => /^https:\/\/\S+$/.test(url || '')

/** Estilo guardado, solo con valores que Discord acepta. */
function style(saved = {}) {
  const text = (key, max) => cut(saved[key] ?? DEFAULTS[key], max).trim()
  return {
    name: text('name', 80),
    avatar: isHttps(saved.avatar) ? saved.avatar.trim() : '',
    roleId: /^\d{5,25}$/.test(String(saved.roleId || '').trim()) ? String(saved.roleId).trim() : '',
    color: /^#[0-9a-f]{6}$/i.test(saved.color || '') ? saved.color : DEFAULTS.color,
    footer: text('footer', 200),
  }
}

/** [3,4,5] → «3 al 5»; [3,4,7] → «3, 4 y 7». */
function joinNumbers(numbers) {
  const list = [...new Set(numbers.map(Number))].sort((a, b) => a - b)
  if (list.length > 2 && list.every((n, i) => !i || n === list[i - 1] + 1)) return `${list[0]} al ${list.at(-1)}`
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list.at(-1)}` : String(list[0] ?? '')
}

function chapterLabel(chapters) {
  if (chapters.every((c) => c.oneshot)) return { short: 'Oneshot', note: '¡Nuevo oneshot!' }
  const normal = chapters.filter((c) => !c.extra).map((c) => c.number)
  const extra = chapters.filter((c) => c.extra).map((c) => c.number)
  return {
    short: [normal.length && `Cap. ${joinNumbers(normal)}`, extra.length && `Extra ${joinNumbers(extra)}`].filter(Boolean).join(' + '),
    note: normal.length + extra.length === 1
      ? `Nuevo ${extra.length ? 'extra' : 'cap'} ${normal[0] ?? extra[0]}!!!`
      : `Nuevos ${normal.length ? 'caps' : 'extras'} ${joinNumbers(normal.length ? normal : extra)}!!!`,
  }
}

/**
 * data: { workTitle, chapters: [{number, extra}], links: [{name, url}], cover, format, status, note }
 * ping: false en la prueba, para no mencionar a nadie.
 */
function buildMessage(data, saved, { ping = true } = {}) {
  const s = style(saved)
  const label = chapterLabel(data.chapters)
  const avatar = s.avatar || undefined
  // Una línea por plataforma: así se ven todas las opciones para leer.
  const links = data.links.map((l) => `${isHttps(l.url) ? '📖' : '▫️'} ${isHttps(l.url) ? `[**Leer en ${l.name}** →](${l.url.replace(/\)/g, '%29')})` : `**${l.name}**`}`).join('\n')
  const note = cut(data.note?.trim() || label.note, 500).replace(/\n+/g, ' ')
  const field = (name, value) => value && { name, value: `**${cut(value, 1000)}**`, inline: true }
  const dot = { 'En emisión': '🟢', Finalizado: '🔵', 'En pausa': '🟠' }
  const status = data.status && `${dot[data.status] || '⚪'} ${data.status}`
  const many = data.chapters.length > 1
  const headline = many ? '¡Nuevos capítulos publicados!' : '¡Nuevo capítulo publicado!'
  const role = ping && s.roleId
  return {
    ...(s.name ? { username: s.name } : {}),
    ...(avatar ? { avatar_url: avatar } : {}),
    content: `📢 ${role ? `<@&${s.roleId}> ` : ''}**${headline}**`,
    // Solo puede mencionar al rol configurado: nunca @everyone desde un título o una nota.
    allowed_mentions: { parse: [], roles: role ? [s.roleId] : [] },
    embeds: [{
      ...(s.name ? { author: { name: cut(`${s.name.toUpperCase()} • ACTUALIZACIÓN`, 256), icon_url: avatar } } : {}),
      title: cut(data.workTitle || 'Obra sin título', 256),
      ...(isHttps(data.links[0]?.url) ? { url: data.links[0].url } : {}),
      description: `> *${note}*\n\n### 🆕 ${label.short} · ya disponible\n${data.links.length > 1 ? `-# Disponible en ${data.links.length} plataformas\n` : ''}${links}`,
      color: parseInt(s.color.slice(1), 16),
      // Con portada grande no se repite el logo (ya va en el autor y el pie).
      ...(avatar && !isHttps(data.cover) ? { thumbnail: { url: avatar } } : {}),
      fields: [field('📚 Formato', data.format), field('🌐 Estado', status)].filter(Boolean),
      ...(isHttps(data.cover) ? { image: { url: data.cover } } : {}),
      timestamp: new Date().toISOString(),
      ...(s.name || s.footer ? { footer: { text: [s.name, s.footer].filter(Boolean).join(' • '), icon_url: avatar } } : {}),
    }],
  }
}

async function send(url, message) {
  if (!WEBHOOK.test(String(url || ''))) throw new Error('La URL no es un webhook de Discord válido.')
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Discord respondió ${res.status}: ${cut(await res.text().catch(() => ''), 200)}`)
}

/** Ejemplo con el diseño real, sin mencionar al rol. */
const sendTest = (url, saved) => send(url, buildMessage({
  workTitle: 'Prueba de CapiDeck',
  chapters: [{ number: 1 }],
  links: [{ name: 'LectorXD', url: 'https://lectorxd.com' }, { name: 'CapibaraTraductor', url: 'https://capibaratraductor.com' }],
  format: 'Manga',
  status: 'En emisión',
  note: 'Así se verán tus avisos.',
}, saved, { ping: false }))

module.exports = { WEBHOOK, style, joinNumbers, buildMessage, send, sendTest }
