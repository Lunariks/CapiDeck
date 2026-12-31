/**
 * Hojas de créditos (inicio y finales): hasta 3 imágenes por sección y alcance (scan u obra),
 * con posición independiente para cada hoja de inicio (primera página o después de la página X)
 * y posición fija al final para las hojas de créditos finales.
 * Se copian o generan dentro de userData/credits para seguir disponibles aunque se mueva el original.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { pathToFileURL } = require('node:url')
const store = require('./store')
const { IMAGE_TYPES, MAX_IMAGE_BYTES } = require('./files')
const { encodePsdDetailed } = require('./psd-writer')

const MAX_SHEETS = 3
const MAX_PRESETS = 30
const KEY = 'creditSheets'
const PRESETS_KEY = 'creditPresets'
const DEFAULT_LINKS_KEY = 'creditDefaultLinks'
const ALLOWED_LINK_TYPES = new Set(['web', 'discord', 'facebook', 'kofi', 'patreon'])
const TMP_MAX_AGE_MS = 24 * 60 * 60 * 1000
const ALLOWED_SLOTS = new Set(['start', 'end'])
const ALLOWED_SCOPES = new Set(['scan', 'work'])
const GENERATED_FORMATS = {
  png: { ext: '.png', mime: 'image/png' },
  webp: { ext: '.webp', mime: 'image/webp' },
}

let dir = null

function init(userData) { dir = path.join(userData, 'credits') }
const folder = () => {
  if (!dir) throw new Error('Las hojas de créditos no están listas todavía.')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const tmpFolder = () => {
  const t = path.join(folder(), 'tmp')
  fs.mkdirSync(t, { recursive: true })
  return t
}

const saved = () => (Array.isArray(store.get(KEY)) ? store.get(KEY) : [])

function normalizeSlot(slot) {
  return ALLOWED_SLOTS.has(slot) ? slot : 'end'
}

function normalizeScope(scope, scopeKey) {
  if (!scopeKey) return 'scan'
  return ALLOWED_SCOPES.has(scope) ? scope : 'scan'
}

function normalizePosition(slot, position, afterPage) {
  if (slot !== 'start') return { position: 'last', afterPage: 1 }
  if (position === 'after') {
    const n = Math.floor(Number(afterPage))
    return { position: 'after', afterPage: Number.isFinite(n) && n >= 1 ? n : 1 }
  }
  return { position: 'first', afterPage: 1 }
}

function sanitizeScopeKey(scopeKey) {
  return String(scopeKey || '').trim().slice(0, 180)
}

function sanitizeTemplate(template) {
  if (!template || typeof template !== 'object') return null
  try {
    return JSON.parse(JSON.stringify(template))
  } catch {
    return null
  }
}

function hydrateEntry(s) {
  const fileName = String(s?.file || '')
  if (!/^[\w-]+\.[a-z0-9]+$/i.test(fileName)) return null
  const file = path.join(folder(), fileName)
  if (!fs.existsSync(file)) return null
  const slot = normalizeSlot(s.slot)
  const scopeKey = sanitizeScopeKey(s.scopeKey)
  const scope = normalizeScope(s.scope, scopeKey)
  const pos = normalizePosition(slot, s.position, s.afterPage)
  return {
    id: String(s.id),
    name: String(s.name || fileName),
    file: fileName,
    path: file,
    url: pathToFileURL(file).href,
    size: fs.statSync(file).size,
    slot,
    position: pos.position,
    afterPage: pos.afterPage,
    scope,
    scopeKey,
    template: s.template && typeof s.template === 'object' ? s.template : null,
  }
}

function allEntries() {
  const out = []
  for (const s of saved()) {
    const h = hydrateEntry(s)
    if (h) out.push(h)
  }
  return out
}

function matchesFilter(entry, filter) {
  if (!filter) return entry.scopeKey === ''
  if (filter.all) return !filter.slot || entry.slot === filter.slot
  if (filter.slot && entry.slot !== normalizeSlot(filter.slot)) return false
  if (Array.isArray(filter.scopeKeys)) {
    const keys = new Set(filter.scopeKeys.map(sanitizeScopeKey))
    return keys.has(entry.scopeKey)
  }
  if (filter.scopeKey !== undefined) {
    return entry.scopeKey === sanitizeScopeKey(filter.scopeKey)
  }
  return true
}

/** Hojas que existen de verdad en disco (si alguien borra el archivo, se descarta sola). */
function list(filter = null) {
  return allEntries().filter((e) => matchesFilter(e, filter))
}

