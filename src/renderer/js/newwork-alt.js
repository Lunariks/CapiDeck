'use strict'

/* =========================================================
   «Nueva obra» en Mangation: demografía, géneros de su lista
   y portada obligatoria de hasta 5 MB (se manda tal cual).
   ========================================================= */
const aw = {
  platform: null,
  genres: [], // [{ id, name }]
  chosen: new Set(),
  images: { cover: null }, // { path, name, size, url }
  onCreated: null,
  createdAt: 0,
  busy: false,
}

const AW_LIMITS = { mangation: { title: 180, desc: 10000, genres: 15 }, lectorxd: { title: 200, desc: 5000, genres: 30 }, manhwaweb: { title: 200, desc: 5000, genres: 30 } }
const LX_LIMITS = { lectorxd: { title: 200, desc: 5000 } }

function awOptions(select, list, value) {
  if (!select) return
  select.innerHTML = ''
  for (const o of list || []) select.append(el('option', { value: o.value, text: o.label, selected: o.value === value }))
}

async function openAltWork({ title = '', onCreated = null } = {}) {
  const p = state.platform
  if (p === 'mangadex' || (typeof isPaused === 'function' && isPaused(p))) {
    return toast('info', `${plat(p).full} no permite crear obras desde CapiDeck`, 'Selecciona una obra existente por título, URL o UUID.')
  }
  if (!state.hasKey) return openAccountModal(p)
  const info = state.platformInfo?.[p]
  if ((!info || !Array.isArray(info.types) || !info.types.length) && p !== 'lectorxd') {
    return toast('info', `Crea la serie en ${plat(p).full}`, `Por ahora las series de ${plat(p).full} se crean desde su web.`)
  }
  aw.platform = p
  aw.onCreated = onCreated
  aw.chosen = new Set()
  aw.images = { cover: null }
  const meta = plat(p)
  $('#altWorkModal').dataset.platform = p
  $('#altWorkMark').textContent = meta.mark
  $('#altWorkTitle').textContent = `Nueva obra en ${meta.full}`
  $('#altWorkSub').textContent = p === 'lectorxd'
    ? 'LectorXD: tipo, demografía, estado, calificación y visibilidad. Portada obligatoria.'
    : p === 'manhwaweb'
      ? 'Se crea en tu cuenta de ManhwaWeb. Portada opcional (relación 5:7, máx. 1 MB).'
      : 'Se crea en tu cuenta de creador. Mangation pide portada (hasta 5 MB) y al menos un género.'
  $('#awTitle').value = title
  $('#awDesc').value = ''
  $('#awAdult').checked = false
  $('#awGenreSearch').value = ''
  $('#awError').textContent = ''
  if (p === 'lectorxd') {
    awOptions($('#awType'), [{ value: 'manga', label: 'Manga (Japón)' }, { value: 'manhwa', label: 'Manhwa' }, { value: 'manhua', label: 'Manhua' }, { value: 'oneshot', label: 'Oneshot' }], 'manga')
    // Solo los valores confirmados con la web de LectorXD; el resto se cambia allí.
    awOptions($('#awStatus'), [{ value: 'ongoing', label: 'En Emisión' }], 'ongoing')
    awOptions($('#awDemography'), [{ value: '', label: 'Sin demografía' }, { value: 'shounen', label: 'Shounen' }, { value: 'seinen', label: 'Seinen' }, { value: 'shoujo', label: 'Shoujo' }, { value: 'josei', label: 'Josei' }], '')
    awOptions($('#awContentRating'), [{ value: 'safe', label: 'Seguro (Todo público)' }], 'safe')
    awOptions($('#awVisibility'), [{ value: 'draft', label: 'Borrador' }], 'draft')
    $('#awCoverReq').textContent = p === 'manhwaweb' ? 'opcional · máx. 1 MB' : 'obligatoria · máx. 5 MB'
    if ($('#awAltTitles')) $('#awAltTitles').value = ''
  } else {
    awOptions($('#awType'), info.types, 'manga')
    awOptions($('#awStatus'), info.statuses, info.statuses?.[0]?.value)
    awOptions($('#awDemography'), [{ value: '', label: 'Sin demografía' }, ...(info.demographies || [])], '')
    $('#awCoverReq').textContent = p === 'manhwaweb' ? 'opcional · máx. 1 MB' : 'obligatoria · máx. 5 MB'
  }
  awRenderImage('cover')
  aw.genres = []
  awRenderGenres()
  awCounters()
  $('#altWorkModal').hidden = false
  $('#altSearchContainer').hidden = p !== 'lectorxd'
  $('#altLectorXDFields').hidden = p !== 'lectorxd'
  // LectorXD no recibe este interruptor: allí se usa «Contenido / Edad».
  $('#awAdult').closest('.option').hidden = p === 'lectorxd'
  $('#altSearchResults').replaceChildren()
  $('#altSearchResults').style.display = 'none'
  $('#altSearchQuery').value = ''
  $('#altSearchQuery').hidden = false
  $('#altSearchBtn').hidden = false
  setTimeout(() => $('#awTitle').focus(), 50)
  const res = await window.capi.platform.genres(p)
  if (aw.platform !== p) return
  if (!res.ok) { $('#awError').textContent = `No se pudieron cargar los géneros: ${res.error.message}`; return }
  aw.genres = res.data
  awRenderGenres()
}

