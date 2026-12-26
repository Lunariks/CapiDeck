const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')

// Almacén en memoria: la sesión (URL base + API key) se guarda ahí, como en la app se guarda cifrada.
const secrets = {}
const kv = {}
const storePath = require.resolve('../src/main/store.js')
require.cache[storePath] = {
  id: storePath, filename: storePath, loaded: true,
  exports: {
    getSecret: (n) => secrets[n] || null,
    setSecret: (n, v) => { if (v == null || v === '') delete secrets[n]; else secrets[n] = v },
    deleteSecret: (n) => { delete secrets[n] },
    get: (k) => kv[k] ?? null,
    set: (k, v) => { kv[k] = v },
  },
}
const noneone = require('../src/main/platforms/noneone')
const platforms = require('../src/main/platforms')

/** Servidor falso de NoneOne: solo acepta la key «buena» en X-CapiDeck-Key. */
function fakeServer(t) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1')
      seen.push({ method: req.method, url: req.url, key: req.headers['x-capideck-key'], body })
      res.setHeader('content-type', 'application/json')
      if (req.headers['x-capideck-key'] !== 'buena') { res.statusCode = 401; return res.end('{"ok":false,"error":{"message":"Key inválida"}}') }
      if (req.method === 'GET') {
        return res.end(JSON.stringify({ ok: true, series: [{ id: 's1', title: 'Obra Uno', type: 'MANGA', coverUrl: '/uploads/c.webp' }], genres: [{ slug: 'accion', name: 'Acción' }] }))
      }
      if (body.includes('TOO_BIG')) { res.statusCode = 413; return res.end('Request Entity Too Large') }
      const pages = (body.match(/name="pages"/g) || []).length
      if (!pages) { res.statusCode = 400; return res.end('{"ok":false,"error":{"message":"Se requiere al menos un archivo en \'pages\'"}}') }
      res.end(JSON.stringify({ ok: true, data: { chapterId: 'c1', number: 3, pagesProcessed: pages } }))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    t.after(() => server.close())
    resolve({ url: `http://127.0.0.1:${server.address().port}`, seen })
  }))
}

test('NoneOne: conecta con URL base + API key y rechaza una key mala', async (t) => {
  const { url, seen } = await fakeServer(t)
  assert.equal(noneone.status().loggedIn, false)
  await assert.rejects(noneone.signIn({ username: url, password: 'mala' }), /rechazó la API key/)
  assert.equal(noneone.status().loggedIn, false)
  await assert.rejects(noneone.signIn({ username: 'ftp://x', password: 'x' }), /URL base/)
  await assert.rejects(noneone.signIn({ username: url, password: '' }), /API key/)
  const st = await noneone.signIn({ username: `${url}/`, password: 'buena' })
  assert.equal(st.loggedIn, true)
  assert.equal(st.user.baseUrl, url)
  assert.ok(seen.every((r) => r.url.startsWith('/api/integrations/capideck/series')))
  assert.ok(seen.filter((r) => r.key === 'buena').length >= 1)
  assert.equal(platforms.sessions().noneone.loggedIn, true)
  noneone.signOut()
  assert.equal(noneone.status().loggedIn, false)
})

test('NoneOne: lista obras (con portada completada), géneros y busca', async (t) => {
  const { url } = await fakeServer(t)
  await noneone.signIn({ username: url, password: 'buena' })
  const works = await platforms.works('noneone', () => 'sin-uso')
  assert.equal(works.length, 1)
  assert.equal(works[0].title, 'Obra Uno')
  assert.equal(works[0].coverUrl, `${url}/uploads/c.webp`)
  assert.deepEqual((await platforms.genres('noneone')).map((g) => g.slug), ['accion'])
  assert.equal((await noneone.searchCatalog('uno')).length, 1)
  assert.equal((await noneone.searchCatalog('zzz')).length, 0)
  noneone.signOut()
})

