'use strict'

/* =========================================================
   Selector flotante de obra (Varios capítulos e Importar de web).
   ========================================================= */

/* ---------- Selector flotante de obra ---------- */

let pickerTargets = []
let pickerIndex = 0
let pickerOnPick = null // otro uso del selector (p. ej. «Importar de web»)
let pickerAnchor = null
let pickerRemoteWorks = []
let pickerRemoteBusy = false
let pickerRemoteError = ''
let pickerRemoteSeq = 0
let pickerRemoteTimer = null

function pickerBaseWorks() {
  const out = []
  const seen = new Set()
  const sources = [
    state.selectedWork,
    ...state.works,
    ...(typeof knownWorks !== 'undefined' ? knownWorks.values() : []),
  ]
  for (const w of sources) {
    if (!w || w.id == null) continue
    const k = String(w.id)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(w)
  }
  return out
}

function pickerWorks() {
  const raw = ($('#workPickerSearch')?.value || '').trim()
  const hint = typeof extractWorkIdHint === 'function' ? extractWorkIdHint(raw) : null
  const local = pickerBaseWorks().filter((w) => (typeof matchesWorkQuery === 'function'
    ? matchesWorkQuery(w, raw)
    : (!raw || normTitle(`${w.title} ${w.alternativeTitle || ''} ${w.slug || ''} ${w.id || ''}`).includes(normTitle(raw)))))
  const out = local.slice()
  const seen = new Set(out.map((w) => String(w.id)))
  if (searchesRemote() && raw.length >= 2 && pickerRemoteWorks.length) {
    for (const r of pickerRemoteWorks) {
      if (!r || r.id == null) continue
      const k = String(r.id)
      if (seen.has(k)) continue
      seen.add(k)
      out.push(r)
    }
  }
  if (hint) {
    const h = hint.toLowerCase()
    const idx = out.findIndex((w) => String(w.id).toLowerCase() === h || String(w.slug || '').toLowerCase() === h)
    if (idx > 0) {
      const [exact] = out.splice(idx, 1)
      out.unshift(exact)
    }
  }
  return out
}

