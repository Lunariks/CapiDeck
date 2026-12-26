'use strict'

/* =========================================================
   Plataformas: Capibara (API key por scan) y Mangation
   (cuenta con usuario y contraseña). La activa decide
   las obras, lo que muestra el formulario (lo que no tiene se
   oculta con data-cap) y el tema (data-platform en <body>).
   ========================================================= */

const PLATFORMS = {
  capibara: {
    label: 'Capibara',
    full: 'Capibara Traductor',
    mark: 'C',
    heroSub: 'Publica en Capibara Traductor directo desde tu escritorio.',
    kana: '',
    caps: ['volume', 'extras', 'singles', 'announce', 'schedule', 'notify', 'publish', 'download', 'languages'],
    notify: ['Avisar a seguidores', 'Notificaciones, correos, webhooks y Discord. Apágalo para subir capítulos viejos en silencio.'],
  },
  mangation: {
    label: 'Mangation',
    full: 'Mangation',
    mark: 'MG',
    heroSub: 'Publica en Mangation directo desde tu escritorio.',
    kana: 'アップロード',
    caps: [],
    userLabel: 'Correo',
    account: 'Entra con tu cuenta de creador de Mangation (creator.mangation.com).',
  },
  lectorxd: {
    label: 'LectorXD',
    full: 'LectorXD',
    mark: 'LX',
    heroSub: 'Publica en LectorXD directo desde tu escritorio.',
    kana: '',
    caps: ['volume', 'schedule', 'publish'],
    authMode: 'oauth',
    account: 'Inicia sesión con Google o Discord en la ventana de LectorXD.',
  },
  mangadex: {
    label: 'MangaDex',
    full: 'MangaDex',
    mark: 'MD',
    heroSub: 'Sube capítulos a MangaDex directo desde tu escritorio.',
    kana: '',
    caps: ['volume'],
    userLabel: 'Usuario',
    account: 'Usa tu usuario de MangaDex y un Personal Client (Ajustes de tu cuenta → API Clients).',
  },
  manhwaweb: {
    label: 'ManhwaWeb',
    full: 'ManhwaWeb',
    mark: 'MW',
    heroSub: 'Sube capítulos a ManhwaWeb directo desde tu escritorio.',
    kana: '',
    caps: ['volume', 'publish'],
    authMode: 'oauth',
    account: 'Inicia sesión con la ventana embebida de ManhwaWeb.',
  },
  noneone: {
    label: 'NoneOne',
    full: 'NoneOne',
    mark: 'NN',
    heroSub: 'Sube capítulos a NoneOne directo desde tu escritorio.',
    kana: '',
    caps: ['volume', 'publish'],
    defaultBase: 'https://www.noneonescan.xyz',
    userLabel: 'URL base',
    passLabel: 'API key',
    userPlaceholder: 'https://www.noneonescan.xyz',
    account: 'Conecta CapiDeck con NoneOne usando tu API key.',
    hint: 'La API key se genera en tu panel de Scan o administración de NoneOne. Solo se guarda cifrada la conexión.',
  },
}
const PLATFORM_IDS = Object.keys(PLATFORMS)

const plat = (id = state.platform) => PLATFORMS[id] || PLATFORMS.capibara
const hasCap = (cap, id) => plat(id).caps.includes(cap)
const isCapibara = (id = state.platform) => id === 'capibara'

/** Clave de la «cuenta» activa: el scan en Capibara, la plataforma en las demás (listas guardadas, última obra…). */
const accountKey = () => (isCapibara() ? state.activeScanId : state.platform)

/** Obras y capítulos de una plataforma (la activa si no se dice otra). */
const platformApi = {
  works: (p = state.platform) => (isCapibara(p) ? window.capi.api.works() : window.capi.platform.works(p)),
  chapters: (workId, p = state.platform) => (isCapibara(p) ? window.capi.api.chapters(workId) : window.capi.platform.chapters(p, workId)),
}

/** ¿Hay con qué subir a esa plataforma? (API key del scan o sesión iniciada). */
function isConnected(p = state.platform) {
  if (isCapibara(p)) return state.profiles.some((x) => x.id === state.activeScanId)
  if (p === 'noneone') return Boolean(state.sessions.noneone?.loggedIn && state.sessions.noneone?.user?.status !== 'invalid')
  return Boolean(state.sessions[p]?.loggedIn)
}