test('NoneOne: sube las páginas en el campo «pages», en orden', async (t) => {
  const { url, seen } = await fakeServer(t)
  await noneone.signIn({ username: url, password: 'buena' })
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-nn-'))
  const files = []
  for (let i = 1; i <= 3; i++) {
    const p = path.join(dir, `img${i}.webp`)
    await fs.writeFile(p, Buffer.alloc(16, i))
    files.push({ path: p, name: `img${i}.webp`, type: 'image/webp', size: 16 })
  }
  const up = await noneone.withSession((s, u) => noneone.uploadChapter(s, { user: u, workId: 's1', chapter: { number: 3 }, files }))
  assert.equal(up.id, 'c1')
  assert.equal(up.pagesProcessed, 3)
  const after = await platforms.works('noneone', () => 'sin-uso')
  assert.equal(after[0].lastChapter, 3)
  const post = seen.find((r) => r.method === 'POST' && r.url.endsWith('/chapters'))
  assert.match(post.url, /\/chapters$/)
  assert.equal(post.key, 'buena')
  assert.match(post.body, /name="meta"/)
  assert.match(post.body, /filename="001\.webp"/)
  assert.match(post.body, /filename="003\.webp"/)
  noneone.signOut()
})

test('NoneOne: sin conexión guardada pide conectarse', async () => {
  noneone.signOut()
  await assert.rejects(noneone.withSession(async () => 1), (e) => e.code === 'noneone.session_expired')
})

test('NoneOne: un 413 se explica (límite de tamaño por petición)', async (t) => {
  const { url } = await fakeServer(t)
  await noneone.signIn({ username: url, password: 'buena' })
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-nn-'))
  const p = path.join(dir, 'a.webp')
  await fs.writeFile(p, 'TOO_BIG')
  await assert.rejects(
    noneone.withSession((s, u) => noneone.uploadChapter(s, { user: u, workId: 's1', chapter: { number: 4 }, files: [{ path: p, name: 'a.webp', type: 'image/webp', size: 7 }] })),
    (e) => e.code === 'noneone.too_large' && /demasiado grande/.test(e.message),
  )
  noneone.signOut()
})

test('NoneOne: detecta el último capítulo de la obra con las formas habituales del servidor', () => {
  const f = noneone.lastChapterOf
  assert.equal(f({ lastChapter: 12 }), 12)
  assert.equal(f({ latestChapter: { number: '7.5' } }), 7.5)
  assert.equal(f({ chapters: [{ number: 3 }, { number: 9 }, { number: 4 }] }), 9)
  assert.equal(f({ _count: { chapters: 5 } }), 5)
  assert.ok(Number.isNaN(f({ title: 'x' })))
})