function positionWorkPicker() {
  const pop = $('#workPicker')
  if (!pop || pop.hidden || !pickerAnchor) return
  const r = pickerAnchor.getBoundingClientRect()
  const w = pop.offsetWidth
  const h = pop.offsetHeight
  const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8)
  const below = r.bottom + 6 + h < window.innerHeight - 8
  pop.style.left = `${left}px`
  pop.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - h - 6)}px`
}

async function runPickerRemoteSearch(q, seq) {
  if (typeof isPaused === 'function' && isPaused(state.platform)) {
    pickerRemoteBusy = false
    pickerRemoteWorks = []
    return []
  }
  try {
    const label = plat().label
    const res = await window.capi.platform.searchCatalog(state.platform, q)
    if (seq !== pickerRemoteSeq) return []
    pickerRemoteBusy = false
    if (!res.ok) {
      pickerRemoteWorks = []
      pickerRemoteError = res.error?.message || `No se pudo buscar en ${label}.`
      if (/session_expired$/.test(res.error?.code || '')) handleApiError(res.error, `No se pudo buscar en ${label}`)
      renderWorkPicker()
      positionWorkPicker()
      return []
    }
    pickerRemoteError = ''
    pickerRemoteWorks = Array.isArray(res.data) ? res.data : []
    if (typeof rememberKnownWorks === 'function') rememberKnownWorks(pickerRemoteWorks)
    pickerIndex = 0
    renderWorkPicker()
    positionWorkPicker()
    return pickerRemoteWorks
  } catch (err) {
    if (seq !== pickerRemoteSeq) return []
    pickerRemoteBusy = false
    pickerRemoteWorks = []
    pickerRemoteError = err?.message || `No se pudo buscar en ${plat().label}.`
    renderWorkPicker()
    positionWorkPicker()
    return []
  }
}

function schedulePickerRemoteSearch() {
  clearTimeout(pickerRemoteTimer)
  const raw = ($('#workPickerSearch')?.value || '').trim()
  const seq = ++pickerRemoteSeq
  pickerRemoteError = ''
  if (!searchesRemote() || raw.length < 2) {
    pickerRemoteWorks = []
    pickerRemoteBusy = false
    if (state.hasKey && !pickerBaseWorks().length && !state.worksLoading && typeof loadWorks === 'function') {
      loadWorks()
    }
    return
  }
  pickerRemoteBusy = true
  pickerRemoteTimer = setTimeout(() => { runPickerRemoteSearch(raw, seq) }, 280)
}

function renderWorkPicker() {
  const list = $('#workPickerList')
  if (!list) return
  list.innerHTML = ''
  const works = pickerWorks()
  pickerIndex = Math.min(pickerIndex, Math.max(0, works.length - 1))
  const current = new Set(pickerTargets.map((i) => (i.workId == null ? null : String(i.workId))))
  if (!works.length) {
    const msg = pickerRemoteBusy
      ? `Buscando en ${plat().label}…`
      : pickerRemoteError
        ? pickerRemoteError
        : state.worksLoading
          ? 'Cargando obras…'
          : (searchesRemote() && ($('#workPickerSearch')?.value || '').trim().length < 2
            ? 'Escribe al menos 2 letras, un slug o el ID de la obra.'
            : 'No hay obras que coincidan.')
    list.append(el('li', { class: 'empty', text: msg }))
    return
  }
  works.forEach((w, i) => {
    list.append(el('li', {
      role: 'option',
      'aria-selected': String(current.size === 1 && current.has(String(w.id))),
      class: i === pickerIndex ? 'active' : '',
      onmousemove: () => { if (pickerIndex !== i) { pickerIndex = i; $$('#workPickerList li[role="option"]').forEach((li, j) => li.classList.toggle('active', j === i)) } },
      onclick: () => choosePickerWork(w),
    }, coverImg(w), el('div', { class: 'work-text' },
      el('span', { class: 'work-title', text: w.title, title: w.title }), workMeta(w)),
    typeof noneOneOpenButton === 'function' ? noneOneOpenButton(w, { compact: true }) : null))
  })
  if (pickerRemoteBusy) {
    list.append(el('li', { class: 'empty', text: `Buscando más en ${plat().label}…` }))
  }
}

function openWorkPicker(anchor, items, onPick = null) {
  if (state.uploading && !onPick) return
  if (typeof isPaused === 'function' && isPaused(state.platform) && !onPick) return
  pickerTargets = items
  pickerOnPick = onPick
  pickerAnchor = anchor
  pickerIndex = 0
  clearTimeout(pickerRemoteTimer)
  pickerRemoteWorks = []
  pickerRemoteBusy = false
  pickerRemoteError = ''
  pickerRemoteSeq++
  const pop = $('#workPicker')
  const search = $('#workPickerSearch')
  search.placeholder = searchesRemote() ? 'Buscar obra, slug o ID…' : 'Buscar obra…'
  search.value = ''
  if (state.hasKey && !state.works.length && !state.worksLoading && typeof loadWorks === 'function') {
    loadWorks()
  }
  renderWorkPicker()
  pop.hidden = false
  positionWorkPicker()
  search.focus()
}

function closeWorkPicker() {
  clearTimeout(pickerRemoteTimer)
  pickerRemoteSeq++
  pickerRemoteBusy = false
  pickerRemoteWorks = []
  pickerRemoteError = ''
  pickerAnchor = null
  $('#workPicker').hidden = true
  pickerTargets = []
  pickerOnPick = null
}

async function choosePickerWork(work) {
  const items = pickerTargets
  const onPick = pickerOnPick
  closeWorkPicker()
  const hadMissing = new Set(items.filter((i) => i.status !== 'done' && (i.workId == null || !workById(i.workId))))
  const remembered = typeof rememberWork === 'function' ? rememberWork(work) : work
  if (onPick) return onPick(remembered)
  const moved = items.filter((i) => i.status !== 'done' && (String(i.workId) !== String(remembered.id) || hadMissing.has(i))).length
  await assignWork(items, remembered)
  if (!state.selectedWork && !isImportWindow && typeof selectWork === 'function') {
    selectWork(remembered, { refreshChapters: false })
  }
  if (moved) toast('success', `${plural(moved, 'capítulo', 'capítulos')} en «${remembered.title}»`)
}

function initWorkPicker() {
  on('worksLoaded', () => {
    if (!$('#workPicker').hidden) { renderWorkPicker(); positionWorkPicker() }
  })
  on('scanChanged', () => {
    clearTimeout(pickerRemoteTimer)
    pickerRemoteWorks = []
    pickerRemoteBusy = false
    pickerRemoteError = ''
    pickerRemoteSeq++
    if (!$('#workPicker').hidden) closeWorkPicker()
  })
  $('#workPickerSearch').addEventListener('input', () => {
    pickerIndex = 0
    schedulePickerRemoteSearch()
    renderWorkPicker()
    positionWorkPicker()
  })
  $('#workPickerSearch').addEventListener('keydown', async (e) => {
    const works = pickerWorks()
    if (e.key === 'ArrowDown') { e.preventDefault(); pickerIndex = Math.min(works.length - 1, pickerIndex + 1); renderWorkPicker() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pickerIndex = Math.max(0, pickerIndex - 1); renderWorkPicker() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      const raw = ($('#workPickerSearch')?.value || '').trim()
      if (searchesRemote() && raw.length >= 2 && (!works.length || pickerRemoteBusy)) {
        clearTimeout(pickerRemoteTimer)
        pickerRemoteBusy = true
        const seq = ++pickerRemoteSeq
        renderWorkPicker()
        const fetched = await runPickerRemoteSearch(raw, seq)
        if ($('#workPicker').hidden) return
        const next = pickerWorks()
        const hint = typeof extractWorkIdHint === 'function' ? extractWorkIdHint(raw) : null
        const exact = hint
          ? next.find((w) => String(w.id).toLowerCase() === hint.toLowerCase() || String(w.slug || '').toLowerCase() === hint.toLowerCase())
          : null
        const chosen = exact || (fetched.length === 1 ? fetched[0] : next[0])
        if (chosen) await choosePickerWork(chosen)
        return
      }
      if (works[pickerIndex]) await choosePickerWork(works[pickerIndex])
      return
    }
    else if (e.key === 'Escape') { e.stopPropagation(); closeWorkPicker() }
    else return
    $$('#workPickerList li[role="option"]')[pickerIndex]?.scrollIntoView({ block: 'nearest' })
  })
  document.addEventListener('mousedown', (e) => {
    if (!$('#workPicker').hidden && !$('#workPicker').contains(e.target)) closeWorkPicker()
  })
  window.addEventListener('resize', closeWorkPicker)
  $('#batchList')?.addEventListener('scroll', closeWorkPicker, { passive: true })
}
