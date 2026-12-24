const { test } = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const vm = require('node:vm')

const manhwaweb = require('../src/main/platforms/manhwaweb')

async function makePages(n, size = 1024) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-mw-'))
  const files = []
  for (let i = 0; i < n; i++) {
    const p = path.join(dir, `${String(i + 1).padStart(2, '0')}.webp`)
    await fs.writeFile(p, Buffer.alloc(size, i + 1))
    files.push({ path: p, name: path.basename(p), type: 'image/webp', size, converted: false })
  }
  return files
}

async function withMockFetch(handler, fn) {
  const orig = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, opts = {}) => {
    let bodyBuf = null
    if (opts.body != null) {
      if (typeof opts.body === 'string') bodyBuf = Buffer.from(opts.body)
      else if (typeof opts.body.getReader === 'function') {
        const chunks = []
        const reader = opts.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(Buffer.from(value))
        }
        bodyBuf = Buffer.concat(chunks)
      }
    }
    const call = { url: String(url), method: opts.method || 'GET', headers: opts.headers || {}, body: bodyBuf }
    calls.push(call)
    const out = await handler(call)
    const status = out.status || 200
    const text = out.body === undefined ? '' : JSON.stringify(out.body)
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: () => null, getSetCookie: () => [] },
      text: async () => text,
    }
  }
  try {
    return await fn(calls)
  } finally {
    globalThis.fetch = orig
  }
}

test('ManhwaWeb: normUser extrae nick y grupos2', () => {
  const user = manhwaweb.normUser({
    nick: 'Lunarik',
    level: 'user',
    foto_: 'https://manhwaweb.com/assets/waifus/00000.jpg',
    public: '1791088450329a5',
    grupos2: [{ _id: 17910886113661, tipo: 'uploader', name: 'Tengo hambre idk', banner: '...' }],
  })
  assert.equal(user.name, 'Lunarik')
  assert.equal(user.username, 'Lunarik')
  assert.equal(user.activeGroup, '17910886113661')
  assert.deepEqual(user.groups.map((g) => ({ id: g.id, name: g.name })), [
    { id: '17910886113661', name: 'Tengo hambre idk' },
  ])
})

test('ManhwaWeb: listWorks y listChapters normalizan obras y capítulos', async () => {
  const session = { token: 'jwt.test.token' }
  await withMockFetch((call) => {
    if (call.url.includes('/manhwa/buscar_upload')) {
      return {
        body: [{
          _id: 'animal-human_1765914233187',
          name_esp: 'Animal Human',
          _imagen: 'https://img2mw.xyz/cover.jpg',
          _numero_cap: 15,
        }],
      }
    }
    if (call.url.includes('/comment/see/animal-human_1765914233187')) {
      return {
        body: {
          _id: 'animal-human_1765914233187',
          chapters: [{ chapter: 15, versions: [{ link: 'https://manhwaweb.com/leer/x', joint: [] }] }],
        },
      }
    }
    return { status: 404, body: {} }
  }, async (calls) => {
    const works = await manhwaweb.listWorks(session, {})
    assert.equal(works.length, 1)
    assert.equal(works[0].id, 'animal-human_1765914233187')
    assert.equal(works[0].title, 'Animal Human')
    assert.equal(works[0].cover, 'https://img2mw.xyz/cover.jpg')
    assert.equal(works[0].coverUrl, 'https://img2mw.xyz/cover.jpg')

    const chs = await manhwaweb.listChapters(session, 'animal-human_1765914233187')
    assert.equal(chs.length, 1)
    assert.equal(chs[0].number, 15)
    assert.equal(calls[0].headers.Authorization, 'Bearer jwt.test.token')
  })
})

