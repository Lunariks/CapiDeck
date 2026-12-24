const { safeStorage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

let file = null
let data = {}

function init(userDataDir) {
  file = path.join(userDataDir, 'config.json')
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    data = {}
  }
  if (!Array.isArray(data.profiles)) data.profiles = []
}

function save() {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
}

function get(k) { return data[k] }
function set(k, v) { data[k] = v; save() }

function isEncryptionAvailable() {
  try { return safeStorage.isEncryptionAvailable() } catch { return false }
}

/** Las API keys se guardan cifradas con el almacén seguro del sistema (DPAPI en Windows). */
function encodeKey(key) {
  return isEncryptionAvailable()
    ? { keyEnc: safeStorage.encryptString(key).toString('base64') }
    : { keyPlain: key }
}

function decodeKey(p) {
  if (p.keyEnc) {
    try { return safeStorage.decryptString(Buffer.from(p.keyEnc, 'base64')) } catch { return null }
  }
  return p.keyPlain || null
}

/* ---------- Scans (perfiles) ----------
   Cada perfil: { id (id del scan), name, slug, url, prefix, keyName, scopes, expiresAt,
                  status: 'ok' | 'invalid', addedAt, keyEnc | keyPlain } */

/** Clave de la versión 1.0 (una sola, sin datos del scan) pendiente de migrar. */
function takeLegacyKey() {
  const legacy = data.apiKey ? decodeKey({ keyEnc: data.apiKey }) : data.apiKeyPlain || null
  return legacy
}

function clearLegacyKey() {
  delete data.apiKey
  delete data.apiKeyPlain
  save()
}

/** Datos públicos del perfil: nunca incluye la clave. */
function publicProfile(p) {
  const { keyEnc, keyPlain, ...rest } = p
  return rest
}

function listProfiles() {
  return data.profiles.map(publicProfile)
}

function getProfile(id) {
  return data.profiles.find((p) => p.id === id) || null
}

function getProfileKey(id) {
  const p = getProfile(id)
  return p ? decodeKey(p) : null
}

const SCAN_LOGO_KEYS = [
  'fullLogo', 'logoFull', 'scanLogoUrl', 'scanLogo',
  'logoUrl', 'logo', 'logo_url', 'imageUrl', 'image',
  'avatarUrl', 'avatar', 'avatar_url', 'iconUrl', 'icon',
]

function pickScanLogo(scan) {
  if (!scan || typeof scan !== 'object') return null
  for (const k of SCAN_LOGO_KEYS) {
    const raw = scan[k]
    const v = typeof raw === 'string' ? raw : (raw && typeof raw === 'object' ? raw.url || raw.src || raw.path : '')
    const clean = String(v || '').trim()
    if (!clean) continue
    if (/^https?:\/\//i.test(clean) || clean.startsWith('data:')) return clean
    if (clean.startsWith('//')) return `https:${clean}`
    if (scan.url && clean.startsWith('/')) {
      try { return new URL(clean, scan.url).href } catch { /* ignorar */ }
    }
  }
  return null
}

/** Agrega o reemplaza (mismo scan) un perfil a partir de la respuesta de GET /me. */
function upsertProfile(key, me) {
  const existing = getProfile(me.scan.id)
  const logo = pickScanLogo(me.scan) || existing?.logo || null
  const profile = {
    id: me.scan.id,
    name: me.scan.name,
    slug: me.scan.slug,
    url: me.scan.url,
    logo,
    prefix: me.key.prefix,
    keyName: me.key.name,
    scopes: me.key.scopes,
    expiresAt: me.key.expiresAt,
    status: 'ok',
    addedAt: existing?.addedAt || new Date().toISOString(),
    ...encodeKey(key),
  }
  if (existing) data.profiles[data.profiles.indexOf(existing)] = profile
  else data.profiles.push(profile)
  save()
  return { profile: publicProfile(profile), replaced: Boolean(existing) }
}

function updateProfile(id, patch) {
  const p = getProfile(id)
  if (!p) return null
  Object.assign(p, patch)
  save()
  return publicProfile(p)
}

function removeProfile(id) {
  data.profiles = data.profiles.filter((p) => p.id !== id)
  if (data.activeScanId === id) data.activeScanId = data.profiles[0]?.id ?? null
  save()
}

function getActiveId() {
  if (data.activeScanId != null && getProfile(data.activeScanId)) return data.activeScanId
  return data.profiles[0]?.id ?? null
}

function setActiveId(id) {
  data.activeScanId = id
  save()
}

/* ---------- Secretos (sesiones de otras plataformas) ----------
   Se guardan cifrados igual que las API keys, en data.secrets[nombre]. */

function getSecret(name) {
  const s = data.secrets?.[name]
  return s ? decodeKey(s) : null
}

function setSecret(name, value) {
  if (!data.secrets || typeof data.secrets !== 'object') data.secrets = {}
  if (value == null || value === '') delete data.secrets[name]
  else data.secrets[name] = encodeKey(String(value))
  save()
}

const deleteSecret = (name) => setSecret(name, null)

/** Borra ajustes y secretos que ya no se usan (sin descifrar nada). Solo escribe si había algo. */
function forget(keys = [], secrets = []) {
  let changed = false
  for (const k of keys) if (k in data) { delete data[k]; changed = true }
  for (const s of secrets) if (data.secrets && s in data.secrets) { delete data.secrets[s]; changed = true }
  if (changed) save()
  return changed
}

/**
 * Migra la configuración de CapiUploader a CapiDeck si es necesario.
 * Si no existe config.json en CapiDeck pero existe en CapiUploader,
 * se copia automáticamente para conservar sesiones y claves cifradas (DPAPI).
 */
function migrateConfig() {
  const fs = require('node:fs')
  const path = require('node:path')
  const APP_DATA_CAPIUploader = path.join(process.env.APPDATA || '', 'CapiUploader')
  const APP_DATA_CapiDeck = path.join(process.env.APPDATA || '', 'CapiDeck')
  const configDeck = path.join(APP_DATA_CapiDeck, 'config.json')
  const configUploader = path.join(APP_DATA_CAPIUploader, 'config.json')

  if (fs.existsSync(configDeck)) {
    return false
  }
  if (fs.existsSync(configUploader)) {
    if (!fs.existsSync(APP_DATA_CapiDeck)) {
      fs.mkdirSync(APP_DATA_CapiDeck, { recursive: true })
    }
    fs.copyFileSync(configUploader, configDeck)
    return true
  }
  return false
}

module.exports = {
  init, get, set, isEncryptionAvailable,
  getSecret, setSecret, deleteSecret, forget,
  takeLegacyKey, clearLegacyKey,
  listProfiles, getProfile, getProfileKey, pickScanLogo, upsertProfile, updateProfile, removeProfile,
  getActiveId, setActiveId,
  migrateConfig
}
