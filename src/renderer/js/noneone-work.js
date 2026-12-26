'use strict'

/* =========================================================
   «Nueva obra en NoneOne»: consume /api/integrations/capideck/*
   (catalog, series?q=, series/images, POST series).
   Todas las obras se crean con approvalStatus = PENDING e
   isPublished = false para aprobación del administrador.
   Sin estilos inline (cumple CSP style-src 'self').
   ========================================================= */

const NNW_MAX_IMAGE_BYTES = 8 * 1024 * 1024
const NNW_ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const NNW_FALLBACK_ALT_LANGS = [
  { key: 'kanji', label: 'Japonés (Kanji)' },
  { key: 'romaji', label: 'Romaji' },
  { key: 'en', label: 'Inglés' },
  { key: 'es', label: 'Español' },
]

const nnw = {
  catalog: null,
  catalogKey: null,
  genres: new Set(),
  images: { cover: null, banner: null }, // { path, name, type, size, url, stagedToken }
  altKeys: [],
  onCreated: null,
  createdAt: 0,
  busy: false,
  dupSeq: 0,
}

function nnwSessionKey() {
  const u = state.sessions.noneone?.user
  return `${u?.baseUrl || ''}|${u?.id || u?.slug || ''}`
}

function nnwFillSelect(sel, items, { defaultValue = '', emptyLabel = null } = {}) {
  sel.innerHTML = ''
  if (emptyLabel != null) {
    sel.append(el('option', { value: '', text: emptyLabel }))
  }
  for (const it of items || []) {
    const val = typeof it === 'string' ? it : (it.value ?? it.slug ?? it.id ?? '')
    const lbl = typeof it === 'string' ? it : (it.label ?? it.name ?? val)
    const opt = el('option', { value: String(val), text: String(lbl) })
    if (String(val) === String(defaultValue ?? '')) opt.selected = true
    sel.append(opt)
  }
}

function nnwRenderAltInputs(languages) {
  const grid = $('#nnwAltGrid')
  grid.innerHTML = ''
  const list = Array.isArray(languages) && languages.length ? languages : NNW_FALLBACK_ALT_LANGS
  nnw.altKeys = list.map((l) => l.key)
  for (const lang of list) {
    const input = el('input', {
      type: 'text',
      id: `nnwAlt_${lang.key}`,
      maxlength: '200',
      placeholder: lang.label,
      autocomplete: 'off',
      spellcheck: 'false',
      dataset: { altKey: lang.key },
    })
    grid.append(
      el('label', { class: 'field' },
        el('span', { class: 'label', text: lang.label }),
        input,
      ),
    )
  }
}

function nnwRenderGenres(filter = '') {
  const box = $('#nnwGenres')
  box.innerHTML = ''
  const q = filter.trim().toLowerCase()
  const list = (nnw.catalog?.genres || []).filter((g) => {
    if (!q) return true
    return String(g.name || '').toLowerCase().includes(q) || String(g.slug || '').toLowerCase().includes(q)
  })
  if (!list.length) {
    box.append(el('span', { class: 'hint', text: q ? 'Sin géneros coincidentes.' : 'Sin géneros disponibles.' }))
    nnwUpdateGenreCount()
    return
  }
  for (const g of list) {
    const key = g.slug || g.id
    const active = nnw.genres.has(key)
    const chip = el('button', {
      type: 'button',
      class: `chip nnw-genre-chip${active ? ' active' : ''}`,
      'aria-pressed': String(active),
      text: g.name || key,
      onclick: () => {
        if (nnw.genres.has(key)) nnw.genres.delete(key)
        else nnw.genres.add(key)
        const on = nnw.genres.has(key)
        chip.classList.toggle('active', on)
        chip.setAttribute('aria-pressed', String(on))
        nnwUpdateGenreCount()
      },
    })
    box.append(chip)
  }
  nnwUpdateGenreCount()
}

function nnwUpdateGenreCount() {
  const n = nnw.genres.size
  $('#nnwGenreCount').textContent = n === 1 ? '1 seleccionado' : `${n} seleccionados`
}

function nnwUpdateCounters() {
  $('#nnwTitleCount').textContent = `${$('#nnwTitle').value.length}/200`
  $('#nnwDescCount').textContent = `${$('#nnwDesc').value.length}/5000`
}