/** Nombre que se muestra de la cuenta de una plataforma remota. */
function accountName(p) {
  const s = state.sessions[p]
  const u = s?.user
  if (!u) return null
  if (p === 'noneone') {
    if (u.status === 'invalid') return null
    return u.scanName || u.name || u.slug || null
  }
  const base = u.name || u.username || u.email
  if (!base) return u.activeGroup || null
  return u.activeGroup ? `${base} (${u.activeGroup})` : base
}

function syncNewWorkButton() {
  const btn = $('#newWorkBtn')
  const txt = $('#newWorkBtnText')
  const notice = $('#noneoneKeyNotice')
  if (!btn) return
  if (state.platform === 'noneone') {
    const connected = isConnected('noneone')
    if (txt) txt.textContent = 'Nueva obra en NoneOne'
    btn.disabled = !connected
    btn.title = connected
      ? 'Enviar una obra nueva a aprobación en NoneOne'
      : 'Vincula tu Scan API Key de NoneOne en «Mis scans» para crear obras'
    if (notice) notice.hidden = connected
  } else {
    if (txt) txt.textContent = 'Nueva obra'
    btn.disabled = false
    btn.title = 'Crear una obra nueva'
    if (notice) notice.hidden = true
  }
}

function refreshConnected() {
  state.hasKey = isConnected()
}

/* ---------- Aplicar la plataforma activa ---------- */

function renderPlatform() {
  if (isPaused(state.platform)) {
    state.platform = usable(state.platform)
    refreshConnected()
  }
  const p = plat()
  document.body.dataset.platform = state.platform
  document.body.dataset.caps = p.caps.join(' ')
  $('#brandSub').textContent = p.full
  $('#heroSub').textContent = p.heroSub
  $('#heroKana').textContent = p.kana
  $('#platformName').textContent = p.label
  $('#platformMark').textContent = p.mark
  $$('[data-platform-label]').forEach((n) => { n.textContent = p.label })
  if (p.notify) {
    $('#notifyTitle').textContent = p.notify[0]
    $('#notifyDesc').textContent = p.notify[1]
  }
  // Lo que la plataforma no tiene no debe colarse en la subida aunque esté oculto.
  if (!hasCap('extras') && $('#extraToggle').checked) { $('#extraToggle').checked = false; $('#extraToggle').dispatchEvent(new Event('change')) }
  if (!hasCap('volume')) { $('#chVolume').value = ''; $('#batchVolume').value = '' }
  if (!hasCap('schedule') && $('#scheduleToggle').checked) { $('#scheduleToggle').checked = false; $('#scheduleToggle').dispatchEvent(new Event('change')) }
  if (!hasCap('download') && state.view === 'download' && !isImportWindow) setView('upload')
  
  // Aislar los formularios por plataforma.
  // MangaDex tiene su propio selector de obra y sus propias tarjetas.
  // Las demás plataformas conservan su selector/creación de obras.
  // Usar hidden evita sobrescribir el display (grid/flex/block) definido por CSS.
  const isMangadex = state.platform === 'mangadex'
  $('#platformWorkCard').hidden = isMangadex
  $$('.mangadex-only').forEach((el) => { el.hidden = !isMangadex })
  if (isMangadex && state.mode === 'batch' && typeof setMode === 'function') setMode('single')
  syncNewWorkButton()
  renderPlatformMenu()
}

/** Plataformas en pausa: se ven en el menú pero no se pueden elegir. */
const PLATFORM_PAUSED = { mangadex: 'No disponible por el momento' }
const isPaused = (id) => Boolean(PLATFORM_PAUSED[id])
const usable = (id) => (PLATFORMS[id] && !isPaused(id) ? id : 'capibara')