const paths = (filter = null) => list(filter).map((s) => s.path)

function persist(items) {
  store.set(KEY, items.map((s) => {
    const slot = normalizeSlot(s.slot)
    const scopeKey = sanitizeScopeKey(s.scopeKey)
    const scope = normalizeScope(s.scope, scopeKey)
    const pos = normalizePosition(slot, s.position, s.afterPage)
    return {
      id: s.id,
      name: s.name,
      file: s.file || path.basename(s.path),
      slot,
      position: pos.position,
      afterPage: pos.afterPage,
      scope,
      scopeKey,
      template: sanitizeTemplate(s.template),
    }
  }))
}

function groupCount(items, slot, scopeKey) {
  return items.filter((s) => s.slot === slot && s.scopeKey === scopeKey).length
}

/** Añade imágenes (rutas). Devuelve { list, added, skipped: [{name, reason}] }. */
function add(files, opts = {}) {
  const items = allEntries()
  const slot = normalizeSlot(opts.slot)
  const scopeKey = sanitizeScopeKey(opts.scopeKey)
  const scope = normalizeScope(opts.scope, scopeKey)
  const pos = normalizePosition(slot, opts.position, opts.afterPage)
  const skipped = []
  let added = 0
  for (const src of Array.isArray(files) ? files : []) {
    const name = path.basename(String(src))
    const ext = path.extname(name).toLowerCase()
    if (groupCount(items, slot, scopeKey) >= MAX_SHEETS) {
      skipped.push({ name, reason: `Máximo ${MAX_SHEETS} hojas de créditos en esta sección.` })
      continue
    }
    if (!IMAGE_TYPES[ext]) {
      skipped.push({ name, reason: 'No es una imagen compatible.' })
      continue
    }
    let size
    try { size = fs.statSync(src).size } catch {
      skipped.push({ name, reason: 'No se pudo leer el archivo.' })
      continue
    }
    if (size > MAX_IMAGE_BYTES) {
      skipped.push({ name, reason: 'Pesa demasiado.' })
      continue
    }
    const id = crypto.randomBytes(6).toString('hex')
    const fileName = `${id}${ext}`
    const dest = path.join(folder(), fileName)
    fs.copyFileSync(src, dest)
    items.push({
      id,
      name,
      file: fileName,
      path: dest,
      url: pathToFileURL(dest).href,
      size,
      slot,
      position: pos.position,
      afterPage: pos.afterPage,
      scope,
      scopeKey,
      template: null,
    })
    added++
  }
  persist(items)
  const filter = opts.filter || (opts.scopeKey !== undefined ? { scopeKey } : null)
  return { list: list(filter), added, skipped }
}

function pruneTmp(now = Date.now()) {
  if (!dir) return
  const t = path.join(dir, 'tmp')
  if (!fs.existsSync(t)) return
  for (const name of fs.readdirSync(t)) {
    const p = path.join(t, name)
    try {
      const st = fs.statSync(p)
      if (now - st.mtimeMs > TMP_MAX_AGE_MS) fs.rmSync(p, { force: true })
    } catch { /* se ignora */ }
  }
}

