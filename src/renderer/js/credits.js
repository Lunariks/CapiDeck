'use strict'

/* =========================================================
   Hojas de créditos (inicio y finales):
   - El orden y la posición se configuran únicamente en Ajustes.
   - En la pantalla de subida solo se encienden o apagan (#creditsToggle),
     manteniendo sincronizado #prefCreditsDefault.
   ========================================================= */
const credits = { list: [], max: 3, defaultOn: true }

const creditScanScopeKey = () => `scan:${state.platform}:${accountKey() || 'default'}`
const creditWorkScopeKey = (workId = state.selectedWork?.id) => (
  workId != null ? `work:${state.platform}:${accountKey() || 'default'}:${workId}` : creditScanScopeKey()
)
const creditScopeKeys = (workId = state.selectedWork?.id) => {
  const keys = [creditScanScopeKey(), '']
  if (workId != null) keys.unshift(creditWorkScopeKey(workId))
  return [...new Set(keys)]
}
const creditFilter = (workId = state.selectedWork?.id) => ({ scopeKeys: creditScopeKeys(workId) })

const startSheets = (list = credits.list) => list.filter((s) => s.slot === 'start')
const endSheets = (list = credits.list) => list.filter((s) => s.slot !== 'start')

/** Estado del interruptor, para el registro de diagnóstico. */
const creditsUiState = () => ({
  on: $('#creditsToggle').checked,
  disabled: $('#creditsToggle').disabled,
  sheets: credits.list.length,
  start: startSheets().length,
  end: endSheets().length,
})
const creditsPayload = () => Boolean($('#creditsToggle').checked && credits.list.length > 0)

function renderCreditsToggle() {
  const n = credits.list.length
  const ns = startSheets().length
  const ne = endSheets().length
  const toggle = $('#creditsToggle')
  const mdToggle = $('#mdCreditsToggle')
  toggle.disabled = n === 0
  if (n === 0) toggle.checked = false
  if (mdToggle) {
    mdToggle.disabled = n === 0
    mdToggle.checked = toggle.checked
  }
  const desc = !n
    ? 'Aún no tienes hojas guardadas. Créalas o agrégalas en Gestionar.'
    : `Activas: ${[ns ? `${ns} inicio` : '', ne ? `${ne} ${ne === 1 ? 'final' : 'finales'}` : ''].filter(Boolean).join(' · ')}. El orden y la posición se cambian en Ajustes.`
  $('#creditsDesc').textContent = desc
  const mdDesc = $('#mdCreditsDesc')
  if (mdDesc) mdDesc.textContent = desc
}

