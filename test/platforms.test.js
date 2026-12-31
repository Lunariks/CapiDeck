// Mangation contra servidores falsos: multipart por flujo, límites que pausan la
// tanda, capítulos a medias que se retoman y subidas que se cortan pero sí llegaron.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')

const { multipart, createPacer } = require('../src/main/platforms/http')
const mangation = require('../src/main/platforms/mangation')
const lectorxd = require('../src/main/platforms/lectorxd')

/** Servidor que guarda cada petición (método, ruta, cabeceras, cuerpo) y responde con handler. */
async function server(handler) {
  const calls = []
  const sockets = new Set()
  const srv = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const call = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }
      calls.push(call)
      const out = await handler(call, calls)
      if (out === 'drop') { req.socket.destroy(); return }
      res.writeHead(out.status || 200, { connection: 'close', 'content-type': 'application/json', ...(out.headers || {}) })
      res.end(out.body === undefined ? '' : JSON.stringify(out.body))
    })
  })
  srv.keepAliveTimeout = 0
  srv.on('connection', (sock) => {
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${srv.address().port}`,
    calls,
    close: () => new Promise((r) => {
      srv.close(r)
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections()
      for (const sock of sockets) sock.destroy()
      sockets.clear()
    }),
  }
}

/** Partes de un cuerpo multipart (nombre → [valores como texto]). */
function parts(call) {
  const boundary = /boundary=(.+)$/.exec(call.headers['content-type'])[1]
  const out = {}
  for (const chunk of call.body.toString('latin1').split(`--${boundary}`).slice(1, -1)) {
    const [head, ...rest] = chunk.split('\r\n\r\n')
    const name = /name="([^"]+)"/.exec(head)[1]
    ;(out[name] ||= []).push(rest.join('\r\n\r\n').slice(0, -2))
  }
  return out
}

async function pages(n, size = 3000) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-plat-'))
  const files = []
  for (let i = 0; i < n; i++) {
    const p = path.join(dir, `${String(i + 1).padStart(2, '0')}.webp`)
    await fs.writeFile(p, Buffer.alloc(size, i + 1))
    files.push({ path: p, name: path.basename(p), type: 'image/webp', size, converted: false })
  }
  return files
}

test('multipart: Content-Length exacto y los archivos se leen del disco al enviar', async () => {
  const [f] = await pages(1, 70000)
  const form = multipart([{ name: 'a', value: 'ñ"x' }, { name: 'img', path: f.path, size: f.size, filename: f.name, type: f.type }])
  let read = 0
  const chunks = []
  for await (const c of form.stream((n) => { read += n })) chunks.push(Buffer.from(c))
  const body = Buffer.concat(chunks)
  assert.equal(body.length, form.length)
  assert.equal(read, 70000)
  assert.match(body.toString('latin1'), /name="a"\r\n\r\n/)
})

test('pacer: nunca más peticiones en paralelo que el tope', async () => {
  const pacer = createPacer({ concurrency: 2, minGapMs: 0 })
  let active = 0
  let peak = 0
  await Promise.all(Array.from({ length: 8 }, async () => {
    await pacer.acquire()
    active++; peak = Math.max(peak, active)
    await new Promise((r) => setTimeout(r, 15))
    active--
    pacer.release()
  }))
  assert.equal(peak, 2)
})

test('Mangation: login guarda la cookie; el capítulo va en una sola petición con las páginas en orden', async () => {
  const srv = await server((c) => {
    if (c.url === '/api/auth/login') return { body: { user: { id: 'u1', name: 'Ana' } }, headers: { 'set-cookie': '__Host-manga_session=abc; Path=/; HttpOnly' } }
    if (c.url === '/api/mangas/mi-obra/chapters' && c.method === 'POST') return { status: 201, body: { chapter: { id: 77, pages: [1, 2, 3] } } }
    return { status: 404, body: {} }
  })
  mangation.setBase(srv.url)
  try {
    const { cookie, user } = await mangation.login('a@b.c', 'x')
    assert.equal(cookie, '__Host-manga_session=abc')
    assert.equal(user.id, 'u1')
    const files = await pages(3)
    const res = await mangation.uploadChapter(cookie, { workId: 'mi-obra', chapter: { number: 4, title: '' }, files })
    assert.equal(res.id, '77')
    const call = srv.calls.find((c) => c.method === 'POST' && c.url.endsWith('/chapters'))
    assert.equal(call.headers.cookie, cookie)
    assert.equal(Number(call.headers['content-length']), call.body.length)
    const p = parts(call)
    assert.equal(p.number[0], '4')
    assert.equal(p.title, undefined, 'sin título no se manda el campo')
    assert.deepEqual(p.pages.map((x) => x.charCodeAt(0)), [1, 2, 3])
  } finally { await srv.close() }
})

test('Mangation: si la conexión se corta pero el capítulo llegó, se da por subido (sin repetirlo)', async () => {
  const srv = await server((c) => {
    if (c.method === 'POST') return 'drop'
    return { body: { chapters: [{ id: 5, number: 8 }] } }
  })
  mangation.setBase(srv.url)
  try {
    const res = await mangation.uploadChapter('__Host-manga_session=x', { workId: 'o', chapter: { number: 8 }, files: await pages(2) })
    assert.equal(res.id, '5')
    assert.equal(srv.calls.filter((c) => c.method === 'POST').length, 1)
  } finally { await srv.close() }
})

test('Mangation: la cookie renovada por el servidor se guarda; los géneros se piden una vez', async () => {
  const saved = []
  mangation._setSessionSaver((c) => saved.push(c))
  const srv = await server((c) => (c.url === '/api/genres'
    ? { body: { genres: [{ id: 'g1', name: 'Acción' }] } }
    : { body: { mangas: [{ id: 1, slug: 's', title: 'T' }] }, headers: { 'set-cookie': '__Host-manga_session=nueva; Path=/' } }))
  mangation.setBase(srv.url)
  try {
    const works = await mangation.listWorks('__Host-manga_session=vieja', { id: 'u1' })
    assert.equal(works[0].id, 's')
    assert.match(srv.calls[0].url, /ownerId=u1/)
    assert.deepEqual(saved, ['__Host-manga_session=nueva'])
    await mangation.listGenres()
    assert.deepEqual(await mangation.listGenres(), [{ id: 'g1', name: 'Acción' }])
    assert.equal(srv.calls.filter((c) => c.url === '/api/genres').length, 1)
  } finally { await srv.close() }
})

test('Mangation: un capítulo de más de 200 MB se rechaza antes de enviarlo', async () => {
  const files = [{ path: 'x', name: 'x.webp', type: 'image/webp', size: 201 * 1024 * 1024 }]
  await assert.rejects(mangation.uploadChapter('c', { workId: 'o', chapter: { number: 1 }, files }), (e) => e.code === 'mangation.too_large')
})

test('subida a varias: el avance combina las plataformas y una omitida cuenta como lista', () => {
  const { _progressMixer } = require('../src/main/platforms')
  const events = []
  const mix = _progressMixer([{ platform: 'mangation' }, { platform: 'capibara' }], 2, 1000, (e) => events.push(e))
  const mg = mix.for('mangation', { convertShare: 0.3 })
  mix.status('capibara', 'skipped')
  mix.converted('capibara', 1) // ya omitida: no vuelve a «convirtiendo»
  assert.ok(!events.some((e) => e.platform === 'capibara' && e.status === 'converting'))
  mix.status('mangation', 'uploading')
  mg({ phase: 'file', index: 0, status: 'done' })
  assert.deepEqual(events.filter((e) => e.phase === 'file'), [{ phase: 'file', index: 0, status: 'done' }])
  mg({ phase: 'upload', doneBytes: 500, totalBytes: 1000 })
  mix.status('mangation', 'done')
  const last = events.filter((e) => e.phase === 'upload').pop()
  assert.equal(last.doneBytes, 1000)
  assert.equal(events.filter((e) => e.phase === 'file' && e.status === 'done').length, 2)
})

test('Mangation: crear obra manda ids de géneros, demografía y portada en un multipart', async () => {
  const srv = await server(() => ({ status: 201, body: { manga: { id: 'm9', slug: 'nueva', title: 'Nueva' } } }))
  mangation.setBase(srv.url)
  try {
    const [cover] = await pages(1, 5000)
    const res = await mangation.createWork('c', { id: 'u1' }, { title: ' Nueva ', type: 'manhwa', demography: 'seinen', status: 'hiatus', genres: ['g1', 'g2'], adult: true, description: 'd' }, { cover })
    assert.equal(res.id, 'nueva')
    const p = parts(srv.calls[0])
    assert.deepEqual([p.ownerId[0], p.title[0], p.type[0], p.demografy[0], p.status[0], p.adult[0], p.genres[0]], ['u1', 'Nueva', 'manhwa', 'seinen', 'hiatus', 'true', '["g1","g2"]'])
    assert.equal(p.cover[0].length, 5000)
    await assert.rejects(mangation.createWork('c', { id: 'u1' }, { title: 'x', genres: [] }, { cover }), /al menos un género/)
  } finally { await srv.close() }
})

test('LectorXD: subida multi-paso (init → chunks de 4 → finish) con pageUrls y pageDimensions', async () => {
  lectorxd._setSessionSaver(() => {})
  const srv = await server((c) => {
    if (c.url === '/api/groups/noneone-scan/upload-chapter' && c.method === 'POST') {
      const p = parts(c)
      const action = p.action?.[0]
      if (action === 'init') return { status: 201, body: { chapterId: 636052 } }
      if (action === 'chunk') {
        const start = Number(p.startIndex[0])
        const count = p.pages.length
        const urls = Array.from({ length: count }, (_, i) => `https://s2.cdnlxd.xyz/mangas/9787/${start + i + 1}.webp`)
        return {
          body: {
            pageUrls: urls,
            pageDimensions: urls.map((src) => ({ width: 1280, height: 720, src })),
          },
        }
      }
      if (action === 'finish') return { body: { chapter: { id: 636052 } } }
    }
    return { status: 404, body: {} }
  })
  lectorxd.setBase(srv.url)
  try {
    const files = await pages(5)
    const session = { cookie: 'auth_session=tok; has_session=1; cf_clearance=cf', userAgent: 'UA-Test' }
    const user = { id: 'u1', activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan', name: 'NoneOne' }] }
    const res = await lectorxd.uploadChapter(session, { user, workId: '9787', chapter: { number: 19, title: 'Cap' }, files })
    assert.equal(res.id, '636052')
    assert.equal(res.pages, 5)
    assert.equal(srv.calls.length, 4) // 1 init + 2 chunks (4 + 1) + 1 finish
    const chunk1 = parts(srv.calls[1])
    const chunk2 = parts(srv.calls[2])
    assert.equal(chunk1.startIndex[0], '0')
    assert.equal(chunk1.pages.length, 4)
    assert.equal(chunk2.startIndex[0], '4')
    assert.equal(chunk2.pages.length, 1)
    const fin = parts(srv.calls[3])
    assert.equal(fin.action[0], 'finish')
    assert.equal(fin.mangaId[0], '9787')
    assert.equal(fin.chapter[0], '19')
    assert.equal(JSON.parse(fin.pageUrls[0]).length, 5)
    assert.equal(JSON.parse(fin.pageDimensions[0]).length, 5)
  } finally { await srv.close() }
})

