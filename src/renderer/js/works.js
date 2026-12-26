'use strict'

/* =========================================================
   Obras del scan activo: selector, capítulos de cada obra y extras.
   ========================================================= */

function coverImg(work, cls = 'cover') {
  return work.coverUrl
    ? el('img', { class: cls, src: work.coverUrl, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: state.platform === 'manhwaweb' ? 'origin' : 'no-referrer', onerror: (e) => e.target.replaceWith(el('div', { class: cls })) })
    : el('div', { class: cls })
}

const NONEONE_PUBLIC_BASE = 'https://www.noneonescan.xyz'
const ICON_EXTERNAL_SM = '<svg viewBox="0 0 24 24"><path d="M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>'

function noneOneApprovalTag(work) {
  if (state.platform !== 'noneone' || !work?.approvalStatus) return null
  const st = String(work.approvalStatus).toUpperCase()
  if (st === 'PENDING') {
    return el('span', {
      class: 'tag nn-pending',
      text: 'Pendiente',
      title: 'Pendiente de aprobación en /admin antes de verse pública en NoneOne.',
    })
  }
  if (st === 'REJECTED') {
    return el('span', {
      class: 'tag nn-rejected',
      text: 'Rechazada',
      title: 'Obra rechazada en la revisión de /admin en NoneOne.',
    })
  }
  if (st === 'APPROVED') {
    return el('span', {
      class: 'tag nn-approved',
      text: 'Aprobada',
      title: work.isPublished === false
        ? 'Obra aprobada en NoneOne (aún oculta hasta publicarse).'
        : 'Obra aprobada en NoneOne.',
    })
  }
  return null
}

function noneOneSeriesUrl(work) {
  if (state.platform !== 'noneone' || !work) return null
  const slug = typeof work.slug === 'string' ? work.slug.trim() : ''
  if (!slug) return null
  const st = work.approvalStatus ? String(work.approvalStatus).toUpperCase() : null
  if (st === 'PENDING' || st === 'REJECTED') return null
  if (work.isPublished === false) return null
  if (st === 'APPROVED' || work.isPublished === true) {
    return `${NONEONE_PUBLIC_BASE}/series/${encodeURIComponent(slug)}`
  }
  return null
}

function noneOneOpenButton(work, { compact = true } = {}) {
  const url = noneOneSeriesUrl(work)
  if (!url) return null
  if (compact) {
    return el('button', {
      type: 'button',
      class: 'icon-btn small ghost work-open-btn',
      title: 'Abrir en NoneOne',
      'aria-label': `Abrir «${work.title || work.slug}» en NoneOne`,
      html: ICON_EXTERNAL_SM,
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => {
        e.stopPropagation()
        window.capi.system.openExternal(url)
      },
    })
  }
  return el('button', {
    type: 'button',
    class: 'btn ghost small nn-open-btn',
    title: `Abrir ${url} en el navegador`,
    onclick: () => window.capi.system.openExternal(url),
  }, el('span', { class: 'nn-open-icon', html: ICON_EXTERNAL_SM }), 'Abrir en NoneOne')
}

function noneOneWorkBar(work) {
  if (state.platform !== 'noneone' || !work) return null
  const st = work.approvalStatus ? String(work.approvalStatus).toUpperCase() : null
  if (st === 'PENDING') {
    return el('div', { class: 'nn-work-bar pending', role: 'status' },
      el('span', { class: 'nn-work-bar-icon', html: ICONS.warn }),
      el('span', {
        class: 'nn-work-bar-text',
        text: 'Pendiente de aprobación: los capítulos se subirán con normalidad, pero la obra seguirá oculta hasta que el administrador la apruebe en /admin.',
      }),
    )
  }
  if (st === 'REJECTED') {
    return el('div', { class: 'nn-work-bar rejected', role: 'status' },
      el('span', { class: 'nn-work-bar-icon', html: ICONS.error }),
      el('span', {
        class: 'nn-work-bar-text',
        text: 'Obra rechazada en /admin: no se muestra en el catálogo público de NoneOne.',
      }),
    )
  }
  const url = noneOneSeriesUrl(work)
  if (url) {
    return el('div', { class: 'nn-work-bar approved' },
      el('span', { class: 'nn-work-bar-slug', text: `/series/${work.slug}`, title: url }),
      noneOneOpenButton(work, { compact: false }),
    )
  }
  if (st === 'APPROVED' && work.isPublished === false) {
    return el('div', { class: 'nn-work-bar draft' },
      el('span', { class: 'nn-work-bar-icon', html: ICONS.info }),
      el('span', {
        class: 'nn-work-bar-text',
        text: 'Obra aprobada en NoneOne (actualmente oculta hasta que se publique en la web).',
      }),
    )
  }
  return null
}

