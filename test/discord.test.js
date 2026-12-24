const test = require('node:test')
const assert = require('node:assert/strict')
const discord = require('../src/main/discord')
const announce = require('../src/main/announce')

const URL_OK = 'https://discord.com/api/webhooks/123/abc-DEF_9'

function fakeStore(extra = {}) {
  const data = { discordWebhookUrl: URL_OK, discordStyle: { name: 'Mi Scan', roleId: '123456789' }, ...extra }
  announce.setDeps({ store: { get: (k) => data[k], set: (k, v) => { data[k] = v } } })
  return data
}
function fakeDiscord(t) {
  const sent = []
  const state = { status: 204 }
  t.mock.method(global, 'fetch', async (url, opts) => { sent.push(JSON.parse(opts.body)); return new Response(null, { status: state.status }) })
  return { sent, state }
}
const lookup = async (platform) => platform === 'capibara'
  ? { work: { slug: 'mi-obra', type: 'manga', status: 'ongoing', coverUrl: 'https://img/c.webp' }, scan: 'scan' }
  : { work: { slug: 'mi-obra' }, group: 7 }
const entry = (platform, number, extra = {}) => ({ platform, workId: 1, workTitle: 'Obra', number, ...extra })

test('Discord: la prueba no menciona a nadie y falla si Discord lo rechaza', async (t) => {
  const { sent, state } = fakeDiscord(t)
  await discord.sendTest(URL_OK, { roleId: '123456789' })
  assert.deepEqual(sent[0].allowed_mentions, { parse: [], roles: [] })
  assert.doesNotMatch(sent[0].content, /<@/)
  state.status = 404
  await assert.rejects(discord.sendTest(URL_OK), /404/)
  await assert.rejects(discord.sendTest('https://example.com/api/webhooks/1/a'), /no es un webhook/)
})

test('Discord: números de capítulos', () => {
  assert.equal(discord.joinNumbers([5, 3, 4, 8, 6, 7]), '3 al 8')
  assert.equal(discord.joinNumbers([7, 3, 4]), '3, 4 y 7')
  assert.equal(discord.joinNumbers([2, 1]), '1 y 2')
  assert.equal(discord.joinNumbers([19.5]), '19.5')
})