function renderPlatformMenu() {
  const list = $('#platformList')
  list.innerHTML = ''
  // Las no disponibles van al final.
  const ordered = [...PLATFORM_IDS].sort((a, b) => Number(isPaused(a)) - Number(isPaused(b)))
  for (const id of ordered) {
    const p = PLATFORMS[id]
    const active = id === state.platform
    const ok = isConnected(id)
    const paused = isPaused(id)
    const nnInvalid = id === 'noneone' && state.sessions.noneone?.loggedIn && state.sessions.noneone?.user?.status === 'invalid'
    const sub = paused ? PLATFORM_PAUSED[id] : isCapibara(id)
      ? (state.profiles.length ? (state.profiles.find((x) => x.id === state.activeScanId)?.name || 'Elige un scan') : 'Agrega la API key de tu scan')
      : nnInvalid ? 'API Key inválida'
        : ok ? `Conectado: ${accountName(id)}` : (p.passLabel ? 'Sin conectar' : 'Sin iniciar sesión')
    list.append(el('li', {},
      el('button', {
        type: 'button', role: 'menuitemradio', 'aria-checked': String(active),
        class: `scan-item platform-item${active ? ' active' : ''}${paused ? ' paused' : ''}`, dataset: { platform: id },
        disabled: paused, 'aria-disabled': String(paused), title: paused ? PLATFORM_PAUSED[id] : '',
        onclick: () => switchPlatform(id),
      },
      el('span', { class: 'platform-mark', text: p.mark }),
      el('span', { class: 'scan-item-text' },
        el('span', { class: 'scan-item-name', text: p.full }),
        el('span', { class: `scan-item-sub ${ok && !paused ? 'ok' : 'warn'}`, text: sub })),
      active ? el('span', { class: 'scan-item-check', html: ICON_CHECK_SM }) : null)))
  }
}

function openPlatformMenu() {
  renderPlatformMenu()
  $('#platformMenu').hidden = false
  $('#platformBtn').setAttribute('aria-expanded', 'true')
}

function closePlatformMenu() {
  $('#platformMenu').hidden = true
  $('#platformBtn').setAttribute('aria-expanded', 'false')
}

async function switchPlatform(id) {
  closePlatformMenu()
  if (isPaused(id)) return toast('info', `${plat(id).full}: ${PLATFORM_PAUSED[id]}`)
  if (id === state.platform) return
  if (state.uploading) return toast('warn', 'Hay una subida en curso', 'Espera a que termine para cambiar de plataforma.')
  const res = await window.capi.platform.setActive(id)
  if (!res.ok) return toast('error', 'No se pudo cambiar de plataforma', res.error.message)
  state.sessions = res.data.sessions || state.sessions
  // El aviso a todas las ventanas puede haber llegado antes y ya la aplicó.
  if (state.platform !== id) applyActivePlatform(id, { animate: true })
  if (!state.hasKey) {
    openKeyModal(true)
  } else {
    toast('info', `Ahora subes a ${plat().full}`, 'Se cargaron sus obras.')
  }
}

/** Cambia a la plataforma `id` (en esta ventana) y recarga sus obras. */
function applyActivePlatform(id, { animate = false } = {}) {
  if (animate) {
    document.body.classList.add('theme-anim')
    setTimeout(() => document.body.classList.remove('theme-anim'), 350)
  }
  state.platform = usable(id)
  refreshConnected()
  renderPlatform()
  emit('platformChanged', state.platform)
  onScanChanged()
}

/* ---------- Cuenta de Mangation ---------- */

let accountFor = null