test('ManhwaWeb: uploadChapter ejecuta start, batch de 4 en 4 y finish', async () => {
  const session = { token: 'jwt.test.token' }
  const user = { activeGroup: '17910886113661', groups: [{ id: '17910886113661', slug: '17910886113661', name: 'Grupo' }] }
  const files = await makePages(6)

  await withMockFetch((call) => {
    if (call.url.endsWith('/chapters/upload_vps_new/start')) {
      const payload = JSON.parse(call.body.toString('utf8'))
      assert.equal(payload._id, 'animal-human_1765914233187')
      assert.equal(payload.chapter, 8)
      assert.equal(payload.grupo, '17910886113661')
      assert.equal(payload.joint, 'no')
      assert.equal(payload.totalImages, 6)
      assert.equal(payload.totalPreviews, 0)
      return { body: { uploadId: '1796548512587-w6cvsqrsoge' } }
    }
    if (call.url.endsWith('/chapters/upload_vps_new/batch')) {
      return { body: { ok: true } }
    }
    if (call.url.endsWith('/chapters/upload_vps_new')) {
      const payload = JSON.parse(call.body.toString('utf8'))
      assert.equal(payload.uploadId, '1796548512587-w6cvsqrsoge')
      return { body: { ok: true, _id: 'cap-8' } }
    }
    return { status: 404, body: {} }
  }, async (calls) => {
    const res = await manhwaweb.uploadChapter(session, {
      user,
      workId: 'animal-human_1765914233187',
      chapter: { number: 8, title: '' },
      files,
    })
    assert.equal(res.id, 'cap-8')
    assert.equal(res.number, 8)
    assert.equal(res.pages, 6)
    const batches = calls.filter((c) => c.url.endsWith('/chapters/upload_vps_new/batch'))
    assert.equal(batches.length, 2)
    assert.match(batches[0].body.toString('latin1'), /name="startIndex"\r\n\r\n0\r\n/)
    assert.match(batches[1].body.toString('latin1'), /name="startIndex"\r\n\r\n4\r\n/)
  })
})

test('ManhwaWeb: createWork envía data JSON + cover a /manhwa/createpublic2 y listGenres devuelve IDs', async () => {
  const session = { token: 'jwt.test.token' }
  const [cover] = await makePages(1, 512)
  const genres = manhwaweb.listGenres()
  assert.ok(genres.some((g) => g.id === 2 && g.name === 'Romance'))

  await withMockFetch((call) => {
    assert.ok(call.url.endsWith('/manhwa/createpublic2'))
    const raw = call.body.toString('utf8')
    assert.match(raw, /name="data"/)
    assert.match(raw, /"name_esp":"Gimai 5-nin Iru"/)
    assert.match(raw, /"_categoris":\[2,6,18,42\]/)
    assert.match(raw, /name="cover"/)
    return { body: { _id: 'gimai-5-nin-iru_123' } }
  }, async () => {
    const res = await manhwaweb.createWork(session, {}, {
      title: 'Gimai 5-nin Iru',
      associatedNames: 'Tengo 5 hermanastras',
      type: 'manga',
      demography: 'shonen',
      status: 'publicandose',
      description: 'Sinopsis...',
      genres: [2, 6, 18, 42],
      adult: false,
    }, { cover })
    assert.equal(res.id, 'gimai-5-nin-iru_123')
  })
})

test('ManhwaWeb: normWork no descarta obras con campos faltantes, espacios o sin portada', () => {
  const w1 = manhwaweb.normWork({
    _id: 'mada-kimi-wo-miageteru_1765914233187',
    name_esp: '   ',
    the_real_name: 'Mada Kimi wo Miageteru',
    others_name: ['Still Looking Up at You', 'MKM'],
    _imagen: '//img2mw.xyz/mada.jpg',
    _numero_cap: '12',
  })
  assert.equal(w1.id, 'mada-kimi-wo-miageteru_1765914233187')
  assert.equal(w1.title, 'Mada Kimi wo Miageteru')
  assert.equal(w1.coverUrl, 'https://img2mw.xyz/mada.jpg')
  assert.deepEqual(w1.altTitles, ['Still Looking Up at You', 'MKM'])
  assert.equal(w1.alternativeTitle, 'Still Looking Up at You · MKM')
  assert.equal(w1.lastChapter, 12)
  assert.equal(w1.url, 'https://manhwaweb.com/manhwa/mada-kimi-wo-miageteru_1765914233187')

  const w2 = manhwaweb.normWork({
    _id: 'solo-otros-nombres_1700000000000',
    others_name: 'Alias Principal, Alias Secundario',
    cover: '/relative/no-host.jpg',
  })
  assert.equal(w2.title, 'Alias Principal')
  assert.equal(w2.coverUrl, null)
  assert.deepEqual(w2.altTitles, ['Alias Secundario'])

  const w3 = manhwaweb.normWork({
    _id: 'obra-solo-id_1765914233187',
  })
  assert.equal(w3.id, 'obra-solo-id_1765914233187')
  assert.equal(w3.title, 'Obra solo id')
  assert.equal(w3.coverUrl, null)

  assert.equal(
    manhwaweb.extractWorksArray({ data: { manhwas: [{ _id: 'nested-1', name_esp: 'Anidada' }] } }).length,
    1,
  )
})

