'use strict'

/* =========================================================
   MangaDex: grupo primero (como en su web), después los
   datos del capítulo y la subida. Las páginas son las de
   «Un capítulo».
   ========================================================= */
const MD_LANGUAGES = [
  ['en', 'English'], ['af', 'Afrikaans'], ['sq', 'Albanian'], ['ar', 'Arabic'], ['az', 'Azerbaijani'], ['eu', 'Basque'], ['be', 'Belarusian'],
  ['bn', 'Bengali'], ['bg', 'Bulgarian'], ['my', 'Burmese'], ['ca', 'Catalan'], ['zh', 'Chinese (Simplified)'], ['zh-hk', 'Chinese (Traditional)'],
  ['cv', 'Chuvash'], ['hr', 'Croatian'], ['cs', 'Czech'], ['da', 'Danish'], ['nl', 'Dutch'], ['eo', 'Esperanto'], ['et', 'Estonian'],
  ['tl', 'Filipino'], ['fi', 'Finnish'], ['fr', 'French'], ['ka', 'Georgian'], ['de', 'German'], ['el', 'Greek'], ['he', 'Hebrew'], ['hi', 'Hindi'],
  ['hu', 'Hungarian'], ['id', 'Indonesian'], ['ga', 'Irish'], ['it', 'Italian'], ['ja', 'Japanese'], ['jv', 'Javanese'], ['kk', 'Kazakh'],
  ['ko', 'Korean'], ['la', 'Latin'], ['lt', 'Lithuanian'], ['ms', 'Malay'], ['mn', 'Mongolian'], ['ne', 'Nepali'], ['no', 'Norwegian'],
  ['fa', 'Persian'], ['pl', 'Polish'], ['pt', 'Portuguese'], ['pt-br', 'Portuguese (Brazil)'], ['ro', 'Romanian'], ['ru', 'Russian'],
  ['sr', 'Serbian'], ['sk', 'Slovak'], ['sl', 'Slovenian'], ['es', 'Spanish'], ['es-la', 'Spanish (LATAM)'], ['sv', 'Swedish'], ['ta', 'Tamil'],
  ['te', 'Telugu'], ['th', 'Thai'], ['tr', 'Turkish'], ['uk', 'Ukrainian'], ['ur', 'Urdu'], ['uz', 'Uzbek'], ['vi', 'Vietnamese'],
]
const MD_NUMBER = /^(0|[1-9]\d*)(\.\d+)?$/
const MD_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MD_NUMBER_IN_TITLE = /\b(vol(umen|ume)?|tomo|cap([ií]tulo)?|ch(apter)?)\.?\s*\d/i
const MD_EXTERNAL_URL_RE = /^https?:\/\/.+/i
const MD_PREFS = 'mangadexForm'

// El grupo y el idioma se recuerdan; las condiciones se confirman en cada subida.
const md = { groups: [], noGroup: false }

function mdLoadPrefs() {
  try { return JSON.parse(localStorage.getItem(MD_PREFS) || '{}') } catch { return {} }
}
const mdSavePrefs = () => localStorage.setItem(MD_PREFS, JSON.stringify({ groups: md.groups, noGroup: md.noGroup, language: $('#mdLanguage').value }))

const mdPublishAtValue = () => {
  const raw = ($('#mdPublishAt')?.value || '').trim()
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? raw : d.toISOString()
}

const mdDiscordPayload = () => ({
  announce: Boolean($('#mdDiscord')?.checked),
  note: ($('#mdDiscordNote')?.value || '').trim(),
})

const mdForm = () => {
  const oneshot = $('#mdOneshot').checked
  return {
    oneshot,
    volume: oneshot ? '' : $('#mdVolume').value.trim(),
    chapter: oneshot ? '' : $('#mdChapter').value.trim(),
    title: $('#mdTitle').value.trim(),
    translatedLanguage: $('#mdLanguage').value,
    groups: md.noGroup ? [] : md.groups.map((g) => g.id),
    externalUrl: ($('#mdExternalUrl')?.value || '').trim(),
    publishAt: mdPublishAtValue(),
    accepted: $('#mdAccept').checked,
  }
}

function mdGroupValidity() {
  if (md.noGroup) return { grouped: true, validGroups: true }
  if (!md.groups.length) return { grouped: false, validGroups: false }
  const validGroups = md.groups.every((g) => MD_UUID_RE.test(String(g?.id || '').trim()))
  return { grouped: true, validGroups }
}