/** Servidor falso v2: implementa /me, /catalog, /series?q=, /series/images y POST /series con Bearer + traceId. */
function fakeIntegrationServer(t, { keyValid = true } = {}) {
  const seen = []
  let active = keyValid
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks)
      const bodyStr = rawBuf.toString('utf8')
      const auth = req.headers.authorization || ''
      seen.push({ method: req.method, url: req.url, auth, xKey: req.headers['x-capideck-key'], contentType: req.headers['content-type'] || '', body: bodyStr })
      res.setHeader('content-type', 'application/json')
      res.setHeader('x-trace-id', 'NO-TEST01')

      if (!active || auth !== 'Bearer ck_valid_key') {
        res.statusCode = 401
        return res.end(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'API Key inválida o revocada', traceId: 'NO-401XYZ' } }))
      }

      if (req.method === 'GET' && req.url === '/api/integrations/capideck/me') {
        return res.end(JSON.stringify({
          ok: true,
          data: {
            id: 'scan-1',
            name: 'Scan Aurora',
            slug: 'scan-aurora',
            logoUrl: '/api/media/logo.webp',
            scope: 'SCAN',
            scopes: ['series:create', 'chapters:write'],
            seriesCount: { own: 4, linked: 2, total: 6 },
            capabilities: {
              canCreateSeries: true,
              canUploadSeriesImages: true,
              canUploadChapters: true,
              maxSeriesImageBytes: 3145728,
              requiresAdminSeriesApproval: true,
            },
          },
        }))
      }

      if (req.method === 'GET' && req.url === '/api/integrations/capideck/catalog') {
        return res.end(JSON.stringify({
          ok: true,
          data: {
            types: [{ value: 'MANGA', label: 'Manga' }, { value: 'MANHWA', label: 'Manhwa' }],
            statuses: [{ value: 'ONGOING', label: 'En emisión' }],
            demographics: [{ value: 'SEINEN', label: 'Seinen' }],
            readerModes: [{ value: 'CASCADE', label: 'Cascada' }],
            altTitleLanguages: [
              { key: 'kanji', label: 'Japonés (Kanji)' },
              { key: 'romaji', label: 'Romaji' },
              { key: 'en', label: 'Inglés' },
              { key: 'es', label: 'Español' },
            ],
            genres: [{ id: 'g1', slug: 'accion', name: 'Acción' }],
            limits: { maxSeriesImageBytes: 3145728, allowedImageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] },
            defaults: { type: 'MANGA', status: 'ONGOING', defaultReaderMode: 'CASCADE', demographic: null, isAdult: false },
          },
        }))
      }

      if (req.method === 'GET' && req.url.startsWith('/api/integrations/capideck/series')) {
        return res.end(JSON.stringify({
          ok: true,
          data: {
            scope: 'SCAN',
            username: null,
            userDisplayName: null,
            scanName: 'Scan Aurora',
            series: [
              {
                id: 's-dup',
                slug: 'espada-roja',
                title: 'Espada Roja',
                altTitles: ['赤い剣', 'Akai Ken'],
                coverUrl: '/api/media/dup.webp',
                type: 'MANGA',
                status: 'ONGOING',
                approvalStatus: 'PENDING',
                isPublished: false,
                scanName: 'Scan Aurora',
                totalViews: 0,
                genres: [{ id: 'g1', slug: 'accion', name: 'Acción' }],
              },
            ],
            genres: [{ id: 'g1', slug: 'accion', name: 'Acción' }],
          },
        }))
      }

      if (req.method === 'POST' && req.url === '/api/integrations/capideck/series/images') {
        res.statusCode = 201
        return res.end(JSON.stringify({
          ok: true,
          data: {
            stagedToken: 'tok_secret_123',
            kind: 'cover',
            previewUrl: '/api/media/preview.webp',
            expiresInSeconds: 1800,
          },
        }))
      }

      if (req.method === 'POST' && req.url === '/api/integrations/capideck/series') {
        const parsed = JSON.parse(bodyStr)
        res.statusCode = 201
        return res.end(JSON.stringify({
          ok: true,
          data: {
            id: 's-new',
            slug: 'nueva-obra',
            title: parsed.title,
            altTitles: ['新作品', 'Shin Sakuhin', 'New Work', 'Nueva Obra'],
            description: parsed.description,
            synopsis: parsed.description,
            type: parsed.type,
            status: parsed.status,
            coverUrl: '/api/media/cover.webp',
            bannerUrl: null,
            approvalStatus: 'PENDING',
            isPublished: false,
            scanId: 'scan-1',
            scanName: 'Scan Aurora',
            createdAt: new Date().toISOString(),
            traceId: 'NO-NEW99',
          },
        }))
      }

      res.statusCode = 404
      res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'No existe', traceId: 'NO-404' } }))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    t.after(() => server.close())
    resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      seen,
      setKeyValid: (v) => { active = v },
    })
  }))
}