function buildCreditRow(s, i, groupList) {
  const isStart = s.slot === 'start'
  const metaParts = [`Hoja ${i + 1}`, formatBytes(s.size)]
  const scopeBadge = el('span', {
    class: `credit-scope-badge${s.scope === 'work' ? '' : ' scan'}`,
    text: s.scope === 'work' ? 'Obra' : 'Scan',
  })

  let positionRow = null
  if (isStart) {
    const posSelect = el('select', {
      class: 'credit-pos-select',
      'aria-label': `Posición de ${s.name}`,
      onchange: (e) => {
        const position = e.target.value === 'after' ? 'after' : 'first'
        pageInput.hidden = position !== 'after'
        updateCreditPosition(s.id, { position, afterPage: Number(pageInput.value) || 1 })
      },
    },
    el('option', { value: 'first', text: 'Primera página', selected: s.position !== 'after' }),
    el('option', { value: 'after', text: 'Después de la página', selected: s.position === 'after' }))

    const pageInput = el('input', {
      type: 'number',
      min: '1',
      step: '1',
      class: 'credit-pos-page',
      value: String(s.afterPage || 1),
      hidden: s.position !== 'after',
      'aria-label': `Número de página tras la que insertar ${s.name}`,
      onchange: (e) => {
        const n = Math.max(1, Math.floor(Number(e.target.value) || 1))
        e.target.value = String(n)
        updateCreditPosition(s.id, { position: 'after', afterPage: n })
      },
    })
    positionRow = el('div', { class: 'credit-pos-row' }, posSelect, pageInput)
  } else {
    positionRow = el('div', { class: 'credit-pos-row' },
      el('span', { class: 'credit-pos-fixed', text: 'Última página' }))
  }

  return el('div', { class: 'credit-item' },
    el('img', { class: 'credit-thumb', src: s.url, alt: '' }),
    el('div', { class: 'credit-meta' },
      el('span', { class: 'credit-name', text: s.name, title: s.name }),
      el('div', { class: 'credit-item-meta-row' },
        scopeBadge,
        el('span', { class: 'hint', text: metaParts.join(' · ') })),
      positionRow),
    el('div', { class: 'credit-actions' },
      el('button', { type: 'button', class: 'icon-btn small ghost', title: 'Subir', disabled: i === 0, html: '<svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></svg>', onclick: () => moveCredit(s.id, -1) }),
      el('button', { type: 'button', class: 'icon-btn small ghost', title: 'Bajar', disabled: i === groupList.length - 1, html: '<svg viewBox="0 0 24 24"><path d="m6 10 6 6 6-6"/></svg>', onclick: () => moveCredit(s.id, 1) }),
      el('button', { type: 'button', class: 'icon-btn small ghost', title: 'Quitar', html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>', onclick: () => removeCredit(s.id) })))
}

function renderCreditsPrefs() {
  const startList = startSheets()
  const endList = endSheets()
  const startBox = $('#creditsStartList')
  const endBox = $('#creditsEndList')
  if (startBox) startBox.replaceChildren(...startList.map((s, i) => buildCreditRow(s, i, startList)))
  if (endBox) endBox.replaceChildren(...endList.map((s, i) => buildCreditRow(s, i, endList)))

  const scopeHint = $('#creditsScopeHint')
  if (scopeHint) {
    scopeHint.textContent = state.selectedWork
      ? `Obra activa: «${state.selectedWork.title}» (${plat().label}). Se muestran sus hojas y las del scan.`
      : `Sin obra seleccionada: se muestran las hojas generales de ${plat().label}.`
  }

  const targetScopeKey = state.selectedWork ? creditWorkScopeKey() : creditScanScopeKey()
  const startInScope = startList.filter((s) => s.scopeKey === targetScopeKey).length
  const endInScope = endList.filter((s) => s.scopeKey === targetScopeKey).length
  $('#creditsStartCount').textContent = `${startList.length} ${startList.length === 1 ? 'hoja' : 'hojas'}`
  $('#creditsEndCount').textContent = `${endList.length} ${endList.length === 1 ? 'hoja' : 'hojas'}`
  $('#creditsStartAdd').disabled = startInScope >= credits.max
  $('#creditsStartCreate').disabled = startInScope >= credits.max
  $('#creditsEndAdd').disabled = endInScope >= credits.max
  $('#creditsEndCreate').disabled = endInScope >= credits.max
}

function applyCredits(data, { keepToggle = true } = {}) {
  credits.list = data.list || []
  if (data.max) credits.max = data.max
  const before = $('#creditsToggle').checked
  renderCreditsToggle()
  const nextChecked = credits.list.length ? (keepToggle ? before : credits.defaultOn) : false
  if (credits.list.length) $('#creditsToggle').checked = nextChecked
  const mdToggle = $('#mdCreditsToggle')
  if (mdToggle) mdToggle.checked = $('#creditsToggle').checked
  renderCreditsPrefs()
}

async function refreshCredits({ first = false } = {}) {
  const res = await window.capi.credits.list(creditFilter())
  if (res.ok) applyCredits(res.data, { keepToggle: !first })
}

async function addCredits(slot = 'end') {
  const isWork = Boolean(state.selectedWork)
  const scopeKey = isWork ? creditWorkScopeKey() : creditScanScopeKey()
  const res = await window.capi.credits.pick({
    slot,
    position: slot === 'start' ? 'first' : 'last',
    afterPage: 1,
    scope: isWork ? 'work' : 'scan',
    scopeKey,
    filter: creditFilter(),
  })
  if (!res.ok) return toast('error', 'No se pudieron agregar las hojas', res.error.message)
  const turnOn = credits.list.length === 0 && (res.data.list || []).length > 0
  applyCredits(res.data)
  if (turnOn && credits.defaultOn) $('#creditsToggle').checked = true
  const { skipped = [] } = res.data
  if (skipped.length) toast('warn', 'Algunas hojas no se agregaron', skipped.map((s) => `${s.name}: ${s.reason}`).join(' '), 8000)
}

async function updateCreditPosition(id, pos) {
  const res = await window.capi.credits.updatePosition(id, pos, creditFilter())
  if (!res.ok) return toast('error', 'No se pudo actualizar la posición', res.error.message)
  applyCredits(res.data)
}

async function removeCredit(id) {
  const res = await window.capi.credits.remove(id, creditFilter())
  if (!res.ok) return toast('error', 'No se pudo quitar la hoja', res.error.message)
  applyCredits(res.data)
}

async function moveCredit(id, delta) {
  const res = await window.capi.credits.move(id, delta, creditFilter())
  if (!res.ok) return toast('error', 'No se pudo mover la hoja', res.error.message)
  applyCredits(res.data)
}

/**
 * Resuelve las hojas aplicables para una obra y capítulo concretos.
 * Si una hoja de inicio tiene template.autoChapter, la genera al vuelo con el número de capítulo real.
 */
async function resolveCreditsForChapter({ workId, work, chapterNumber } = {}) {
  if (!$('#creditsToggle')?.checked) return []
  const res = await window.capi.credits.list(creditFilter(workId))
  if (!res.ok || !Array.isArray(res.data?.list)) return []
  const sheets = res.data.list
  const out = []
  for (const s of sheets) {
    if (s.slot === 'start' && s.template?.showChapter && s.template?.autoChapter && typeof renderTemplateToDataUrl === 'function' && chapterNumber != null) {
      try {
        const rendered = await renderTemplateToDataUrl(s.template, {
          chapterNumber,
          coverUrl: work?.coverUrl || work?.cover || null,
          scanName: s.template.scanName || (typeof ceActiveScanName === 'function' ? ceActiveScanName() : null),
          scanAvatar: typeof ceActiveScanAvatar === 'function' ? ceActiveScanAvatar() : null,
        })
        const saved = await window.capi.credits.saveGenerated({
          dataUrl: rendered.dataUrl,
          format: rendered.format,
          name: s.name,
          slot: s.slot,
          position: s.position,
          afterPage: s.afterPage,
          scope: s.scope,
          scopeKey: s.scopeKey,
          temporary: true,
        })
        if (saved.ok && saved.data?.path) {
          out.push({ path: saved.data.path, slot: s.slot, position: s.position, afterPage: s.afterPage })
          continue
        }
      } catch { /* fallback a la imagen guardada */ }
    }
    out.push({ path: s.path, slot: s.slot, position: s.position, afterPage: s.afterPage })
  }
  return out
}

function initCredits() {
  initCreditEditor()
  $('#creditsStartAdd').addEventListener('click', () => addCredits('start'))
  $('#creditsEndAdd').addEventListener('click', () => addCredits('end'))
  $('#creditsStartCreate').addEventListener('click', () => openCreditEditor('start'))
  $('#creditsEndCreate').addEventListener('click', () => openCreditEditor('end'))
  const mainToggle = $('#creditsToggle')
  const mdToggle = $('#mdCreditsToggle')
  mainToggle.addEventListener('change', () => { if (mdToggle) mdToggle.checked = mainToggle.checked })
  if (mdToggle) mdToggle.addEventListener('change', () => { mainToggle.checked = mdToggle.checked })
  const mdManage = $('#mdCreditsManage')
  if (mdManage) mdManage.addEventListener('click', () => $('#prefsBtn').click())
  $('#creditsManage').addEventListener('click', () => $('#prefsBtn').click())
  $('#prefCreditsDefault').addEventListener('change', async (e) => {
    credits.defaultOn = e.target.checked
    if (credits.list.length) {
      mainToggle.checked = credits.defaultOn
      if (mdToggle) mdToggle.checked = credits.defaultOn
    }
    const res = await window.capi.settings.setCreditsDefault(e.target.checked)
    if (!res.ok) toast('error', 'No se pudo guardar el ajuste', res.error.message)
  })
  on('workSelected', () => refreshCredits())
  on('scanChanged', () => refreshCredits())
  on('platformChanged', () => refreshCredits())
  window.capi.settings.get().then((res) => {
    if (res.ok) credits.defaultOn = res.data.creditsDefault !== false
    $('#prefCreditsDefault').checked = credits.defaultOn
    refreshCredits({ first: true })
  })
}
