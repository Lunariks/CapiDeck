'use strict'

/* =========================================================
   Avisos de Discord: opciones de la subida, estilo en
   Ajustes y lista de avisos pendientes.
   ========================================================= */
const DISCORD_FIELDS = { name: '#prefDiscordName', avatar: '#prefDiscordAvatar', roleId: '#prefDiscordRole', color: '#prefDiscordColor', footer: '#prefDiscordFooter' }
const SCHEDULE_WARNING = 'El aviso saldrá a la hora programada solo si CapiDeck está abierto. Si cambias o borras la programación desde la web, CapiDeck no lo sabrá: cancela también el aviso en Ajustes → Discord.'

const discordPayload = () => ({ announce: $('#discordToggle').checked, note: $('#discordNote').value.trim() })

function renderDiscordHint() {
  const show = $('#discordToggle').checked && $('#scheduleToggle').checked
  $('#discordScheduleHint').textContent = SCHEDULE_WARNING
  $('#discordScheduleHint').hidden = !show
}

/** Al terminar de subir: envía o programa los avisos anotados. */
async function announceDiscord() {
  const res = await window.capi.discord.flush()
  if (!res.ok) return toast('warn', 'No se pudo avisar en Discord', res.error.message, 9000)
  const { sent = 0, scheduled = 0, failed = 0 } = res.data || {}
  if (scheduled) toast('warn', scheduled > 1 ? `${scheduled} avisos de Discord programados` : 'Aviso de Discord programado', SCHEDULE_WARNING, 15000)
  if (sent) toast('success', 'Anunciado en Discord', sent > 1 ? `${sent} avisos enviados.` : 'Aviso enviado.')
  if (failed) toast('warn', 'Un aviso de Discord falló', 'El capítulo sí se subió. Revisa Ajustes → Discord o el registro.', 9000)
}

function fillDiscordStyle(style) {
  for (const [key, id] of Object.entries(DISCORD_FIELDS)) $(id).value = style[key] || (key === 'color' ? '#ff00ff' : '')
}

const saveDiscordStyle = () => window.capi.settings.setDiscordStyle(Object.fromEntries(Object.entries(DISCORD_FIELDS).map(([key, id]) => [key, $(id).value.trim()])))

async function renderDiscordPending() {
  const res = await window.capi.discord.pending()
  const items = (res.ok && res.data) || []
  const box = $('#discordPending')
  if (!items.length) return box.replaceChildren(el('span', { class: 'hint', text: 'No hay avisos pendientes.' }))
  const act = async (fn, id) => {
    const out = await fn(id)
    if (!out.ok) toast('error', 'No se pudo enviar el aviso', out.error.message, 8000)
    renderDiscordPending()
  }
  box.replaceChildren(...items.map((a) => el('div', { class: 'discord-pending' },
    el('div', {},
      el('strong', { text: `${a.workTitle} · ${a.chapters}` }),
      el('small', { class: a.late ? 'late' : '', text: `${a.late ? (a.error ? 'Falló · ' : 'Atrasado · ') : ''}${new Date(a.sendAt).toLocaleString()}` })),
    el('button', { type: 'button', class: 'btn secondary small', text: 'Enviar ya', onclick: () => act(window.capi.discord.sendNow, a.id) }),
    el('button', { type: 'button', class: 'btn ghost small', text: 'Cancelar', onclick: () => act(window.capi.discord.cancel, a.id) }))))
}

function initDiscord() {
  $('#prefDiscordWebhook').addEventListener('input', async (e) => {
    prefs.discordWebhookUrl = e.target.value.trim()
    const res = await window.capi.settings.setDiscordWebhookUrl(prefs.discordWebhookUrl)
    if (!res.ok) toast('error', 'No se pudo guardar el webhook', res.error.message)
  })
  $('#showDiscordWebhookBtn').addEventListener('click', () => {
    const input = $('#prefDiscordWebhook')
    input.type = input.type === 'password' ? 'text' : 'password'
  })
  for (const id of Object.values(DISCORD_FIELDS)) $(id).addEventListener('input', saveDiscordStyle)
  $('#discordToggle').addEventListener('change', renderDiscordHint)
  $('#scheduleToggle').addEventListener('change', renderDiscordHint)
  // Aviso al arrancar si quedaron avisos sin enviar mientras la app estaba cerrada.
  window.capi.discord.pending().then((res) => {
    const late = ((res.ok && res.data) || []).filter((a) => a.late).length
    if (late) toast('warn', `${late} aviso(s) de Discord sin enviar`, 'Decide en Ajustes → Discord si enviarlos o cancelarlos.', 12000)
  })
}
