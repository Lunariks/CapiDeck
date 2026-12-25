const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')

const store = require('../src/main/store')
const mangadex = require('../src/main/platforms/mangadex')
const { validateUploadTarget, validateChapterInput, extractMangaId } = require('../src/main/utils/mangadex-validator')

const MANGA_UUID = '56efe728-4254-46b3-8b7c-1f3a0dc7a7a9'
const GROUP_UUID = 'a1b2c3d4-e5f6-4789-90ab-cdef12345678'
const SESSION_ID = '99999999-8888-4777-8666-555555555555'
const token = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
const jwt = (secondsLeft = 900) => token({ exp: Math.floor(Date.now() / 1000) + secondsLeft })
const jsonRes = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers })

function fakeStore(t) {
  const data = { 'secret:mangadexAccessToken': jwt(900) }
  t.mock.method(store, 'get', (k) => data[k])
  t.mock.method(store, 'set', (k, v) => { data[k] = v })
  t.mock.method(store, 'getSecret', (k) => data[`secret:${k}`])
  t.mock.method(store, 'setSecret', (k, v) => { data[`secret:${k}`] = v })
  t.mock.method(store, 'deleteSecret', (k) => { delete data[`secret:${k}`] })
  return data
}

function makePages(t, count, ext = 'png', type = 'image/png') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-up-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return Array.from({ length: count }, (_, i) => {
    const file = path.join(dir, `p${i + 1}.${ext}`)
    fs.writeFileSync(file, Buffer.from(`page-${i + 1}-${'x'.repeat(20)}`))
    return { path: file, type, size: fs.statSync(file).size, width: 800, height: 1200 }
  })
}

function namesFromMultipart(body) {
  return [...Buffer.from(body).toString('latin1').matchAll(/filename="([^"]+)"/g)].map((m) => m[1])
}

test('MangaDex upload: flujo completo de 4 pasos, metadata en chapterDraft, pageOrder exacto y progreso', async (t) => {
  const data = fakeStore(t)
  const calls = []
  const progress = []

  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push({ method, path: u.pathname, body: opts.body, headers: opts.headers })

    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      const names = namesFromMultipart(opts.body)
      // Devuelve desordenado a propósito para comprobar reconstrucción de pageOrder
      return jsonRes({
        data: [...names].reverse().map((n) => ({ id: `file-${n}`, attributes: { originalFileName: n } })),
      })
    }
    if (u.pathname === `/upload/${SESSION_ID}/commit` && method === 'POST') {
      return jsonRes({ data: { id: 'CHAPTER-123' } })
    }
    return jsonRes({ result: 'ok' })
  })

  const res = await mangadex.uploadChapter(
    {},
    {
      mangaId: MANGA_UUID,
      chapter: {
        volume: '2',
        chapter: '15.5',
        title: 'Nuevo comienzo',
        translatedLanguage: 'es-la',
        groups: [GROUP_UUID],
        externalUrl: 'https://example.com/ch/15.5',
        publishAt: '2027-01-15T18:30:00.000Z',
        accepted: true,
      },
      files: makePages(t, 12),
      onProgress: (p) => progress.push(p),
      retryBaseMs: 1,
    },
  )

  assert.equal(res.id, 'CHAPTER-123')
  assert.equal(res.sessionId, SESSION_ID)
  assert.equal(res.number, 15.5)
  assert.equal(res.pages, 12)
  assert.equal(res.state, 'scheduled')
  assert.equal(res.publishAt, '2027-01-15T18:30:00')
  assert.equal(res.url, 'https://mangadex.org/chapter/CHAPTER-123')
  assert.equal(data.mangadexUploadSession, null)

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      'GET /upload',
      'POST /upload/begin',
      `POST /upload/${SESSION_ID}`,
      `POST /upload/${SESSION_ID}`,
      `POST /upload/${SESSION_ID}/commit`,
    ],
  )
  assert.deepEqual(JSON.parse(calls[1].body), { manga: MANGA_UUID, groups: [GROUP_UUID] })
  const commit = JSON.parse(calls[4].body)
  assert.deepEqual(commit.chapterDraft, {
    volume: '2',
    chapter: '15.5',
    title: 'Nuevo comienzo',
    translatedLanguage: 'es-la',
    externalUrl: 'https://example.com/ch/15.5',
    publishAt: '2027-01-15T18:30:00',
  })
  assert.deepEqual(
    commit.pageOrder,
    Array.from({ length: 12 }, (_, i) => `file-${String(i + 1).padStart(3, '0')}.png`),
  )
  assert.ok(progress.some((p) => p.phase === 'sign' && p.sessionId === SESSION_ID))
  assert.ok(progress.some((p) => p.phase === 'upload' && p.done === 12 && p.total === 12))
  assert.ok(progress.some((p) => p.phase === 'create'))
})