test('ManhwaWeb: searchCatalog combina buscar_upload + library y resuelve slug, _id y URLs', async () => {
  const store = require('../src/main/store')
  const origGetSecret = store.getSecret
  store.getSecret = (k) => (k === 'manhwawebSession' ? JSON.stringify({ token: 'jwt.test.token' }) : null)

  try {
    // 1) Combina resultados de buscar_upload y library fusionando metadatos faltantes
    await withMockFetch((call) => {
      if (call.url.includes('/manhwa/buscar_upload?buscar=mada')) {
        return {
          body: [{
            _id: 'mada-kimi-wo-miageteru_1765914233187',
            name_esp: '   ',
            the_real_name: 'Mada Kimi wo Miageteru',
          }],
        }
      }
      if (call.url.includes('/manhwa/library?buscar=mada')) {
        return {
          body: {
            data: {
              manhwas: [
                {
                  _id: 'mada-kimi-wo-miageteru_1765914233187',
                  name_esp: 'Mada Kimi wo Miageteru',
                  _imagen: 'https://img2mw.xyz/mada.webp',
                  _numero_cap: 7,
                },
                {
                  _id: 'otra-mada_999',
                  name_esp: 'Otra Mada',
                },
              ],
            },
          },
        }
      }
      return { status: 404, body: {} }
    }, async () => {
      const results = await manhwaweb.searchCatalog('mada')
      assert.equal(results.length, 2)
      assert.equal(results[0].id, 'mada-kimi-wo-miageteru_1765914233187')
      assert.equal(results[0].title, 'Mada Kimi wo Miageteru')
      assert.equal(results[0].coverUrl, 'https://img2mw.xyz/mada.webp')
      assert.equal(results[0].lastChapter, 7)
      assert.equal(results[1].id, 'otra-mada_999')
    })

    // 2) URL /leer/<id>-<cap> resuelve el _id mediante /manhwa/see/<id>
    const parsedLeer = manhwaweb.parseWorkQuery('https://manhwaweb.com/leer/mi-serie-oculta_1765914233187-14.5')
    assert.equal(parsedLeer.candidateId, 'mi-serie-oculta_1765914233187')

    await withMockFetch((call) => {
      if (call.url.includes('/manhwa/see/mi-serie-oculta_1765914233187')) {
        return {
          body: {
            _id: 'mi-serie-oculta_1765914233187',
            name_esp: 'Mi Serie Oculta',
            _imagen: 'https://img2mw.xyz/oculta.webp',
            _numero_cap: 14,
          },
        }
      }
      return { body: [] }
    }, async () => {
      const results = await manhwaweb.searchCatalog('https://manhwaweb.com/leer/mi-serie-oculta_1765914233187-14.5')
      assert.equal(results.length, 1)
      assert.equal(results[0].id, 'mi-serie-oculta_1765914233187')
      assert.equal(results[0].title, 'Mi Serie Oculta')
      assert.equal(results[0].coverUrl, 'https://img2mw.xyz/oculta.webp')
    })

    // 3) Si /manhwa/see falla, cae a /comment/see/<id>
    await withMockFetch((call) => {
      if (call.url.includes('/comment/see/solo-comment_1765914233187')) {
        return {
          body: {
            _id: 'solo-comment_1765914233187',
            chapters: [{ chapter: 3 }, { chapter: 9 }],
          },
        }
      }
      if (call.url.includes('/manhwa/see/')) return { status: 404, body: {} }
      return { body: [] }
    }, async () => {
      const results = await manhwaweb.searchCatalog('https://manhwaweb.com/manhwa/solo-comment_1765914233187')
      assert.equal(results.length, 1)
      assert.equal(results[0].id, 'solo-comment_1765914233187')
      assert.equal(results[0].title, 'Solo comment')
      assert.equal(results[0].lastChapter, 9)
    })
  } finally {
    store.getSecret = origGetSecret
  }
})

