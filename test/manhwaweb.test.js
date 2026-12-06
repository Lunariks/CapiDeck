const { test } = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')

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