test('NoneOne: linkKey usa Bearer, guarda perfil de /me y no sobrescribe una conexión válida en 401', async (t) => {
  const { url, seen, setKeyValid } = await fakeIntegrationServer(t)
  noneone.signOut()

  const st = await noneone.linkKey({ apiKey: 'ck_valid_key', baseUrl: url })
  assert.equal(st.loggedIn, true)
  assert.equal(st.user.name, 'Scan Aurora')
  assert.equal(st.user.slug, 'scan-aurora')
  assert.equal(st.user.logoUrl, `${url}/api/media/logo.webp`)
  assert.deepEqual(st.user.seriesCount, { own: 4, linked: 2, total: 6 })
  assert.equal(seen[0].auth, 'Bearer ck_valid_key')

  await assert.rejects(
    noneone.linkKey({ apiKey: 'ck_bad_key', baseUrl: url }),
    (e) => e.code === 'noneone.invalid' && e.status === 401 && e.traceId === 'NO-401XYZ',
  )
  // La conexión válida anterior sigue intacta.
  const still = noneone.status()
  assert.equal(still.loggedIn, true)
  assert.equal(still.user.name, 'Scan Aurora')
  assert.equal(still.user.status, 'ok')

  // verifySaved ante 401 marca estado inválido sin borrar el secreto guardado.
  setKeyValid(false)
  const verified = await noneone.verifySaved({ throwOnError: false })
  assert.equal(verified.loggedIn, true)
  assert.equal(verified.user.status, 'invalid')
  assert.equal(verified.user.lastTraceId, 'NO-401XYZ')
  noneone.signOut()
})

test('NoneOne: getCatalog, searchSeries, uploadSeriesImage (límite 3 MB) y createSeries', async (t) => {
  const { url, seen } = await fakeIntegrationServer(t)
  await noneone.linkKey({ apiKey: 'ck_valid_key', baseUrl: url })

  const cat = await noneone.getCatalog()
  assert.equal(cat.types[0].value, 'MANGA')
  assert.equal(cat.altTitleLanguages.length, 4)

  const found = await noneone.searchSeries('akai', 10)
  assert.equal(found.length, 1)
  assert.equal(found[0].approvalStatus, 'PENDING')
  assert.equal(found[0].isPublished, false)
  assert.deepEqual(found[0].altTitles, ['赤い剣', 'Akai Ken'])
  assert.ok(seen.some((r) => r.url.includes('/api/integrations/capideck/series?q=akai&limit=10')))

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-nn-img-'))
  const bigPath = path.join(dir, 'big.png')
  await fs.writeFile(bigPath, Buffer.alloc(8 * 1024 * 1024 + 1, 1))
  await assert.rejects(
    noneone.uploadSeriesImage('cover', bigPath),
    (e) => e.code === 'noneone.too_large' && /8 MB/.test(e.message),
  )

  const okPath = path.join(dir, 'cover.webp')
  await fs.writeFile(okPath, Buffer.alloc(128, 2))
  const staged = await noneone.uploadSeriesImage('cover', okPath)
  assert.equal(staged.stagedToken, 'tok_secret_123')
  assert.equal(staged.previewUrl, `${url}/api/media/preview.webp`)

  const created = await noneone.createSeries({
    title: 'Nueva Obra',
    description: 'Sinopsis de prueba',
    altTitles: { kanji: '新作品', romaji: 'Shin Sakuhin', en: 'New Work', es: 'Nueva Obra' },
    type: 'MANGA',
    status: 'ONGOING',
    genres: ['accion'],
    coverStagedToken: staged.stagedToken,
  })
  assert.equal(created.id, 's-new')
  assert.equal(created.approvalStatus, 'PENDING')
  assert.equal(created.isPublished, false)
  assert.equal(created.traceId, 'NO-NEW99')

  const postSeries = seen.find((r) => r.method === 'POST' && r.url === '/api/integrations/capideck/series')
  const sent = JSON.parse(postSeries.body)
  assert.deepEqual(sent.altTitles, { kanji: '新作品', romaji: 'Shin Sakuhin', en: 'New Work', es: 'Nueva Obra' })
  assert.equal(sent.coverStagedToken, 'tok_secret_123')

  noneone.signOut()
})

