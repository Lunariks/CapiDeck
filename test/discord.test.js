const test = require('node:test')
const assert = require('node:assert/strict')
const discord = require('../src/main/discord')

const URL_OK = 'https://discord.com/api/webhooks/123/abc-DEF_9'

test('Discord: la prueba envía el aviso sin menciones y falla si Discord lo rechaza', async (t) => {
  const calls = []
  let status = 204
  t.mock.method(global, 'fetch', async (url, opts) => { calls.push([url, JSON.parse(opts.body)]); return new Response(null, { status }) })
  await discord.sendTest(URL_OK)
  assert.equal(calls[0][0], URL_OK)
  assert.deepEqual(calls[0][1].allowed_mentions, { parse: [] })
  status = 404
  await assert.rejects(discord.sendTest(URL_OK), /404/)
  await assert.rejects(discord.sendTest(undefined), /no es un webhook/)
  await assert.rejects(discord.sendTest('https://example.com/api/webhooks/1/a'), /no es un webhook/)
  assert.equal(calls.length, 2)
})

test('Discord: el aviso de capítulo lleva obra, número y plataforma', () => {
  const embed = discord.chapterEmbed({ workTitle: 'Obra', chapter: { number: 3 }, platform: 'LectorXD', scheduled: true })
  assert.equal(embed.description, 'Obra — Capítulo 3')
  assert.equal(embed.fields[0].value, 'LectorXD')
  assert.match(embed.title, /programado/)
  assert.equal(embed.url, undefined)
})