function decodeImageBuffer(dataUrl, bytes, format) {
  const fmtKey = String(format || '').toLowerCase() === 'png' ? 'png' : 'webp'
  if (bytes) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
    if (!buf.length) throw new Error('La hoja generada está vacía.')
    return { buf, ext: GENERATED_FORMATS[fmtKey].ext }
  }
  const m = /^data:image\/(png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || ''))
  if (!m) throw new Error('Formato de imagen generado no válido (usa PNG o WebP).')
  const detected = m[1].toLowerCase()
  const buf = Buffer.from(m[2], 'base64')
  if (!buf.length) throw new Error('La hoja generada está vacía.')
  return { buf, ext: GENERATED_FORMATS[detected].ext }
}

function cleanSheetName(name, slot, ext) {
  const base = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  const fallback = slot === 'start' ? 'Créditos inicio' : 'Créditos finales'
  const stem = (base || fallback).replace(/\.(png|webp|jpg|jpeg)$/i, '')
  return `${stem}${ext}`
}

/**
 * Guarda una hoja generada desde el editor <canvas> (PNG/WebP).
 * Con temporary: true se almacena en userData/credits/tmp para un capítulo puntual (sin alterar la lista).
 */
function saveGenerated(payload = {}) {
  const slot = normalizeSlot(payload.slot)
  const scopeKey = sanitizeScopeKey(payload.scopeKey)
  const scope = normalizeScope(payload.scope, scopeKey)
  const pos = normalizePosition(slot, payload.position, payload.afterPage)
  const { buf, ext } = decodeImageBuffer(payload.dataUrl, payload.bytes, payload.format)
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('La hoja generada supera el tamaño máximo permitido.')
  const name = cleanSheetName(payload.name, slot, ext)
  const id = crypto.randomBytes(6).toString('hex')
  const fileName = `${id}${ext}`

  if (payload.temporary) {
    pruneTmp()
    const dest = path.join(tmpFolder(), fileName)
    fs.writeFileSync(dest, buf)
    return {
      id,
      name,
      path: dest,
      url: pathToFileURL(dest).href,
      size: buf.length,
      slot,
      position: pos.position,
      afterPage: pos.afterPage,
      scope,
      scopeKey,
      temporary: true,
    }
  }

  const items = allEntries()
  if (groupCount(items, slot, scopeKey) >= MAX_SHEETS) {
    throw new Error(`Máximo ${MAX_SHEETS} hojas de créditos en esta sección. Quita una para guardar esta.`)
  }
  const dest = path.join(folder(), fileName)
  fs.writeFileSync(dest, buf)
  const sheet = {
    id,
    name,
    file: fileName,
    path: dest,
    url: pathToFileURL(dest).href,
    size: buf.length,
    slot,
    position: pos.position,
    afterPage: pos.afterPage,
    scope,
    scopeKey,
    template: sanitizeTemplate(payload.template),
  }
  items.push(sheet)
  persist(items)
  const filter = payload.filter || (payload.scopeKey !== undefined ? { scopeKey } : null)
  return { list: list(filter), sheet }
}

function updatePosition(id, { position, afterPage } = {}, filter = null) {
  const items = allEntries()
  const target = items.find((s) => s.id === String(id))
  if (target) {
    const pos = normalizePosition(target.slot, position, afterPage)
    target.position = pos.position
    target.afterPage = pos.afterPage
    persist(items)
  }
  return list(filter)
}

function remove(id, filter = null) {
  const items = allEntries()
  const gone = items.find((s) => s.id === String(id))
  if (gone) fs.rmSync(gone.path, { force: true })
  persist(items.filter((s) => s.id !== String(id)))
  return list(filter)
}

/** Mueve una hoja una posición dentro de su mismo grupo (slot + alcance): -1 arriba, +1 abajo. */
function move(id, delta, filter = null) {
  const items = allEntries()
  const i = items.findIndex((s) => s.id === String(id))
  if (i < 0) return list(filter)
  const target = items[i]
  const step = delta < 0 ? -1 : 1
  let j = i + step
  while (j >= 0 && j < items.length) {
    if (items[j].slot === target.slot && items[j].scopeKey === target.scopeKey) break
    j += step
  }
  if (j < 0 || j >= items.length) return list(filter)
  ;[items[i], items[j]] = [items[j], items[i]]
  persist(items)
  return list(filter)
}