test('MangaDex upload: reintenta en 429 respetando Retry-After / X-RateLimit-Retry-After y en 5xx transitorio', async (t) => {
  fakeStore(t)
  const calls = []
  let uploadAttempts = 0
  let commitAttempts = 0

  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push(`${method} ${u.pathname}`)

    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      uploadAttempts++
      if (uploadAttempts === 1) {
        return jsonRes({ errors: [{ detail: 'Rate limit' }] }, 429, { 'Retry-After': '0.01' })
      }
      if (uploadAttempts === 2) {
        return jsonRes({ errors: [{ detail: 'Bad gateway' }] }, 502)
      }
      const names = namesFromMultipart(opts.body)
      return jsonRes({ data: names.map((n) => ({ id: `id-${n}`, attributes: { originalFileName: n } })) })
    }
    if (u.pathname === `/upload/${SESSION_ID}/commit` && method === 'POST') {
      commitAttempts++
      if (commitAttempts === 1) {
        const soon = String(Math.floor(Date.now() / 1000))
        return jsonRes({ errors: [{ detail: 'Too many requests' }] }, 429, { 'X-RateLimit-Retry-After': soon })
      }
      return jsonRes({ data: { id: 'CAP-OK' } })
    }
    return jsonRes({ result: 'ok' })
  })

  const res = await mangadex.uploadChapter(
    {},
    {
      workId: MANGA_UUID,
      chapter: { chapter: '1', translatedLanguage: 'es', groups: [], accepted: true },
      files: makePages(t, 2),
      retryBaseMs: 5,
    },
  )

  assert.equal(res.id, 'CAP-OK')
  assert.equal(uploadAttempts, 3)
  assert.equal(commitAttempts, 2)
})

test('MangaDex upload: rollback elimina archivos subidos (incluso parciales) y cierra la sesión si falla una página', async (t) => {
  const data = fakeStore(t)
  const calls = []
  const progress = []

  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push(`${method} ${u.pathname}`)

    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      const names = namesFromMultipart(opts.body)
      if (names.includes('011.png')) {
        // Simula tanda parcial donde se aceptó 011? No, se aceptó 012 pero falló 011.
        return jsonRes({
          data: [{ id: 'file-012.png', attributes: { originalFileName: '012.png' } }],
          errors: [{ detail: 'Imagen dañada.' }],
        })
      }
      return jsonRes({ data: names.map((n) => ({ id: `file-${n}`, attributes: { originalFileName: n } })) })
    }
    if (method === 'DELETE') return jsonRes({ result: 'ok' })
    return jsonRes({ result: 'ok' })
  })

  await assert.rejects(
    mangadex.uploadChapter(
      {},
      {
        workId: MANGA_UUID,
        chapter: { chapter: '4', translatedLanguage: 'es-la', groups: [GROUP_UUID], accepted: true },
        files: makePages(t, 12),
        onProgress: (p) => progress.push(p),
        retryBaseMs: 1,
      },
    ),
    (err) => {
      assert.match(err.message, /página 11\. Imagen dañada/)
      assert.equal(err.rollback.attempted, true)
      assert.equal(err.rollback.ok, true)
      assert.equal(err.rollback.sessionClosed, true)
      assert.equal(err.rollback.deletedFiles.length, 11)
      assert.ok(err.rollback.deletedFiles.includes('file-001.png'))
      assert.ok(err.rollback.deletedFiles.includes('file-012.png'))
      assert.deepEqual(err.rollback.failedFiles, [])
      return true
    },
  )

  assert.equal(data.mangadexUploadSession, null)
  assert.ok(!calls.includes(`POST /upload/${SESSION_ID}/commit`))
  assert.equal(calls[calls.length - 1], `DELETE /upload/${SESSION_ID}`)
  assert.ok(progress.some((p) => p.phase === 'rollback' && p.rollback.ok === true))
})