/** Servidor falso v3 con subida directa a R2 (/uploads -> PUT sin auth -> confirmación JSON). */
function fakeDirectServer(t) {
  const apiSeen = []
  const r2Seen = []
  let seq = 0

  const r2Server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const buf = Buffer.concat(chunks)
      r2Seen.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        size: buf.length,
      })
      res.statusCode = 200
      res.end()
    })
  })

  const apiServer = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8')
      const auth = req.headers.authorization || ''
      apiSeen.push({ method: req.method, url: req.url, auth, contentType: req.headers['content-type'] || '', body: bodyStr })
      res.setHeader('content-type', 'application/json')
      res.setHeader('x-trace-id', 'NO-DIRECT1')

      if (auth !== 'Bearer ck_direct_key') {
        res.statusCode = 401
        return res.end(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Key inválida', traceId: 'NO-401D' } }))
      }

      if (req.method === 'GET' && req.url === '/api/integrations/capideck/me') {
        return res.end(JSON.stringify({
          ok: true,
          data: {
            id: 'scan-d',
            name: 'Scan Directo',
            slug: 'scan-directo',
            logoUrl: null,
            scope: 'SCAN',
            scopes: ['series:create', 'chapters:upload'],
            seriesCount: { own: 1, linked: 0, total: 1 },
            capabilities: {
              canCreateSeries: true,
              canUploadSeriesImages: true,
              canUploadChapters: true,
              maxSeriesImageBytes: 3145728,
              requiresAdminSeriesApproval: true,
            },
          },
        }))
      }

      if (req.method === 'POST' && req.url === '/api/integrations/capideck/uploads') {
        const parsed = JSON.parse(bodyStr)
        res.statusCode = 201
        const r2Base = `http://127.0.0.1:${r2Server.address().port}`
        if (Array.isArray(parsed.files)) {
          const uploads = parsed.files.map((f) => {
            seq += 1
            return {
              uploadUrl: `${r2Base}/staging/chapter_page/p-${seq}?X-Amz-Expires=600`,
              method: 'PUT',
              headers: { 'Content-Type': f.contentType },
              stagedToken: `tok_direct_page_${seq}`,
              expiresInSeconds: 600,
            }
          })
          return res.end(JSON.stringify({ ok: true, data: { uploads, expiresInSeconds: 600 } }))
        }
        seq += 1
        return res.end(JSON.stringify({
          ok: true,
          data: {
            uploadUrl: `${r2Base}/staging/${parsed.purpose}/s-${seq}?X-Amz-Expires=600`,
            method: 'PUT',
            headers: { 'Content-Type': parsed.contentType },
            stagedToken: `tok_direct_img_${seq}`,
            expiresInSeconds: 600,
          },
        }))
      }

      if (req.method === 'POST' && req.url === '/api/integrations/capideck/chapters/init') {
        res.statusCode = 201
        return res.end(JSON.stringify({ ok: true, data: { uploadId: 'up-d1', chapterId: 'up-d1' } }))
      }

      if (req.method === 'POST' && req.url === '/api/integrations/capideck/chapters/up-d1/pages') {
        const parsed = JSON.parse(bodyStr)
        return res.end(JSON.stringify({ ok: true, data: { uploadId: 'up-d1', pagesProcessed: parsed.stagedTokens.length, startIndex: parsed.startIndex } }))
      }

      if (req.method === 'POST' && req.url === '/api/integrations/capideck/chapters/up-d1/finish') {
        return res.end(JSON.stringify({ ok: true, data: { chapterId: 'up-d1', seriesId: 's1', number: 12, pagesProcessed: 3 } }))
      }

      res.statusCode = 404
      res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'No existe' } }))
    })
  })

  return new Promise((resolve) => {
    r2Server.listen(0, '127.0.0.1', () => {
      apiServer.listen(0, '127.0.0.1', () => {
        t.after(() => { apiServer.close(); r2Server.close() })
        resolve({ url: `http://127.0.0.1:${apiServer.address().port}`, apiSeen, r2Seen })
      })
    })
  })
}