function nnwRenderImageSlot(kind) {
  const isCover = kind === 'cover'
  const img = isCover ? $('#nnwCoverImg') : $('#nnwBannerImg')
  const empty = isCover ? $('#nnwCoverEmpty') : $('#nnwBannerEmpty')
  const clearBtn = isCover ? $('#nnwCoverClear') : $('#nnwBannerClear')
  const info = isCover ? $('#nnwCoverInfo') : $('#nnwBannerInfo')
  const file = nnw.images[kind]
  if (file) {
    img.src = file.url
    img.hidden = false
    empty.hidden = true
    clearBtn.hidden = false
    info.textContent = `${file.name} (${formatBytes(file.size)})`
  } else {
    img.removeAttribute('src')
    img.hidden = true
    empty.hidden = false
    clearBtn.hidden = true
    info.textContent = isCover
      ? 'Si no eliges portada, NoneOne generará un marcador temporal.'
      : 'Opcional. Máximo 8 MB.'
  }
}

function nnwClearImage(kind) {
  nnw.images[kind] = null
  nnwRenderImageSlot(kind)
}

async function nnwPickImage(kind) {
  if (nnw.busy) return
  const res = await window.capi.noneone.pickImage(kind)
  if (!res.ok) {
    $('#nnwError').textContent = res.error.message
    return
  }
  if (!res.data) return
  const f = res.data
  if (!NNW_ALLOWED_MIMES.has(f.type)) {
    $('#nnwError').textContent = 'Solo se permiten imágenes JPEG, PNG o WebP.'
    return
  }
  if (f.size > NNW_MAX_IMAGE_BYTES) {
    $('#nnwError').textContent = `La imagen pesa ${(f.size / 1048576).toFixed(2)} MB y supera el límite de 8 MB.`
    return
  }
  $('#nnwError').textContent = ''
  nnw.images[kind] = { ...f, stagedToken: null }
  nnwRenderImageSlot(kind)
}

function nnwStatusLabel(s) {
  if (s.approvalStatus === 'PENDING') return 'PENDIENTE'
  if (s.approvalStatus === 'REJECTED') return 'RECHAZADA'
  return s.isPublished ? 'PUBLICADA' : 'APROBADA'
}

async function runNoneOneDupSearch(rawQuery) {
  const q = String(rawQuery ?? $('#nnwDupQuery').value ?? '').trim()
  const box = $('#nnwDupResults')
  const seq = ++nnw.dupSeq
  if (q.length < 2) {
    box.hidden = true
    box.innerHTML = ''
    return
  }
  box.hidden = false
  box.replaceChildren(el('p', { class: 'nnw-dup-empty', text: 'Buscando obras similares en NoneOne…' }))
  const res = await window.capi.noneone.searchSeries(q, 10)
  if (seq !== nnw.dupSeq) return
  if (!res.ok) {
    const msg = res.error.traceId ? `${res.error.message} (traceId: ${res.error.traceId})` : res.error.message
    box.replaceChildren(el('p', { class: 'hint error', text: msg }))
    return
  }
  const items = Array.isArray(res.data) ? res.data : []
  if (!items.length) {
    box.replaceChildren(el('p', { class: 'nnw-dup-empty', text: 'No se encontraron obras parecidas en NoneOne.' }))
    return
  }
  const nodes = [
    el('p', {
      class: 'nnw-dup-warn',
      text: items.length === 1
        ? 'Posible duplicado encontrado en NoneOne:'
        : `Se encontraron ${items.length} obras parecidas en NoneOne:`,
    }),
  ]
  for (const w of items) {
    const thumb = w.coverUrl || w.cover
      ? el('img', { class: 'nnw-dup-cover', src: w.coverUrl || w.cover, alt: '' })
      : el('div', { class: 'nnw-dup-cover' })
    const alts = Array.isArray(w.altTitles) && w.altTitles.length ? ` · ${w.altTitles.slice(0, 2).join(', ')}` : ''
    nodes.push(el('div', { class: 'nnw-dup-item' },
      thumb,
      el('div', { class: 'nnw-dup-meta' },
        el('div', { class: 'nnw-dup-title', text: w.title || w.slug }),
        el('div', { class: 'nnw-dup-sub', text: `${nnwStatusLabel(w)}${w.scanName ? ` · ${w.scanName}` : ''}${alts}` }),
      ),
      typeof noneOneOpenButton === 'function' ? noneOneOpenButton(w, { compact: true }) : null,
    ))
  }
  box.replaceChildren(...nodes)
}

const nnwAutoDupSearch = debounce(() => {
  const q = $('#nnwTitle').value.trim()
  if (q.length >= 3) {
    $('#nnwDupQuery').value = q
    runNoneOneDupSearch(q)
  }
}, 450)

