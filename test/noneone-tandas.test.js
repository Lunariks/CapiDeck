const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')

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
const { packPages } = require('../src/main/utils/noneone-pack')

const MB = 1024 * 1024

async function pages(sizes) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capi-nnt-'))
  const out = []
  for (const [i, size] of sizes.entries()) {
    const p = path.join(dir, `p${i + 1}.webp`)
    await fs.writeFile(p, Buffer.alloc(size, i + 1))
    out.push({ path: p, name: `p${i + 1}.webp`, type: 'image/webp', size })
  }
  return out
}

/** Servidor por tandas: init → pages (startIndex) → finish. failPagesOnce: la 2.ª tanda falla una vez con 400. */
function fakeServer(t, { failSecondBatchOnce = false } = {}) {
  const log = []
  let inits = 0
  let failed = false
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      res.setHeader('content-type', 'application/json')
      if (req.headers['x-capideck-key'] !== 'k') { res.statusCode = 401; return res.end('{"ok":false}') }
      if (req.method === 'GET') return res.end(JSON.stringify({ ok: true, series: [], genres: [] }))
      if (body.length > 4.5 * MB) { res.statusCode = 413; return res.end('Request Entity Too Large') }
      if (req.url.endsWith('/chapters/init')) { inits++; log.push('init'); return res.end(JSON.stringify({ ok: true, data: { uploadId: `u${inits}` } })) }
      const m = /\/chapters\/(u\d+)\/pages$/.exec(req.url)
      if (m) {
        const text = body.toString('latin1')
        const start = /name="startIndex"\r\n\r\n(\d+)/.exec(text)?.[1]
        const names = [...text.matchAll(/filename="([^"]+)"/g)].map((x) => x[1])
        log.push(`pages ${m[1]} @${start}: ${names.join(',')}`)
        if (failSecondBatchOnce && start !== '1' && !failed) { failed = true; res.statusCode = 400; return res.end('{"ok":false,"error":{"message":"falló la tanda"}}') }
        return res.end(JSON.stringify({ ok: true, data: { pagesProcessed: names.length } }))
      }
      if (/\/chapters\/(u\d+)\/finish$/.test(req.url)) { log.push('finish'); return res.end(JSON.stringify({ ok: true, data: { chapterId: 'cap1', pagesProcessed: 0 } })) }
      res.statusCode = 404
      res.end('{"ok":false}')
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    t.after(() => server.close())
    resolve({ url: `http://127.0.0.1:${server.address().port}`, log })
  }))
}

const upload = (files, number = 4) => noneone.withSession((s, u) => noneone.uploadChapter(s, { user: u, workId: 's1', chapter: { number }, files }))

test('NoneOne: un capítulo grande se sube por tandas con índice explícito', async (t) => {
  const { url, log } = await fakeServer(t)
  await noneone.signIn({ username: url, password: 'k' })
  const files = await pages([1.2 * MB, 1.2 * MB, 1.2 * MB, 1.2 * MB, 1.2 * MB]) // 6 MB → 3 tandas (máx. 3 MB)
  const res = await upload(files)
  assert.equal(res.id, 'cap1')
  assert.deepEqual(log, ['init', 'pages u1 @1: 001.webp,002.webp', 'pages u1 @3: 003.webp,004.webp', 'pages u1 @5: 005.webp', 'finish'])
  noneone.signOut()
})

test('NoneOne: si una tanda falla, el reintento sigue desde esa tanda (no repite el capítulo)', async (t) => {
  const { url, log } = await fakeServer(t, { failSecondBatchOnce: true })
  await noneone.signIn({ username: url, password: 'k' })
  const files = await pages([1.2 * MB, 1.2 * MB, 1.2 * MB, 1.2 * MB])
  await assert.rejects(upload(files, 7), /falló la tanda/)
  const res = await upload(files, 7)
  assert.equal(res.id, 'cap1')
  assert.equal(log.filter((l) => l === 'init').length, 1, 'no se vuelve a crear el envío')
  assert.equal(log.filter((l) => l.includes('@1:')).length, 1, 'la tanda ya subida no se repite')
  assert.equal(log.filter((l) => l.includes('@3:')).length, 2, 'solo se repite la que falló')
  noneone.signOut()
})

test('NoneOne: una página de más de 3,5 MB se avisa antes de subir nada', async (t) => {
  const { url, log } = await fakeServer(t)
  await noneone.signIn({ username: url, password: 'k' })
  await assert.rejects(upload(await pages([4 * MB, 0.3 * MB]), 9), (e) => e.code === 'noneone.too_large' && /Una sola página/.test(e.message))
  assert.deepEqual(log, [])
  noneone.signOut()
})

test('packPages: recomprime solo las páginas que pasan del límite y avisa si no caben', async () => {
  const fake = (sizes) => ({
    convertAll: async (files) => files.map((f, i) => ({ path: `/c/${i}.webp`, name: `${i}.webp`, type: 'image/webp', size: sizes[i] })),
  })
  const calls = []
  const toWebp = async (f, opts) => { calls.push(opts.quality); return { path: '/c/x.webp', name: 'x.webp', type: 'image/webp', size: opts.quality <= 0.7 ? 2 * MB : 4 * MB } }
  const out = await packPages([{ name: 'a' }, { name: 'b' }], { ...fake([1 * MB, 5 * MB]), toWebp })
  assert.deepEqual(out.map((f) => f.size), [1 * MB, 2 * MB])
  assert.deepEqual(calls, [0.75, 0.7]) // se detuvo en cuanto cupo
  await assert.rejects(
    packPages([{ name: 'z' }], { ...fake([9 * MB]), toWebp: async () => ({ size: 8 * MB }) }),
    (e) => e.code === 'noneone.page_too_large' && /página 1/.test(e.message),
  )
})
