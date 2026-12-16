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
  const post = seen.find((r) => r.method === 'POST')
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