/** Verifica que una ruta de hoja de créditos resida dentro de userData/credits (o /tmp) y exista. */
function isSafeCreditPath(p) {
  if (!dir || typeof p !== 'string' || !p.trim()) return false
  const root = path.resolve(dir)
  const resolved = path.resolve(p)
  const rel = path.relative(root, resolved)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false
  try {
    return fs.statSync(resolved).isFile()
  } catch {
    return false
  }
}

/**
 * Inserta las hojas de créditos respetando el orden de las páginas originales y la posición de cada hoja:
 *  - slot 'start' + position 'first': al inicio (en orden)
 *  - slot 'start' + position 'after': después de la página original `afterPage` (acotada a 1..N)
 *  - slot 'end' (position 'last'): siempre al final (en orden)
 */
function applyCredits(entries, sheets) {
  const base = Array.isArray(entries) ? entries.slice() : []
  const valid = (Array.isArray(sheets) ? sheets : []).filter((s) => s && s.path)
  if (!valid.length) return base

  const first = []
  const afterMap = new Map()
  const last = []

  for (const s of valid) {
    const item = { path: String(s.path), single: false }
    const slot = normalizeSlot(s.slot)
    if (slot === 'start') {
      const pos = normalizePosition('start', s.position, s.afterPage)
      if (pos.position === 'after' && base.length > 0) {
        const idx = Math.min(Math.max(1, pos.afterPage), base.length)
        if (!afterMap.has(idx)) afterMap.set(idx, [])
        afterMap.get(idx).push(item)
      } else {
        first.push(item)
      }
    } else {
      last.push(item)
    }
  }

  const out = [...first]
  base.forEach((entry, i) => {
    out.push(entry)
    const inserted = afterMap.get(i + 1)
    if (inserted) out.push(...inserted)
  })
  out.push(...last)
  return out
}

function buildDownloadBuffer(payload = {}) {
  const fmt = String(payload.format || 'webp').toLowerCase()
  if (fmt === 'psd') {
    const { buffer, textLayers, rasterFallback } = encodePsdDetailed({
      width: payload.width,
      height: payload.height,
      dpi: payload.dpi || 300,
      layers: payload.layers,
      composite: payload.composite || null,
      editableText: payload.editableText !== false,
    })
    return {
      buf: buffer,
      ext: '.psd',
      format: 'psd',
      mime: 'image/vnd.adobe.photoshop',
      report: { textLayers, rasterFallback },
    }
  }
  const { buf, ext } = decodeImageBuffer(payload.dataUrl, payload.bytes, fmt)
  return {
    buf,
    ext,
    format: ext === '.png' ? 'png' : 'webp',
    mime: ext === '.png' ? 'image/png' : 'image/webp',
    report: null,
  }
}

/* ---------- Presets reutilizables del editor ---------- */

const savedPresets = () => (Array.isArray(store.get(PRESETS_KEY)) ? store.get(PRESETS_KEY) : [])

function normalizePreset(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null
  const slot = normalizeSlot(raw.slot)
  const scopeKey = sanitizeScopeKey(raw.scopeKey)
  const scope = normalizeScope(raw.scope, scopeKey)
  const config = sanitizeTemplate(raw.config)
  if (!config) return null
  return {
    id: String(raw.id),
    name: String(raw.name || (slot === 'start' ? 'Preset inicio' : 'Preset finales')).trim().slice(0, 60),
    slot,
    scope,
    scopeKey,
    config,
    updatedAt: Number(raw.updatedAt) || 0,
  }
}