function openAccountModal(p = state.platform) {
  if (isPaused(p)) return toast('info', `${plat(p).full}: ${PLATFORM_PAUSED[p]}`)
  if (isCapibara(p) || p === 'noneone') return openKeyModal({ focusNoneOne: p === 'noneone' })
  accountFor = p
  const meta = plat(p)
  const s = state.sessions[p]
  const oauth = meta.authMode === 'oauth'
  $('#accountModal').dataset.platform = p
  $('#accountMark').textContent = meta.mark
  $('#accountTitle').textContent = `Tu cuenta de ${meta.full}`
  $('#accountSub').textContent = meta.account
  $('#accountCreds').hidden = oauth
  if (!oauth) {
    $('#accountUser').closest('label').hidden = Boolean(meta.defaultBase)
    $('#accountUserLabel').textContent = meta.userLabel || 'Usuario'
    $('#accountPass').closest('label').querySelector('.label').textContent = meta.passLabel || 'Contraseña'
    $('#accountUser').type = p === 'mangation' ? 'email' : 'text'
    $('#accountUser').placeholder = meta.userPlaceholder || ''
    $('#accountUser').value = meta.defaultBase
      ? (s?.user?.baseUrl || meta.defaultBase || '')
      : (s?.user?.username || s?.user?.email || '')
    $('#accountPass').value = ''
    $('#accountPass').type = 'password'
  }
  // Campos específicos de MangaDex (client_id / client_secret para OAuth2)
  const isMangadex = p === 'mangadex'
  $('#accountClientIdWrap').hidden = !isMangadex
  $('#accountClientSecretWrap').hidden = !isMangadex
  if (isMangadex) {
    $('#accountClientId').value = ''
    $('#accountClientSecret').value = ''
  }
  const groups = s?.loggedIn && Array.isArray(s.user?.groups) ? s.user.groups : []
  const groupWrap = $('#accountGroupWrap')
  groupWrap.hidden = groups.length < 2
  if (groups.length >= 2) {
    const sel = $('#accountGroup')
    sel.innerHTML = ''
    for (const g of groups) {
      sel.append(el('option', { value: g.slug, text: g.name ? `${g.name} (${g.slug})` : g.slug, selected: g.slug === s.user.activeGroup }))
    }
  }
  $('#accountHint').textContent = oauth
    ? `Se abrirá una ventana de ${meta.label} para iniciar sesión. Solo se guarda tu sesión cifrada.`
    : isMangadex
      ? 'Ingresa tu usuario, contraseña y el client_id / client_secret de tu Personal Client de MangaDex (mangadex.org). Solo se guarda la sesión cifrada.'
      : (meta.hint || 'La contraseña no se guarda: solo la sesión, cifrada con el almacén seguro de Windows.')
  $('#accountError').textContent = ''
  const status = $('#accountStatus')
  status.hidden = !s?.loggedIn
  status.textContent = s?.loggedIn
    ? `Sesión iniciada como ${accountName(p)}${s.expiresAt ? ` · vence ${formatDate(new Date(s.expiresAt))}` : ''}.${oauth ? '' : ' Para entrar con otra cuenta, escribe sus datos.'}`
    : ''
  $('#accountOut').hidden = !s?.loggedIn
  $('#accountSave').textContent = oauth
    ? (s?.loggedIn ? 'Volver a iniciar sesión' : `Iniciar sesión en ${meta.label}`)
    : (s?.loggedIn ? (meta.passLabel ? 'Cambiar conexión' : 'Cambiar de cuenta') : (meta.passLabel ? 'Conectar' : 'Iniciar sesión'))
  $('#accountModal').hidden = false
  if (!oauth) setTimeout(() => (meta.defaultBase ? $('#accountPass') : $('#accountUser')).focus(), 50)
}

function closeAccountModal() {
  $('#accountModal').hidden = true
  accountFor = null
}

async function saveAccount() {
  const p = accountFor
  if (!p) return
  const meta = plat(p)
  const oauth = meta.authMode === 'oauth'
  let creds = {}
  if (!oauth) {
    const username = $('#accountUser').value.trim() || meta.defaultBase || ''
    const password = $('#accountPass').value
    if (meta.defaultBase) {
      if (!password) { $('#accountError').textContent = `Escribe tu ${(meta.passLabel || 'contraseña').toLowerCase()}.`; return }
    } else if (!username || !password) { $('#accountError').textContent = `Escribe ${meta.passLabel ? 'la' : 'tu'} ${meta.userLabel.toLowerCase()} y ${meta.passLabel ? 'la' : 'tu'} ${(meta.passLabel || 'contraseña').toLowerCase()}.`; return }
    creds = { username, password }
    if (p === 'mangadex') {
      const clientId = $('#accountClientId').value.trim()
      const clientSecret = $('#accountClientSecret').value
      if (!clientId || !clientSecret) { $('#accountError').textContent = 'Ingresa el Client ID y el Client Secret de tu Personal Client de MangaDex.'; return }
      creds.clientId = clientId
      creds.clientSecret = clientSecret
    }
  }
  const btn = $('#accountSave')
  btn.disabled = true
  btn.textContent = oauth ? 'Abriendo ventana…' : meta.passLabel ? 'Conectando…' : 'Entrando…'
  $('#accountError').textContent = ''
  const res = await window.capi.platform.signIn(p, creds)
  btn.disabled = false
  btn.textContent = oauth ? `Iniciar sesión en ${meta.label}` : meta.passLabel ? 'Conectar' : 'Iniciar sesión'
  $('#accountPass').value = ''
  $('#accountClientSecret').value = ''
  if (!res.ok) { $('#accountError').textContent = res.error.message; return }
  state.sessions[p] = res.data
  closeAccountModal()
  toast('success', `Sesión iniciada en ${meta.full}`, accountName(p) ? `Como ${accountName(p)}.` : null)
  afterSessionsChanged(p)
}