test('LectorXD: envía scheduledFor en init y finish cuando se programa la publicación', async () => {
  lectorxd._setSessionSaver(() => {})
  const scheduledFor = '2027-01-01T06:29:02.403Z'
  const expectedMx = '2027-01-01T00:29'
  const srv = await server((c) => {
    if (c.url === '/api/groups/noneone-scan/upload-chapter' && c.method === 'POST') {
      const p = parts(c)
      const action = p.action?.[0]
      if (action === 'init') {
        assert.ok(p.scheduledFor, 'init debe incluir scheduledFor')
        assert.equal(p.scheduledFor[0], expectedMx)
        return { status: 201, body: { chapterId: 636052 } }
      }
      if (action === 'chunk') {
        const start = Number(p.startIndex[0])
        const count = p.pages.length
        const urls = Array.from({ length: count }, (_, i) => `https://s2.cdnlxd.xyz/mangas/9787/${start + i + 1}.webp`)
        return {
          body: {
            pageUrls: urls,
            pageDimensions: urls.map((src) => ({ width: 1280, height: 720, src })),
          },
        }
      }
      if (action === 'finish') {
        assert.ok(p.publicationMode, 'finish debe incluir publicationMode')
        assert.equal(p.publicationMode[0], 'schedule')
        assert.ok(p.scheduledFor, 'finish debe incluir scheduledFor')
        assert.equal(p.scheduledFor[0], expectedMx)
        return { body: { chapter: { id: 636052 } } }
      }
    }
    return { status: 404, body: {} }
  })
  lectorxd.setBase(srv.url)
  try {
    const files = await pages(2)
    const session = { cookie: 'auth_session=tok; has_session=1; cf_clearance=cf', userAgent: 'UA-Test' }
    const user = { id: 'u1', activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan', name: 'NoneOne' }] }
    const res = await lectorxd.uploadChapter(session, {
      user, workId: '9787',
      chapter: { number: 19, title: 'Cap programado', publishAt: scheduledFor },
      files,
    })
    assert.equal(res.id, '636052')
    assert.equal(res.pages, 2)
  } finally { await srv.close() }
})

test('LectorXD: sin scheduledFor no envía el campo (publicación inmediata)', async () => {
  lectorxd._setSessionSaver(() => {})
  const srv = await server((c) => {
    if (c.url === '/api/groups/noneone-scan/upload-chapter' && c.method === 'POST') {
      const p = parts(c)
      const action = p.action?.[0]
      if (action === 'init') {
        assert.equal(p.scheduledFor, undefined, 'init no debe incluir scheduledFor')
        return { status: 201, body: { chapterId: 636053 } }
      }
      if (action === 'chunk') {
        const start = Number(p.startIndex[0])
        const count = p.pages.length
        const urls = Array.from({ length: count }, (_, i) => `https://s2.cdnlxd.xyz/mangas/9787/${start + i + 1}.webp`)
        return {
          body: {
            pageUrls: urls,
            pageDimensions: urls.map((src) => ({ width: 1280, height: 720, src })),
          },
        }
      }
      if (action === 'finish') {
        assert.equal(p.publicationMode, undefined, 'finish no debe incluir publicationMode')
        assert.equal(p.scheduledFor, undefined, 'finish no debe incluir scheduledFor')
        return { body: { chapter: { id: 636053 } } }
      }
    }
    return { status: 404, body: {} }
  })
  lectorxd.setBase(srv.url)
  try {
    const files = await pages(1)
    const session = { cookie: 'auth_session=tok; has_session=1; cf_clearance=cf', userAgent: 'UA-Test' }
    const user = { id: 'u1', activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan', name: 'NoneOne' }] }
    const res = await lectorxd.uploadChapter(session, {
      user, workId: '9787',
      chapter: { number: 20, title: 'Cap inmediato' },
      files,
    })
    assert.equal(res.id, '636053')
    assert.equal(res.pages, 1)
  } finally { await srv.close() }
})

test('LectorXD: 403 marca sesión/Cloudflare vencido y _readImageDimensions lee PNG', async () => {
  lectorxd._setSessionSaver(() => {})
  const srv = await server(() => ({ status: 403, body: { error: 'Forbidden' } }))
  lectorxd.setBase(srv.url)
  try {
    await assert.rejects(
      lectorxd.listWorks({ cookie: 'auth_session=x', userAgent: 'UA' }, { activeGroup: 'noneone-scan' }),
      (e) => e.code === 'lectorxd.session_expired' && e.status === 403,
    )
  } finally { await srv.close() }

  // PNG mínimo con IHDR 800x1200
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-png-'))
  const pngPath = path.join(dir, 'test.png')
  const png = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0)
  png.write('IHDR', 12, 'ascii')
  png.writeUInt32BE(800, 16)
  png.writeUInt32BE(1200, 20)
  await fs.writeFile(pngPath, png)
  assert.deepEqual(lectorxd._readImageDimensions(pngPath), { width: 800, height: 1200 })
})

test('LectorXD: listWorks parsea data-default-mangas + portadas de .project-option y listChapters lee /manga/:slug', async () => {
  lectorxd._setSessionSaver(() => {})
  const defaultMangas = [
    { id: 12485, title: 'Pruebas & Test', slug: 'pruebas-test', coverImage: 'https://s2.cdnlxd.xyz/covers/12485.webp', totalChapters: 12, type: 'manga', last_chapter: 12 },
    { id: 9787, title: 'Gimai 5-nin Iru', slug: 'gimai-5-nin-iru', type: 'manga' },
  ]
  const escaped = JSON.stringify(defaultMangas)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
  const html = `<!DOCTYPE html><html><body>
    <div id="mangaSearchResults">
      <div class="project-option">
        <img alt="Portada de Gimai 5-nin Iru" src="https://s2.cdnlxd.xyz/mangas/covers/gimai.webp" />
        <button class="project-select btn">Gimai 5-nin Iru</button>
      </div>
    </div>
    <form id="create-manga-form" data-default-mangas="${escaped}"></form>
  </body></html>`
  const mangaHtml = `<!DOCTYPE html><html><body>
    <a href="/manga/gimai-5-nin-iru/capitulo-1">Cap 1</a>
    <a href="/manga/gimai-5-nin-iru/capitulo-2.5">Cap 2.5</a>
    <a href="/manga/gimai-5-nin-iru/capitulo-10">Cap 10</a>
  </body></html>`
  const srv = http.createServer((req, res) => {
    if (req.url === '/grupos/noneone-scan/subir') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(html)
      return
    }
    if (req.url === '/manga/gimai-5-nin-iru') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(mangaHtml)
      return
    }
    res.writeHead(404, { 'content-type': 'text/html' })
    res.end('<!DOCTYPE html><html><body>Not found</body></html>')
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${srv.address().port}`
  lectorxd.setBase(url)
  try {
    const session = { cookie: 'auth_session=ok', userAgent: 'UA' }
    const user = { activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan' }] }
    const works = await lectorxd.listWorks(session, user)
    assert.equal(works.length, 2)
    assert.deepEqual(
      works.map((w) => ({ id: w.id, title: w.title, slug: w.slug, type: w.type, coverUrl: w.coverUrl, lastChapter: w.lastChapter, chapters: w.chapters })),
      [
        { id: '12485', title: 'Pruebas & Test', slug: 'pruebas-test', type: 'manga', coverUrl: 'https://s2.cdnlxd.xyz/covers/12485.webp', lastChapter: 12, chapters: 12 },
        { id: '9787', title: 'Gimai 5-nin Iru', slug: 'gimai-5-nin-iru', type: 'manga', coverUrl: 'https://s2.cdnlxd.xyz/mangas/covers/gimai.webp', lastChapter: null, chapters: null },
      ],
    )
    const relative = lectorxd._parseWorksFromHtml(`<form data-default-mangas='[{"id":3,"title":"Relativa","slug":"relativa","coverImage":"mangas/covers/relativa.webp","totalChapters":2,"type":"manga"},{"id":4,"title":"Cero","slug":"cero","coverImage":"/mangas/covers/cero.webp","totalChapters":0,"type":"manhwa"}]'></form>`)
    assert.equal(relative[0].coverUrl, 'https://s2.cdnlxd.xyz/mangas/covers/relativa.webp')
    assert.equal(relative[0].chapters, 2)
    assert.equal(relative[0].type, 'manga')
    assert.equal(relative[0].slug, 'relativa')
    assert.equal(relative[1].coverUrl, 'https://s2.cdnlxd.xyz/mangas/covers/cero.webp')
    assert.equal(relative[1].chapters, 0)
    const chapters = await lectorxd.listChapters(session, '9787', undefined, user)
    assert.deepEqual(chapters.map((c) => c.number), [1, 2.5, 10])
  } finally { await new Promise((r) => srv.close(r)) }
})

test('LectorXD: parseChaptersFromHtml detecta /leer/, /manga/<slug>/, data-chapter y textos con enteros y decimales', () => {
  const html = `<!DOCTYPE html><html><head>
      <title>Gimai 5-nin Iru - Capítulo 15.2 - LectorXD</title>
    </head><body>
      <ul class="chapter-list">
        <li><a href="/manga/gimai-5-nin-iru/leer/1"><span>Capítulo 1</span></a></li>
        <li><a href="/leer/2">Capítulo 2</a></li>
        <li><a href="/manga/gimai-5-nin-iru/leer/3.1?g=noneone-scan">Capítulo 3.1</a></li>
        <li data-chapter="4.2">Capítulo 4.2</li>
        <li><a href="/manga/gimai-5-nin-iru/capitulo-6">Cap. 6</a></li>
        <li data-number="10"><span>Capítulo 10</span></li>
        <li class="chapter-row"><span>Capítulo 12.5</span></li>
      </ul>
      <astro-island props="{&quot;chapters&quot;:[{&quot;chapter&quot;:&quot;15.2&quot;,&quot;groupId&quot;:null}]}"></astro-island>
    </body></html>`
  const chapters = lectorxd._parseChaptersFromHtml(html, 'gimai-5-nin-iru')
  assert.deepEqual(chapters.map((c) => c.number), [1, 2, 3.1, 4.2, 6, 10, 12.5, 15.2])
  assert.deepEqual(chapters.map((c) => c.id), ['gimai-5-nin-iru-1', 'gimai-5-nin-iru-2', 'gimai-5-nin-iru-3.1', 'gimai-5-nin-iru-4.2', 'gimai-5-nin-iru-6', 'gimai-5-nin-iru-10', 'gimai-5-nin-iru-12.5', 'gimai-5-nin-iru-15.2'])
  assert.ok(chapters.every((c) => typeof c.title === 'string'))
  assert.deepEqual(lectorxd._parseChaptersFromHtml(''), [])
})

test('LectorXD: parseChaptersFromHtml acepta coma como decimal, duplica números y ignora recomendaciones de otras series', () => {
  const html = `<!DOCTYPE html><html><body>
    <ul class="chapter-list">
      <li><a href="/manga/mi-obra/leer/3,1">Capítulo 3,1</a></li>
      <li><a href="/manga/mi-obra/leer/3.1">Capítulo 3.1</a></li>
      <li data-chapter="5">Capítulo 5</li>
      <li><a href="/manga/mi-obra/leer/5">Capítulo 5 (otra fila)</a></li>
      <li><a href="/manga/otra-obra/leer/9">Capítulo 9 de otra serie</a></li>
      <li><a href="/manga/mi-obra/capitulo-7.5">Cap. 7.5</a></li>
    </ul>
    <astro-island props="{&quot;chapters&quot;:[{&quot;chapter&quot;:&quot;12&quot;,&quot;groupId&quot;:null}]}"></astro-island>
  </body></html>`
  const chapters = lectorxd._parseChaptersFromHtml(html, 'mi-obra')
  assert.deepEqual(chapters.map((c) => c.number), [3.1, 5, 7.5, 12])
  assert.deepEqual(lectorxd._parseChaptersFromHtml(null), [])
  assert.deepEqual(lectorxd._parseChaptersFromHtml(undefined), [])
})

test('LectorXD: parseChaptersFromHtml detecta data-number y textos sin enlace de capítulo', () => {
  const html = `<!DOCTYPE html><html><body>
    <div class="chapter-row" data-number="1"><span>Capítulo 1</span></div>
    <div class="chapter-row" data-number="2.5"><span>Capítulo 2.5</span></div>
    <p>Capítulo 10 aquí</p>
  </body></html>`
  const chapters = lectorxd._parseChaptersFromHtml(html, 'mi-obra')
  assert.deepEqual(chapters.map((c) => c.number), [1, 2.5, 10])
})

test('LectorXD: parseChaptersFromHtml ordena ascendentemente por número', () => {
  const html = `<!DOCTYPE html><html><body>
    <a href="/manga/mi-obra/leer/10">Capítulo 10</a>
    <a href="/manga/mi-obra/leer/2">Capítulo 2</a>
    <a href="/manga/mi-obra/leer/1.5">Capítulo 1.5</a>
  </body></html>`
  const chapters = lectorxd._parseChaptersFromHtml(html, 'mi-obra')
  assert.deepEqual(chapters.map((c) => c.number), [1.5, 2, 10])
})

test('LectorXD: errores de subida incluyen etapa, código HTTP y detalle del servidor', async () => {
  lectorxd._setSessionSaver(() => {})
  const srv = await server(() => ({ status: 409, body: { error: { message: 'Chapter already exists' }, detail: 'El capítulo 19 ya fue publicado' } }))
  lectorxd.setBase(srv.url)
  try {
    const files = await pages(1)
    const session = { cookie: 'auth_session=tok', userAgent: 'UA' }
    const user = { activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan' }] }
    await assert.rejects(
      lectorxd.uploadChapter(session, { user, workId: '9787', chapter: { number: 19 }, files }),
      (e) => e.code === 'api.chapter_exists' && /\[Inicio\]/.test(e.message) && /ya fue publicado/.test(e.message),
    )
  } finally { await srv.close() }
})

test('LectorXD: parseChaptersFromHtml extrae capítulos del payload RSC de Next.js (__next_f.push)', () => {
  const html = `<!DOCTYPE html><html><body>
    <script>
      self.__next_f.push([1, [["chapter", {"number":"1","chapterNumber":"1","slug":"mi-obra","title":"Capítulo 1"}], ["chapter", {"number":"2.5","chapterNumber":"2.5","slug":"mi-obra","title":"Cap. 2.5"}], ["chapter", {"number":"10","chapterNumber":"10","slug":"mi-obra","title":"Capítulo 10"}]]]);
    </script>
  </body></html>`
  const chapters = lectorxd._parseChaptersFromHtml(html, 'mi-obra')
  assert.deepEqual(chapters.map((c) => c.number), [1, 2.5, 10])
  assert.deepEqual(chapters.map((c) => c.id), ['mi-obra-1', 'mi-obra-2.5', 'mi-obra-10'])
  assert.deepEqual(chapters.map((c) => c.title), ['Capítulo 1', 'Cap. 2.5', 'Capítulo 10'])
})

test('LectorXD: parseChaptersFromHtml combina RSC con enlaces HTML y elimina duplicados', () => {
  const html = `<!DOCTYPE html><html><body>
    <script>
      self.__next_f.push([1, [["chapter", {"number":"1","chapterNumber":"1","slug":"mi-obra","title":"Capítulo 1"}], ["chapter", {"number":"3","chapterNumber":"3","slug":"mi-obra","title":"Capítulo 3"}]]]);
    </script>
    <a href="/manga/mi-obra/leer/1">Capítulo 1</a>
    <a href="/manga/mi-obra/leer/2">Capítulo 2</a>
  </body></html>`
  const chapters = lectorxd._parseChaptersFromHtml(html, 'mi-obra')
  assert.deepEqual(chapters.map((c) => c.number), [1, 2, 3])
})

test('LectorXD: HTTP 400 genérico al crear capítulo se reporta como duplicado', async () => {
  lectorxd._setSessionSaver(() => {})
  const srv = await server((c) => {
    if (c.url === '/api/groups/noneone-scan/upload-chapter' && c.method === 'POST') {
      const p = parts(c)
      const action = p.action?.[0]
      if (action === 'init') return { status: 400, body: { message: 'Acción inválida' } }
    }
    return { status: 404, body: {} }
  })
  lectorxd.setBase(srv.url)
  try {
    const files = await pages(1)
    const session = { cookie: 'auth_session=tok', userAgent: 'UA' }
    const user = { activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan' }] }
    await assert.rejects(
      lectorxd.uploadChapter(session, { user, workId: '9787', chapter: { number: 1 }, files }),
      (e) => e.code === 'api.chapter_exists' && /\[Inicio\] El capítulo 1 ya existe en LectorXD \(HTTP 400\)/.test(e.message),
    )
  } finally { await srv.close() }
})

test('LectorXD: HTTP 400 con cuerpo vacío al crear capítulo se reporta como duplicado', async () => {
  lectorxd._setSessionSaver(() => {})
  const srv = await server((c) => {
    if (c.url === '/api/groups/noneone-scan/upload-chapter' && c.method === 'POST') {
      const p = parts(c)
      const action = p.action?.[0]
      if (action === 'init') return { status: 400, body: null }
    }
    return { status: 404, body: {} }
  })
  lectorxd.setBase(srv.url)
  try {
    const files = await pages(1)
    const session = { cookie: 'auth_session=tok', userAgent: 'UA' }
    const user = { activeGroup: 'noneone-scan', groups: [{ slug: 'noneone-scan' }] }
    await assert.rejects(
      lectorxd.uploadChapter(session, { user, workId: '9787', chapter: { number: 5 }, files }),
      (e) => e.code === 'api.chapter_exists' && /\[Inicio\] El capítulo 5 ya existe en LectorXD \(HTTP 400\)/.test(e.message),
    )
  } finally { await srv.close() }
})
