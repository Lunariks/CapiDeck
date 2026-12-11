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
    userLabel: 'API Key',
    account: 'Configura la URL base y la API Key en Ajustes → NoneOne.',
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
  if (p === 'noneone') {
    // NoneOne: hay conexión si hay baseUrl y apiKey guardados en electron-store
    const store = state.platformsStore?.noneone // se llenará desde el main process
    return Boolean(store?.baseUrl && store?.apiKey)
  }
  return Boolean(state.sessions[p]?.loggedIn)
}

/** Nombre que se muestra de la cuenta de una plataforma remota. */
function accountName(p) {
  const u = state.sessions[p]?.user
  if (!u) return null
  const base = u.name || u.username || u.email
  if (!base) return u.activeGroup || null
  return u.activeGroup ? `${base} (${u.activeGroup})` : base
}

function refreshConnected() {
  state.hasKey = isConnected()
}

/* ---------- Aplicar la plataforma activa ---------- */

function renderPlatform() {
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
  
  renderPlatformMenu()
}

/** Plataformas en pausa: se ven en el menú pero no se pueden elegir. Poner en true para reactivar MangaDex. */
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
    const sub = paused ? PLATFORM_PAUSED[id] : isCapibara(id)
      ? (state.profiles.length ? (state.profiles.find((x) => x.id === state.activeScanId)?.name || 'Elige un scan') : 'Agrega la API key de tu scan')
      : id === 'noneone'
        ? ok ? 'Conectado' : 'Sin configurar'
        : ok ? `Conectado: ${accountName(id)}` : 'Sin iniciar sesión'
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
  if (id === 'noneone') {
    // NoneOne: mostrar configuración en lugar de modal de clave
    if (!state.platformsStore?.noneone?.baseUrl || !state.platformsStore?.noneone?.apiKey) {
      openAccountModal(id)
    } else {
      toast('info', `Ahora subes a ${plat().full}`, 'Se cargaron sus obras.')
    }
  } else if (!state.hasKey) {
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
  if (isCapibara(p)) return openKeyModal()
  if (p === 'noneone') {
    // NoneOne: mostrar configuración de base URL y API Key
    accountFor = p
    const meta = plat(p)
    $('#accountModal').dataset.platform = p
    $('#accountMark').textContent = meta.mark
    $('#accountTitle').textContent = `Configuración de ${meta.full}`
    $('#accountSub').textContent = 'Configura la URL base y la API Key para conectar con NoneOne'
    $('#accountCreds').hidden = true
    $('#accountUserLabel').textContent = 'URL Base'
    $('#accountUser').val(state.platformsStore?.noneone?.baseUrl || '')
    $('#accountUser').type = 'text'
    $('#accountPass').val(state.platformsStore?.noneone?.apiKey || '').attr('type', 'password')
    $('#accountPassLabel').textContent = 'API Key (X-CapiDeck-Key)'
    $('#accountHint').textContent = 'La API Key se genera en el panel de admin de NoneOne. Se guarda cifrada.'
    $('#accountError').textContent = ''
    const status = $('#accountStatus')
    status.hidden = true
    status.textContent = ''
    $('#accountOut').hidden = true
    $('#accountSave').textContent = 'Probar conexión'
    $('#accountSave').data('action', 'test-connection')
    $('#accountModal').hidden = false
    setTimeout(() => $('#accountUser').focus(), 50)
    return
  }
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
    $('#accountUserLabel').textContent = meta.userLabel || 'Usuario'
    $('#accountUser').type = p === 'mangation' ? 'email' : 'text'
    $('#accountUser').value = ''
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
      : 'La contraseña no se guarda: solo la sesión, cifrada con el almacén seguro de Windows.'
  $('#accountError').textContent = ''
  const status = $('#accountStatus')
  status.hidden = !s?.loggedIn
  status.textContent = s?.loggedIn
    ? `Sesión iniciada como ${accountName(p)}${s.expiresAt ? ` · vence ${formatDate(new Date(s.expiresAt))}` : ''}.${oauth ? '' : ' Para entrar con otra cuenta, escribe sus datos.'}`
    : ''
  $('#accountOut').hidden = !s?.loggedIn
  $('#accountSave').textContent = oauth
    ? (s?.loggedIn ? 'Volver a iniciar sesión' : `Iniciar sesión en ${meta.label}`)
    : (s?.loggedIn ? 'Cambiar de cuenta' : 'Iniciar sesión')
  $('#accountModal').hidden = false
  if (!oauth) setTimeout(() => $('#accountUser').focus(), 50)
}

function closeAccountModal() {
  $('#accountModal').hidden = true
  accountFor = null
}