async function signOutAccount() {
  const p = accountFor
  if (!p) return
  const res = await window.capi.platform.signOut(p)
  if (!res.ok) return toast('error', 'No se pudo cerrar la sesión', res.error.message)
  state.sessions[p] = { loggedIn: false, user: null }
  closeAccountModal()
  toast('info', `Cerraste la sesión de ${plat(p).full}`)
  afterSessionsChanged(p)
}

/** Última sesión aplicada de cada plataforma: el aviso entre ventanas y la respuesta llegan los dos. */
const appliedSession = {}
const sessionSig = (s) => JSON.stringify([
  Boolean(s?.loggedIn),
  s?.user?.id ?? s?.user?.username ?? s?.user?.email ?? null,
  s?.user?.activeGroup ?? null,
  s?.user?.status ?? null,
  s?.user?.slug ?? null,
  s?.user?.seriesCount?.total ?? null,
])

/** Tras entrar o salir: si es la plataforma activa, se recargan sus obras (una sola vez por cambio). */
function afterSessionsChanged(p) {
  const sig = sessionSig(state.sessions[p])
  if (appliedSession[p] === sig) {
    renderScanChip()
    renderPlatformMenu()
    syncNewWorkButton()
    if (p === 'noneone' && typeof renderNoneOneKeyCard === 'function') renderNoneOneKeyCard()
    return
  }
  const prevSig = appliedSession[p]
  appliedSession[p] = sig
  const before = state.hasKey
  refreshConnected()
  renderScanChip()
  renderPlatformMenu()
  syncNewWorkButton()
  if (p === 'noneone' && typeof renderNoneOneKeyCard === 'function') renderNoneOneKeyCard()
  emit('sessionsChanged', p)
  const prevObj = prevSig ? JSON.parse(prevSig) : null
  const curObj = JSON.parse(sig)
  const identityChanged = !prevObj || prevObj[0] !== curObj[0] || prevObj[1] !== curObj[1] || prevObj[2] !== curObj[2] || prevObj[3] !== curObj[3]
  if (p === state.platform && identityChanged && (before !== state.hasKey || state.hasKey)) onScanChanged()
}

/** Una sesión que el servidor rechazó: se pide entrar de nuevo. */
function onSessionExpired(error) {
  const p = error.code.split('.')[0]
  if (!PLATFORMS[p]) return
  if (p === 'noneone') {
    const prev = state.sessions.noneone
    if (prev?.loggedIn) {
      state.sessions.noneone = {
        ...prev,
        user: {
          ...(prev.user || {}),
          status: 'invalid',
          lastError: error.message || 'Scan API Key inválida o revocada.',
          lastTraceId: error.traceId || null,
        },
      }
    } else {
      state.sessions.noneone = { loggedIn: false, user: null }
    }
    refreshConnected()
    renderScanChip()
    renderPlatformMenu()
    syncNewWorkButton()
    if (typeof renderNoneOneKeyCard === 'function') renderNoneOneKeyCard()
    toast('warn', 'Scan API Key de NoneOne inválida', error.traceId ? `${error.message} (traceId: ${error.traceId})` : error.message, 9000)
    if (!isImportWindow) openKeyModal({ focusNoneOne: true })
    return
  }
  state.sessions[p] = { loggedIn: false, user: null }
  refreshConnected()
  renderScanChip()
  toast('warn', `Tu sesión de ${plat(p).full} venció`, 'Vuelve a iniciar sesión para seguir.', 8000)
  if (!isImportWindow) openAccountModal(p)
}

/** Actualiza el botón selector de obra de MangaDex con portada, título y UUID. */
function renderMangaWorkTrigger() {
  const value = $('#mangaWorkValue')
  if (!value) return
  const work = state.selectedWork
  if (!work) {
    value.replaceChildren(el('span', { class: 'placeholder', text: 'Buscar obra o pegar UUID / URL…' }))
    return
  }
  const hasCover = Boolean(work.coverUrl || work.cover)
  const nodes = []
  if (hasCover && typeof coverImg === 'function') nodes.push(coverImg(work, 'cover lg'))
  nodes.push(el('div', { class: 'work-text' },
    el('span', { class: 'work-title', text: work.title || work.id, title: work.title || work.id }),
    el('small', { class: 'muted', text: work.id })))
  value.replaceChildren(...nodes)
}

