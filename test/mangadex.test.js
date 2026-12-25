const test = require('node:test')
const assert = require('node:assert/strict')
const store = require('../src/main/store')

const UUID = '56efe728-4254-46b3-8b7c-1f3a0dc7a7a9'
const token = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

function fakeStore(t) {
  const data = {}
  t.mock.method(store, 'get', (k) => data[k])
  t.mock.method(store, 'set', (k, v) => { data[k] = v })
  t.mock.method(store, 'getSecret', (k) => data[`secret:${k}`])
  t.mock.method(store, 'setSecret', (k, v) => { data[`secret:${k}`] = v })
  t.mock.method(store, 'deleteSecret', (k) => { delete data[`secret:${k}`] })
  return data
}

test('MangaDex: si el perfil falla, la sesión usa el usuario escrito', async (t) => {
  fakeStore(t)
  t.mock.method(global, 'fetch', async (url) => String(url).endsWith('/token') ? json({ access_token: 'a.b.c' }) : json({}, 500))
  const mangadex = require('../src/main/platforms/mangadex')
  const res = await mangadex.signIn({ username: 'lunar', password: 'p', clientId: 'c', clientSecret: 's' })
  assert.equal(res.user.username, 'lunar')
})

test('MangaDex: una sesión vieja guardada con null se repara', (t) => {
  const data = fakeStore(t)
  data['secret:mangadexAccessToken'] = token({ preferred_username: 'lunar' })
  data.mangadexUser = { id: null, username: null, email: null }
  const mangadex = require('../src/main/platforms/mangadex')
  assert.equal(mangadex.status().user.username, 'lunar')
  assert.equal(data.mangadexUser.username, 'lunar')
})

test('MangaDex: busca por título o URL sin sesión y devuelve una lista', async (t) => {
  fakeStore(t)
  const urls = []
  const manga = { id: UUID, attributes: { title: { en: 'Gimai' } } }
  t.mock.method(global, 'fetch', async (url) => { urls.push(String(url)); return json({ data: String(url).includes('?title=') ? [manga] : manga }) })
  const mangadex = require('../src/main/platforms/mangadex')
  assert.equal((await mangadex.searchManga('gimai'))[0].title, 'Gimai')
  assert.equal((await mangadex.searchManga(`https://mangadex.org/title/${UUID}/gimai`))[0].id, UUID)
  assert.ok(urls[1].endsWith(`/manga/${UUID}`))
})

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { validateChapterInput, imageSize } = require('../src/main/utils/mangadex-validator')

const GROUP_UUID = '11111111-2222-3333-4444-555555555555'
const jwt = (secondsLeft) => token({ exp: Math.floor(Date.now() / 1000) + secondsLeft })
const draft = { chapter: '6', translatedLanguage: 'es-la', accepted: true, groups: [GROUP_UUID] }

function pages(t, count) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return Array.from({ length: count }, (_, i) => {
    const file = path.join(dir, `p${i}.png`)
    fs.writeFileSync(file, `pagina ${i}`)
    return { path: file, type: 'image/png', size: fs.statSync(file).size }
  })
}

/** API falsa de subida. `failPage` hace que la segunda tanda se rechace. */
function fakeApi(t, { failPage = false, active = null } = {}) {
  const calls = []
  t.mock.method(global, 'fetch', async (url, opts = {}) => {
    const u = new URL(String(url))
    const method = opts.method || 'GET'
    calls.push({ method, path: u.pathname, body: opts.body, headers: opts.headers })
    if (u.pathname.endsWith('/token')) return json({ access_token: jwt(900), refresh_token: 'r2' })
    if (u.pathname === '/upload') return active ? json({ data: { id: active } }) : json({ errors: [] }, 404)
    if (u.pathname === '/upload/begin') return json({ data: { id: 'S' } })
    if (u.pathname === '/upload/S/commit') return json({ data: { id: 'CAP' } })
    if (u.pathname === '/upload/S' && method === 'POST') {
      const names = [...Buffer.from(opts.body).toString('latin1').matchAll(/filename="([^"]+)"/g)].map((m) => m[1])
      if (failPage && names.includes('011.png')) return json({ data: [], errors: [{ detail: 'Imagen rota.' }] })
      return json({ data: names.reverse().map((n) => ({ id: `id-${n}`, attributes: { originalFileName: n } })) })
    }
    return json({ result: 'ok' })
  })
  return calls
}

test('MangaDex: un token vencido se renueva solo, una vez', async (t) => {
  const data = fakeStore(t)
  Object.assign(data, { 'secret:mangadexAccessToken': jwt(-5), 'secret:mangadexRefreshToken': 'r1' })
  const calls = fakeApi(t)
  const mangadex = require('../src/main/platforms/mangadex')
  await Promise.all([mangadex.withSession(async () => 1), mangadex.withSession(async () => 2)])
  assert.equal(calls.length, 1)
  assert.equal(data['secret:mangadexRefreshToken'], 'r2')
})

test('MangaDex: si no deja renovar, se cierra la sesión', async (t) => {
  const data = fakeStore(t)
  Object.assign(data, { 'secret:mangadexAccessToken': jwt(-5), 'secret:mangadexRefreshToken': 'r1' })
  t.mock.method(global, 'fetch', async () => json({ error: 'invalid_grant' }, 400))
  const mangadex = require('../src/main/platforms/mangadex')
  await assert.rejects(mangadex.withSession(async () => 1), { code: 'mangadex.session_expired' })
  assert.equal(mangadex.status().loggedIn, false)
})