test('Renderer (Varios capítulos + ManhwaWeb): hereda obra remota, busca en popover y reasigna sin duplicar números', async () => {
  const mkNode = (tag = 'div') => ({
    tag,
    value: '',
    textContent: '',
    innerHTML: '',
    placeholder: '',
    hidden: false,
    disabled: false,
    checked: false,
    title: '',
    className: '',
    dataset: {},
    style: {},
    children: [],
    listeners: {},
    classList: {
      _s: new Set(),
      add(...cs) { cs.forEach((c) => this._s.add(c)) },
      remove(...cs) { cs.forEach((c) => this._s.delete(c)) },
      toggle(c, force) {
        if (force === undefined) { if (this._s.has(c)) { this._s.delete(c); return false } this._s.add(c); return true }
        if (force) this._s.add(c); else this._s.delete(c)
        return Boolean(force)
      },
      contains(c) { return this._s.has(c) },
    },
    append(...xs) { this.children.push(...xs.filter((x) => x != null)) },
    prepend(...xs) { this.children.unshift(...xs.filter((x) => x != null)) },
    setAttribute() {},
    getBoundingClientRect() { return { left: 100, right: 400, top: 100, bottom: 140, width: 300, height: 40 } },
    offsetWidth: 340,
    offsetHeight: 240,
    focus() {},
    scrollIntoView() {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) },
  })

  const nodes = new Map()
  const getNode = (sel) => {
    if (!nodes.has(sel)) nodes.set(sel, mkNode())
    return nodes.get(sel)
  }
  const storage = new Map()
  const hooks = new Map()
  const toasts = []
  const searchCalls = []

  const madaWork = {
    id: 'mada-kimi-wo-miageteru_1765914233187',
    slug: 'mada-kimi-wo-miageteru_1765914233187',
    title: 'Mada Kimi wo Miageteru',
    altTitles: ['Still Looking Up'],
    alternativeTitle: 'Still Looking Up',
    coverUrl: 'https://img2mw.xyz/mada.webp',
    lastChapter: 5,
    chapters: 5,
  }
  const otherWork = {
    id: 'otra-obra_1765914233188',
    slug: 'otra-obra_1765914233188',
    title: 'Otra Obra Remota',
    coverUrl: null,
    lastChapter: 10,
    chapters: 10,
  }

  const ctx = vm.createContext({
    console,
    Math,
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    JSON,
    Promise,
    Error,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener() {},
      capi: {
        platform: {
          searchCatalog: async (p, q) => {
            searchCalls.push([p, q])
            if (q.toLowerCase().includes('otra')) return { ok: true, data: [otherWork] }
            if (q.toLowerCase().includes('mada')) return { ok: true, data: [madaWork] }
            return { ok: true, data: [] }
          },
        },
        system: { openExternal() {} },
        upload: { onProgress: () => () => {} },
      },
    },
    document: {
      addEventListener() {},
      body: mkNode('body'),
      documentElement: { dataset: {} },
      querySelector: (s) => getNode(s),
      querySelectorAll: () => [],
      createElement: (tag) => mkNode(tag),
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    Intl,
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
      n.append(...children.flat())
      return n
    },
    ICONS: { x: '', plus: '', check: '', warn: '', info: '', error: '', star: '', starOn: '', boxOff: '', boxOn: '' },
    TYPE_LABEL: { manga: 'Manga', manhwa: 'Manhwa' },
    MAX_BYTES: 40 * 1024 * 1024,
    MAX_PAGES: 500,
    EXTRA_BASE: 100000,
    JOINT_VIEWER_TEXT: '',
    naturalCompare: (a, b) => String(a).localeCompare(String(b)),
    formatBytes: (n) => `${n} B`,
    formatNumber: (n) => String(n),
    formatDate: (d) => String(d),
    relativeFromNow: () => 'ahora',
    plural: (n, a, b) => `${n} ${n === 1 ? a : b}`,
    every: (n, u) => `cada ${n} ${u}`,
    setHint() {},
    toast: (type, title, msg) => toasts.push({ type, title, msg }),
    ask: async () => 'keep',
    handleApiError() {},
    isCapibara: () => false,
    isImportWindow: false,
    accountKey: () => 'manhwaweb',
    plat: () => ({ label: 'ManhwaWeb', full: 'ManhwaWeb', caps: ['volume', 'publish'] }),
    hasCap: (c) => ['volume', 'publish'].includes(c),
    activeProfile: () => null,
    canWrite: () => true,
    canUploadTo: () => true,
    isJointWork: () => false,
    countSingles: () => 0,
    featuredLabel: () => '',
    reportArchiveProblems() {},
    reportPsd() {},
    openPagesModal() {},
    openLightbox() {},
    singleToggle: () => null,
    featuredToggle: () => null,
    validate: () => {},
    loadUploaded() {},
    renderUploaded() {},
    saveUploaded() {},
    pushUploaded() {},
    uploadedEntry: () => ({}),
    on: (ev, fn) => { if (!hooks.has(ev)) hooks.set(ev, []); hooks.get(ev).push(fn) },
    emit: (ev, ...args) => { for (const fn of hooks.get(ev) || []) fn(...args) },
    platformApi: {
      works: async () => ({ ok: true, data: [{ id: 'inicial_1', slug: 'inicial_1', title: 'Obra Inicial' }] }),
      chapters: async (_workId) => ({ ok: true, data: [] }),
    },
    fileSeq: 0,
    state: {
      platform: 'manhwaweb',
      hasKey: true,
      scanGen: 1,
      me: null,
      chaptersByWork: new Map(),
      works: [{ id: 'inicial_1', slug: 'inicial_1', title: 'Obra Inicial' }],
      worksLoading: false,
      selectedWork: null,
      chapters: [],
      chaptersLoading: false,
      langFilter: '',
      uploading: false,
      attempted: false,
      mode: 'batch',
    },
  })

  for (const rel of ['names.js', 'works.js', 'picker.js', 'batch.js', 'uploaded.js']) {
    const code = fsSync.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', rel), 'utf8')
    vm.runInContext(code, ctx, { filename: rel })
  }

  ctx.initWorkPicker()
  ctx.on('workSelected', ctx.batchOnWorkSelected)
  const getBatch = () => vm.runInContext('batch', ctx)
  const getWorkById = (id) => vm.runInContext(`workById(${JSON.stringify(id)})`, ctx)

  // 1) Selecciona obra remota (no estaba en state.works) → queda registrada y heredada en addChapters
  ctx.selectWork(madaWork)
  assert.equal(getWorkById(madaWork.id)?.title, 'Mada Kimi wo Miageteru')

  await ctx.addChapters({
    chapters: [
      { name: 'Carpeta sin numero A', dir: 'C:/tmp/a', parent: 'Lote', ancestors: ['Lote'], files: [{ path: '1.jpg', name: '1.jpg', size: 100, url: '' }] },
      { name: 'Carpeta sin numero B', dir: 'C:/tmp/b', parent: 'Lote', ancestors: ['Lote'], files: [{ path: '2.jpg', name: '2.jpg', size: 100, url: '' }] },
    ],
    skipped: [],
    looseFiles: 0,
    problems: [],
    psd: null,
  })
  assert.equal(getBatch().items.length, 2)
  assert.equal(getBatch().items[0].workId, madaWork.id)
  assert.equal(getBatch().items[1].workId, madaWork.id)
  assert.equal(getBatch().items[0].workGuess, false)
  assert.equal(ctx.groupedItems().length, 1)
  assert.equal(ctx.groupedItems()[0].workId, madaWork.id)
  assert.deepEqual(Array.from(getBatch().items.map((i) => i.number)), [1, 2])

  // 2) Popover #workPicker encuentra "Mada kimi" localmente (desde obra cargada)
  const triggerBtn = mkNode('button')
  ctx.openWorkPicker(triggerBtn, getBatch().items)
  getNode('#workPickerSearch').value = 'Mada kimi'
  assert.equal(ctx.pickerWorks().some((w) => w.id === madaWork.id), true)

  // 3) Popover #workPicker consulta el catálogo real de ManhwaWeb para obras que no están en memoria
  getNode('#workPickerSearch').value = 'otra-obra_1765914233188'
  const seq = 999
  await ctx.runPickerRemoteSearch('otra-obra_1765914233188', seq)
  assert.ok(searchCalls.some(([p, q]) => p === 'manhwaweb' && q === 'otra-obra_1765914233188'))

  // Reinicia seq via openWorkPicker y simula búsqueda real con resultado remoto
  ctx.openWorkPicker(triggerBtn, [getBatch().items[1]])
  getNode('#workPickerSearch').value = 'otra'
  const listeners = getNode('#workPickerSearch').listeners.input || []
  listeners.forEach((fn) => fn())
  await new Promise((r) => setTimeout(r, 340))
  assert.equal(ctx.pickerWorks()[0]?.id, otherWork.id)

  // 4) Reasignar un capítulo individual con choosePickerWork → no pisa state.selectedWork y mantiene grupo separado
  await ctx.choosePickerWork(otherWork)
  assert.equal(ctx.state.selectedWork.id, madaWork.id)
  assert.equal(getBatch().items[0].workId, madaWork.id)
  assert.equal(getBatch().items[1].workId, otherWork.id)
  assert.equal(getWorkById(otherWork.id)?.title, 'Otra Obra Remota')

  // 5) Reasignar el grupo completo (ambos) a another/mada → numera 1 y 2 sin duplicar
  await ctx.assignWork(getBatch().items, otherWork)
  assert.deepEqual(Array.from(getBatch().items.map((i) => i.workId)), [otherWork.id, otherWork.id])
  assert.deepEqual(Array.from(getBatch().items.map((i) => i.number).sort((a, b) => a - b)), [1, 2])
})