function mdRollbackSummary(rollback) {
  if (!rollback) return ''
  if (rollback.ok) {
    return rollback.deletedFiles?.length
      ? ` Rollback completado: se limpiaron ${rollback.deletedFiles.length} archivo(s) y se cerró la sesión.`
      : ' Rollback completado: se cerró la sesión temporal.'
  }
  const parts = []
  if (rollback.failedFiles?.length) parts.push(`${rollback.failedFiles.length} archivo(s) sin borrar`)
  if (!rollback.sessionClosed) parts.push('sesión aún abierta en MangaDex')
  return parts.length ? ` Rollback incompleto (${parts.join(', ')}): revisa tus subidas en la web.` : ''
}

function mdBatchChapterPayload(it, sched = {}) {
  const form = mdForm()
  const publishAt = sched.publishAt ? sched.publishAt.toISOString() : form.publishAt
  return {
    oneshot: false,
    volume: it.volume != null && it.volume !== '' ? String(it.volume) : '',
    chapter: it.number != null ? String(it.number) : '',
    title: (it.title || '').trim(),
    translatedLanguage: form.translatedLanguage,
    groups: form.groups,
    externalUrl: '',
    publishAt: publishAt || null,
    accepted: form.accepted,
  }
}

const MD_PAGE_MAX_BYTES = 20 * 1024 * 1024
const MD_CHAPTER_MAX_BYTES = 300 * 1024 * 1024
const mdPageLimitBytes = () => MD_PAGE_MAX_BYTES

function mdSyncWorkTrigger(work) {
  if (typeof renderMangaWorkTrigger === 'function') {
    renderMangaWorkTrigger()
    return
  }
  $('#mangaWorkValue').replaceChildren(el('span', { class: work ? 'work-title' : 'placeholder', text: work ? work.title : 'Buscar obra o pegar UUID / URL…' }))
}

function mdRowProblem(it) {
  const idStr = String(it?.workId || '').trim()
  if (!MD_UUID_RE.test(idStr)) return 'La obra de MangaDex debe tener un UUID válido.'
  const chStr = it.number != null ? String(it.number).trim() : ''
  if (!chStr || !MD_NUMBER.test(chStr)) return 'Capítulo: sin ceros a la izquierda y con punto para decimales (1.5).'
  if (it.volume != null && String(it.volume).trim() !== '' && !MD_NUMBER.test(String(it.volume).trim())) return 'Tomo: sin ceros a la izquierda.'
  if (MD_NUMBER_IN_TITLE.test(String(it.title || '').trim())) return 'El nombre no debe incluir el tomo ni el número.'
  if (it.files.some((f) => f.size > MD_PAGE_MAX_BYTES)) return 'Tiene imágenes de más de 20 MB (límite de MangaDex).'
  if (it.files.reduce((n, f) => n + f.size, 0) > MD_CHAPTER_MAX_BYTES) return 'El capítulo supera los 300 MB (límite de MangaDex).'
  return ''
}

function mdBatchValidate(queue = [], errors = {}) {
  const form = mdForm()
  const work = state.selectedWork
  const { grouped, validGroups } = mdGroupValidity()

  $('#mdLocked').hidden = grouped
  $('#mdFields').hidden = !grouped
  mdSyncWorkTrigger(work)

  if (!grouped) errors.group = 'Elige el grupo o marca que no hay ninguno.'
  else if (!validGroups) errors.group = 'Uno o más grupos de MangaDex no tienen un UUID válido.'
  if (!form.translatedLanguage) errors.language = 'Elige el idioma de traducción.'
  if (!form.accepted) errors.accept = 'Confirma las condiciones de MangaDex.'
  if (form.publishAt) {
    const dt = new Date(form.publishAt)
    if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now() + 60e3) {
      errors.publish = 'La fecha programada debe ser futura.'
    }
  }

  for (const it of queue) {
    const rowErr = mdRowProblem(it)
    if (rowErr) {
      errors.rows = rowErr
      break
    }
  }

  $('#mdError').textContent = errors.publish || (!grouped ? '' : (errors.group || ''))
  return errors
}

