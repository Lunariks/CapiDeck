/**
 * Módulo para la integración de MangaDex en CapiDeck.
 * 
 * MangaDex no requiere panel de creación de obras en la app.
 * Las fichas se gestionan directamente en su sitio web.
 * El enfoque es exclusivamente automatizar el *uploader* de capítulos.
 */

const fs = require('node:fs')
const path = require('node:path')
const { validateChapterInput } = require('../utils/mangadex-validator')

/**
 * Genera la URL de subida para una obra específica en MangaDex mediante su UUID.
 */
function getUploadUrl(mangaUuid) {
  if (!mangaUuid) throw new Error('Se requiere el UUID o enlace de la obra en MangaDex.')

  let uuid = mangaUuid.trim()
  if (uuid.includes('/title/')) {
    const parts = uuid.split('/title/')
    uuid = parts[1].split('/')[0]
  }

  return `https://mangadex.org/title/upload/${uuid}`
}

/**
 * Prepara y valida los datos de un capítulo antes de proceder con el flujo de subida.
 */
async function prepareMangaDexUpload(chapterData) {
  const validation = validateChapterInput(chapterData)
  if (!validation.isValid) {
    throw new Error(`Validación de MangaDex fallida:\n- ${validation.errors.join('\n- ')}`)
  }

  return {
    success: true,
    message: 'Capítulo validado correctamente para MangaDex.',
    errors: validation.errors,
  }
}

/**
 * Obtiene la lista de grupos disponibles en MangaDex.
 * NOTE: Esta es una función placeholder. La búsqueda real de grupos
 * requiere integración con la API pública de MangaDex.
 *
 * @param {string} query - Texto opcional para buscar grupos
 * @returns {Promise<Array>} Lista de grupos con { id, name }
 */
async function findGroups(query) {
  // MangaDex API real requiere autenticación y manejo de CORS
  // Esta función devuelve datos simulados para la estructura de la UI
  return [
    { id: 'none', name: 'Not affiliated with any group' },
    // Los grupos reales se poblarían mediante la API de MangaDex
  ]
}

/**
 * Prepara el payload de datos para el envío a MangaDex.
 *
 * MangaDex espera los siguientes campos en el cuerpo multipart/form-data:
 * - title: Título del capítulo
 * - volume: Número de tomo (sin ceros a la izquierda)
 * - chapter: Número de capítulo (sin ceros a la izquierda, decimales para omake)
 * - translatedLanguage: Idioma de traducción (obligatorio)
 * - publishStatus: Estado de publicación (public/draft)
 * - files: Los archivos de las páginas (multipart)
 * - uploadType: Tipo de subida
 *
 * @param {Object} chapterData - Datos validados del capítulo
 * @param {Array} files - Lista de archivos de imágenes
 * @returns {Object} Payload preparado para MangaDex
 */
function prepareMangaDexPayload(chapterData, files) {
  const payload = {
    title: chapterData.chapterTitle || '',
    volume: chapterData.volumeNumber != null ? String(chapterData.volumeNumber) : '',
    chapter: chapterData.chapterNumber != null ? String(chapterData.chapterNumber) : '',
    translatedLanguage: chapterData.translatedLanguage,
    publishStatus: chapterData.publishStatus || 'public',
  }

  // Agregar metadatos adicionales si están presentes
  if (chapterData.oneshot) {
    payload.uploadType = 'oneshot'
  }

  return payload
}

/* ---------- Sesión (MangaDex no requiere login de credenciales) ---------- */

function status() {
  return { loggedIn: false, user: null, expiresAt: null }
}

/**
 * MangaDex no usa inicio de sesión con usuario y contraseña en esta aplicación:
 * las obras se gestionan directamente en mangadex.org. Se lanza un error
 * descriptivo en lugar de dejar `signIn` como `undefined` (que provocaba
 * "signIn is not a function" al abrir el modal de cuenta de MangaDex).
 */
async function signIn() {
  throw new Error('MangaDex no requiere iniciar sesión con usuario y contraseña en esta aplicación. Las obras se gestionan directamente en mangadex.org.')
}

function signOut() {
  return true
}

module.exports = {
  getUploadUrl,
  prepareMangaDexUpload,
  findGroups,
  prepareMangaDexPayload,
  status,
  signIn,
  signOut,
}