function closeAltWork() {
  if (aw.busy) return
  $('#altWorkModal').hidden = true
  aw.platform = null
}

function hideSearchResultsOnce(e) {
  if (!e.target.closest('#altSearchContainer')) {
    $('#altSearchResults').innerHTML = ''
    $('#altSearchResults').style.display = 'none'
    document.removeEventListener('click', hideSearchResultsOnce)
  }
}

function awRenderImage(kind) {
  const img = aw.images[kind]
  const tag = $('#awCoverImg')
  tag.hidden = !img
  if (img) tag.src = img.url
  else tag.removeAttribute('src')
}

function awCounters() {
  const lim = AW_LIMITS[aw.platform] || AW_LIMITS.mangation
  $('#awTitleCount').textContent = `${$('#awTitle').value.length}/${lim.title}`
  $('#awDescCount').textContent = `${$('#awDesc').value.length}/${lim.desc}`
  $('#awGenreCount').textContent = `${aw.chosen.size}/${lim.genres}`
}

function awRenderGenres() {
  const box = $('#awGenres')
  box.innerHTML = ''
  if (!aw.genres.length) { box.append(el('span', { class: 'hint', text: 'Cargando géneros…' })); return }
  const q = normTitle($('#awGenreSearch').value)
  for (const g of aw.genres) {
    const on = aw.chosen.has(g.id)
    if (q && !on && !normTitle(g.name).includes(q)) continue
    box.append(el('button', {
      type: 'button', class: `chip${on ? ' active' : ''}`, text: g.name, 'aria-pressed': String(on),
      onclick: () => {
        const lim = AW_LIMITS[aw.platform].genres
        if (!on && aw.chosen.size >= lim) return toast('info', `Hasta ${lim} géneros`, 'Quita alguno para elegir otro.')
        if (on) aw.chosen.delete(g.id)
        else aw.chosen.add(g.id)
        awRenderGenres()
        awCounters()
      },
    }))
  }
}

async function awPick(kind) {
  const res = await window.capi.platform.pickImage(kind)
  if (!res.ok) return toast('error', 'No se pudo usar esa imagen', res.error.message)
  if (!res.data) return
  if (aw.platform === 'mangation' && kind === 'cover' && res.data.size > 5 * 1024 * 1024) {
    return toast('warn', 'La portada pesa más de 5 MB', 'Mangation acepta portadas de hasta 5 MB. Elige otra o redúcela.')
  }
  if (aw.platform === 'manhwaweb' && kind === 'cover' && res.data.size > 1 * 1024 * 1024) {
    return toast('warn', 'La portada pesa más de 1 MB', 'ManhwaWeb acepta portadas de hasta 1 MB (relación 5:7). Elige otra o redúcela.')
  }
  aw.images[kind] = res.data
  awRenderImage(kind)
}

async function awCreate() {
  if (aw.busy) return
  const p = aw.platform
  const lim = AW_LIMITS[p] || LX_LIMITS[p]
  
  // Lectura directa y segura usando el selector auxiliar oficial de CapiDeck
  const title = $('#awTitle').value.trim()
  const desc = $('#awDesc').value.trim()
  const associatedNames = $('#awAltTitles')?.value.trim() || ''

  let err = ''
  if (p === 'lectorxd') {
    const type = $('#awType').value
    const status = $('#awStatus').value
    const demography = $('#awDemography').value
    const contentRating = $('#awContentRating').value
    const visibility = $('#awVisibility').value

    if (!title) err = 'El título es obligatorio.'
    else if (title.length > lim.title) err = `El título admite hasta ${lim.title} caracteres.`
    else if (!type) err = 'Elige el tipo de obra.'
    else if (!status) err = 'Elige el estado de la obra.'
    else if (!demography) err = 'Elige la demografía.'
    else if (!contentRating) err = 'Elige la calificación de contenido.'
    else if (!visibility) err = 'Elige la visibilidad.'
    else if (desc.length > lim.desc) err = `La sinopsis admite hasta ${lim.desc} caracteres.`
  } else {
    err = !title ? 'El título es obligatorio.'
      : title.length > lim.title ? `El título admite hasta ${lim.title} caracteres.`
        : desc.length > lim.desc ? `La sinopsis admite hasta ${lim.desc} caracteres.`
          : p === 'mangation' && !aw.chosen.size ? 'Mangation pide al menos un género.'
            : p === 'mangation' && !aw.images.cover ? 'Mangation pide una portada.'
              : ''
  }

  if (err) { 
    const errBox = $('#awError')
    if (errBox) errBox.textContent = err
    return 
  }

  const errBox = $('#awError')
  if (errBox) errBox.textContent = ''
  aw.busy = true
  const btn = $('#awSave')
  const cancelBtn = $('#awCancel')
  if (btn) btn.disabled = true
  if (cancelBtn) cancelBtn.disabled = true
  if (btn) btn.textContent = 'Creando…'

  aw.createdAt = Date.now()
  try {
    const res = await window.capi.platform.createWork(p, {
      title,
      type: $('#awType').value,
      status: $('#awStatus').value,
      demography: $('#awDemography').value,
      description: desc,
      associatedNames: associatedNames,
      ...(p === 'lectorxd' ? {
        contentRating: $('#awContentRating').value,
        visibility: $('#awVisibility').value,
      } : {}),
      genres: [...aw.chosen],
      adult: $('#awAdult').checked,
    }, {
      cover: aw.images.cover ? { path: aw.images.cover.path } : null,
    })

    if (!res || !res.ok) { 
      aw.createdAt = 0
      if (errBox) errBox.textContent = res?.error?.message || 'Error al crear la obra en LectorXD.' 
      return 
    }

    aw.createdAt = Date.now()
    aw.busy = false
    closeAltWork()
    const warn = res.data?.warnings?.join(' ')
    toast(warn ? 'warn' : 'success', `«${title}» creada en ${plat(p).full}`, warn || 'Ya puedes subirle capítulos.', 9000)
    
    if (p !== state.platform) return
    await loadWorks()
    const fresh = state.works.find((w) => String(w.id) === String(res.data?.id))
    if (fresh && aw.onCreated) await aw.onCreated(fresh)
  } catch (ex) {
    if (errBox) errBox.textContent = ex.message || 'Error de conexión.'
  } finally {
    aw.busy = false
    if (btn) btn.disabled = false
    if (cancelBtn) cancelBtn.disabled = false
    if (btn) btn.textContent = 'Crear obra'
  }
}