test('MangaDex upload: rollback en fallo de commit y reporte parcial si falla un DELETE de archivo', async (t) => {
  fakeStore(t)
  const calls = []

  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push(`${method} ${u.pathname}`)

    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      const names = namesFromMultipart(opts.body)
      return jsonRes({ data: names.map((n) => ({ id: `file-${n}`, attributes: { originalFileName: n } })) })
    }
    if (u.pathname === `/upload/${SESSION_ID}/commit` && method === 'POST') {
      return jsonRes({ errors: [{ detail: 'Duplicate chapter' }] }, 400)
    }
    if (u.pathname === `/upload/${SESSION_ID}/file-002.png` && method === 'DELETE') {
      return jsonRes({ errors: [{ detail: 'Server busy' }] }, 500)
    }
    if (method === 'DELETE') return jsonRes({ result: 'ok' })
    return jsonRes({ result: 'ok' })
  })

  await assert.rejects(
    mangadex.uploadChapter(
      {},
      {
        workId: MANGA_UUID,
        chapter: { chapter: '7', translatedLanguage: 'es', groups: [GROUP_UUID], accepted: true },
        files: makePages(t, 2),
        retryBaseMs: 1,
      },
    ),
    (err) => {
      assert.equal(err.status, 400)
      assert.equal(err.rollback.attempted, true)
      assert.equal(err.rollback.ok, false)
      assert.equal(err.rollback.sessionClosed, true)
      assert.deepEqual(err.rollback.deletedFiles, ['file-001.png'])
      assert.equal(err.rollback.failedFiles.length, 1)
      assert.equal(err.rollback.failedFiles[0].fileId, 'file-002.png')
      return true
    },
  )

  assert.ok(calls.includes(`DELETE /upload/${SESSION_ID}/file-001.png`))
  assert.ok(calls.includes(`DELETE /upload/${SESSION_ID}/file-002.png`))
  assert.ok(calls.includes(`DELETE /upload/${SESSION_ID}`))
})

test('MangaDex upload: agotar reintentos en 5xx ejecuta rollback y devuelve err.rollback', async (t) => {
  fakeStore(t)
  const calls = []
  let attempts = 0

  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push(`${method} ${u.pathname}`)

    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      attempts++
      return jsonRes({ errors: [{ detail: 'Internal error' }] }, 500)
    }
    if (method === 'DELETE') return jsonRes({ result: 'ok' })
    return jsonRes({ result: 'ok' })
  })

  await assert.rejects(
    mangadex.uploadChapter(
      {},
      {
        workId: MANGA_UUID,
        chapter: { chapter: '3', translatedLanguage: 'es', groups: [], accepted: true },
        files: makePages(t, 1),
        retryBaseMs: 1,
      },
    ),
    (err) => {
      assert.equal(err.status, 500)
      assert.equal(err.rollback.ok, true)
      assert.equal(err.rollback.sessionClosed, true)
      return true
    },
  )
  assert.equal(attempts, 4) // 1 inicial + 3 reintentos
  assert.ok(calls.includes(`DELETE /upload/${SESSION_ID}`))
})

test('MangaDex upload: cancelación vía AbortSignal dispara rollback sin abortar limpieza', async (t) => {
  fakeStore(t)
  const calls = []
  const ac = new AbortController()

  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push(`${method} ${u.pathname}`)

    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      const names = namesFromMultipart(opts.body)
      if (names.includes('001.png')) {
        ac.abort()
        return jsonRes({ data: names.map((n) => ({ id: `file-${n}`, attributes: { originalFileName: n } })) })
      }
      return jsonRes({ data: [] })
    }
    if (method === 'DELETE') return jsonRes({ result: 'ok' })
    return jsonRes({ result: 'ok' })
  })

  await assert.rejects(
    mangadex.uploadChapter(
      {},
      {
        workId: MANGA_UUID,
        chapter: { chapter: '2', translatedLanguage: 'es-la', groups: [GROUP_UUID], accepted: true },
        files: makePages(t, 11),
        signal: ac.signal,
        retryBaseMs: 1,
      },
    ),
    (err) => {
      assert.equal(err.code, 'cancelled')
      assert.equal(err.rollback.ok, true)
      assert.equal(err.rollback.sessionClosed, true)
      assert.equal(err.rollback.deletedFiles.length, 10)
      return true
    },
  )
  assert.ok(!calls.includes(`POST /upload/${SESSION_ID}/commit`))
  assert.ok(calls.includes(`DELETE /upload/${SESSION_ID}`))
})

test('MangaDex upload: validación previa de mangaId, groups, translatedLanguage, externalUrl y publishAt sin red', async (t) => {
  let called = false
  t.mock.method(global, 'fetch', async () => { called = true; return jsonRes({}) })

  assert.equal(extractMangaId(`https://mangadex.org/title/${MANGA_UUID}/titulo`), MANGA_UUID)
  assert.equal(extractMangaId('no-es-uuid'), null)
  assert.equal(validateUploadTarget({ mangaId: 'bad', groups: ['bad'], translatedLanguage: '' }).errors.length, 3)
  assert.equal(validateChapterInput({ chapter: '1', translatedLanguage: 'es', accepted: true, externalUrl: 'ftp://x' }).isValid, false)
  assert.equal(validateChapterInput({ chapter: '1', translatedLanguage: 'es', accepted: true, publishAt: 'fecha-mala' }).isValid, false)

  await assert.rejects(
    mangadex.uploadChapter(
      {},
      {
        workId: 'not-a-uuid',
        chapter: { chapter: '1', translatedLanguage: '', groups: ['bad-group'], accepted: true },
        files: makePages(t, 1),
      },
    ),
    { code: 'mangadex.invalid', status: 400 },
  )
  assert.equal(called, false)
})