test('MangaDex: sube por tandas de 10 y confirma en el orden de lectura', async (t) => {
  const data = fakeStore(t)
  data['secret:mangadexAccessToken'] = jwt(900)
  const calls = fakeApi(t)
  const mangadex = require('../src/main/platforms/mangadex')
  const res = await mangadex.uploadChapter({}, { workId: UUID, chapter: draft, files: pages(t, 12) })
  assert.equal(res.url, 'https://mangadex.org/chapter/CAP')
  assert.deepEqual(JSON.parse(calls.find((c) => c.path === '/upload/begin').body), { manga: UUID, groups: [GROUP_UUID] })
  assert.equal(calls.filter((c) => c.path === '/upload/S').length, 2)
  assert.ok(calls.every((c) => !c.headers?.['Content-Length']))
  const commit = JSON.parse(calls.find((c) => c.path.endsWith('/commit')).body)
  assert.deepEqual(commit.chapterDraft, { volume: null, chapter: '6', title: null, translatedLanguage: 'es-la' })
  assert.deepEqual(commit.pageOrder.slice(0, 2), ['id-001.png', 'id-002.png'])
  assert.equal(commit.pageOrder[11], 'id-012.png')
})

test('MangaDex: si una página falla, descarta la subida', async (t) => {
  const data = fakeStore(t)
  data['secret:mangadexAccessToken'] = jwt(900)
  const calls = fakeApi(t, { failPage: true })
  const mangadex = require('../src/main/platforms/mangadex')
  await assert.rejects(mangadex.uploadChapter({}, { workId: UUID, chapter: draft, files: pages(t, 11) }), /página 11\. Imagen rota/)
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.path === '/upload/S'))
  assert.ok(!calls.some((c) => c.path.endsWith('/commit')))
})

test('MangaDex: no descarta una subida abierta desde la web', async (t) => {
  const data = fakeStore(t)
  data['secret:mangadexAccessToken'] = jwt(900)
  const calls = fakeApi(t, { active: 'de-la-web' })
  const mangadex = require('../src/main/platforms/mangadex')
  await assert.rejects(mangadex.uploadChapter({}, { workId: UUID, chapter: draft, files: pages(t, 1) }), { code: 'mangadex.busy' })
  assert.equal(calls.length, 1)
})

test('MangaDex: reglas del capítulo y de las páginas', () => {
  const errors = (chapter, files) => validateChapterInput({ ...draft, ...chapter }, files).errors.join(' ')
  assert.equal(errors({}), '')
  assert.equal(errors({ chapter: '1.5' }), '')
  assert.equal(errors({ oneshot: true, chapter: '' }), '')
  assert.match(errors({ chapter: '06' }), /ceros/)
  assert.match(errors({ volume: '01' }), /tomo/)
  assert.match(errors({ title: 'Cap 6: inicio' }), /nombre/)
  assert.match(errors({ accepted: false }), /condiciones/)
  assert.match(errors({}, [{ type: 'image/webp', size: 1 }]), /formato/)
  assert.match(errors({}, [{ type: 'image/png', size: 21 * 1024 * 1024 }]), /20 MB/)
  assert.match(errors({}, [{ type: 'image/png', size: 1, width: 800, height: 12000 }]), /10000/)
  const gif = Buffer.from('GIF89a\x20\x03\x00\x05', 'latin1')
  assert.deepEqual(imageSize(gif), { width: 800, height: 1280 })
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x05, 0x00, 0x03, 0x20, 0])
  assert.deepEqual(imageSize(jpg), { width: 800, height: 1280 })
})

test('MangaDex: la renovación se identifica con su User-Agent', async (t) => {
  const data = fakeStore(t)
  Object.assign(data, { 'secret:mangadexAccessToken': jwt(-5), 'secret:mangadexRefreshToken': 'r1' })
  let agent
  t.mock.method(global, 'fetch', async (url, opts) => { agent = opts.headers['User-Agent']; return json({ access_token: jwt(900) }) })
  await require('../src/main/platforms/mangadex').withSession(async () => 1)
  assert.match(agent, /^CapiDeck\//)
})

test('MangaDex: el aviso de Discord enlaza el capítulo (o el oneshot) y lleva portada', async () => {
  const announce = require('../src/main/announce')
  const mangadex = require('../src/main/platforms/mangadex')
  const lookup = async () => ({ work: { type: 'manga', status: 'ongoing', coverUrl: 'https://uploads.mangadex.org/covers/a/b.512.jpg' } })
  const entry = { platform: 'mangadex', workId: UUID, workTitle: 'Obra', number: 1, url: 'https://mangadex.org/chapter/CAP' }
  const one = await announce.compose({ workTitle: 'Obra', entries: [entry] }, lookup)
  assert.deepEqual(one.links, [{ name: 'MangaDex', url: 'https://mangadex.org/chapter/CAP' }])
  assert.match(one.cover, /512\.jpg$/)
  const shot = await announce.compose({ workTitle: 'Obra', entries: [{ ...entry, number: null, oneshot: true }] }, lookup)
  const message = require('../src/main/discord').buildMessage(shot, {})
  assert.match(message.embeds[0].description, /Oneshot · ya disponible/)
  assert.doesNotMatch(JSON.stringify(message), /NaN/)
  assert.ok(mangadex.mangaCard)
})