async function saveAccount() {
  const p = accountFor
  if (!p) return
  if (p === 'noneone') {
    return testNoneOneConnection()
  }
  const meta = plat(p)
  const oauth = meta.authMode === 'oauth'
  let creds = {}
  if (!oauth) {
    const username = $('#accountUser').value.trim()
    const password = $('#accountPass').value
    if (!username || !password) { $('#accountError').textContent = `Escribe tu ${meta.userLabel.toLowerCase()} y tu contraseña.`; return }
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
  btn.textContent = oauth ? 'Abriendo ventana…' : 'Entrando…'
  $('#accountError').textContent = ''
  const res = await window.capi.platform.signIn(p, creds)
  btn.disabled = false
  btn.textContent = oauth ? `Iniciar sesión en ${meta.label}` : 'Iniciar sesión'
  $('#accountPass').value = ''
  $('#accountClientSecret').value = ''
  if (!res.ok) { $('#accountError').textContent = res.error.message; return }
  state.sessions[p] = res.data
  closeAccountModal()
  toast('success', `Sesión iniciada en ${meta.full}`, accountName(p) ? `Como ${accountName(p)}.` : null)
  afterSessionsChanged(p)
}

async function testNoneOneConnection() {
  const baseUrl = $('#accountUser').value.trim()
  const apiKey = $('#accountPass').value
  if (!baseUrl) { $('#accountError').textContent = 'Ingresa la URL base de NoneOne.'; return }
  if (!apiKey) { $('#accountError').textContent = 'Ingresa la API Key de NoneOne.'; return }

  $('#accountSave').disabled = true
  $('#accountSave').textContent = 'Probar conexión…'
  $('#accountError').textContent = ''

  try {
    const res = await window.capi.platform.testNoneOneConnection(baseUrl, apiKey)
    if (res.ok) {
      const storeKey = 'platformsStore.noneone'
      const existing = window.capi.store.get(storeKey) || {}
      window.capi.store.set(storeKey, {
        baseUrl,
        apiKey,
        connectedAt: new Date().toISOString()
      })
      $('#accountError').textContent = ''
      toast('success', 'Conexión exitosa', `Conectado a ${baseUrl}`)
    } else {
      $('#accountError').textContent = res.error.message || 'Error desconocido'
      toast('error', 'Error de conexión', res.error.message)
    }
  } catch (err) {
    $('#accountError').textContent = err.message || 'Error al conectar'
    toast('error', 'Error de conexión', err.message)
  } finally {
    $('#accountSave').disabled = false
    $('#accountSave').textContent = 'Probar conexión'
  }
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
const sessionSig = (s) => JSON.stringify([Boolean(s?.loggedIn), s?.user?.id ?? s?.user?.username ?? s?.user?.email ?? null, s?.user?.activeGroup ?? null])

/** Tras entrar o salir: si es la plataforma activa, se recargan sus obras (una sola vez por cambio). */
function afterSessionsChanged(p) {
  const sig = sessionSig(state.sessions[p])
  if (appliedSession[p] === sig) { renderScanChip(); renderPlatformMenu(); return }
  appliedSession[p] = sig
  const before = state.hasKey
  refreshConnected()
  renderScanChip()
  renderPlatformMenu()
  emit('sessionsChanged', p)
  if (p === state.platform && (before !== state.hasKey || state.hasKey)) onScanChanged()
}

/** Una sesión que el servidor rechazó: se pide entrar de nuevo. */
function onSessionExpired(error) {
  const p = error.code.split('.')[0]
  if (!PLATFORMS[p]) return
  state.sessions[p] = { loggedIn: false, user: null }
  refreshConnected()
  renderScanChip()
  toast('warn', `Tu sesión de ${plat(p).full} venció`, 'Vuelve a iniciar sesión para seguir.', 8000)
  if (!isImportWindow) openAccountModal(p)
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
  const mangaWorkValue = $('#mangaWorkValue')
  const mangaWorkList = $('#mangaWorkList')
  let mangaSearchTimer = null

  function closeMangaWorkPop() {
    mangaWorkPop.hidden = true
    mangaWorkTrigger.setAttribute('aria-expanded', 'false')
  }

  mangaWorkTrigger.addEventListener('click', () => {
    if (state.platform !== 'mangadex') return
    const open = !mangaWorkPop.hidden
    mangaWorkPop.hidden = open
    mangaWorkTrigger.setAttribute('aria-expanded', String(!open))
    if (!open) mangaWorkSearch.focus()
  })

  document.addEventListener('mousedown', (e) => {
    if (state.platform !== 'mangadex') return
    if (!$('#mangaWorkCombo').contains(e.target)) closeMangaWorkPop()
  })

  let mangaSearchSeq = 0
  const mangaMessage = (text) => mangaWorkList.replaceChildren(el('li', { class: 'empty', text }))

  mangaWorkSearch.addEventListener('input', (e) => {
    if (state.platform !== 'mangadex') return
    clearTimeout(mangaSearchTimer)
    const q = e.target.value.trim()
    const seq = ++mangaSearchSeq // una respuesta vieja no pisa a la nueva
    mangaWorkList.replaceChildren()
    if (!q) return
    mangaSearchTimer = setTimeout(async () => {
      mangaMessage('Buscando…')
      const res = await window.capi.platform.searchCatalog('mangadex', q)
      if (seq !== mangaSearchSeq) return
      if (!res.ok) return mangaMessage(res.error.message)
      if (!res.data.length) return mangaMessage('Sin resultados.')
      mangaWorkList.replaceChildren(...res.data.map((w) => el('li', {
        role: 'option',
        onclick: () => {
          const title = w.title || w.id
          mangaWorkValue.replaceChildren(el('span', { class: 'work-title', text: title }))
          closeMangaWorkPop()
          selectWork({ id: w.id, title }, { refreshChapters: false })
        },
      }, el('div', { class: 'work-text' },
        el('span', { class: 'work-title', text: w.title || '(sin título)', title: w.title }),
        el('small', { class: 'muted', text: w.id })))))
    }, 300)
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !mangaWorkPop.hidden) closeMangaWorkPop()
  })

  // Cambios hechos en la otra ventana de la app.
  window.capi.platform.onChanged(({ active }) => { if (active !== state.platform) applyActivePlatform(active) })
  window.capi.platform.onSessions((sessions) => {
    state.sessions = sessions
    PLATFORM_IDS.filter((p) => !isCapibara(p)).forEach(afterSessionsChanged)
  })
}