test('MangaDex IPC y preload: canal mangadex:uploadChapter registrado sin evento y createWork bloqueado', async (t) => {
  const { ipcMain } = require('electron')
  const registered = new Map()
  const origHandle = ipcMain?.handle
  if (!ipcMain) {
    // Cuando corre en Node puro, electron está mockeado/undefined: verificamos la estructura del preload e IPC por carga controlada
    const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload', 'preload.js'), 'utf8')
    assert.match(preloadSrc, /mangadexUploadChapter:\s*\(payload\)\s*=>\s*invoke\('mangadex:uploadChapter',\s*payload\)/)
    assert.match(preloadSrc, /mangadex:\s*\(payload\)\s*=>\s*invoke\('mangadex:uploadChapter',\s*payload\)/)

    const transfersSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc', 'transfers.js'), 'utf8')
    assert.match(transfersSrc, /handle\('mangadex:uploadChapter',\s*async\s*\(payload\s*=\s*\{\}\)\s*=>/)

    const platformsIpcSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc', 'platforms.js'), 'utf8')
    assert.match(platformsIpcSrc, /if\s*\(platform\s*===\s*'mangadex'\)\s*\{[\s\S]*no permite crear obras/)
    return
  }
  t.mock.method(ipcMain, 'handle', (ch, fn) => { registered.set(ch, fn) })
  require('../src/main/ipc/transfers').register()
  require('../src/main/ipc/platforms').register()
  assert.ok(registered.has('mangadex:uploadChapter'))
  const createRes = await registered.get('platform:createWork')({}, 'mangadex', { title: 'X' }, {})
  assert.equal(createRes.ok, false)
  assert.match(createRes.error.message, /no permite crear obras/i)
  if (origHandle) ipcMain.handle = origHandle
})

test('MangaDex + créditos + platforms.upload: inserta hojas de inicio y finales antes de subir en orden', async (t) => {
  fakeStore(t)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-cred-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  store.init(dir)
  const credits = require('../src/main/credits')
  credits.init(dir)
  const platforms = require('../src/main/platforms')

  const pngData = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  const page1 = path.join(dir, 'page1.png')
  fs.writeFileSync(page1, pngData)
  const startSheet = credits.saveGenerated({
    bytes: pngData,
    format: 'png',
    name: 'Inicio MD',
    slot: 'start',
    position: 'first',
    scope: 'scan',
    scopeKey: 'scan:mangadex:mangadex',
  }).sheet
  const endSheet = credits.saveGenerated({
    bytes: pngData,
    format: 'png',
    name: 'Final MD',
    slot: 'end',
    scope: 'scan',
    scopeKey: 'scan:mangadex:mangadex',
  }).sheet

  let uploadedNames = []
  let commitBody = null
  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}` && method === 'POST') {
      uploadedNames = namesFromMultipart(opts.body)
      return jsonRes({ data: uploadedNames.map((n) => ({ id: `id-${n}`, attributes: { originalFileName: n } })) })
    }
    if (u.pathname === `/upload/${SESSION_ID}/commit` && method === 'POST') {
      commitBody = JSON.parse(opts.body)
      return jsonRes({ data: { id: 'CAP-CRED' } })
    }
    return jsonRes({ result: 'ok' })
  })

  // Reemplazar temporalmente el secreto de acceso tras store.init(dir)
  store.setSecret('mangadexAccessToken', jwt(900))
  const res = await platforms.upload(
    {
      targets: [{ platform: 'mangadex', workId: MANGA_UUID }],
      files: [{ path: page1 }],
      credits: true,
      creditSheets: [startSheet, endSheet],
      chapter: {
        number: '10',
        mangadex: {
          oneshot: false,
          volume: '1',
          chapter: '10',
          title: 'Con créditos',
          translatedLanguage: 'es-la',
          groups: [GROUP_UUID],
          accepted: true,
        },
      },
    },
    { key: () => 'unused' },
  )

  assert.equal(res.id, 'CAP-CRED')
  assert.deepEqual(uploadedNames, ['001.png', '002.png', '003.png'])
  assert.deepEqual(commitBody.pageOrder, ['id-001.png', 'id-002.png', 'id-003.png'])
})

test('MangaDex CSP y renderer: sin style inline y dispara notificación nativa al subir', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8')
  const mdBlockStart = html.indexOf('data-cap="mangadex"')
  const mdBlockEnd = html.indexOf('<!-- Numeración (varios capítulos) -->')
  assert.ok(mdBlockStart > 0 && mdBlockEnd > mdBlockStart)
  const mdMarkup = html.slice(mdBlockStart, mdBlockEnd)
  assert.doesNotMatch(mdMarkup, /\sstyle\s*=/i, 'El marcado de MangaDex no debe tener estilos inline (CSP style-src \'self\')')
  assert.ok(mdMarkup.includes('id="mdCreditsToggle"'))
  assert.ok(mdMarkup.includes('id="mdExternalUrl"'))
  assert.ok(mdMarkup.includes('id="mdPublishAt"'))

  // Verificar mdUpload en vm: usa window.capi.upload.mangadex y llama notifyUpload al completar
  const nodes = new Map()
  const mkNode = (id = '') => ({
    id,
    value: '',
    checked: false,
    hidden: false,
    disabled: false,
    textContent: '',
    className: '',
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {},
    replaceChildren() {},
    append() {},
    setAttribute() {},
  })
  const getNode = (sel) => {
    if (!nodes.has(sel)) nodes.set(sel, mkNode(sel))
    return nodes.get(sel)
  }
  getNode('#mdLanguage').value = 'es-la'
  getNode('#mdChapter').value = '5'
  getNode('#mdAccept').checked = true
  getNode('#mdDiscord').checked = true

  let uploadCall = null
  let notifyCall = null
  const ctx = vm.createContext({
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Set,
    Map,
    Promise,
    localStorage: { getItem: () => null, setItem() {} },
    $: (s) => getNode(s),
    $$: () => [],
    el: (tag, attrs = {}) => ({ ...mkNode(tag), textContent: attrs.text || '' }),
    on() {},
    toast() {},
    openAccountModal() {},
    handleApiError() {},
    setUploadingUI() {},
    renderThumbs() {},
    setProgress() {},
    setFileStatus() {},
    announceDiscord() {},
    loadChapters() {},
    validate() {},
    creditsPayload: () => true,
    creditsUiState: () => ({ on: true, disabled: false, sheets: 1, start: 0, end: 1 }),
    resolveCreditsForChapter: async () => [{ path: 'C:/credits/end.png', slot: 'end', position: 'last', afterPage: 1 }],
    plat: () => ({ label: 'MangaDex', full: 'MangaDex' }),
    state: {
      platform: 'mangadex',
      hasKey: true,
      uploading: false,
      attempted: false,
      selectedWork: { id: MANGA_UUID, title: 'Mi Obra MD' },
      files: [{ path: 'C:/pages/01.png', size: 1024, status: null }],
    },
    window: {
      capi: {
        upload: {
          onProgress: () => () => {},
          mangadex: async (payload) => {
            uploadCall = payload
            return { ok: true, data: { id: 'CAP-9', number: 5, url: 'https://mangadex.org/chapter/CAP-9' } }
          },
        },
        system: {
          notifyUpload: (payload) => { notifyCall = payload },
        },
      },
    },
  })

  const mdCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'mangadex.js'), 'utf8')
  vm.runInContext(mdCode, ctx, { filename: 'mangadex.js' })
  vm.runInContext(`md.groups = [{ id: '${GROUP_UUID}', name: 'Mi Grupo' }]; md.noGroup = false;`, ctx)

  await ctx.mdUpload()
  assert.equal(uploadCall.platform, 'mangadex')
  assert.equal(uploadCall.mangaId, MANGA_UUID)
  assert.equal(uploadCall.credits, true)
  assert.equal(uploadCall.creditSheets.length, 1)
  assert.deepEqual(Array.from(uploadCall.chapter.mangadex.groups), [GROUP_UUID])
  assert.deepEqual({ ...notifyCall }, {
    platformLabel: 'MangaDex',
    workTitle: 'Mi Obra MD',
    chapterLabel: 'Capítulo 5',
    scheduled: false,
    batch: false,
  })
})

test('MangaDex UI pausada: menú SUBIR A bloqueado, redirige selección previa y no abre login ni upload', async () => {
  const nodes = new Map()
  const toasts = []
  const mkNode = (tag = 'div', id = '') => {
    const node = {
      tag,
      id,
      value: '',
      checked: false,
      hidden: false,
      disabled: false,
      type: 'text',
      placeholder: '',
      title: '',
      textContent: '',
      _innerHTML: '',
      get innerHTML() { return this._innerHTML },
      set innerHTML(v) { this._innerHTML = v; if (v === '') this.children = [] },
      className: '',
      dataset: {},
      attrs: {},
      children: [],
      listeners: {},
      parentNode: null,
      classList: {
        _set: new Set(),
        add(...cls) { cls.forEach((c) => this._set.add(c)) },
        remove(...cls) { cls.forEach((c) => this._set.delete(c)) },
        toggle(c, on) {
          if (on === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c) }
          else if (on) this._set.add(c); else this._set.delete(c)
        },
        contains(c) { return this._set.has(c) },
      },
      append(...items) {
        for (const item of items.flat()) {
          if (item == null) continue
          if (typeof item === 'object') item.parentNode = node
          node.children.push(item)
        }
      },
      replaceChildren(...items) {
        node.children = []
        node.append(...items)
      },
      insertBefore(newNode, refNode) {
        newNode.parentNode = node
        const idx = node.children.indexOf(refNode)
        if (idx >= 0) node.children.splice(idx, 0, newNode)
        else node.children.push(newNode)
      },
      remove() {
        if (!node.parentNode) return
        node.parentNode.children = node.parentNode.children.filter((c) => c !== node)
      },
      querySelector(sel) {
        if (sel === '.scan-mode-badge') return node.children.find((c) => c?.className === 'scan-mode-badge') || null
        if (sel === '.label') return mkNode('span')
        return null
      },
      closest() { return mkNode('label') },
      setAttribute(k, v) { node.attrs[k] = v },
      addEventListener(ev, fn) { (node.listeners[ev] ||= []).push(fn) },
      focus() {},
      contains() { return false },
      dispatchEvent() {},
    }
    return node
  }
  const getNode = (sel) => {
    if (!nodes.has(sel)) nodes.set(sel, mkNode('div', sel))
    return nodes.get(sel)
  }

  let setActiveCalls = 0
  const ctx = vm.createContext({
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Set,
    Map,
    Promise,
    setTimeout: (fn) => { fn(); return 0 },
    clearTimeout() {},
    Event: class Event { constructor(t) { this.type = t } },
    document: {
      body: { dataset: {}, classList: mkNode('body').classList },
      createElement: (t) => mkNode(t),
      addEventListener() {},
      querySelector: (s) => getNode(s),
      querySelectorAll: () => [],
    },
    $: (s) => getNode(s),
    $$: () => [],
    el: (tag, attrs = {}, ...children) => {
      const n = mkNode(tag)
      for (const [k, v] of Object.entries(attrs || {})) {
        if (k === 'text') n.textContent = v
        else if (k === 'class') n.className = v
        else if (k === 'dataset') Object.assign(n.dataset, v)
        else if (k === 'html') n.innerHTML = v
        else if (k === 'onclick') n.onclick = v
        else if (k === 'disabled') n.disabled = Boolean(v)
        else n.attrs[k] = v
      }
      n.append(...children)
      return n
    },
    ICON_CHECK_SM: 'ok',
    isImportWindow: false,
    formatDate: (d) => String(d),
    toast: (type, title, msg) => toasts.push({ type, title, msg }),
    emit() {},
    on() {},
    openKeyModal() {},
    onScanChanged() {},
    renderScanMenu() {},
    state: {
      platform: 'mangadex',
      sessions: { mangadex: { loggedIn: true, user: { id: 'u1', username: 'lunar_md' } } },
      profiles: [],
      activeScanId: null,
      hasKey: true,
      works: [],
      worksLoading: false,
      selectedWork: null,
      uploading: false,
      view: 'upload',
      mode: 'batch',
    },
    window: {
      capi: {
        platform: {
          state: async () => ({
            ok: true,
            data: {
              active: 'mangadex',
              sessions: { mangadex: { loggedIn: true, user: { id: 'u1', username: 'lunar_md' } } },
              info: { mangadex: { maxChapterBytes: 300 * 1024 * 1024 } },
            },
          }),
          setActive: async () => { setActiveCalls++; return { ok: true, data: {} } },
          onChanged() {},
          onSessions() {},
          searchCatalog: async () => ({ ok: true, data: [] }),
        },
      },
    },
  })

  const platformsCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'platforms.js'), 'utf8')
  const alsoCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'also.js'), 'utf8')
  vm.runInContext(platformsCode, ctx, { filename: 'platforms.js' })
  vm.runInContext(alsoCode, ctx, { filename: 'also.js' })

  assert.equal(vm.runInContext("isPaused('mangadex')", ctx), true)
  assert.equal(vm.runInContext("usable('mangadex')", ctx), 'capibara')
  assert.ok(!vm.runInContext('otherPlatforms()', ctx).includes('mangadex'))

  // Si platform:state traía active: 'mangadex', cae automáticamente a 'capibara'
  await ctx.initPlatforms()
  assert.equal(ctx.state.platform, 'capibara')

  // En el menú SUBIR A, MangaDex aparece pausado y deshabilitado al final
  ctx.renderPlatformMenu()
  const items = getNode('#platformList').children.map((li) => li.children[0])
  const mdItem = items.find((b) => b?.dataset?.platform === 'mangadex')
  assert.ok(mdItem, 'MangaDex debe aparecer en el menú SUBIR A')
  assert.equal(mdItem.disabled, true)
  assert.equal(mdItem.attrs['aria-disabled'], 'true')
  assert.match(mdItem.className, /\bpaused\b/)
  assert.equal(mdItem.children[1].children[1].textContent, 'No disponible por el momento')

  // Intentar cambiar a MangaDex o abrir modal de cuenta no llama IPC ni abre modal
  await ctx.switchPlatform('mangadex')
  assert.equal(setActiveCalls, 0)
  ctx.openAccountModal('mangadex')
  assert.ok(toasts.some((t) => /No disponible por el momento/i.test(t.title)))

  // Verificar que el IPC platform:setActive también rechaza mangadex
  const platformsIpcSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc', 'platforms.js'), 'utf8')
  assert.match(platformsIpcSrc, /const PAUSED = new Set\(\['mangadex'\]\)/)
  assert.match(platformsIpcSrc, /if \(PAUSED\.has\(platform\)\) throw new Error\('MangaDex no está disponible por el momento\.'\)/)
})

test('MangaDex modo lotes bloqueado en UI: setMode, batchValidate y batchStart rechazan MangaDex pausado', async () => {
  const nodes = new Map()
  const storage = new Map()
  const toasts = []
  let uploadCalls = 0
  const mkNode = (tag = 'div', id = '') => ({
    tag,
    id,
    value: '',
    checked: false,
    hidden: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    className: '',
    dataset: {},
    style: { width: '' },
    children: [],
    listeners: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false } },
    append(...items) { this.children.push(...items.flat().filter((x) => x != null)) },
    replaceChildren(...items) { this.children = items.flat().filter((x) => x != null) },
    setAttribute() {},
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn) },
    scrollIntoView() {},
    focus() {},
  })
  const getNode = (sel) => {
    if (!nodes.has(sel)) nodes.set(sel, mkNode('div', sel))
    return nodes.get(sel)
  }

  const work = { id: MANGA_UUID, title: 'Obra Batch MD' }
  const ctx = vm.createContext({
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Set,
    Map,
    Promise,
    Intl,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: {
      body: mkNode('body'),
      documentElement: { dataset: {} },
      addEventListener() {},
      querySelector: (s) => getNode(s),
      querySelectorAll: () => [],
      createElement: (t) => mkNode(t),
    },
    $: (s) => getNode(s),
    $$: () => [],
    el: (tag, attrs = {}, ...children) => {
      const n = mkNode(tag)
      for (const [k, v] of Object.entries(attrs || {})) {
        if (k === 'text') n.textContent = v
        else if (k === 'class') n.className = v
        else if (k === 'dataset') Object.assign(n.dataset, v)
        else if (k === 'onclick') n.onclick = v
        else n[k] = v
      }
      n.append(...children)
      return n
    },
    ICONS: { x: '', plus: '', check: '', warn: '', info: '', error: '', star: '', starOn: '', boxOff: '', boxOn: '' },
    TYPE_LABEL: { manga: 'Manga' },
    MAX_BYTES: 40 * 1024 * 1024,
    MAX_PAGES: 500,
    EXTRA_BASE: 100000,
    JOINT_VIEWER_TEXT: '',
    MAX_RATE_PAUSES: 3,
    PLATFORM_PAUSED: { mangadex: 'No disponible por el momento' },
    isPaused: (id) => id === 'mangadex',
    naturalCompare: (a, b) => String(a).localeCompare(String(b)),
    formatBytes: (n) => `${n} B`,
    formatNumber: (n) => String(n),
    formatDate: (d) => String(d),
    relativeFromNow: () => 'ahora',
    plural: (n, a, b) => `${n} ${n === 1 ? a : b}`,
    every: (n, u) => `cada ${n} ${u}`,
    setHint() {},
    toast: (type, title, msg) => toasts.push({ type, title, msg }),
    ask: async () => 'go',
    handleApiError() {},
    isCapibara: () => false,
    isImportWindow: false,
    accountKey: () => 'mangadex',
    plat: () => ({ label: 'MangaDex', full: 'MangaDex', caps: ['volume'] }),
    hasCap: (c) => ['volume'].includes(c),
    activeProfile: () => null,
    canWrite: () => true,
    canUploadTo: () => true,
    isJointWork: () => false,
    countSingles: () => 0,
    featuredLabel: () => '',
    announcePageFor: () => undefined,
    reportArchiveProblems() {},
    reportPsd() {},
    openPagesModal() {},
    openLightbox() {},
    singleToggle: () => null,
    featuredToggle: () => null,
    setUploadingUI() {},
    setProgress() {},
    validate: () => ctx.batchValidate(),
    on() {},
    emit() {},
    state: {
      platform: 'mangadex',
      hasKey: true,
      scanGen: 1,
      me: null,
      chaptersByWork: new Map([[MANGA_UUID, []]]),
      works: [work],
      worksLoading: false,
      selectedWork: work,
      chapters: [],
      chaptersLoading: false,
      langFilter: '',
      uploading: false,
      attempted: false,
      mode: 'single',
    },
    window: {
      capi: {
        upload: {
          onProgress: () => () => {},
          keepOnly() {},
          mangadex: async () => { uploadCalls++; return { ok: true, data: {} } },
          start: async () => { uploadCalls++; return { ok: true, data: {} } },
        },
        system: { notifyUpload() {} },
      },
    },
  })

  for (const rel of ['names.js', 'works.js', 'batch.js', 'mangadex.js', 'batch-upload.js', 'newwork-alt.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', rel), 'utf8'), ctx, { filename: rel })
  }

  ctx.setMode('batch')
  assert.equal(ctx.state.mode, 'single', 'En MangaDex pausado no debe activarse el modo batch')

  const badCheck = ctx.batchValidate()
  assert.equal(badCheck.ok, false)
  assert.match(badCheck.errors.platform, /no está disponible/i)

  await ctx.batchStart()
  await ctx.openAltWork({ title: 'No permitido' })
  assert.equal(uploadCalls, 0)
  assert.ok(toasts.some((t) => /No disponible por el momento/i.test(t.title)))
  assert.ok(toasts.some((t) => /no permite crear obras/i.test(t.title)))
})

test('MangaDex coherencia: externalUrl sin páginas, bloqueo de createWork y auditoría CSP estricta', async (t) => {
  fakeStore(t)
  const platforms = require('../src/main/platforms')
  await assert.rejects(
    platforms.createWork('mangadex', { title: 'No permitido' }, {}),
    /no permite crear obras/i,
  )

  let commitBody = null
  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    if (u.pathname === '/upload' && method === 'GET') return jsonRes({ errors: [] }, 404)
    if (u.pathname === '/upload/begin' && method === 'POST') return jsonRes({ data: { id: SESSION_ID } })
    if (u.pathname === `/upload/${SESSION_ID}/commit` && method === 'POST') {
      commitBody = JSON.parse(opts.body)
      return jsonRes({ data: { id: 'CAP-EXT' } })
    }
    return jsonRes({ result: 'ok' })
  })

  const res = await platforms.upload(
    {
      targets: [{ platform: 'mangadex', workId: MANGA_UUID }],
      files: [],
      credits: true,
      chapter: {
        number: '8',
        mangadex: {
          chapter: '8',
          translatedLanguage: 'es',
          groups: [GROUP_UUID],
          externalUrl: 'https://example.com/leer/8',
          publishAt: '2027-02-01T12:00:00.000Z',
          accepted: true,
        },
      },
    },
    { key: () => 'unused' },
  )
  assert.equal(res.id, 'CAP-EXT')
  assert.deepEqual(commitBody.pageOrder, [])
  assert.equal(commitBody.chapterDraft.externalUrl, 'https://example.com/leer/8')
  assert.equal(commitBody.chapterDraft.publishAt, '2027-02-01T12:00:00')

  // Auditoría CSP estricta en archivos tocados para MangaDex
  for (const rel of ['src/renderer/js/mangadex.js', 'src/renderer/js/platforms.js', 'src/renderer/js/credits.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
    assert.doesNotMatch(src, /\.style\./, `${rel} no debe usar .style.`)
    assert.doesNotMatch(src, /<style[\s>]/i, `${rel} no debe inyectar <style>`)
  }
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'css', 'platforms.css'), 'utf8')
  assert.match(css, /\.platform-item\.paused\s*\{[^}]*cursor:\s*not-allowed/, 'platforms.css debe restaurar estilos de pausa para MangaDex')
})
