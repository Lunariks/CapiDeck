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