function listPresets(filter = null) {
  const all = savedPresets().map(normalizePreset).filter(Boolean)
  const filtered = all.filter((entry) => matchesFilter(entry, filter))
  return filtered.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

function savePreset(payload = {}) {
  const all = savedPresets().map(normalizePreset).filter(Boolean)
  const slot = normalizeSlot(payload.slot)
  const scopeKey = sanitizeScopeKey(payload.scopeKey)
  const scope = normalizeScope(payload.scope, scopeKey)
  const config = sanitizeTemplate(payload.config)
  if (!config) throw new Error('Configuración de preset no válida.')
  const name = String(payload.name || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!name) throw new Error('Escribe un nombre para guardar el preset.')
  const updatedAt = Date.now()
  const reqId = payload.id ? String(payload.id) : ''
  const existingIdx = reqId ? all.findIndex((p) => p.id === reqId) : -1
  let preset
  if (existingIdx >= 0) {
    preset = { ...all[existingIdx], name, slot, scope, scopeKey, config, updatedAt }
    all[existingIdx] = preset
  } else {
    if (all.length >= MAX_PRESETS) {
      throw new Error(`Máximo ${MAX_PRESETS} presets guardados. Borra uno para crear otro.`)
    }
    preset = {
      id: crypto.randomBytes(6).toString('hex'),
      name,
      slot,
      scope,
      scopeKey,
      config,
      updatedAt,
    }
    all.push(preset)
  }
  store.set(PRESETS_KEY, all)
  const filter = payload.filter || { slot, scopeKeys: [scopeKey, ''] }
  return { list: listPresets(filter), preset }
}

function deletePreset(id, filter = null) {
  const all = savedPresets().map(normalizePreset).filter(Boolean)
  const next = all.filter((p) => p.id !== String(id))
  store.set(PRESETS_KEY, next)
  return { list: listPresets(filter) }
}

/* ---------- Enlaces fijos / predeterminados (por scan o global) ---------- */

function sanitizeDefaultLinkRows(rows) {
  if (!Array.isArray(rows)) return []
  return rows.slice(0, 5).map((r) => {
    const type = ALLOWED_LINK_TYPES.has(r?.type) ? r.type : 'web'
    return {
      enabled: r?.enabled !== false,
      type,
      label: String(r?.label || '').trim().slice(0, 50),
      url: String(r?.url || '').trim().slice(0, 90),
    }
  })
}

function getDefaultLinks(scopeKey = '') {
  const raw = store.get(DEFAULT_LINKS_KEY)
  const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const key = sanitizeScopeKey(scopeKey)
  if (key && Array.isArray(map[key]) && map[key].length) {
    return { scopeKey: key, rows: sanitizeDefaultLinkRows(map[key]) }
  }
  if (Array.isArray(map.global) && map.global.length) {
    return { scopeKey: 'global', rows: sanitizeDefaultLinkRows(map.global) }
  }
  return { scopeKey: key || 'global', rows: [] }
}

function saveDefaultLinks(payload = {}) {
  const raw = store.get(DEFAULT_LINKS_KEY)
  const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
  const key = sanitizeScopeKey(payload.scopeKey) || 'global'
  const rows = sanitizeDefaultLinkRows(payload.rows)
  map[key] = rows
  if (payload.alsoGlobal || !Array.isArray(map.global) || !map.global.length) {
    map.global = rows
  }
  store.set(DEFAULT_LINKS_KEY, map)
  return { scopeKey: key, rows }
}

module.exports = {
  MAX_SHEETS,
  MAX_PRESETS,
  init,
  list,
  paths,
  add,
  saveGenerated,
  updatePosition,
  remove,
  move,
  isSafeCreditPath,
  applyCredits,
  pruneTmp,
  cleanSheetName,
  buildDownloadBuffer,
  listPresets,
  savePreset,
  deletePreset,
  getDefaultLinks,
  saveDefaultLinks,
}