function mdValidate() {
  const form = mdForm()
  const errors = {}
  const work = state.selectedWork
  const { grouped, validGroups } = mdGroupValidity()
  if (!work) errors.work = 'Selecciona una obra.'
  else if (!MD_UUID_RE.test(String(work.id || '').trim())) errors.work = 'El ID de la obra de MangaDex debe ser un UUID válido.'
  if (!grouped) errors.group = 'Elige el grupo o marca que no hay ninguno.'
  else if (!validGroups) errors.group = 'Uno o más grupos de MangaDex no tienen un UUID válido.'
  if (!form.oneshot) {
    if (!form.chapter) errors.number = 'Indica el número de capítulo.'
    else if (!MD_NUMBER.test(form.chapter)) errors.number = 'Capítulo: sin ceros a la izquierda y con punto para decimales (1.5).'
    if (form.volume && !MD_NUMBER.test(form.volume)) errors.volume = 'Tomo: sin ceros a la izquierda.'
  }
  if (MD_NUMBER_IN_TITLE.test(form.title)) errors.title = 'El nombre no debe incluir el tomo ni el número.'
  if (form.externalUrl && !MD_EXTERNAL_URL_RE.test(form.externalUrl)) errors.externalUrl = 'La URL externa debe empezar por http:// o https://.'
  if (form.publishAt) {
    const dt = new Date(form.publishAt)
    if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now() + 60e3) {
      errors.publishAt = 'La fecha programada debe ser futura.'
    }
  }
  if (!form.translatedLanguage) errors.language = 'Elige el idioma de traducción.'
  if (!form.accepted) errors.accept = 'Confirma las condiciones de MangaDex.'
  if (!state.files.length && !form.externalUrl) errors.files = 'Agrega las páginas del capítulo.'
  else if (state.files.some((f) => f.size > MD_PAGE_MAX_BYTES)) errors.files = 'MangaDex admite hasta 20 MB por imagen.'
  else if (state.files.reduce((n, f) => n + f.size, 0) > MD_CHAPTER_MAX_BYTES) errors.files = 'El capítulo supera los 300 MB.'
  if (!state.hasKey) errors.key = 'Inicia sesión en MangaDex.'

  $('#mdLocked').hidden = grouped
  $('#mdFields').hidden = !grouped
  $('#mdVolume').disabled = $('#mdChapter').disabled = form.oneshot || state.uploading
  // Los fallos de escritura se ven al momento; lo que falta, al intentar subir.
  const typed = (form.chapter && errors.number) || errors.volume || errors.title || errors.externalUrl || errors.publishAt
  $('#mdError').textContent = typed || ''
  mdSyncWorkTrigger(work)

  const ok = Object.keys(errors).length === 0
  if (!state.uploading) {
    const parts = [work?.title, form.oneshot ? 'Oneshot' : form.chapter && `Cap. ${form.chapter}`, state.files.length && `${state.files.length} pág.`].filter(Boolean)
    $('#summaryMain').textContent = parts.join(' · ') || 'Completa el formulario para subir'
    const first = state.attempted && Object.values(errors)[0]
    $('#summarySub').textContent = first || 'Se publica cuando MangaDex lo procese'
    $('#summarySub').className = first ? 'summary-sub error' : 'summary-sub'
  }
  $('#uploadBtn').disabled = state.uploading || (state.attempted && !ok)
  return { ok, form, errors }
}

async function mdUpload() {
  if (typeof isPaused === 'function' && isPaused('mangadex')) {
    return toast('info', 'MangaDex: No disponible por el momento', 'Elige otra plataforma en «Subir a».')
  }
  state.attempted = true
  const { ok, form, errors } = mdValidate()
  if (!ok) {
    if (errors.key) return openAccountModal('mangadex')
    return toast('warn', 'Revisa el formulario', Object.values(errors)[0])
  }
  const work = state.selectedWork
  const label = form.oneshot ? 'Oneshot' : `Cap. ${form.chapter}`
  state.files.forEach((f) => { f.status = 'queued' })
  setUploadingUI(true)
  renderThumbs()
  setProgress(0, 'Preparando…')
  $('#summaryMain').textContent = `Subiendo «${work.title}» · ${label}`
  $('#summarySub').textContent = `${state.files.length} páginas`

  const unsubscribe = window.capi.upload.onProgress((p) => {
    if (p.phase === 'convert') $('#progressText').textContent = `Preparando páginas ${p.done}/${p.total}…`
    else if (p.phase === 'sign') $('#progressText').textContent = 'Preparando sesión en MangaDex…'
    else if (p.phase === 'file') setFileStatus(p.index, p.status)
    else if (p.phase === 'upload') setProgress((p.doneBytes / p.totalBytes) * 95, `Subiendo páginas ${p.done}/${p.total}`)
    else if (p.phase === 'create') setProgress(97, 'Publicando capítulo…')
    else if (p.phase === 'done') setProgress(100, 'Listo')
  })
  const creditSheets = typeof resolveCreditsForChapter === 'function'
    ? await resolveCreditsForChapter({ workId: work.id, work, chapterNumber: form.oneshot ? null : Number(form.chapter) })
    : []
  const uploader = window.capi.upload.mangadex || window.capi.upload.start
  const res = await uploader({
    platform: 'mangadex',
    workId: work.id,
    mangaId: work.id,
    workTitle: work.title,
    workCover: work.coverUrl || work.cover || '',
    ...mdDiscordPayload(),
    credits: (typeof creditsPayload === 'function' && creditsPayload()) || creditSheets.length > 0,
    creditSheets,
    creditsUi: typeof creditsUiState === 'function' ? creditsUiState() : null,
    files: state.files.map((f) => ({ path: f.path })),
    chapter: { number: form.oneshot ? 'Oneshot' : form.chapter, mangadex: form },
  })
  unsubscribe()
  setUploadingUI(false)
  announceDiscord()

  if (!res.ok) {
    state.files.forEach((f) => { f.status = null })
    renderThumbs()
    mdValidate()
    const rbText = mdRollbackSummary(res.error.rollback)
    if (res.error.code === 'cancelled') return toast('info', 'Subida cancelada', rbText.trim() || null)
    const msg = `${res.error.message}${rbText}`
    $('#summarySub').className = 'summary-sub error'
    $('#summarySub').textContent = msg
    return handleApiError({ ...res.error, message: msg }, 'No se pudo subir el capítulo')
  }

  state.lastResult = res.data
  window.capi.system.notifyUpload?.({
    platformLabel: plat().label,
    workTitle: work.title,
    chapterLabel: form.oneshot ? 'Oneshot' : `Capítulo ${res.data.number ?? form.chapter}`,
    scheduled: Boolean(form.publishAt),
    batch: false,
  })
  $('#doneTitle').textContent = form.publishAt ? '¡Capítulo programado!' : '¡Capítulo enviado!'
  $('#doneText').replaceChildren(`«${work.title}» · ${label}`, el('br'), 'MangaDex lo procesa antes de mostrarlo; la primera subida de un idioma pasa además por revisión manual.')
  $('#doneOpen').hidden = !res.data.url
  $('#doneOpen').textContent = 'Ver en MangaDex'
  $('#doneModal').hidden = false
  $('#mdAccept').checked = false
  $('#mdTitle').value = ''
  $('#mdChapter').value = ''
  if ($('#mdExternalUrl')) $('#mdExternalUrl').value = ''
  if ($('#mdPublishAt')) $('#mdPublishAt').value = ''
  $('#mdDiscordNote').value = ''
  state.attempted = false
  loadChapters()
}

