/**
 * Reglas de MangaDex para un capítulo, antes de subirlo:
 *   - número y tomo sin ceros a la izquierda («6», no «06»); decimales para extras/omake («1.5»);
 *   - el nombre del capítulo no repite tomo ni número;
 *   - idioma y aceptación obligatorios;
 *   - páginas JPEG, PNG o GIF, hasta 20 MB y 10000 × 10000 px cada una, 300 MB en total.
 */
const MB = 1024 * 1024
const MAX_PAGE_BYTES = 20 * MB
const MAX_CHAPTER_BYTES = 300 * MB
const MAX_SIDE = 10000
const MAX_PAGES = 500
const TYPES = ['image/jpeg', 'image/png', 'image/gif']
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EXTERNAL_URL_RE = /^https?:\/\/.+/i
const NUMBER = /^(0|[1-9]\d*)(\.\d+)?$/
const NUMBER_IN_TITLE = /\b(vol(umen|ume)?|tomo|cap([ií]tulo)?|ch(apter)?)\.?\s*\d/i

/** Extrae un UUID válido de MangaDex desde un ID directo o una URL /title/<uuid>. */
function extractMangaId(raw) {
  const value = String(raw ?? '').trim()
  if (!value) return null
  const fromUrl = /\/title\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(value)?.[1]
  if (fromUrl) return fromUrl
  return UUID_RE.test(value) ? value : null
}

/** Valida los requisitos previos de destino para una subida a MangaDex. */
function validateUploadTarget({ mangaId, workId, groups = [], translatedLanguage } = {}) {
  const errors = []
  const resolvedId = extractMangaId(mangaId ?? workId)
  if (!resolvedId) {
    errors.push('El ID de la obra de MangaDex debe ser un UUID válido.')
  }
  if (!Array.isArray(groups)) {
    errors.push('La lista de grupos de MangaDex no es válida.')
  } else if (groups.some((g) => !UUID_RE.test(String(g ?? '').trim()))) {
    errors.push('Cada grupo de MangaDex debe ser un UUID válido.')
  }
  if (!String(translatedLanguage ?? '').trim()) {
    errors.push('Elige el idioma de traducción.')
  }
  return { isValid: errors.length === 0, errors, mangaId: resolvedId }
}

function validateChapterInput(chapter = {}, files = []) {
  const errors = []
  const volume = String(chapter.volume ?? '').trim()
  const number = String(chapter.chapter ?? '').trim()
  const title = String(chapter.title ?? '').trim()
  const externalUrl = String(chapter.externalUrl ?? '').trim()
  const publishAt = String(chapter.publishAt ?? '').trim()

  if (!chapter.oneshot) {
    if (!number) errors.push('Indica el número de capítulo (o marca Oneshot).')
    else if (!NUMBER.test(number)) errors.push('Número de capítulo no válido: sin ceros a la izquierda (6, no 06) y con punto para decimales (1.5).')
    if (volume && !NUMBER.test(volume)) errors.push('Número de tomo no válido: sin ceros a la izquierda (6, no 06).')
  }
  if (NUMBER_IN_TITLE.test(title)) errors.push('El nombre del capítulo no debe incluir el tomo ni el número.')
  if (!chapter.translatedLanguage) errors.push('Elige el idioma de traducción.')
  if (!chapter.accepted) errors.push('Confirma las condiciones de MangaDex.')
  if (externalUrl) {
    if (externalUrl.length > 512) errors.push('La URL externa no puede superar los 512 caracteres.')
    else if (!EXTERNAL_URL_RE.test(externalUrl)) errors.push('La URL externa debe empezar por http:// o https://.')
  }
  if (publishAt && Number.isNaN(new Date(publishAt).getTime())) {
    errors.push('La fecha de publicación programada no es válida.')
  }
  if (chapter.groups !== undefined) {
    if (!Array.isArray(chapter.groups)) errors.push('La lista de grupos de MangaDex no es válida.')
    else if (chapter.groups.some((g) => !UUID_RE.test(String(g ?? '').trim()))) errors.push('Cada grupo de MangaDex debe ser un UUID válido.')
  }

  if (files.length > MAX_PAGES) errors.push(`Máximo ${MAX_PAGES} páginas por capítulo.`)
  let total = 0
  files.forEach((file, i) => {
    total += file.size || 0
    const page = `Página ${i + 1}`
    if (!TYPES.includes(file.type)) errors.push(`${page}: formato no admitido (solo JPEG, PNG o GIF).`)
    if (file.size > MAX_PAGE_BYTES) errors.push(`${page}: pesa más de 20 MB.`)
    if (file.width > MAX_SIDE || file.height > MAX_SIDE) errors.push(`${page}: mide ${file.width}×${file.height}; el máximo es 10000×10000.`)
  })
  if (total > MAX_CHAPTER_BYTES) errors.push(`El capítulo pesa ${Math.round(total / MB)} MB; el máximo es 300 MB.`)

  return { isValid: errors.length === 0, errors }
}

/** Medidas leídas de la cabecera (PNG, GIF o JPEG); {} si no se reconocen. */
function imageSize(buf) {
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  if (buf.length >= 10 && buf.toString('latin1', 0, 3) === 'GIF') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) break
      const marker = buf[i + 1]
      if (marker === 0xff) { i++; continue }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      i += 2 + buf.readUInt16BE(i + 2)
    }
  }
  return {}
}

module.exports = {
  validateChapterInput,
  validateUploadTarget,
  extractMangaId,
  imageSize,
  TYPES,
  UUID_RE,
  MAX_PAGE_BYTES,
  MAX_CHAPTER_BYTES,
  MAX_SIDE,
  MAX_PAGES,
}
