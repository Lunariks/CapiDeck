/** Hojas de créditos (inicio y finales): elegir, generar, posicionar, ordenar y quitar. */
const fs = require('node:fs')
const path = require('node:path')
const { dialog } = require('electron')
const mainWindow = require('../window')
const credits = require('../credits')
const { IMAGE_EXTS, IMAGE_TYPES, MAX_IMAGE_BYTES } = require('../files')
const { handle } = require('./core')

const asList = (paths) => (Array.isArray(paths) ? paths.map(String) : [])

function register() {
  handle('credits:list', async (filter = null) => ({
    list: credits.list(filter && typeof filter === 'object' ? filter : null),
    max: credits.MAX_SHEETS,
  }))
  handle('credits:pick', async (opts = {}) => {
    const isStart = opts?.slot === 'start'
    const res = await dialog.showOpenDialog(mainWindow.getWindow(), {
      title: isStart ? 'Elige las hojas de créditos de inicio' : 'Elige las hojas de créditos finales',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Imágenes', extensions: IMAGE_EXTS }],
    })
    const filter = opts?.filter || (opts?.scopeKey !== undefined ? { scopeKey: opts.scopeKey } : null)
    return res.canceled
      ? { list: credits.list(filter), added: 0, skipped: [] }
      : credits.add(res.filePaths, opts && typeof opts === 'object' ? opts : {})
  })
  handle('credits:add', async (paths, opts = {}) => credits.add(asList(paths), opts && typeof opts === 'object' ? opts : {}))
  handle('credits:saveGenerated', async (payload = {}) => credits.saveGenerated(payload || {}))
  handle('credits:updatePosition', async (id, pos = {}, filter = null) => ({
    list: credits.updatePosition(String(id), pos && typeof pos === 'object' ? pos : {}, filter && typeof filter === 'object' ? filter : null),
  }))
  handle('credits:remove', async (id, filter = null) => ({
    list: credits.remove(String(id), filter && typeof filter === 'object' ? filter : null),
  }))
  handle('credits:move', async (id, delta, filter = null) => ({
    list: credits.move(String(id), Number(delta), filter && typeof filter === 'object' ? filter : null),
  }))
  handle('credits:listPresets', async (filter = null) => ({
    list: credits.listPresets(filter && typeof filter === 'object' ? filter : null),
  }))
  handle('credits:savePreset', async (payload = {}) => credits.savePreset(payload && typeof payload === 'object' ? payload : {}))
  handle('credits:deletePreset', async (id, filter = null) => credits.deletePreset(String(id), filter && typeof filter === 'object' ? filter : null))
  handle('credits:getDefaultLinks', async (scopeKey = '') => credits.getDefaultLinks(String(scopeKey || '')))
  handle('credits:saveDefaultLinks', async (payload = {}) => credits.saveDefaultLinks(payload && typeof payload === 'object' ? payload : {}))
  handle('credits:download', async (payload = {}) => {
    const data = payload && typeof payload === 'object' ? payload : {}
    const { buf, ext, format, report } = credits.buildDownloadBuffer(data)
    const defaultName = credits.cleanSheetName(data.name, data.slot, ext)
    const filterDef = format === 'psd'
      ? { name: 'Adobe Photoshop (PSD)', extensions: ['psd'] }
      : (format === 'png'
        ? { name: 'Imagen PNG', extensions: ['png'] }
        : { name: 'Imagen WebP', extensions: ['webp'] })
    const res = await dialog.showSaveDialog(mainWindow.getWindow(), {
      title: 'Descargar hoja de créditos',
      defaultPath: defaultName,
      filters: [filterDef],
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    fs.writeFileSync(res.filePath, buf)
    return {
      canceled: false,
      path: res.filePath,
      size: buf.length,
      format,
      textLayers: report ? report.textLayers.length : 0,
      textLayerNames: report ? report.textLayers : [],
      rasterFallback: report ? report.rasterFallback : [],
    }
  })
  handle('credits:pickImage', async () => {
    const res = await dialog.showOpenDialog(mainWindow.getWindow(), {
      title: 'Elige una imagen para la hoja de créditos',
      properties: ['openFile'],
      filters: [{ name: 'Imágenes', extensions: IMAGE_EXTS }],
    })
    if (res.canceled || !res.filePaths[0]) return null
    const file = res.filePaths[0]
    const ext = path.extname(file).toLowerCase()
    const mime = IMAGE_TYPES[ext]
    if (!mime) throw new Error('Ese archivo no es una imagen compatible.')
    const st = fs.statSync(file)
    if (st.size > MAX_IMAGE_BYTES) throw new Error('La imagen pesa demasiado.')
    const buf = fs.readFileSync(file)
    return {
      name: path.basename(file),
      type: mime,
      size: st.size,
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    }
  })
  // Descarga una portada https en el proceso principal para dibujarla en <canvas> sin mancharlo (CORS).
  handle('credits:fetchImage', async (url) => {
    const raw = String(url || '').trim()
    if (!raw) return null
    const normalized = raw.startsWith('//') ? `https:${raw}` : raw
    let parsed
    try { parsed = new URL(normalized) } catch { return null }
    if (parsed.protocol !== 'https:') return null
    let net = null
    try { ({ net } = require('electron')) } catch { /* sin Electron */ }
    const fetcher = net?.fetch ? net.fetch.bind(net) : fetch
    const headers = /^img\d*mw\.xyz$/i.test(parsed.hostname) ? { Referer: 'https://manhwaweb.com/' } : {}
    const res = await fetcher(parsed.href, { headers, signal: AbortSignal.timeout(12e3) })
    if (!res.ok) return null
    const ct = String(res.headers.get('content-type') || 'image/webp').split(';')[0].trim().toLowerCase()
    if (!ct.startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null
    return `data:${ct};base64,${buf.toString('base64')}`
  })
}

module.exports = { register }