test('Discord: un capítulo en dos plataformas es un solo aviso con sus enlaces', async (t) => {
  const { sent } = fakeDiscord(t)
  fakeStore()
  announce.record(entry('capibara', 19))
  announce.record(entry('lectorxd', 19))
  assert.deepEqual(await announce.flush(lookup), { sent: 1, scheduled: 0, failed: 0 })
  const [message] = sent
  assert.match(message.content, /<@&123456789>/)
  assert.deepEqual(message.allowed_mentions.roles, ['123456789'])
  const [embed] = message.embeds
  assert.match(embed.description, /https:\/\/capibaratraductor\.com\/scan\/manga\/mi-obra\/chapters\/19/)
  assert.match(embed.description, /https:\/\/lectorxd\.com\/manga\/mi-obra\/leer\/19\?g=7/)
  assert.equal(embed.image.url, 'https://img/c.webp')
  assert.equal(embed.thumbnail, undefined)
  assert.match(embed.description, /### Cap\. 19 · ya disponible/)
  assert.match(embed.description, /-# Manga · En emisión/)
  // Sin emojis decorativos en encabezado ni cuerpo
  assert.doesNotMatch(message.content, /[📢🆕📚🟢🔵🟠⚪]/)
  assert.doesNotMatch(embed.description, /[📢🆕📚🟢🔵🟠⚪]/)
})

test('Discord: varios capítulos salen juntos y enlazan a la obra', async (t) => {
  const { sent } = fakeDiscord(t)
  fakeStore()
  for (const n of [3, 4, 5]) announce.record(entry('capibara', n))
  await announce.flush(lookup)
  assert.equal(sent.length, 1)
  assert.match(sent[0].embeds[0].description, /manga\/mi-obra\)/)
  assert.match(sent[0].embeds[0].description, /Cap\. 3 al 5/)
})

test('Discord: los programados esperan su hora, uno por fecha, y los atrasados no salen solos', async (t) => {
  const { sent, state } = fakeDiscord(t)
  const data = fakeStore()
  const at = Date.now() + 3600e3
  announce.record(entry('capibara', 1, { publishAt: new Date(at).toISOString() }))
  announce.record(entry('capibara', 2, { publishAt: new Date(at + 86400e3).toISOString() }))
  assert.deepEqual(await announce.flush(lookup), { sent: 0, scheduled: 2, failed: 0 })
  await announce.tick(at - 1000)
  assert.equal(sent.length, 0)
  await announce.tick(at + 1000)
  assert.equal(sent.length, 1)
  assert.equal(announce.list().length, 1)
  await announce.tick(at + 2 * 86400e3)
  assert.equal(sent.length, 1)
  state.status = 500
  await assert.rejects(announce.sendNow(data.announcements[0].id), /500/)
  assert.equal(announce.list()[0].late, true)
  announce.cancel(data.announcements[0].id)
  assert.equal(announce.list().length, 0)
})

test('Discord: Capibara, LectorXD y ManhwaWeb salen como tres enlaces en una sola línea', async (t) => {
  const { sent } = fakeDiscord(t)
  fakeStore()
  const three = async (platform) => (platform === 'manhwaweb' ? { work: { id: 'obra_123', coverUrl: 'https://img1mw.xyz/c.webp' } } : lookup(platform))
  for (const p of ['capibara', 'lectorxd', 'manhwaweb']) announce.record(entry(p, 5))
  await announce.flush(three)
  const line = sent[0].embeds[0].description.split('\n').find((l) => l.startsWith('**Leer en**'))
  assert.equal(line.split(' · ').length, 3)
  assert.match(line, /\[ManhwaWeb\]\(https:\/\/manhwaweb\.com\/manhwa\/obra_123\)/)
})

test('Discord: NoneOne enlaza al capítulo (/read/<id>) y, con varios, a la obra (/series/<slug>)', async (t) => {
  const { sent } = fakeDiscord(t)
  fakeStore()
  const nn = async () => ({ work: { id: 's1', slug: 'katayama-kun-meshiagare' }, baseUrl: 'https://www.noneonescan.xyz' })
  announce.record({ ...entry('noneone', 5), chapterId: '5abb6e22-5f68-45ba-806c-f7bb48304ee5' })
  await announce.flush(nn)
  let line = sent[0].embeds[0].description.split('\n').find((l) => l.startsWith('**Leer en**'))
  assert.match(line, /\[NoneOne\]\(https:\/\/www\.noneonescan\.xyz\/read\/5abb6e22-5f68-45ba-806c-f7bb48304ee5/)
  announce.record({ ...entry('noneone', 6), chapterId: 'a' })
  announce.record({ ...entry('noneone', 7), chapterId: 'b' })
  await announce.flush(nn)
  line = sent[1].embeds[0].description.split('\n').find((l) => l.startsWith('**Leer en**'))
  assert.match(line, /https:\/\/www\.noneonescan\.xyz\/series\/katayama-kun-meshiagare\)/)
})

test('Discord: ManhwaWeb resuelve portada desde lookup, evento o caché sin emojis', async (t) => {
  const { sent } = fakeDiscord(t)
  fakeStore()

  // 1) Portada con // en field cover
  const mwLookupProto = async () => ({ work: { id: 'mw_proto', cover: '//img2mw.xyz/proto.webp', type: 'manhwa', status: 'ongoing' } })
  announce.record(entry('manhwaweb', 1, { workId: 'mw_proto', workTitle: 'Serie Proto' }))
  await announce.flush(mwLookupProto)
  assert.equal(sent[0].embeds[0].image.url, 'https://img2mw.xyz/proto.webp')
  assert.doesNotMatch(sent[0].content, /[📢🆕📚🟢🔵🟠⚪]/)

  // 2) Portada llega en el evento de subida y queda en caché para futuros envíos sin portada en lookup
  announce.record(entry('manhwaweb', 2, { workId: 'mw_cached', workTitle: 'Serie Cache', cover: 'https://img2mw.xyz/cache.webp' }))
  await announce.flush(async () => ({ work: { id: 'mw_cached' } }))
  assert.equal(sent[1].embeds[0].image.url, 'https://img2mw.xyz/cache.webp')

  announce.record(entry('manhwaweb', 3, { workId: 'mw_cached', workTitle: 'Serie Cache' }))
  await announce.flush(async () => ({ work: { id: 'mw_cached' } }))
  assert.equal(sent[2].embeds[0].image.url, 'https://img2mw.xyz/cache.webp')
})