test('ManhwaWeb: límite real de 6 MB y compresión preventiva antes de /start y /batch', async () => {
  assert.equal(manhwaweb.MAX_PAGE_BYTES, 6 * 1024 * 1024)
  const [bigPage, okPage] = await makePages(2, 1024)
  const big = { ...bigPage, name: 'credito-pesado.png', size: 7 * 1024 * 1024 }
  const ok = { ...okPage, name: '02.webp', size: 2 * 1024 * 1024 }

  // 1) Comprime automáticamente páginas > 6 MB antes de enviar
  const stepsSeen = []
  const compressed = await manhwaweb.ensurePagesUnderLimit([big, ok], {
    toWebp: async (file, opts) => {
      stepsSeen.push(opts.quality)
      const size = opts.quality <= 0.78 ? 3.5 * 1024 * 1024 : 6.4 * 1024 * 1024
      return { path: bigPage.path, name: 'credito-pesado.webp', type: 'image/webp', size }
    },
  })
  assert.equal(compressed[0].size, 3.5 * 1024 * 1024)
  assert.equal(compressed[0].name, 'credito-pesado.webp')
  assert.equal(compressed[1].size, ok.size)
  assert.ok(stepsSeen.length >= 2)

  // 2) Si aun recomprimiendo supera 6 MB, falla antes de iniciar /start o /batch indicando qué página es
  const session = { token: 'jwt.test.token' }
  const user = { activeGroup: '17910886113661', groups: [{ id: '17910886113661', slug: '17910886113661', name: 'Grupo' }] }
  let networkCalled = false
  await withMockFetch(() => {
    networkCalled = true
    return { status: 500, body: {} }
  }, async () => {
    await assert.rejects(
      manhwaweb.uploadChapter(session, {
        user,
        workId: 'obra-test',
        chapter: { number: 1 },
        files: [big],
        toWebp: async () => ({ path: bigPage.path, name: 'credito-pesado.webp', type: 'image/webp', size: 6.5 * 1024 * 1024 }),
      }),
      (err) => err.code === 'manhwaweb.page_too_large' && err.status === 413 && /página 1/i.test(err.message) && /credito-pesado\.png/.test(err.message),
    )
  })
  assert.equal(networkCalled, false)
})