function nnwReset(title = '') {
  const c = nnw.catalog || {}
  const defs = c.defaults || {}
  nnw.genres = new Set()
  nnw.images = { cover: null, banner: null }
  $('#nnwDupQuery').value = title || ''
  $('#nnwDupResults').hidden = true
  $('#nnwDupResults').innerHTML = ''
  $('#nnwTitle').value = title || ''
  $('#nnwDesc').value = ''
  $('#nnwAuthor').value = ''
  $('#nnwArtist').value = ''
  $('#nnwYear').value = ''
  $('#nnwGenreSearch').value = ''
  $('#nnwAdult').checked = Boolean(defs.isAdult)
  $('#nnwError').textContent = ''
  nnwRenderAltInputs(c.altTitleLanguages)
  nnwFillSelect($('#nnwType'), c.types || [], { defaultValue: defs.type || 'MANGA' })
  nnwFillSelect($('#nnwStatus'), c.statuses || [], { defaultValue: defs.status || 'ONGOING' })
  nnwFillSelect($('#nnwDemographic'), c.demographics || [], { defaultValue: defs.demographic || '', emptyLabel: 'Sin especificar' })
  nnwFillSelect($('#nnwReaderMode'), c.readerModes || [], { defaultValue: defs.defaultReaderMode || 'SINGLE_PAGE' })
  nnwRenderGenres('')
  nnwRenderImageSlot('cover')
  nnwRenderImageSlot('banner')
  nnwUpdateCounters()
}

async function openNoneOneWork({ title = '', onCreated = null } = {}) {
  if (!isConnected('noneone')) {
    toast('warn', 'Vincula tu Scan API Key de NoneOne', 'Abre «Mis scans» y vincula tu clave antes de crear una obra.')
    return openKeyModal({ focusNoneOne: true })
  }
  const key = nnwSessionKey()
  if (!nnw.catalog || nnw.catalogKey !== key) {
    const res = await window.capi.noneone.catalog()
    if (!res.ok) {
      return handleApiError(res.error, 'No se pudo cargar el catálogo de NoneOne')
    }
    nnw.catalog = res.data
    nnw.catalogKey = key
  }
  nnw.onCreated = onCreated
  nnwReset(title)
  $('#nnWorkModal').hidden = false
  setTimeout(() => $('#nnwTitle').focus(), 50)
  if (title && title.trim().length >= 3) runNoneOneDupSearch(title.trim())
}

function closeNoneOneWork() {
  if (nnw.busy) return
  $('#nnWorkModal').hidden = true
}

function setNnwBusy(busy, label = 'Enviar obra a aprobación') {
  nnw.busy = busy
  $('#nnwSubmit').disabled = busy
  $('#nnwSubmit').textContent = label
  $('#nnwCancel').disabled = busy
  $('#nnwClose').disabled = busy
}

