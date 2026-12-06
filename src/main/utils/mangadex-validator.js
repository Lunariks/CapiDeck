/**
 * Validador preliminar de reglas de formato y campos obligatorios para MangaDex.
 * 
 * Reglas estrictas de MangaDex:
 * - Prohibido el uso de ceros a la izquierda (zero-padding tipo `06`; usar `6`).
 * - Uso de decimales para capítulos extra/omake (ej. `1.5`).
 * - No mezclar números de volumen/capítulo dentro del nombre del capítulo.
 * - Formatos: JPEG, PNG, GIF.
 * - Tamaño máximo por imagen: 20MB.
 * - Resolución máxima: 10000 x 10000 píxeles.
 * - Tamaño total por capítulo: 300MB.
 */

function validateChapterInput(chapterData, files = []) {
  const errors = []

  // Validar número de volumen (sin ceros a la izquierda, decimales opcionales)
  if (chapterData.volumeNumber !== undefined && chapterData.volumeNumber !== null) {
    const volStr = String(chapterData.volumeNumber)
    // Rechazar ceros a la izquierda (ej. "06", "01") pero permitir "0" solo si es exactamente "0"
    if (/^0\d/.test(volStr)) {
      errors.push('El número de volumen no debe tener ceros a la izquierda (ej. use "6" en lugar de "06").')
    }
    // Validar que sea un número válido (entero o decimal)
    if (!/^\d+(?:[.,]\d+)?$/.test(volStr.replace(',', '.'))) {
      errors.push('El número de volumen debe ser un número entero o decimal válido.')
    }
  }

  // Validar número de capítulo (sin ceros a la izquierda, decimales permitidos para omake)
  if (chapterData.chapterNumber !== undefined && chapterData.chapterNumber !== null) {
    const capStr = String(chapterData.chapterNumber)
    // Rechazar ceros a la izquierda (ej. "06", "01") pero permitir "0" o decimales como "1.5"
    if (/^0\d/.test(capStr)) {
      errors.push('El número de capítulo no debe tener ceros a la izquierda (ej. use "1.5" en lugar de "01.5").')
    }
    // Validar que sea un número válido (entero o decimal)
    if (!/^\d+(?:[.,]\d+)?$/.test(capStr.replace(',', '.'))) {
      errors.push('El número de capítulo debe ser un número entero o decimal válido.')
    }
  }

  // Validar idioma de traducción (obligatorio)
  if (!chapterData.translatedLanguage || chapterData.translatedLanguage.trim() === '') {
    errors.push('El idioma de traducción es obligatorio.')
  }

  // Validar formatos de archivo si se proporcionaron archivos
  if (files && files.length > 0) {
    const allowedFormats = ['image/jpeg', 'image/png', 'image/gif']
    let totalSize = 0

    files.forEach((file, index) => {
      const size = file.size || 0
      totalSize += size

      if (size > 20 * 1024 * 1024) { // 20MB en bytes
        errors.push(`Imagen ${index + 1} supera los 20MB máximo (tamaño: ${Math.round(size / 1024 / 1024)}MB).`)
      }

      if (!allowedFormats.includes(file.type)) {
        errors.push(`Imagen ${index + 1} tiene formato no soportado: ${file.type}. Formatos permitidos: JPEG, PNG, GIF.`)
      }
    })

    // Validar tamaño total por capítulo: 300MB
    const maxTotalSize = 300 * 1024 * 1024 // 300MB en bytes
    if (totalSize > maxTotalSize) {
      errors.push(`El tamaño total del capítulo excede los 300MB (total: ${Math.round(totalSize / 1024 / 1024 / 1024)}GB).`)
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  }
}

module.exports = { validateChapterInput }