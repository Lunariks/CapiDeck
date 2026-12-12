/**
 * Prepara las páginas para NoneOne (Vercel): cada petición admite ~4,5 MB, así que las páginas viajan
 * como WebP «de transporte» (el servidor las vuelve a procesar: aplica EXIF, limita el ancho a 4000 px,
 * recodifica a WebP calidad 86). No hace falta máxima calidad; comprimir de más se acumularía con la
 * recompresión del servidor.
 *
 *   - WebP calidad 0.8, ancho máximo 1800 px (solo reduce, nunca amplía); nunca se mandan los originales.
 *   - Si una página sigue pesando más que `limit`, se recomprime bajando calidad y luego el ancho.
 *   - Si aun así no cabe, se avisa antes de subir nada.
 */
const { PlatformError } = require('../platforms/http')

const PAGE_LIMIT = 3.0 * 1024 * 1024
const BASE = { quality: 0.8, maxWidth: 1800, format: 'webp', force: true }
const STEPS = [
  { quality: 0.75, maxWidth: 1800 },
  { quality: 0.7, maxWidth: 1600 },
  { quality: 0.65, maxWidth: 1400 },
  { quality: 0.6, maxWidth: 1200 },
  { quality: 0.55, maxWidth: 1000 },
]

const mb = (n) => (n / 1048576).toFixed(1)

/** convertAll/toWebp se reciben por parámetro (el convertidor usa Electron). Devuelve [{ path, name, type, size }]. */
async function packPages(pages, { convertAll, toWebp, signal, onFile, limit = PAGE_LIMIT, log = () => {} }) {
  const out = await convertAll(pages, { signal, onFile, opts: BASE })
  for (const [i, page] of out.entries()) {
    if (page.size <= limit) continue
    let fixed = null
    for (const step of STEPS) {
      const r = await toWebp(pages[i], { ...BASE, ...step }, signal)
      if (r.size <= limit) { fixed = r; break }
    }
    if (!fixed) {
      throw new PlatformError(`La página ${i + 1} (${pages[i].name}) pesa ${mb(page.size)} MB aun comprimida y NoneOne admite ${mb(limit)} MB por página. Redúcela (menos ancho o menos calidad) y vuelve a intentar.`, 'noneone.page_too_large', 413)
    }
    log(`Página ${i + 1}: ${mb(page.size)} → ${mb(fixed.size)} MB tras recomprimir.`)
    out[i] = fixed
  }
  return out.map((f) => ({ path: f.path, name: f.name, type: f.type, size: f.size, converted: true }))
}

module.exports = { packPages, PAGE_LIMIT, BASE, STEPS }