async function submitNoneOneWork() {
  if (nnw.busy) return
  const errEl = $('#nnwError')
  errEl.textContent = ''

  const title = $('#nnwTitle').value.trim()
  const description = $('#nnwDesc').value.trim()
  if (!title) {
    errEl.textContent = 'El título principal es obligatorio.'
    $('#nnwTitle').focus()
    return
  }
  if (!description) {
    errEl.textContent = 'La descripción / sinopsis es obligatoria.'
    $('#nnwDesc').focus()
    return
  }

  const yearRaw = $('#nnwYear').value.trim()
  let releaseYear = null
  if (yearRaw) {
    const n = Number(yearRaw)
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      errEl.textContent = 'El año debe ser un número entero entre 1900 y 2100.'
      $('#nnwYear').focus()
      return
    }
    releaseYear = n
  }

  const altTitles = { kanji: null, romaji: null, en: null, es: null }
  for (const k of nnw.altKeys) {
    const input = $(`#nnwAlt_${k}`)
    const val = input ? input.value.trim() : ''
    if (k in altTitles) altTitles[k] = val || null
  }

  try {
    let coverStagedToken = null
    if (nnw.images.cover) {
      if (nnw.images.cover.stagedToken) {
        coverStagedToken = nnw.images.cover.stagedToken
      } else {
        setNnwBusy(true, 'Subiendo portada…')
        const up = await window.capi.noneone.uploadSeriesImage('cover', nnw.images.cover.path)
        if (!up.ok) {
          errEl.textContent = up.error.traceId
            ? `${up.error.message} (traceId: ${up.error.traceId})`
            : up.error.message
          setNnwBusy(false)
          return
        }
        nnw.images.cover.stagedToken = up.data.stagedToken
        coverStagedToken = up.data.stagedToken
      }
    }

    let bannerStagedToken = null
    if (nnw.images.banner) {
      if (nnw.images.banner.stagedToken) {
        bannerStagedToken = nnw.images.banner.stagedToken
      } else {
        setNnwBusy(true, 'Subiendo banner…')
        const up = await window.capi.noneone.uploadSeriesImage('banner', nnw.images.banner.path)
        if (!up.ok) {
          errEl.textContent = up.error.traceId
            ? `${up.error.message} (traceId: ${up.error.traceId})`
            : up.error.message
          setNnwBusy(false)
          return
        }
        nnw.images.banner.stagedToken = up.data.stagedToken
        bannerStagedToken = up.data.stagedToken
      }
    }

    setNnwBusy(true, 'Enviando obra…')
    const payload = {
      title,
      description,
      altTitles,
      type: $('#nnwType').value || 'MANGA',
      status: $('#nnwStatus').value || 'ONGOING',
      demographic: $('#nnwDemographic').value || null,
      defaultReaderMode: $('#nnwReaderMode').value || 'SINGLE_PAGE',
      genres: [...nnw.genres],
      author: $('#nnwAuthor').value.trim() || null,
      artist: $('#nnwArtist').value.trim() || null,
      releaseYear,
      isAdult: $('#nnwAdult').checked,
      ...(coverStagedToken ? { coverStagedToken } : {}),
      ...(bannerStagedToken ? { bannerStagedToken } : {}),
    }

    const res = await window.capi.noneone.createSeries(payload)
    setNnwBusy(false)
    if (!res.ok) {
      errEl.textContent = res.error.traceId
        ? `${res.error.message} (traceId: ${res.error.traceId})`
        : res.error.message
      return
    }

    nnw.createdAt = Date.now()
    const created = res.data
    $('#nnWorkModal').hidden = true
    const traceNote = created.traceId ? ` (traceId: ${created.traceId})` : ''
    toast('success', 'Obra enviada a aprobación',
      `"${created.title}" quedó en estado PENDIENTE en NoneOne hasta que un administrador la apruebe.${traceNote}`, 9000)

    if (typeof rememberWork === 'function') rememberWork(created)
    if (typeof loadWorks === 'function') await loadWorks()
    const listed = (typeof workById === 'function' && workById(created.id)) || created
    if (typeof selectWork === 'function' && !isImportWindow) selectWork(listed, { refreshChapters: false })
    if (window.capi.noneone?.verify) {
      window.capi.noneone.verify().then((vr) => {
        if (!vr.ok) return
        state.sessions.noneone = vr.data
        afterSessionsChanged('noneone')
      }).catch(() => {})
    }
    nnw.onCreated?.(created)
  } catch (err) {
    setNnwBusy(false)
    errEl.textContent = err?.message || 'Error inesperado al crear la obra en NoneOne.'
  }
}

function initNoneOneWork() {
  const modal = $('#nnWorkModal')
  if (!modal) return
  $('#nnwClose').addEventListener('click', closeNoneOneWork)
  $('#nnwCancel').addEventListener('click', closeNoneOneWork)
  modal.addEventListener('mousedown', (e) => { if (e.target.id === 'nnWorkModal') closeNoneOneWork() })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeNoneOneWork() })

  $('#nnwDupBtn').addEventListener('click', () => runNoneOneDupSearch())
  $('#nnwDupQuery').addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') {
      e.preventDefault()
      runNoneOneDupSearch()
    }
  })

  $('#nnwTitle').addEventListener('input', () => {
    nnwUpdateCounters()
    nnwAutoDupSearch()
  })
  $('#nnwDesc').addEventListener('input', nnwUpdateCounters)
  $('#nnwGenreSearch').addEventListener('input', (e) => nnwRenderGenres(e.target.value))

  $('#nnwCoverEmpty').addEventListener('click', () => nnwPickImage('cover'))
  $('#nnwCoverPick').addEventListener('click', () => nnwPickImage('cover'))
  $('#nnwCoverClear').addEventListener('click', () => nnwClearImage('cover'))
  $('#nnwBannerEmpty').addEventListener('click', () => nnwPickImage('banner'))
  $('#nnwBannerPick').addEventListener('click', () => nnwPickImage('banner'))
  $('#nnwBannerClear').addEventListener('click', () => nnwClearImage('banner'))

  $('#nnwSubmit').addEventListener('click', submitNoneOneWork)
}