function mdRenderGroups() {
  $('#mdNoGroup').checked = md.noGroup
  $('#mdGroupSearch').disabled = $('#mdGroupFind').disabled = md.noGroup
  $('#mdGroupChips').replaceChildren(...(md.noGroup ? [] : md.groups.map((g) => el('button', {
    type: 'button', class: 'chip active', title: 'Quitar', text: `${g.name} ✕`,
    onclick: () => { md.groups = md.groups.filter((x) => x.id !== g.id); mdGroupsChanged() },
  }))))
  if (md.noGroup) $('#mdGroupResults').replaceChildren()
}

function mdGroupsChanged() {
  mdSavePrefs()
  mdRenderGroups()
  validate()
}

async function mdFindGroups() {
  const q = $('#mdGroupSearch').value.trim()
  if (!q) return
  const list = $('#mdGroupResults')
  const message = (text) => list.replaceChildren(el('li', { class: 'hint', text }))
  message('Buscando…')
  const res = await window.capi.platform.mangadexGroups(q)
  if (!res.ok) return message(res.error.message)
  if (!res.data.length) return message('Sin resultados.')
  list.replaceChildren(...res.data.map((g) => el('li', {}, el('button', {
    type: 'button', class: 'btn secondary small', text: g.name,
    onclick: () => {
      if (!md.groups.some((x) => x.id === g.id)) md.groups.push(g)
      list.replaceChildren()
      $('#mdGroupSearch').value = ''
      mdGroupsChanged()
    },
  }))))
}

function initMangaDex() {
  const saved = mdLoadPrefs()
  md.groups = Array.isArray(saved.groups) ? saved.groups : []
  md.noGroup = Boolean(saved.noGroup)
  $('#mdLanguage').replaceChildren(el('option', { value: '', text: 'Selecciona un idioma' }),
    ...MD_LANGUAGES.map(([value, text]) => el('option', { value, text })))
  $('#mdLanguage').value = saved.language || ''
  mdRenderGroups()

  const refresh = () => { if (state.platform === 'mangadex') validate() }
  $('#mdLanguage').addEventListener('change', () => { mdSavePrefs(); refresh() })
  ;['#mdVolume', '#mdChapter', '#mdTitle', '#mdExternalUrl', '#mdPublishAt'].forEach((id) => { $(id)?.addEventListener('input', refresh) })
  ;['#mdOneshot', '#mdAccept'].forEach((id) => $(id).addEventListener('change', refresh))
  $('#mdNoGroup').addEventListener('change', (e) => { md.noGroup = e.target.checked; mdGroupsChanged() })
  $('#mdGroupFind').addEventListener('click', mdFindGroups)
  $('#mdGroupSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); mdFindGroups() } })
  on('platformChanged', refresh)
  refresh()
}