test('NoneOne: subida directa de capítulo (presign + PUT sin Authorization + confirmación JSON)', async (t) => {
  const { url, apiSeen, r2Seen } = await fakeDirectServer(t)
  await noneone.linkKey({ apiKey: 'ck_direct_key', baseUrl: url })

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-nn-dir-'))
  const sizes = [4 * 1024 * 1024, 1024 * 512, 1024 * 256]
  const files = []
  for (let i = 0; i < sizes.length; i++) {
    const p = path.join(dir, `page_${i + 1}.webp`)
    await fs.writeFile(p, Buffer.alloc(sizes[i], i + 1))
    files.push({ path: p, name: `page_${i + 1}.webp`, type: 'image/webp', size: sizes[i] })
  }

  const res = await noneone.withSession((s, u) =>
    noneone.uploadChapter(s, { user: u, workId: 's1', chapter: { number: 12 }, files }),
  )
  assert.equal(res.id, 'up-d1')
  assert.equal(res.pagesProcessed, 3)

  const presignReq = apiSeen.find((r) => r.method === 'POST' && r.url === '/api/integrations/capideck/uploads')
  assert.ok(presignReq)
  assert.equal(presignReq.auth, 'Bearer ck_direct_key')
  const presignBody = JSON.parse(presignReq.body)
  assert.equal(presignBody.purpose, 'chapter_page')
  assert.equal(presignBody.files.length, 3)

  assert.equal(r2Seen.length, 3)
  for (const put of r2Seen) {
    assert.equal(put.method, 'PUT')
    assert.equal(put.headers.authorization, undefined)
    assert.equal(put.headers['x-api-key'], undefined)
    assert.equal(put.headers['x-capideck-key'], undefined)
    assert.equal(put.headers['content-type'], 'image/webp')
  }
  assert.deepEqual(r2Seen.map((p) => p.size).sort((a, b) => b - a), sizes)

  const confirmReq = apiSeen.find((r) => r.method === 'POST' && r.url === '/api/integrations/capideck/chapters/up-d1/pages')
  assert.ok(confirmReq)
  assert.match(confirmReq.contentType, /application\/json/)
  const confirmBody = JSON.parse(confirmReq.body)
  assert.equal(confirmBody.startIndex, 1)
  assert.deepEqual(confirmBody.stagedTokens, ['tok_direct_page_1', 'tok_direct_page_2', 'tok_direct_page_3'])

  noneone.signOut()
})

test('NoneOne: uploadSeriesImage directo <= 8 MB y rechazo > 8 MB y página > 10 MB', async (t) => {
  const { url, apiSeen, r2Seen } = await fakeDirectServer(t)
  await noneone.linkKey({ apiKey: 'ck_direct_key', baseUrl: url })

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-nn-lim-'))

  // Portada de 4.5 MB (> 3 MB legacy, <= 8 MB directo)
  const coverPath = path.join(dir, 'cover.webp')
  const coverSize = Math.round(4.5 * 1024 * 1024)
  await fs.writeFile(coverPath, Buffer.alloc(coverSize, 7))
  const staged = await noneone.uploadSeriesImage('cover', coverPath)
  assert.equal(staged.kind, 'cover')
  assert.equal(staged.stagedToken, 'tok_direct_img_1')
  assert.equal(r2Seen.length, 1)
  assert.equal(r2Seen[0].size, coverSize)
  assert.equal(r2Seen[0].headers.authorization, undefined)
  assert.equal(r2Seen[0].headers['x-api-key'], undefined)
  assert.equal(r2Seen[0].headers['x-capideck-key'], undefined)
  assert.equal(r2Seen[0].headers['content-type'], 'image/webp')

  // Portada > 8 MB se rechaza localmente antes de llamar a la API
  const seenBefore = apiSeen.length
  const hugeCover = path.join(dir, 'huge.png')
  await fs.writeFile(hugeCover, Buffer.alloc(8 * 1024 * 1024 + 1, 3))
  await assert.rejects(
    noneone.uploadSeriesImage('cover', hugeCover),
    (e) => e.code === 'noneone.too_large' && /8 MB/.test(e.message),
  )
  assert.equal(apiSeen.length, seenBefore)

  // Página de capítulo > 10 MB se rechaza localmente antes de llamar a la API
  const hugePage = path.join(dir, 'huge-page.webp')
  const hugePageSize = 10 * 1024 * 1024 + 1
  await fs.writeFile(hugePage, Buffer.alloc(hugePageSize, 5))
  await assert.rejects(
    noneone.withSession((s, u) =>
      noneone.uploadChapter(s, {
        user: u,
        workId: 's1',
        chapter: { number: 15 },
        files: [{ path: hugePage, name: 'huge-page.webp', type: 'image/webp', size: hugePageSize }],
      }),
    ),
    (e) => e.code === 'noneone.too_large' && /10 MB/.test(e.message),
  )
  assert.equal(apiSeen.length, seenBefore)

  noneone.signOut()
})