function workMeta(work) {
  // Mangation no da idioma ni total de capítulos: se muestra el último.
  const count = work.chapters != null ? `${formatNumber(work.chapters)} caps.` : work.lastChapter != null ? `último #${work.lastChapter}` : null
  const typeText = work.type ? (TYPE_LABEL[work.type] || TYPE_LABEL[String(work.type).toLowerCase()] || work.type) : null
  const meta = el('div', { class: 'work-meta' },
    work.language ? el('span', { class: 'tag', text: work.language }) : null,
    count ? el('span', { text: count }) : null,
    count && typeText ? el('span', { class: 'sep' }) : null,
    typeText ? el('span', { text: typeText }) : null,
  )
  if (work.joint) meta.prepend(el('span', { class: 'tag joint', text: 'Joint', title: `Obra en conjunto con otros scans · tu rol: ${work.joint.roleText}` }))
  if (work.joint && !work.joint.canUpload) meta.append(el('span', { class: 'tag private', text: 'Solo ver' }))
  if (work.adult) meta.append(el('span', { class: 'tag private', text: '+18' }))
  const nnTag = noneOneApprovalTag(work)
  if (nnTag) meta.append(nnTag)
  else if (work.inReview) meta.append(el('span', { class: 'tag review', text: 'En revisión' }))
  else if (work.isPublic === false || work.hidden) meta.append(el('span', { class: 'tag private', text: work.hidden ? 'Oculta' : 'Privada' }))
  return meta
}

const lastWorkKey = () => `lastWorkId:${accountKey()}`
const lastWorkSnapKey = () => `lastWorkSnap:${accountKey()}`

/* Registro compartido de obras vistas (listWorks + búsquedas remotas + obra elegida),
 * para que las obras elegidas del catálogo remoto de ManhwaWeb nunca desaparezcan de workById. */
const knownWorks = new Map()

function mergeWorkMeta(prev, next) {
  if (!prev) return { ...next }
  if (!next) return { ...prev }
  const coverUrl = next.coverUrl || next.cover || prev.coverUrl || prev.cover || null
  const lastChapter = next.lastChapter ?? prev.lastChapter ?? null
  const chapters = next.chapters ?? prev.chapters ?? lastChapter ?? null
  const altTitles = Array.isArray(next.altTitles) && next.altTitles.length
    ? next.altTitles
    : (Array.isArray(prev.altTitles) ? prev.altTitles : [])
  const fallbackSlug = state.platform === 'noneone' ? null : String(next.id || prev.id)
  return {
    ...prev,
    ...next,
    title: next.title || prev.title || String(next.id || prev.id),
    slug: next.slug || prev.slug || fallbackSlug,
    cover: coverUrl,
    coverUrl,
    altTitles,
    alternativeTitle: next.alternativeTitle || prev.alternativeTitle || null,
    lastChapter,
    chapters,
    approvalStatus: next.approvalStatus ?? prev.approvalStatus ?? null,
    isPublished: typeof next.isPublished === 'boolean'
      ? next.isPublished
      : (typeof prev.isPublished === 'boolean' ? prev.isPublished : null),
  }
}

