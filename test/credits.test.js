const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capi-credits-'))
const store = require('../src/main/store')
store.init(dir)
const credits = require('../src/main/credits')
credits.init(dir)

const png = (name) => {
  const p = path.join(dir, name)
  fs.writeFileSync(p, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
  return p
}

test('Créditos: guarda copias, máximo 3, y las rechazadas se explican', () => {
  const r = credits.add([png('a.png'), png('b.png'), path.join(dir, 'x.txt'), png('c.png'), png('d.png')])
  assert.equal(r.list.length, 3)
  assert.equal(r.added, 3)
  assert.deepEqual(r.skipped.map((s) => s.name), ['x.txt', 'd.png'])
  assert.ok(r.list.every((s) => fs.existsSync(s.path) && s.path.startsWith(path.join(dir, 'credits'))))
  assert.equal(credits.add([png('e.png')]).list.length, 3, 'con 3 no entra otra')
})

test('Créditos: el orden se puede cambiar y quitar libera el espacio', () => {
  const [a, b, c] = credits.list()
  assert.deepEqual(credits.move(a.id, 1).map((s) => s.id), [b.id, a.id, c.id])
  assert.deepEqual(credits.move(b.id, -1).map((s) => s.id), [b.id, a.id, c.id], 'la primera no sube más')
  assert.deepEqual(credits.paths(), [b.path, a.path, c.path])
  const left = credits.remove(a.id)
  assert.equal(left.length, 2)
  assert.equal(fs.existsSync(a.path), false)
  assert.equal(credits.add([png('f.png')]).list.length, 3)
})

test('Créditos: una hoja borrada del disco se descarta sola', () => {
  const [first, ...rest] = credits.list()
  fs.rmSync(first.path)
  assert.deepEqual(credits.list().map((s) => s.id), rest.map((s) => s.id))
})