/* ---------- Arranque ---------- */

async function initPlatforms() {
  const res = await window.capi.platform.state()
  if (res.ok) {
    state.platform = usable(res.data.active)
    state.sessions = res.data.sessions || {}
    state.platformInfo = res.data.info || null
    for (const p of PLATFORM_IDS) appliedSession[p] = sessionSig(state.sessions[p])
  }
  refreshConnected()
  renderPlatform()

  $('#platformBtn').addEventListener('click', () => ($('#platformMenu').hidden ? openPlatformMenu() : closePlatformMenu()))
  document.addEventListener('mousedown', (e) => { if (!$('#platformWrap').contains(e.target)) closePlatformMenu() })
  $('#accountSave').addEventListener('click', saveAccount)
  $('#accountForm').addEventListener('submit', (e) => { e.preventDefault(); saveAccount() })
  $('#accountPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveAccount() } })
  $('#accountCancel').addEventListener('click', closeAccountModal)
  $('#accountOut').addEventListener('click', signOutAccount)
  $('#accountGroup').addEventListener('change', async (e) => {
    const p = accountFor
    if (!p) return
    const res = await window.capi.platform.setGroup(p, e.target.value)
    if (!res.ok) return toast('error', 'No se pudo cambiar de grupo', res.error.message)
    state.sessions[p] = res.data
    toast('info', `Grupo activo: ${e.target.value}`)
    afterSessionsChanged(p)
  })
  $('#accountReveal').addEventListener('click', () => {
    const i = $('#accountPass')
    i.type = i.type === 'password' ? 'text' : 'password'
  })
  $('#accountClientSecretReveal').addEventListener('click', () => {
    const i = $('#accountClientSecret')
    i.type = i.type === 'password' ? 'text' : 'password'
  })
  $('#accountModal').addEventListener('mousedown', (e) => { if (e.target.id === 'accountModal') closeAccountModal() })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#accountModal').hidden) closeAccountModal() })

  /* ---------- Selector de obras de MangaDex ---------- */
  const mangaWorkTrigger = $('#mangaWorkTrigger')
  const mangaWorkPop = $('#mangaWorkPop')
  const mangaWorkSearch = $('#mangaWorkSearch')
  const mangaWorkList = $('#mangaWorkList')
  let mangaSearchTimer = null
  let mangaActiveIndex = 0
  let mangaItems = []

  function closeMangaWorkPop() {
    mangaWorkPop.hidden = true
    mangaWorkTrigger.setAttribute('aria-expanded', 'false')
  }

  const mangaMessage = (text) => {
    mangaItems = []
    mangaActiveIndex = 0
    mangaWorkList.replaceChildren(el('li', { class: 'empty', text }))
  }

  function pickMangaWork(w) {
    if (!w) return
    const title = w.title || w.id
    closeMangaWorkPop()
    selectWork({ ...w, id: w.id, title, coverUrl: w.coverUrl || w.cover || null }, { refreshChapters: true })
    renderMangaWorkTrigger()
  }

  function setMangaActive(i) {
    const options = $$('#mangaWorkList li[role="option"]')
    if (!options.length) return
    mangaActiveIndex = Math.max(0, Math.min(options.length - 1, i))
    options.forEach((li, idx) => li.classList.toggle('active', idx === mangaActiveIndex))
    options[mangaActiveIndex]?.scrollIntoView?.({ block: 'nearest' })
  }

  function renderMangaResults(list, emptyText = 'Sin resultados.') {
    if (!Array.isArray(list) || !list.length) return mangaMessage(emptyText)
    mangaItems = list
    mangaActiveIndex = 0
    mangaWorkList.replaceChildren(...list.map((w, i) => {
      const thumb = (w.coverUrl || w.cover) && typeof coverImg === 'function' ? coverImg(w) : null
      return el('li', {
        role: 'option',
        class: i === mangaActiveIndex ? 'active' : '',
        'aria-selected': String(state.selectedWork != null && String(state.selectedWork.id) === String(w.id)),
        onmousemove: () => setMangaActive(i),
        onclick: () => pickMangaWork(w),
      }, thumb, el('div', { class: 'work-text' },
        el('span', { class: 'work-title', text: w.title || '(sin título)', title: w.title || w.id }),
        el('small', { class: 'muted', text: w.id })))
    }))
  }

  function knownMangaWorks() {
    if (typeof pickerBaseWorks === 'function') return pickerBaseWorks()
    return Array.isArray(state.works) ? state.works : []
  }

  function renderDefaultMangaWorks() {
    const known = knownMangaWorks()
    if (known.length) return renderMangaResults(known)
    if (state.worksLoading) return mangaMessage('Cargando obras seguidas…')
    mangaMessage(state.hasKey
      ? 'Escribe un título, URL o UUID para buscar en MangaDex.'
      : 'Escribe un título, URL o UUID (el catálogo es público).')
  }

  let mangaSearchSeq = 0

  async function runMangaSearch(q, seq) {
    mangaMessage('Buscando…')
    const res = await window.capi.platform.searchCatalog('mangadex', q)
    if (seq !== mangaSearchSeq) return []
    if (!res.ok) {
      mangaMessage(res.error.message)
      return []
    }
    const list = Array.isArray(res.data) ? res.data : []
    if (typeof rememberKnownWorks === 'function') rememberKnownWorks(list)
    renderMangaResults(list)
    return list
  }

  mangaWorkTrigger.addEventListener('click', () => {
    if (state.platform !== 'mangadex') return
    const open = !mangaWorkPop.hidden
    mangaWorkPop.hidden = open
    mangaWorkTrigger.setAttribute('aria-expanded', String(!open))
    if (!open) {
      mangaWorkSearch.value = ''
      if (state.hasKey && !state.works.length && !state.worksLoading && typeof loadWorks === 'function') loadWorks()
      renderDefaultMangaWorks()
      mangaWorkSearch.focus()
    }
  })

  document.addEventListener('mousedown', (e) => {
    if (state.platform !== 'mangadex') return
    if (!$('#mangaWorkCombo').contains(e.target)) closeMangaWorkPop()
  })

  mangaWorkSearch.addEventListener('input', (e) => {
    if (state.platform !== 'mangadex') return
    clearTimeout(mangaSearchTimer)
    const q = e.target.value.trim()
    const seq = ++mangaSearchSeq // una respuesta vieja no pisa a la nueva
    if (!q) {
      renderDefaultMangaWorks()
      return
    }
    mangaMessage('Buscando…')
    mangaSearchTimer = setTimeout(() => { runMangaSearch(q, seq) }, 300)
  })

  mangaWorkSearch.addEventListener('keydown', async (e) => {
    if (state.platform !== 'mangadex') return
    if (e.key === 'ArrowDown') { e.preventDefault(); setMangaActive(mangaActiveIndex + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setMangaActive(mangaActiveIndex - 1) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (mangaItems[mangaActiveIndex]) return pickMangaWork(mangaItems[mangaActiveIndex])
      const q = mangaWorkSearch.value.trim()
      if (!q) return
      clearTimeout(mangaSearchTimer)
      const seq = ++mangaSearchSeq
      const list = await runMangaSearch(q, seq)
      if (list.length && !mangaWorkPop.hidden) pickMangaWork(list[0])
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      closeMangaWorkPop()
      mangaWorkTrigger.focus()
    }
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !mangaWorkPop.hidden) closeMangaWorkPop()
  })

  on('worksLoaded', () => {
    if (state.platform === 'mangadex' && !mangaWorkPop.hidden && !mangaWorkSearch.value.trim()) {
      renderDefaultMangaWorks()
    }
  })

  // Cambios hechos en la otra ventana de la app.
  window.capi.platform.onChanged(({ active }) => { if (active !== state.platform) applyActivePlatform(active) })
  window.capi.platform.onSessions((sessions) => {
    state.sessions = sessions
    PLATFORM_IDS.filter((p) => !isCapibara(p)).forEach(afterSessionsChanged)
    if (typeof renderNoneOneKeyCard === 'function') renderNoneOneKeyCard()
  })

  // Verificación silenciosa de NoneOne al arrancar si ya hay una Scan API Key guardada.
  if (state.sessions.noneone?.loggedIn && window.capi.noneone?.verify) {
    window.capi.noneone.verify().then((vr) => {
      if (!vr.ok) return
      state.sessions.noneone = vr.data
      afterSessionsChanged('noneone')
      if (typeof renderNoneOneKeyCard === 'function') renderNoneOneKeyCard()
    }).catch(() => {})
  }
}