function rememberKnownWorks(list) {
  if (!Array.isArray(list)) return
  for (const w of list) {
    if (!w || w.id == null) continue
    const k = String(w.id)
    knownWorks.set(k, mergeWorkMeta(knownWorks.get(k), w))
  }
}

function rememberWork(work) {
  if (!work || work.id == null) return null
  const k = String(work.id)
  const merged = mergeWorkMeta(knownWorks.get(k), work)
  knownWorks.set(k, merged)
  const idx = state.works.findIndex((w) => String(w.id) === k)
  if (idx >= 0) state.works[idx] = mergeWorkMeta(state.works[idx], merged)
  else state.works.unshift(merged)
  if (state.selectedWork && String(state.selectedWork.id) === k) {
    state.selectedWork = state.works.find((w) => String(w.id) === k) || merged
  }
  return state.works.find((w) => String(w.id) === k) || merged
}

function extractWorkIdHint(raw) {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return null
  const mdUrlMatch = /^https?:\/\/(?:www\.)?mangadex\.org\/title\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(trimmed)
  if (mdUrlMatch) return mdUrlMatch[1]
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) return trimmed
  const urlMatch = /^https?:\/\/(?:www\.)?manhwaweb\.com\/(manhwa|obra|manga|leer)\/([^/?#]+)/i.exec(trimmed)
  if (urlMatch) {
    let id = decodeURIComponent(urlMatch[2]).trim()
    if (urlMatch[1].toLowerCase() === 'leer') id = id.replace(/-\d+(?:[.,]\d+)?$/, '')
    return id || null
  }
  if (!/\s/.test(trimmed) && (/^[a-f0-9]{24}$/i.test(trimmed) || (/^[a-z0-9][a-z0-9._-]{2,}$/i.test(trimmed) && /[-_]|_\d{6,}$/.test(trimmed)))) {
    return trimmed
  }
  return null
}

function matchesWorkQuery(work, rawQuery) {
  const raw = String(rawQuery || '').trim()
  if (!raw) return true
  const hint = extractWorkIdHint(raw)
  const idLower = String(work?.id ?? '').toLowerCase()
  const slugLower = String(work?.slug ?? '').toLowerCase()
  if (hint) {
    const h = hint.toLowerCase()
    if (idLower === h || slugLower === h || idLower.includes(h) || slugLower.includes(h)) return true
  }
  const rawLower = raw.toLowerCase()
  if (idLower.includes(rawLower) || slugLower.includes(rawLower)) return true
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const qNorm = norm(hint ? hint.replace(/_\d{8,}$/, '') : raw)
  if (!qNorm) return true
  const hay = norm([
    work?.title,
    work?.alternativeTitle,
    ...(Array.isArray(work?.altTitles) ? work.altTitles : []),
    work?.slug,
    work?.id,
  ].filter(Boolean).join(' '))
  if (hay.includes(qNorm)) return true
  const tokens = qNorm.split(' ').filter(Boolean)
  return tokens.length > 0 && tokens.every((tok) => hay.includes(tok))
}

function readWorkSnapshot(expectedId) {
  if (!expectedId) return null
  try {
    const raw = localStorage.getItem(lastWorkSnapKey())
    if (!raw) return null
    const snap = JSON.parse(raw)
    if (snap && snap.id != null && String(snap.id) === String(expectedId)) return snap
  } catch { /* sin snapshot válido */ }
  return null
}

function saveWorkSnapshot(work) {
  if (!work || work.id == null) return
  try {
    localStorage.setItem(lastWorkSnapKey(), JSON.stringify({
      id: work.id,
      slug: work.slug ?? (state.platform === 'noneone' ? null : work.id),
      title: work.title,
      altTitles: Array.isArray(work.altTitles) ? work.altTitles : [],
      alternativeTitle: work.alternativeTitle || null,
      cover: work.cover || work.coverUrl || null,
      coverUrl: work.coverUrl || work.cover || null,
      url: work.url || null,
      lastChapter: work.lastChapter ?? null,
      chapters: work.chapters ?? null,
      type: work.type || null,
      status: work.status || null,
      approvalStatus: work.approvalStatus || null,
      isPublished: typeof work.isPublished === 'boolean' ? work.isPublished : null,
      adult: Boolean(work.adult),
    }))
  } catch { /* sin espacio en localStorage */ }
}

function preserveReferencedWorks(list) {
  const out = Array.isArray(list) ? list.slice() : []
  const present = new Set(out.map((w) => String(w.id)))
  const keepIds = new Set()
  if (state.selectedWork?.id != null) keepIds.add(String(state.selectedWork.id))
  if (typeof batch !== 'undefined' && Array.isArray(batch.items)) {
    for (const it of batch.items) {
      if (it.status !== 'done' && it.workId != null) keepIds.add(String(it.workId))
    }
  }
  if (typeof im !== 'undefined' && im?.workId != null) keepIds.add(String(im.workId))
  for (const id of keepIds) {
    if (present.has(id)) continue
    const ref = (state.selectedWork && String(state.selectedWork.id) === id ? state.selectedWork : null) || knownWorks.get(id)
    if (ref) {
      out.unshift(ref)
      present.add(id)
    }
  }
  return out
}

async function loadWorks() {
  if (!state.hasKey) return
  if (state.platform === 'mangadex' && typeof isPaused === 'function' && isPaused('mangadex')) return
  const gen = state.scanGen
  state.worksLoading = true
  $('#reloadWorks')?.classList.add('spin')
  renderWorkTrigger()
  const [meRes, worksRes] = await Promise.all([
    isCapibara() ? window.capi.api.me() : Promise.resolve({ ok: false }),
    platformApi.works(),
  ])
  if (gen !== state.scanGen) return // se cambió de scan o de plataforma mientras cargaba
  state.worksLoading = false
  $('#reloadWorks')?.classList.remove('spin')

  if (meRes.ok) { state.me = meRes.data; renderScanChip() }
  if (!worksRes.ok) {
    renderWorkTrigger()
    handleApiError(worksRes.error, 'No se pudieron cargar las obras')
    return
  }
  rememberKnownWorks(worksRes.data)
  const sorted = worksRes.data.slice().sort((a, b) =>
    (b.lastChapterAt || b.createdAt || '').localeCompare(a.lastChapterAt || a.createdAt || ''))
  state.works = preserveReferencedWorks(sorted)

  // La 1.0 guardaba una sola «última obra»; se usa como respaldo la primera vez.
  const remembered = localStorage.getItem(lastWorkKey()) || (isCapibara() ? localStorage.getItem('lastWorkId') : null)
  const keep = state.selectedWork && state.works.find((w) => String(w.id) === String(state.selectedWork.id))
  let pick = keep || state.works.find((w) => String(w.id) === String(remembered)) || null
  let restoredFromSnap = false
  if (!pick && remembered && searchesRemote()) {
    const snap = readWorkSnapshot(remembered)
    if (snap) {
      pick = rememberWork(snap)
      restoredFromSnap = true
    }
  }
  if (pick && !isImportWindow) {
    selectWork(pick, { refreshChapters: !keep })
    if (restoredFromSnap) {
      window.capi.platform.searchCatalog(state.platform, remembered).then((res) => {
        if (gen !== state.scanGen || !res.ok || !Array.isArray(res.data)) return
        rememberKnownWorks(res.data)
        const fresh = res.data.find((w) => String(w.id) === String(remembered))
        if (fresh) {
          rememberWork(fresh)
          saveWorkSnapshot(workById(remembered) || fresh)
          renderWorkTrigger()
          renderWorkList()
          renderWorkInfo()
        }
      }).catch(() => {})
    }
  } else {
    renderWorkTrigger()
  }
  renderWorkList()
  emit('worksLoaded')
}

function renderWorkTrigger() {
  if (typeof renderMangaWorkTrigger === 'function') renderMangaWorkTrigger()
  const v = $('#workValue')
  if (!v) return
  v.innerHTML = ''
  const w = state.selectedWork
  if (w) {
    v.append(coverImg(w, 'cover lg'), el('div', { class: 'work-text' },
      el('span', { class: 'work-title', text: w.title, title: w.title }), workMeta(w)))
  } else if (state.worksLoading) {
    v.append(el('div', { class: 'cover lg skeleton' }), el('div', { class: 'work-text', style: 'flex:1' },
      el('div', { class: 'skeleton', style: 'height:12px;width:70%' }),
      el('div', { class: 'skeleton', style: 'height:10px;width:40%' })))
  } else {
    v.append(el('span', { class: 'placeholder', text: state.hasKey ? 'Selecciona una obra…' : isCapibara() ? 'Agrega un scan para ver sus obras' : `Inicia sesión en ${plat().full} para ver tus obras` }))
  }
}

/* ManhwaWeb solo lista una parte de las obras: lo que se escribe se busca también en su catálogo. */
let remoteWorks = []
let remoteSeq = 0
let remoteTimer = null
let remoteBusy = false

function searchesRemote() {
  return state.platform === 'manhwaweb' || (state.platform === 'mangadex' && (typeof isPaused !== 'function' || !isPaused('mangadex')))
}

async function runRemoteSearch(q, seq) {
  const res = await window.capi.platform.searchCatalog(state.platform, q)
  if (seq !== remoteSeq) return []
  remoteBusy = false
  if (!res.ok) {
    if (/session_expired$/.test(res.error?.code || '')) handleApiError(res.error, `No se pudo buscar en ${plat().label}`)
    remoteWorks = []
    renderWorkList()
    return []
  }
  remoteWorks = Array.isArray(res.data) ? res.data : []
  rememberKnownWorks(remoteWorks)
  activeIndex = 0
  renderWorkList()
  return remoteWorks
}

function scheduleRemoteSearch() {
  clearTimeout(remoteTimer)
  const q = $('#workSearch').value.trim()
  const seq = ++remoteSeq
  if (!searchesRemote() || q.length < 2) { remoteWorks = []; remoteBusy = false; return }
  remoteBusy = true
  remoteTimer = setTimeout(() => { runRemoteSearch(q, seq) }, 300)
}

function filteredWorks() {
  const raw = $('#workSearch').value.trim()
  const hint = extractWorkIdHint(raw)
  const merged = []
  const seen = new Set()
  const sources = searchesRemote() && raw && remoteWorks.length
    ? [state.selectedWork, ...remoteWorks, ...state.works]
    : [state.selectedWork, ...state.works]
  for (const w of sources) {
    if (!w || w.id == null) continue
    const k = String(w.id)
    if (seen.has(k)) continue
    seen.add(k)
    merged.push(w)
  }
  const remoteIds = new Set(remoteWorks.map((r) => String(r.id)))
  const list = merged.filter((w) => {
    // lo que devolvió el servidor ya coincide con la búsqueda aunque el título use otro idioma
    if (remoteIds.has(String(w.id))) return !state.langFilter || !w.language || w.language === state.langFilter
    if (state.langFilter && w.language && w.language !== state.langFilter) return false
    return matchesWorkQuery(w, raw)
  })
  if (hint) {
    const h = hint.toLowerCase()
    const idx = list.findIndex((w) => String(w.id).toLowerCase() === h || String(w.slug || '').toLowerCase() === h)
    if (idx > 0) {
      const [exact] = list.splice(idx, 1)
      list.unshift(exact)
    }
  }
  return list
}

let activeIndex = 0
function renderWorkList() {
  const list = $('#workList')
  if (!list) return
  list.innerHTML = ''
  const works = filteredWorks()
  activeIndex = Math.min(activeIndex, Math.max(0, works.length - 1))
  if (!works.length) {
    list.append(el('li', { class: 'empty', text: state.worksLoading || remoteBusy ? (remoteBusy ? 'Buscando…' : 'Cargando…') : 'No hay obras que coincidan.' }))
    return
  }
  works.forEach((w, i) => {
    list.append(el('li', {
      role: 'option',
      'aria-selected': String(state.selectedWork != null && String(state.selectedWork.id) === String(w.id)),
      class: i === activeIndex ? 'active' : '',
      dataset: { id: w.id },
      onmousemove: () => setActive(i),
      onclick: () => { selectWork(w); closeCombo() },
    }, coverImg(w), el('div', { class: 'work-text' },
      el('span', { class: 'work-title', text: w.title, title: w.title }), workMeta(w)),
    noneOneOpenButton(w, { compact: true })))
  })
}

function setActive(i) {
  if (i === activeIndex) return
  const items = $$('#workList li[role="option"]')
  items[activeIndex]?.classList.remove('active')
  activeIndex = i
  items[i]?.classList.add('active')
}

function openCombo() {
  if (!state.hasKey) {
    openKeyModal()
    return
  }
  if (!state.works.length && !state.worksLoading) loadWorks()
  $('#workPop').hidden = false
  $('#workTrigger').setAttribute('aria-expanded', 'true')
  const search = $('#workSearch')
  search.placeholder = searchesRemote() ? 'Buscar obra, slug o ID…' : 'Buscar obra…'
  search.value = ''
  remoteWorks = []; remoteBusy = false; remoteSeq++
  const idx = filteredWorks().findIndex((w) => state.selectedWork != null && String(w.id) === String(state.selectedWork.id))
  activeIndex = Math.max(0, idx)
  renderWorkList()
  search.focus()
  $$('#workList li')[activeIndex]?.scrollIntoView({ block: 'nearest' })
}

function closeCombo() {
  $('#workPop').hidden = true
  $('#workTrigger').setAttribute('aria-expanded', 'false')
}

function initCombo() {
  on('scanChanged', () => {
    knownWorks.clear()
    remoteWorks = []
    remoteBusy = false
    remoteSeq++
    clearTimeout(remoteTimer)
  })
  $('#workTrigger').addEventListener('click', () => ($('#workPop').hidden ? openCombo() : closeCombo()))
  $('#reloadWorks').addEventListener('click', () => loadWorks())
  $('#workSearch').addEventListener('input', () => { activeIndex = 0; scheduleRemoteSearch(); renderWorkList() })
  $('#workSearch').addEventListener('keydown', async (e) => {
    const works = filteredWorks()
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(works.length - 1, activeIndex + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(0, activeIndex - 1)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (works[activeIndex]) { selectWork(works[activeIndex]); closeCombo(); return }
      const q = $('#workSearch').value.trim()
      if (searchesRemote() && q.length >= 2) {
        clearTimeout(remoteTimer)
        remoteBusy = true
        const seq = ++remoteSeq
        renderWorkList()
        await runRemoteSearch(q, seq)
        const next = filteredWorks()
        if (next.length) { selectWork(next[0]); closeCombo() }
      }
      return
    }
    else if (e.key === 'Escape') { closeCombo(); $('#workTrigger').focus() }
    else return
    $$('#workList li')[activeIndex]?.scrollIntoView({ block: 'nearest' })
  })
  $$('#langChips .chip').forEach((c) => c.addEventListener('click', () => {
    state.langFilter = c.dataset.lang
    $$('#langChips .chip').forEach((x) => x.classList.toggle('active', x === c))
    activeIndex = 0
    renderWorkList()
    $('#workSearch').focus()
  }))
  document.addEventListener('mousedown', (e) => {
    if (!$('#workCombo').contains(e.target)) closeCombo()
  })
}

function selectWork(work, { refreshChapters = true } = {}) {
  const normalized = work ? rememberWork(work) : null
  const changed = String(state.selectedWork?.id ?? '') !== String(normalized?.id ?? '')
  state.selectedWork = normalized
  if (normalized) {
    localStorage.setItem(lastWorkKey(), String(normalized.id))
    saveWorkSnapshot(normalized)
  }
  $('#workTrigger')?.classList.remove('invalid')
  renderWorkTrigger()
  if (changed) {
    state.autoNumber = true
    state.autoVolume = true
    state.chapters = []
  }
  if (normalized && (changed || refreshChapters)) loadChapters()
  renderWorkInfo()
  validate()
  const hasOrphans = typeof pendingItems === 'function' && pendingItems().some((i) => i.workId == null || !workById(i.workId))
  if (changed || hasOrphans) emit('workSelected', normalized)
}

/*
 * Extras («Extra N»: arte, ilustraciones, contenido fuera de capítulos). Van numerados aparte de
 * los capítulos: la API los guarda con number = 100000 + N y extraNumber = N, y al crearlos o
 * editarlos con extra: true el number que se manda es N.
 */
const EXTRA_BASE = 100000
const isExtra = (c) => Boolean(c?.extra) || Number(c?.number) >= EXTRA_BASE
const extraNo = (c) => (c.extraNumber != null ? Number(c.extraNumber) : Number(c.number) - EXTRA_BASE)
/** El número con el que se muestra y se compara: N para los extras, number para los capítulos. */
const shownNumber = (c) => (isExtra(c) ? extraNo(c) : Number(c.number))
const regularOnly = (list) => (list || []).filter((c) => !isExtra(c))
const extrasOnly = (list) => (list || []).filter(isExtra)
/** Números ya usados en una lista de capítulos, del tipo pedido (capítulos o extras). */
const usedNumbers = (list, extra) => new Set((extra ? extrasOnly(list) : regularOnly(list)).map(shownNumber))
const chapterLabel = (n, extra) => `${extra ? 'Extra' : 'Cap'} ${n}`

/** Aviso de capítulo ya publicado (en LectorXD se nombra la plataforma, como en su web). */
function publishedChapterMessage(number, extra = false, { work = state.selectedWork, withTitle = false } = {}) {
  const what = extra ? 'El extra' : 'El capítulo'
  if (state.platform === 'lectorxd') return `${what} ${number} ya está publicado en ${plat().label}`
  if (work && isJointWork(work)) return `${what} ${number} ya existe en este joint.`
  if (withTitle && work?.title) return `${what} ${number} ya existe en «${work.title}».`
  return `${what} ${number} ya existe en esta obra.`
}

const chaptersInflight = new Map()

/** Capítulos de una obra, con caché. Devuelve null si falló la consulta. */
function ensureChapters(workId, { force = false } = {}) {
  if (!force && state.chaptersByWork.has(workId)) return Promise.resolve(state.chaptersByWork.get(workId))
  // Una petición en camino ya trae la lista al día: no se lanza otra igual.
  if (chaptersInflight.has(workId)) return chaptersInflight.get(workId)
  const gen = state.scanGen
  const pr = platformApi.chapters(workId).then((res) => {
    chaptersInflight.delete(workId)
    if (gen !== state.scanGen) return null
    if (!res.ok) {
      handleApiError(res.error, 'No se pudieron cargar los capítulos')
      return null
    }
    state.chaptersByWork.set(workId, res.data)
    return res.data
  })
  chaptersInflight.set(workId, pr)
  return pr
}

async function loadChapters() {
  const work = state.selectedWork
  if (!work) return
  state.chaptersLoading = true
  renderWorkInfo()
  const data = await ensureChapters(work.id, { force: true })
  if (state.selectedWork?.id !== work.id) return // cambió mientras cargaba
  state.chaptersLoading = false
  state.chapters = data || []
  applyChapterSuggestions()
  renderWorkInfo()
  validate()
}

function latestChapter() {
  return regularOnly(state.chapters).reduce((best, c) => (!best || c.number > best.number ? c : best), null)
}

/**
 * Respaldo para «Último cap.»: si la consulta de capítulos falló pero la obra anuncia un total,
 * se usa ese total para no dejar el recuadro vacío ni reiniciar la numeración en 1.
 */
function fallbackLastChapterNumber() {
  const total = Number(state.selectedWork?.chapters)
  return Number.isFinite(total) && total > 0 ? total : null
}

function latestExtraNumber(list) {
  const nums = extrasOnly(list).map(extraNo)
  return nums.length ? Math.max(...nums) : 0
}

function applyChapterSuggestions() {
  const last = latestChapter()
  const w = state.selectedWork
  const lastNumber = last
    ? last.number
    : (w?.lastChapter != null ? w.lastChapter : fallbackLastChapterNumber())
  if (state.autoNumber) {
    $('#chNumber').value = $('#extraToggle').checked
      ? String(Math.floor(latestExtraNumber(state.chapters)) + 1)
      : lastNumber != null ? String(Math.floor(lastNumber) + 1) : '1'
  }
  if (state.autoVolume) {
    $('#chVolume').value = last?.volumeNumber != null ? String(last.volumeNumber) : ''
  }
}

function renderWorkInfo() {
  const w = state.selectedWork
  const mdBox = $('#mangaWorkInfo')
  if (mdBox) {
    mdBox.hidden = !w || state.platform !== 'mangadex'
    if (w && state.platform === 'mangadex') {
      mdBox.replaceChildren()
      if (state.chaptersLoading) {
        for (let i = 0; i < 2; i++) {
          mdBox.append(el('div', { class: 'stat' },
            el('div', { class: 'skeleton sk-stat-label' }),
            el('div', { class: 'skeleton sk-stat-val' })))
        }
      } else {
        const last = latestChapter()
        const lastNumber = last ? last.number : (w.lastChapter != null ? w.lastChapter : fallbackLastChapterNumber())
        const lastNum = lastNumber != null ? `#${lastNumber}${last?.volumeNumber != null ? ` · Vol. ${last.volumeNumber}` : ''}` : '—'
        const totalCount = state.chapters.length || (w.chapters != null ? w.chapters : 0)
        mdBox.append(
          el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Último cap.' }), el('div', { class: 'stat-value', text: lastNum })),
          el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Capítulos' }), el('div', { class: 'stat-value', text: formatNumber(totalCount) })),
        )
      }
    }
  }
  const box = $('#workInfo')
  if (!box) return
  box.hidden = !w
  if (!w) return
  box.innerHTML = ''
  const nnBar = noneOneWorkBar(w)
  if (state.chaptersLoading) {
    for (let i = 0; i < 3; i++) box.append(el('div', { class: 'stat' }, el('div', { class: 'skeleton sk-stat-label' }), el('div', { class: 'skeleton sk-stat-val' })))
    if (nnBar && !isImportWindow) box.append(nnBar)
    return
  }
  const last = latestChapter()
  const scheduled = state.chapters.filter((c) => c.state === 'scheduled').length
  const extras = extrasOnly(state.chapters).length
  const lastNumber = last ? last.number : (w.lastChapter != null ? w.lastChapter : fallbackLastChapterNumber())
  const lastNum = lastNumber != null
    ? `#${lastNumber}${last?.volumeNumber != null ? ` · Vol. ${last.volumeNumber}` : ''}`
    : '—'
  const totalCount = state.chapters.length ? (state.chapters.length - extras) : (w.chapters != null ? w.chapters : 0)
  box.append(
    el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Último cap.' }),
      el('div', { class: 'stat-value', text: lastNum })),
    el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Capítulos' }),
      el('div', { class: 'stat-value', text: `${formatNumber(totalCount)}${extras ? ` · ${extras} extra${extras === 1 ? '' : 's'}` : ''}` })),
    el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Programados' }),
      el('div', { class: 'stat-value', text: scheduled ? formatNumber(scheduled) : 'Ninguno' })),
  )
  if (nnBar && !isImportWindow) box.append(nnBar)
  if (isJointWork(w) && !isImportWindow) box.append(jointBar(w))
}

const workById = (id) => {
  if (id == null) return null
  const k = String(id)
  if (state.selectedWork && String(state.selectedWork.id) === k) return state.selectedWork
  return state.works.find((w) => String(w.id) === k) || knownWorks.get(k) || null
}