test('NoneOne: listWorks combina series y pendingSeries sin duplicar por id y conserva approvalStatus, isPublished y slug', async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.headers.authorization !== 'Bearer ck_status_key') {
      res.statusCode = 401
      return res.end(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Key inválida' } }))
    }
    if (req.method === 'GET' && req.url === '/api/integrations/capideck/me') {
      return res.end(JSON.stringify({
        ok: true,
        data: {
          id: 'scan-st',
          name: 'Scan Estado',
          slug: 'scan-estado',
          logoUrl: null,
          scope: 'SCAN',
          scopes: ['series:create', 'chapters:upload'],
          seriesCount: { own: 3, linked: 0, total: 3 },
        },
      }))
    }
    if (req.method === 'GET' && req.url.startsWith('/api/integrations/capideck/series')) {
      return res.end(JSON.stringify({
        ok: true,
        data: {
          scope: 'SCAN',
          scanName: 'Scan Estado',
          series: [
            {
              id: 'w-app',
              slug: 'obra-aprobada',
              title: 'Obra Aprobada',
              approvalStatus: 'APPROVED',
              isPublished: true,
              type: 'MANGA',
            },
            {
              id: 'w-rej',
              slug: 'obra-rechazada',
              title: 'Obra Rechazada',
              approvalStatus: 'REJECTED',
              isPublished: false,
              type: 'MANHWA',
            },
            {
              id: 'w-dup',
              title: 'Obra Duplicada',
              isPublished: false,
              type: 'MANGA',
            },
          ],
          pendingSeries: [
            {
              id: 'w-pen',
              slug: 'obra-pendiente',
              title: 'Obra Pendiente',
              approvalStatus: 'PENDING',
              isPublished: false,
              type: 'MANGA',
            },
            {
              id: 'w-dup',
              slug: 'obra-duplicada',
              title: 'Obra Duplicada',
              approvalStatus: 'PENDING',
              isPublished: false,
              type: 'MANGA',
            },
          ],
          genres: [],
        },
      }))
    }
    res.statusCode = 404
    res.end(JSON.stringify({ ok: false }))
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}`

  await noneone.linkKey({ apiKey: 'ck_status_key', baseUrl: url })
  const works = await platforms.works('noneone', () => 'sin-uso')

  assert.deepEqual(works.map((w) => w.id), ['w-app', 'w-rej', 'w-dup', 'w-pen'])

  const approved = works.find((w) => w.id === 'w-app')
  assert.equal(approved.approvalStatus, 'APPROVED')
  assert.equal(approved.isPublished, true)
  assert.equal(approved.slug, 'obra-aprobada')

  const rejected = works.find((w) => w.id === 'w-rej')
  assert.equal(rejected.approvalStatus, 'REJECTED')
  assert.equal(rejected.isPublished, false)
  assert.equal(rejected.slug, 'obra-rechazada')

  const pending = works.find((w) => w.id === 'w-pen')
  assert.equal(pending.approvalStatus, 'PENDING')
  assert.equal(pending.isPublished, false)
  assert.equal(pending.slug, 'obra-pendiente')
  assert.equal(pending.inReview, true)

  const deduped = works.find((w) => w.id === 'w-dup')
  assert.equal(deduped.approvalStatus, 'PENDING')
  assert.equal(deduped.slug, 'obra-duplicada')
  assert.equal(deduped.isPublished, false)

  noneone.signOut()
})
