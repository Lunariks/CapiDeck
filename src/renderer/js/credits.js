'use strict'

/* =========================================================
   Hojas de créditos: hasta 3 imágenes guardadas en Ajustes que
   se añaden al final de cada capítulo si el interruptor de
   «Publicación» está encendido.
   ========================================================= */
const credits = { list: [], max: 3, defaultOn: true }

/** Estado del interruptor, para el registro de diagnóstico (ayuda a saber por qué se subieron o no las hojas). */
const creditsUiState = () => ({ on: $('#creditsToggle').checked, disabled: $('#creditsToggle').disabled, sheets: credits.list.length })
// Ojo: al subir, la interfaz bloquea todos los controles (también este interruptor), así que no se mira «disabled»:
// vale que esté encendido y que existan hojas guardadas.
const creditsPayload = () => Boolean($('#creditsToggle').checked && credits.list.length > 0)

function renderCreditsToggle() {
  const n = credits.list.length
  const toggle = $('#creditsToggle')
  toggle.disabled = n === 0
  if (n === 0) toggle.checked = false
  $('#creditsDesc').textContent = n
    ? `Se añaden al final del capítulo: ${n} ${n === 1 ? 'hoja' : 'hojas'}.`
    : 'Aún no tienes hojas guardadas. Agrégalas en Gestionar (hasta 3) y se añadirán solas.'
}

function renderCreditsPrefs() {
  const box = $('#creditsList')
  box.replaceChildren(...credits.list.map((s, i) => el('div', { class: 'credit-item' },
    el('img', { class: 'credit-thumb', src: s.url, alt: '' }),
    el('div', { class: 'credit-meta' },
      el('span', { class: 'credit-name', text: s.name, title: s.name }),
      el('span', { class: 'hint', text: `Hoja ${i + 1} · ${formatBytes(s.size)}` })),
    el('div', { class: 'credit-actions' },
      el('button', { type: 'button', class: 'icon-btn small ghost', title: 'Subir', disabled: i === 0, html: '<svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></svg>', onclick: () => moveCredit(s.id, -1) }),
      el('button', { type: 'button', class: 'icon-btn small ghost', title: 'Bajar', disabled: i === credits.list.length - 1, html: '<svg viewBox="0 0 24 24"><path d="m6 10 6 6 6-6"/></svg>', onclick: () => moveCredit(s.id, 1) }),
      el('button', { type: 'button', class: 'icon-btn small ghost', title: 'Quitar', html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>', onclick: () => removeCredit(s.id) })))))
  $('#creditsCount').textContent = `${credits.list.length} de ${credits.max}`
  $('#creditsAdd').disabled = credits.list.length >= credits.max
}

function applyCredits(data, { keepToggle = true } = {}) {
  credits.list = data.list || []
  if (data.max) credits.max = data.max
  const before = $('#creditsToggle').checked
  renderCreditsToggle()
  if (credits.list.length && !keepToggle) $('#creditsToggle').checked = credits.defaultOn
  else if (credits.list.length) $('#creditsToggle').checked = before
  renderCreditsPrefs()
}

async function refreshCredits({ first = false } = {}) {
  const res = await window.capi.credits.list()
  if (res.ok) applyCredits(res.data, { keepToggle: !first })
}

async function addCredits() {
  const res = await window.capi.credits.pick()
  if (!res.ok) return toast('error', 'No se pudieron agregar las hojas', res.error.message)
  const turnOn = credits.list.length === 0 && res.data.list.length > 0
  applyCredits(res.data)
  if (turnOn && credits.defaultOn) $('#creditsToggle').checked = true
  const { skipped = [] } = res.data
  if (skipped.length) toast('warn', 'Algunas hojas no se agregaron', skipped.map((s) => `${s.name}: ${s.reason}`).join(' '), 8000)
}

async function removeCredit(id) {
  const res = await window.capi.credits.remove(id)
  if (!res.ok) return toast('error', 'No se pudo quitar la hoja', res.error.message)
  applyCredits(res.data)
}

async function moveCredit(id, delta) {
  const res = await window.capi.credits.move(id, delta)
  if (!res.ok) return toast('error', 'No se pudo mover la hoja', res.error.message)
  applyCredits(res.data)
}

function initCredits() {
  $('#creditsAdd').addEventListener('click', addCredits)
  $('#creditsManage').addEventListener('click', () => $('#prefsBtn').click())
  $('#prefCreditsDefault').addEventListener('change', async (e) => {
    credits.defaultOn = e.target.checked
    if (credits.list.length) $('#creditsToggle').checked = credits.defaultOn
    const res = await window.capi.settings.setCreditsDefault(e.target.checked)
    if (!res.ok) toast('error', 'No se pudo guardar el ajuste', res.error.message)
  })
  window.capi.settings.get().then((res) => {
    if (res.ok) credits.defaultOn = res.data.creditsDefault !== false
    $('#prefCreditsDefault').checked = credits.defaultOn
    refreshCredits({ first: true })
  })
}