/* =========================================================
   «Nueva obra» en Mangation y LectorXD
   ========================================================= */

function awSearchMessage(text, error = false) {
  const box = $('#altSearchResults')
  box.replaceChildren(el('div', { class: `aw-search-msg${error ? ' error' : ''}`, text }))
  box.style.display = 'block'
}

async function awSearch() {
  const query = $('#altSearchQuery').value.trim()
  const box = $('#altSearchResults')
  if (!query) { box.replaceChildren(); box.style.display = 'none'; return }
  awSearchMessage('Buscando…')
  const res = await window.capi.platform.searchCatalog('lectorxd', query)
  if (!res.ok) return awSearchMessage(`Error: ${res.error.message}`, true)
  const mangas = res.data || []
  if (!mangas.length) return awSearchMessage('No se encontraron obras.')
  box.replaceChildren(...mangas.slice(0, 10).map(awSearchItem))
}

function awSearchItem(m) {
  const button = el('button', { type: 'button', class: 'btn small', text: 'Vincular', onclick: () => awLink(m, button) })
  return el('div', { class: 'altwork-result-item' },
    m.cover ? el('img', { class: 'lx-search-thumb', src: m.cover, alt: '' }) : el('span', { class: 'lx-search-thumb' }),
    el('div', { class: 'aw-search-info' },
      el('strong', { text: m.title }),
      el('small', { text: m.type || m.slug || '' })),
    button)
}

async function awLink(m, button) {
  button.disabled = true
  button.textContent = 'Enviando…'
  let error = ''
  let reply = null
  try {
    const res = await window.capi.platform.linkWork('lectorxd', { mangaId: m.id })
    if (!res.ok) error = res.error.message
    else reply = res.data
  } catch (ex) {
    error = ex.message
  }
  if (error) {
    button.disabled = false
    button.textContent = 'Vincular'
    return toast('error', `No se pudo vincular «${m.title}»`, error, 9000)
  }
  const approved = reply?.status === 'approved'
  button.textContent = approved ? 'Con acceso' : 'Solicitado'
  toast('success', approved ? `Acceso aprobado a «${m.title}»` : `Solicitud enviada: «${m.title}»`,
    reply?.message || 'Revisa su estado en LectorXD.', 9000)
  if (approved && state.platform === 'lectorxd') await loadWorks()
}

function initAltWork() {
  $('#awCover').addEventListener('click', () => awPick('cover'))
  $('#awCancel').addEventListener('click', closeAltWork)
  $('#awSave').addEventListener('click', awCreate)
  $('#awTitle').addEventListener('input', awCounters)
  $('#awDesc').addEventListener('input', awCounters)
  $('#awGenreSearch').addEventListener('input', awRenderGenres)
  $('#altWorkModal').addEventListener('mousedown', (e) => { if (e.target.id === 'altWorkModal') closeAltWork() })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#altWorkModal').hidden) closeAltWork() })

  // Buscar obras existentes de LectorXD para vincularlas
  $('#altSearchBtn').addEventListener('click', awSearch)
  $('#altSearchQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') awSearch() })

  // Ocultar resultados al hacer clic fuera del contenedor de búsqueda
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#altSearchContainer')) {
      const resultsBox = $('#altSearchResults')
      if (resultsBox) {
        resultsBox.style.display = 'none'
      }
    }
  })
}