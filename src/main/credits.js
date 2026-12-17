/**
 * Hojas de créditos: hasta 3 imágenes que se añaden al final de cada capítulo (si el uploader lo activa),
 * para no tener que meterlas a mano. Se copian a userData/credits: siguen ahí aunque se mueva o borre el original.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { pathToFileURL } = require('node:url')
const store = require('./store')
const { IMAGE_TYPES, MAX_IMAGE_BYTES } = require('./files')

const MAX_SHEETS = 3
const KEY = 'creditSheets'
let dir = null

function init(userData) { dir = path.join(userData, 'credits') }
const folder = () => {
  if (!dir) throw new Error('Las hojas de créditos no están listas todavía.')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const saved = () => (Array.isArray(store.get(KEY)) ? store.get(KEY) : [])

/** Hojas que existen de verdad en disco (si alguien borra el archivo, se descarta sola). */
function list() {
  const out = []
  for (const s of saved()) {
    const file = path.join(folder(), String(s.file || ''))
    if (!/^[\w-]+\.[a-z0-9]+$/i.test(String(s.file || '')) || !fs.existsSync(file)) continue
    out.push({ id: String(s.id), name: String(s.name || s.file), path: file, url: pathToFileURL(file).href, size: fs.statSync(file).size })
  }
  return out
}

const paths = () => list().map((s) => s.path)

function persist(items) {
  store.set(KEY, items.map((s) => ({ id: s.id, name: s.name, file: path.basename(s.path) })))
}

/** Añade imágenes (rutas). Devuelve { list, added, skipped: [{name, reason}] }. */
function add(files) {
  const items = list()
  const skipped = []
  let added = 0
  for (const src of Array.isArray(files) ? files : []) {
    const name = path.basename(String(src))
    const ext = path.extname(name).toLowerCase()
    if (items.length >= MAX_SHEETS) { skipped.push({ name, reason: `Máximo ${MAX_SHEETS} hojas de créditos.` }); continue }
    if (!IMAGE_TYPES[ext]) { skipped.push({ name, reason: 'No es una imagen compatible.' }); continue }
    let size
    try { size = fs.statSync(src).size } catch { skipped.push({ name, reason: 'No se pudo leer el archivo.' }); continue }
    if (size > MAX_IMAGE_BYTES) { skipped.push({ name, reason: 'Pesa demasiado.' }); continue }
    const id = crypto.randomBytes(6).toString('hex')
    const dest = path.join(folder(), `${id}${ext}`)
    fs.copyFileSync(src, dest)
    items.push({ id, name, path: dest })
    added++
  }
  persist(items)
  return { list: list(), added, skipped }
}

function remove(id) {
  const items = list()
  const gone = items.find((s) => s.id === id)
  if (gone) fs.rmSync(gone.path, { force: true })
  persist(items.filter((s) => s.id !== id))
  return list()
}

/** Mueve una hoja una posición: -1 hacia arriba, +1 hacia abajo (el orden es el de las páginas). */
function move(id, delta) {
  const items = list()
  const i = items.findIndex((s) => s.id === id)
  const j = i + (delta < 0 ? -1 : 1)
  if (i < 0 || j < 0 || j >= items.length) return items
  ;[items[i], items[j]] = [items[j], items[i]]
  persist(items)
  return list()
}

module.exports = { MAX_SHEETS, init, list, paths, add, remove, move }
