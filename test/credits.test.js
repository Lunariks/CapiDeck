const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capi-credits-'))
const store = require('../src/main/store')
store.init(dir)
const credits = require('../src/main/credits')
credits.init(dir)
const psdWriter = require('../src/main/psd-writer')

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

test('Créditos: saveGenerated, alcance por obra/scan, posición de inicio y finales fijas', () => {
  const pngDataUrl = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64')}`
  const workKey = 'work:manhwaweb:manhwaweb:obra-1'
  const scanKey = 'scan:manhwaweb:manhwaweb'

  const s1 = credits.saveGenerated({
    dataUrl: pngDataUrl,
    format: 'png',
    name: 'Inicio Primera',
    slot: 'start',
    position: 'first',
    scope: 'work',
    scopeKey: workKey,
    template: { slot: 'start', autoChapter: true, showChapter: true },
  })
  assert.equal(s1.sheet.slot, 'start')
  assert.equal(s1.sheet.position, 'first')
  assert.equal(s1.sheet.scope, 'work')

  const s2 = credits.saveGenerated({
    dataUrl: pngDataUrl,
    format: 'png',
    name: 'Inicio Tras 2',
    slot: 'start',
    position: 'after',
    afterPage: 2,
    scope: 'work',
    scopeKey: workKey,
  })
  assert.equal(s2.sheet.position, 'after')
  assert.equal(s2.sheet.afterPage, 2)

  const end1 = credits.saveGenerated({
    dataUrl: pngDataUrl,
    format: 'png',
    name: 'Scan Sheet',
    slot: 'end',
    position: 'after', // finales ignoran posición alternativa: siempre 'last'
    afterPage: 1,
    scope: 'scan',
    scopeKey: scanKey,
  })
  assert.equal(end1.sheet.position, 'last')

  // updatePosition solo aplica a inicio
  const afterUpdate = credits.updatePosition(end1.sheet.id, { position: 'first', afterPage: 3 }, { scopeKeys: [workKey, scanKey] })
  assert.equal(afterUpdate.find((x) => x.id === end1.sheet.id).position, 'last')

  const afterStartUpdate = credits.updatePosition(s2.sheet.id, { position: 'after', afterPage: 3 }, { scopeKeys: [workKey, scanKey] })
  assert.equal(afterStartUpdate.find((x) => x.id === s2.sheet.id).afterPage, 3)

  // move mueve solo dentro del mismo (slot, scopeKey)
  const moved = credits.move(s2.sheet.id, -1, { scopeKey: workKey })
  assert.deepEqual(moved.map((x) => x.id), [s2.sheet.id, s1.sheet.id])

  // applyCredits respeta orden de páginas originales + primera página + después de página X + finales
  const entries = [{ path: 'p1.jpg', single: false }, { path: 'p2.jpg', single: false }, { path: 'p3.jpg', single: false }, { path: 'p4.jpg', single: false }]
  const merged = credits.applyCredits(entries, [s1.sheet, { ...s2.sheet, afterPage: 3 }, end1.sheet])
  assert.deepEqual(merged.map((e) => path.basename(e.path)), [
    path.basename(s1.sheet.path),
    'p1.jpg',
    'p2.jpg',
    'p3.jpg',
    path.basename(s2.sheet.path),
    'p4.jpg',
    path.basename(end1.sheet.path),
  ])

  // isSafeCreditPath acepta rutas dentro de credits y rechaza rutas externas
  assert.equal(credits.isSafeCreditPath(s1.sheet.path), true)
  assert.equal(credits.isSafeCreditPath(path.join(dir, '..', 'evil.png')), false)
})

test('Créditos (editor <canvas> editorial): renderiza variantes de inicio y finales sin estilos inline', async () => {
  const mkCtx2d = (ops) => ({
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    filter: 'none',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '',
    textAlign: 'left',
    clearRect() {},
    fillRect(...a) { ops.push(['fillRect', ...a]) },
    strokeRect(...a) { ops.push(['strokeRect', ...a]) },
    strokeText(txt) { ops.push(['strokeText', String(txt)]) },
    setLineDash() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    ellipse() {},
    rect() {},
    clip() {},
    fill() { ops.push(['fill']) },
    stroke() { ops.push(['stroke']) },
    save() {},
    restore() {},
    translate() {},
    scale() {},
    transform() {},
    setTransform() {},
    resetTransform() {},
    drawImage() { ops.push(['drawImage']) },
    fillText(txt) { ops.push(['text', String(txt)]) },
    measureText(txt) { return { width: String(txt).length * 9 } },
    createLinearGradient() { return { addColorStop() {} } },
    createRadialGradient() { return { addColorStop() {} } },
    createPattern() { return {} },
  })

  const mkCanvas = (ops = []) => ({
    width: 800,
    height: 1120,
    getContext: () => mkCtx2d(ops),
    toDataURL: (mime) => `data:${mime || 'image/webp'};base64,AAAA`,
  })

  const mkCanvasWithPixels = (ops = []) => {
    let dirty = false
    const ctx = {
      ...mkCtx2d(ops),
      clearRect() { dirty = false },
      fillRect(...a) { dirty = true; ops.push(['fillRect', ...a]) },
      strokeRect(...a) { dirty = true; ops.push(['strokeRect', ...a]) },
      fill() { dirty = true; ops.push(['fill']) },
      stroke() { dirty = true; ops.push(['stroke']) },
      drawImage() { dirty = true; ops.push(['drawImage']) },
      fillText(txt) { dirty = true; ops.push(['text', String(txt)]) },
      strokeText(txt) { dirty = true; ops.push(['strokeText', String(txt)]) },
      getImageData: (_x, _y, w, h) => {
        const data = new Uint8ClampedArray(w * h * 4)
        if (!dirty) return { data }
        // Pintar un bloque opaco no trivial para verificar recorte por bounding box
        const x0 = Math.min(20, w - 1)
        const y0 = Math.min(10, h - 1)
        const x1 = Math.min(w - 1, x0 + 12)
        const y1 = Math.min(h - 1, y0 + 8)
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = (y * w + x) * 4
            data[i] = 180
            data[i + 1] = 120
            data[i + 2] = 90
            data[i + 3] = 255
          }
        }
        return { data }
      },
    }
    return {
      width: 800,
      height: 1120,
      getContext: () => ctx,
      toDataURL: (mime) => `data:${mime || 'image/webp'};base64,AAAA`,
    }
  }

  const loadedSrcs = []
  class FakeImage {
    constructor() { this.width = 600; this.height = 840; this.onload = null; this._src = '' }
    get src() { return this._src }
    set src(v) {
      this._src = v
      loadedSrcs.push(String(v))
      if (this.onload) Promise.resolve().then(() => this.onload())
    }
  }

  const vmCtx = vm.createContext({
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    RegExp,
    Image: FakeImage,
    state: { platform: 'manhwaweb', selectedWork: { id: 'w1', title: 'Mada Kimi wo Miageteru' }, sessions: {} },
    document: { createElement: () => mkCanvasWithPixels([]) },
    window: { capi: { credits: { fetchImage: async () => 'data:image/webp;base64,AAAA' } } },
    isCapibara: () => false,
    accountName: () => 'NoneOne Scan',
    plat: () => ({ full: 'ManhwaWeb', label: 'ManhwaWeb' }),
    formatBytes: (n) => `${n} B`,
    $: () => null,
    $$: () => [],
    el: () => ({}),
  })

  const editorPath = path.join(__dirname, '..', 'src', 'renderer', 'js', 'credit-editor.js')
  const editorCode = fs.readFileSync(editorPath, 'utf8')
  vm.runInContext(editorCode, vmCtx, { filename: 'credit-editor.js' })

  // 1) Las 3 variantes de inicio (vertical 800×1120 y horizontal 1280×720) con distintos estilos de placas, logo sin marco y nombre del scan editable
  const combos = [
    ['editorial-clean', 'integrated', 'ribbon'],
    ['cover-ribbon', 'blurred', 'line'],
    ['minimal-dark', 'clean', 'pill'],
  ]
  for (const [startPreset, startBgMode, startStaffStyle] of combos) {
    for (const startOrientation of ['vertical', 'horizontal']) {
      const ops = []
      const size = await vmCtx.renderCreditCanvas(mkCanvas(ops), {
        slot: 'start',
        startOrientation,
        startPreset,
        startBgMode,
        startStaffStyle,
        coverFrame: 'medium',
        texture: 'grain',
        scanName: 'Mi Scan Editado',
        heading: 'Mada Kimi wo Miageteru',
        altHeading: 'Still Looking Up at You',
        showStartLogo: true,
        logoDataUrl: 'data:image/webp;base64,AAAA',
        showChapter: true,
        chapterPreview: '14',
        accent: '#992b32',
        showCover: true,
        coverDataUrl: 'data:image/webp;base64,AAAA',
        staff: { tl: 'Aoi', cl: '', rd: '', ty: 'Ren' },
        isPreview: false,
      }, { isPreview: false })
      const expected = startOrientation === 'horizontal'
        ? { width: 2560, height: 1440 }
        : { width: 1600, height: 2240 }
      assert.deepEqual(
        { width: size.width, height: size.height },
        expected,
      )
      const texts = ops.filter((o) => o[0] === 'text' || o[0] === 'strokeText').map((o) => o[1]).join(' | ')
      assert.match(texts, /Mi Scan Editado/)
      assert.match(texts, /Mada Kimi wo Miageteru/)
      assert.match(texts, /Still Looking Up at You/)
      assert.match(texts, /14/)
      assert.match(texts, /Aoi/)
      assert.match(texts, /Ren/)
      assert.doesNotMatch(texts, /CLEANER|REDRAW/i, 'omite roles vacíos al exportar')
      assert.doesNotMatch(texts, /scanlation/i)
      assert.ok(ops.filter((o) => o[0] === 'drawImage').length >= 2, 'dibuja portada y logo del scan')
    }
  }

  // Verificar logo sin marco (drawLogoOrMonogram con frameless: true no hace stroke ni fillRect)
  const logoOps = []
  vmCtx.ceDrawLogoOrMonogram(
    mkCtx2d(logoOps),
    { width: 200, height: 100 },
    10, 10, 84, 'NoneOne', '#992b32', '#1c1917', false, { frameless: true },
  )
  assert.equal(logoOps.filter((o) => o[0] === 'stroke').length, 0, 'el logo sin marco no dibuja borde')
  assert.equal(logoOps.filter((o) => o[0] === 'fillRect').length, 0, 'el logo sin marco no dibuja caja de fondo')
  assert.equal(logoOps.filter((o) => o[0] === 'drawImage').length, 1)

  // Coordenadas y encuadre independientes por orientación
  const oriCfg = vmCtx.ceNormalizeConfig({
    slot: 'start',
    startOrientation: 'horizontal',
    byOrientation: {
      vertical: { offsetX: 18, offsetY: -24, coverFrame: 'full', startBgMode: 'integrated' },
      horizontal: { offsetX: -40, offsetY: 12, coverFrame: 'compact', startBgMode: 'blurred' },
    },
  })
  assert.equal(oriCfg.byOrientation.vertical.offsetX, 18)
  assert.equal(oriCfg.byOrientation.vertical.offsetY, -24)
  assert.equal(oriCfg.byOrientation.vertical.coverFrame, 'full')
  assert.equal(oriCfg.byOrientation.horizontal.offsetX, -40)
  assert.equal(oriCfg.byOrientation.horizontal.offsetY, 12)
  assert.equal(oriCfg.byOrientation.horizontal.coverFrame, 'compact')
  assert.equal(oriCfg.offsetX, -40, 'toma offset de la orientación activa')

  // 2) Colapso real de espacio blanco en finales + integración panorámica con arte lateral
  const compactNoArt = vmCtx.ceComputeCanvasSize({
    slot: 'end',
    endPreset: 'editorial-art',
    endRatio: 'auto',
    showCover: false,
    linkRows: [
      { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
      { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
    ],
    tagline: 'Únete',
    footerNote: '¡Te esperamos!',
    staff: {},
  }, { hasArt: false, hasCover: false })
  const tallerWithMore = vmCtx.ceComputeCanvasSize({
    slot: 'end',
    endPreset: 'editorial-art',
    endRatio: 'auto',
    showCover: false,
    linkRows: [
      { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
      { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
      { enabled: true, type: 'kofi', label: 'Ko-fi', url: 'ko-fi.com/noneone' },
      { enabled: true, type: 'patreon', label: 'Patreon', url: 'patreon.com/noneone' },
    ],
    tagline: 'Únete',
    footerNote: '¡Te esperamos!',
    staff: { tl: 'Aoi', ty: 'Ren' },
  }, { hasArt: false, hasCover: false })
  assert.equal(compactNoArt.width, 1760)
  assert.ok(compactNoArt.height < tallerWithMore.height, 'colapsa la altura cuando hay menos contenido')
  assert.ok(compactNoArt.height < 1450, `evita franja vacía sobrante a 2x (obtuvo ${compactNoArt.height}px)`)

  const wideWithArt = vmCtx.ceComputeCanvasSize({
    slot: 'end',
    endPreset: 'editorial-art',
    endRatio: 'auto',
    artDataUrl: 'data:image/webp;base64,AAAA',
    linkRows: [
      { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
      { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
    ],
  }, { hasArt: true })
  assert.equal(wideWithArt.width, 2560)

  // 3) Los 2 layouts de finales renderizan marca, tarjetas bicolor, arte lateral/centrado y pie sin "scanlation" ni staff
  for (const endPreset of ['editorial-art', 'community-banner']) {
    for (const artSide of ['right', 'left', 'center']) {
      const ops = []
      const sz = await vmCtx.renderCreditCanvas(mkCanvas(ops), {
        slot: 'end',
        endPreset,
        endRatio: 'auto',
        texture: 'halftone',
        endBg: '#afa59e',
        endText: '#1c1816',
        accent: '#992b32',
        scanName: 'NoneOne Scan',
        tagline: 'Síguenos en nuestras redes',
        footerNote: '¡Te esperamos!',
        artDataUrl: 'data:image/webp;base64,AAAA',
        artSide,
        artScale: 105,
        artOpacity: 92,
        artVeil: 50,
        endAlign: endPreset === 'community-banner' ? 'center' : 'left',
        endSpacing: 'normal',
        endScale: 100,
        linkRows: [
          { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
          { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
          { enabled: true, type: 'kofi', label: 'Ko-fi', url: 'ko-fi.com/noneone' },
          { enabled: false, type: 'patreon', label: 'Oculto', url: 'patreon.com/oculto' },
        ],
        staff: { tl: 'StaffProhibidoEnFinales', ty: 'OtroStaff' },
      })
      const texts = ops.filter((o) => o[0] === 'text').map((o) => o[1]).join(' | ')
      assert.match(texts, /NoneOne Scan/)
      assert.match(texts, /noneonescan\.xyz/)
      assert.match(texts, /discord\.gg\/noneone/)
      assert.match(texts, /WEB OFICIAL/)
      assert.doesNotMatch(texts, /patreon\.com\/oculto/)
      assert.doesNotMatch(texts, /scanlation/i)
      assert.doesNotMatch(texts, /StaffProhibidoEnFinales|OtroStaff/, 'finales nunca renderiza staff')
      assert.ok(ops.some((o) => o[0] === 'drawImage'), `dibuja ilustración (${artSide})`)
      if (artSide === 'center') {
        assert.equal(sz.width, 1960, 'arte centrado usa ancho balanceado 2x')
      }
      assert.ok(sz.width >= 1600, `resolución mínima >= 1600 px (obtuvo ${sz.width}px)`)
    }
  }

  // Logos PNG reales empaquetados en src/renderer/assets y cargados por el editor
  for (const assetName of ['icon-discord.png', 'icon-kofi.png', 'icon-patreon.png']) {
    const assetPath = path.join(__dirname, '..', 'src', 'renderer', 'assets', assetName)
    assert.ok(fs.existsSync(assetPath), `falta ${assetName} en src/renderer/assets`)
    const sig = fs.readFileSync(assetPath).subarray(0, 4)
    assert.deepEqual(sig, Buffer.from([0x89, 0x50, 0x4e, 0x47]), `${assetName} es un PNG válido`)
    assert.ok(loadedSrcs.includes(`assets/${assetName}`), `el editor carga assets/${assetName}`)
  }

  // Exportación PSD por elementos individuales con texto editable (TySh) en Inicio
  const layeredStart = await vmCtx.ceRenderLayeredExport({
    slot: 'start',
    startOrientation: 'horizontal',
    heading: 'Capa Test',
    altHeading: 'Alt Test',
    showChapter: true,
    showStartLogo: true,
    staff: { tl: 'Aoi', ty: 'Ren' },
  }, { isPreview: false })
  assert.equal(layeredStart.width, 2560)
  assert.equal(layeredStart.height, 1440)
  assert.equal(layeredStart.dpi, 300)
  assert.ok(layeredStart.layers.some((l) => l.name === 'Fondo' && l.width === 2560))
  const headingText = layeredStart.layers.find((l) => l.text && l.text.value === 'Capa Test')
  assert.ok(headingText, 'emite capa de texto editable para el título principal')
  assert.equal(headingText.text.fontSize, 68)
  assert.equal(headingText.text.justification, 'left')
  assert.equal(Array.isArray(headingText.text.color) && headingText.text.color.length, 4, true)
  const headingStroke = layeredStart.layers.find((l) => l.name === 'Título principal · contorno')
  assert.ok(headingStroke && !headingStroke.text, 'emite contorno como capa raster separada')
  assert.ok(layeredStart.layers.some((l) => l.name.startsWith('Staff - Traductor')))
  assert.ok(layeredStart.layers.some((l) => l.name.startsWith('Staff - Typer')))
  assert.equal(layeredStart.composite.length, 2560 * 1440 * 4)

  // Con editableText: false no emite metadatos de texto
  const rasterOnlyStart = await vmCtx.ceRenderLayeredExport({
    slot: 'start',
    startOrientation: 'horizontal',
    heading: 'Capa Test',
    showChapter: true,
  }, { isPreview: false, editableText: false })
  assert.equal(rasterOnlyStart.layers.filter((l) => l.text).length, 0, 'desactiva TySh cuando editableText=false')

  // Exportación PSD por elementos individuales en Finales
  const layeredEnd = await vmCtx.ceRenderLayeredExport({
    slot: 'end',
    artSide: 'center',
    artDataUrl: 'data:image/webp;base64,AAAA',
    tagline: 'Únete a nuestra comunidad',
    footerNote: '¡Te esperamos!',
    linkRows: [
      { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
      { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
      { enabled: true, type: 'kofi', label: 'Ko-fi', url: 'ko-fi.com/noneone' },
    ],
  }, { isPreview: false })
  assert.equal(layeredEnd.dpi, 300)
  assert.ok(layeredEnd.layers.some((l) => l.name.startsWith('Enlace - Sitio web')))
  assert.ok(layeredEnd.layers.some((l) => l.name.startsWith('Enlace - Discord')))
  assert.ok(layeredEnd.layers.some((l) => l.name.startsWith('Enlace - Ko-fi')))
  assert.ok(
    layeredEnd.layers.some((l) => l.text && String(l.text.value).includes('discord.gg/noneone')),
    'incluye URL de Discord como texto editable',
  )

  // 3b) Nuevos presets de inicio: poster-links (Worms) y geo-panels (Reversi)
  for (const startPreset of ['poster-links', 'geo-panels']) {
    for (const startOrientation of ['vertical', 'horizontal']) {
      const ops = []
      const sz = await vmCtx.renderCreditCanvas(mkCanvas(ops), {
        slot: 'start',
        startPreset,
        startOrientation,
        startBgMode: 'blurred',
        scanName: 'Mi Scan',
        heading: 'Obra Demo',
        altHeading: 'Demo Alt',
        startAuthor: 'Autor Demo',
        startNote: 'Léenos sólo en TMO',
        startShowLinks: true,
        showStartLogo: true,
        logoDataUrl: 'data:image/webp;base64,AAAA',
        showCover: true,
        coverDataUrl: 'data:image/webp;base64,AAAA',
        showChapter: true,
        chapterPreview: '38',
        staff: { tl: 'Aoi', cl: '', rd: '', ty: 'Ren' },
        linkRows: [
          { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/demo' },
          { enabled: true, type: 'patreon', label: 'Patreon', url: 'patreon.com/demo' },
          { enabled: false, type: 'kofi', label: 'Off', url: 'ko-fi.com/oculto' },
          { enabled: true, type: 'web', label: 'Vacía', url: '' },
        ],
        isPreview: false,
      }, { isPreview: false })
      const expected = startOrientation === 'horizontal'
        ? { width: 2560, height: 1440 }
        : { width: 1600, height: 2240 }
      assert.deepEqual({ width: sz.width, height: sz.height }, expected)
      const texts = ops.filter((o) => o[0] === 'text' || o[0] === 'strokeText').map((o) => o[1]).join(' | ')
      assert.match(texts, /OBRA DEMO/i)
      assert.match(texts, /Autor:\s*Autor Demo|AUTOR:\s*AUTOR DEMO/)
      if (startPreset === 'geo-panels') assert.match(texts, /TMO/)
      else assert.doesNotMatch(texts, /Léenos sólo en TMO/i)
      assert.match(texts, /Aoi/)
      assert.match(texts, /Ren/)
      assert.match(texts, /discord\.gg\/demo/)
      assert.match(texts, /patreon\.com\/demo/)
      assert.doesNotMatch(texts, /CLEANER|REDRAW/i, 'omite roles vacíos')
      assert.doesNotMatch(texts, /ko-fi\.com\/oculto/, 'omite enlace desactivado')
    }
  }
  assert.ok(loadedSrcs.includes('assets/icon-discord.png'), 'preset con enlaces carga logo real de Discord')

  const geoPlan = vmCtx.cePlanPsdLayers({
    slot: 'start',
    startPreset: 'geo-panels',
    startAuthor: 'Autor Demo',
    startNote: 'Léenos sólo en TMO',
    startShowLinks: true,
    showChapter: true,
    linkRows: [{ enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/demo' }],
  }, { hasCover: true })
  const geoNames = Array.from(geoPlan, (p) => p.name)
  assert.ok(geoNames.includes('Nota corta'))
  assert.ok(geoNames.includes('Autor'))
  assert.ok(geoNames.includes('Enlace - Discord'))

  // 3c) Sin elipsis (…) en títulos largos y toggles independientes de logo / nombre del scan
  const longTitle = 'Boku no Suki na Hito ga Suki na Hito to Koishirazu Monogatari'
  const longAlt = 'The Girl I Like Likes Someone Else Even Though We Live Together'
  for (const startPreset of ['editorial-clean', 'cover-ribbon', 'minimal-dark', 'poster-links', 'geo-panels']) {
    for (const startOrientation of ['vertical', 'horizontal']) {
      const ops = []
      await vmCtx.renderCreditCanvas(mkCanvas(ops), {
        slot: 'start',
        startPreset,
        startOrientation,
        heading: longTitle,
        altHeading: longAlt,
        showScanLogo: true,
        showScanName: false,
        scanName: 'SCAN_OCULTO_TEST',
        logoDataUrl: 'data:image/webp;base64,AAAA',
        showCover: true,
        coverDataUrl: 'data:image/webp;base64,AAAA',
        showChapter: true,
        chapterPreview: '12',
        staff: { tl: 'Aoi' },
        isPreview: false,
      }, { isPreview: false })
      const allTexts = ops.filter((o) => o[0] === 'text' || o[0] === 'strokeText').map((o) => o[1]).join(' ')
      assert.doesNotMatch(allTexts, /…|\.\.\./, `${startPreset} ${startOrientation} no trunca el título con elipsis`)
      assert.doesNotMatch(allTexts, /SCAN_OCULTO_TEST/, `${startPreset} ${startOrientation} oculta nombre del scan cuando showScanName=false`)
    }
  }

  // Texto completo en capa PSD TySh para geo-panels (sin …)
  const geoLayered = await vmCtx.ceRenderLayeredExport({
    slot: 'start',
    startPreset: 'geo-panels',
    startOrientation: 'horizontal',
    heading: longTitle,
    altHeading: longAlt,
    showScanLogo: false,
    showScanName: true,
    scanName: 'Solo Nombre Scan',
    showChapter: true,
    chapterPreview: '38',
  }, { isPreview: false })
  const geoHeading = geoLayered.layers.find((l) => l.text && l.name.startsWith('Título principal'))
  assert.ok(geoHeading, 'geo-panels exporta capa TySh de título principal')
  assert.equal(geoHeading.text.value.replace(/\r/g, ' '), longTitle.toUpperCase(), 'PSD conserva el título completo sin elipsis')
  assert.ok(!geoLayered.layers.some((l) => l.name.startsWith('Logo del scan')), 'omite capa de logo si showScanLogo=false')
  assert.ok(geoLayered.layers.some((l) => l.name.startsWith('Nombre del scan / cabecera')), 'incluye nombre del scan si showScanName=true')

  // Toggles en plan PSD para inicio y finales
  for (const slot of ['start', 'end']) {
    const logoOnly = Array.from(vmCtx.cePlanPsdLayers({ slot, showScanLogo: true, showScanName: false }), (p) => p.name)
    assert.ok(logoOnly.includes('Logo del scan'), `${slot}: solo logo incluye capa de logo`)
    assert.ok(!logoOnly.includes('Nombre del scan / cabecera'), `${slot}: solo logo omite capa de nombre`)

    const nameOnly = Array.from(vmCtx.cePlanPsdLayers({ slot, showScanLogo: false, showScanName: true }), (p) => p.name)
    assert.ok(!nameOnly.includes('Logo del scan'), `${slot}: solo nombre omite capa de logo`)
    assert.ok(nameOnly.includes('Nombre del scan / cabecera'), `${slot}: solo nombre incluye capa de nombre`)

    const neither = Array.from(vmCtx.cePlanPsdLayers({ slot, showScanLogo: false, showScanName: false }), (p) => p.name)
    assert.ok(!neither.includes('Logo del scan') && !neither.includes('Nombre del scan / cabecera'), `${slot}: ambos apagados omiten ambas capas`)
  }

  // 3d) Centrado de CAP. X en banderín geo-panels (vertical y horizontal ~0.95x, con y sin nota) + enlaces a la derecha bajo staff
  for (const startOrientation of ['horizontal', 'vertical']) {
    for (const startNote of ['', 'Léenos en NoneOne']) {
      const gp = await vmCtx.ceRenderLayeredExport({
        slot: 'start',
        startPreset: 'geo-panels',
        startOrientation,
        heading: '¡Crónica del Ángel Único!',
        startNote,
        startShowLinks: true,
        showChapter: true,
        chapterPreview: '38',
        staff: { tl: 'Aoi', cl: 'Mina', rd: 'Ken', ty: 'Ren' },
        linkRows: [
          { enabled: true, type: 'web', label: 'Web', url: 'noneonescan.xyz' },
          { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
          { enabled: true, type: 'kofi', label: 'Ko-fi', url: 'ko-fi.com/noneone' },
        ],
      }, { isPreview: false })
      const capLayer = gp.layers.find((l) => l.text && l.name.startsWith('Placa de capítulo'))
      assert.ok(capLayer, `geo-panels ${startOrientation}: capa TySh de capítulo`)
      assert.equal(capLayer.text.justification, 'center', `geo-panels ${startOrientation}: CAP. X centrado horizontalmente`)
      const expectedCx = startOrientation === 'horizontal' ? (452 + (292 - 22) / 2) * 2 : (444 + (316 - 20) / 2) * 2
      assert.ok(Math.abs(capLayer.text.x - expectedCx) <= 1, `geo-panels ${startOrientation}: x centrado en banderín (${capLayer.text.x} vs ${expectedCx})`)
      const pTop = (startOrientation === 'horizontal' ? 82 : 360) * 2
      const pBot = pTop + (startOrientation === 'horizontal' ? 250 : 220) * 2
      const pMid = (pTop + pBot) / 2
      assert.ok(capLayer.text.y > pTop + 40 && capLayer.text.y < pBot - 20, `geo-panels ${startOrientation}: y dentro del banderín`)
      if (!startNote) {
        assert.ok(Math.abs(capLayer.text.y - pMid) < 85, `geo-panels ${startOrientation}: sin nota queda centrado verticalmente`)
      }
      if (startOrientation === 'horizontal') {
        const headingLayer = gp.layers.find((l) => l.text && l.name.startsWith('Título principal'))
        assert.ok(headingLayer && headingLayer.text.weight === 700, 'geo-panels horizontal: título con peso 700')
        assert.equal(headingLayer.text.value.replace(/\r/g, ' '), '¡CRÓNICA DEL ÁNGEL ÚNICO!')
        const staffLayers = gp.layers.filter((l) => l.text && l.name.startsWith('Staff - '))
        const linkLayers = gp.layers.filter((l) => l.text && l.name.startsWith('Enlace - '))
        assert.equal(linkLayers.length, 3, 'geo-panels horizontal: exporta los 3 enlaces en TySh')
        const maxStaffY = Math.max(...staffLayers.map((l) => l.text.y))
        for (const ll of linkLayers) {
          assert.ok(ll.text.x > 776 * 2, `enlace horizontal en columna derecha sin tocar portada (x=${ll.text.x})`)
          assert.ok(ll.text.y > maxStaffY, `enlace horizontal debajo del staff (y=${ll.text.y} > ${maxStaffY})`)
          assert.ok(ll.text.y < 700 * 2, `enlace horizontal dentro del margen inferior (y=${ll.text.y})`)
        }
      }
    }
  }

  // 3e) Resolución de logo del scan para Capibara, LectorXD y NoneOne (logo completo > discord > asset local)
  assert.equal(
    store.pickScanLogo({ url: 'https://capibara.example', icon: '/ico.png', logoUrl: '/full-logo.png' }),
    'https://capibara.example/full-logo.png',
    'store.pickScanLogo prioriza logoUrl completo sobre icon',
  )
  vmCtx.state.platform = 'noneone'
  vmCtx.state.sessions = { noneone: { user: { logo: 'https://noneonescan.xyz/full.png', avatar: 'https://noneonescan.xyz/small.png' } } }
  assert.equal(vmCtx.ceActiveScanAvatar('noneone'), 'https://noneonescan.xyz/full.png')

  vmCtx.state.platform = 'lectorxd'
  vmCtx.state.sessions.lectorxd = {
    user: {
      activeGroup: 'noneone-scan',
      avatar: 'https://lectorxd.com/user-ico.png',
      groups: [{ slug: 'noneone-scan', logo: 'https://cdn.example/noneone-group-logo.png' }],
    },
  }
  assert.equal(vmCtx.ceActiveScanAvatar('lectorxd'), 'https://cdn.example/noneone-group-logo.png')

  vmCtx.state.sessions = {}
  vmCtx.state.profiles = []
  assert.equal(vmCtx.ceActiveScanAvatar('noneone'), 'assets/logo-noneone.png')
  assert.equal(vmCtx.ceActiveScanAvatar('capibara'), 'assets/logo-capibara.png')
  assert.equal(vmCtx.ceActiveScanAvatar('lectorxd'), 'assets/logo-lectorxd.png')

  // Logo manual siempre prevalece y se refleja en vista previa + PSD
  const prevLen = loadedSrcs.length
  const manualExport = await vmCtx.ceRenderLayeredExport({
    slot: 'start',
    startPreset: 'geo-panels',
    showScanLogo: true,
    logoDataUrl: 'data:image/png;base64,MANUAL',
  }, { isPreview: false })
  assert.ok(loadedSrcs.slice(prevLen).includes('data:image/png;base64,MANUAL'), 'usa logo manual')
  assert.ok(manualExport.layers.some((l) => l.name === 'Logo del scan'), 'exporta capa Logo del scan')

  // 3f) Finales sin elipsis (…) en nombre de scan, llamada y pie + preset opt-in editorial-colophon con TySh
  const longScan = 'Colectivo Editorial de Traducción Nocturna'
  const longTagline = 'Gracias por leer cada capítulo con nosotros en nuestra web oficial y comunidad'
  const longFooter = 'Nos vemos en el próximo capítulo — ¡gracias por tu apoyo!'
  for (const endPreset of ['editorial-art', 'community-banner', 'editorial-colophon']) {
    const ops = []
    await vmCtx.renderCreditCanvas(mkCanvas(ops), {
      slot: 'end',
      endPreset,
      endRatio: 'auto',
      endBg: '#f5f1ea',
      endText: '#1c1816',
      accent: '#992b32',
      scanName: longScan,
      tagline: longTagline,
      footerNote: longFooter,
      showScanLogo: true,
      showScanName: true,
      linkRows: [
        { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
        { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
      ],
      staff: { tl: 'NoEnFinales' },
    }, { isPreview: false })
    const allEndTexts = ops.filter((o) => o[0] === 'text' || o[0] === 'strokeText').map((o) => o[1]).join(' ')
    assert.doesNotMatch(allEndTexts, /…|\.\.\./, `${endPreset} no trunca scanName, tagline ni footerNote con elipsis`)
    assert.match(allEndTexts, /Colectivo Editorial/)
    assert.match(allEndTexts, /próximo capítulo/)
    assert.doesNotMatch(allEndTexts, /NoEnFinales/, `${endPreset} nunca renderiza staff`)
  }

  // Auditoría completa de editorial-colophon: artSide (right/left/center), 4 toggles logo/nombre y paridad TySh
  for (const artSide of ['right', 'left', 'center']) {
    for (const [showScanLogo, showScanName] of [[true, true], [true, false], [false, true], [false, false]]) {
      const layered = await vmCtx.ceRenderLayeredExport({
        slot: 'end',
        endPreset: 'editorial-colophon',
        artSide,
        artDataUrl: 'data:image/webp;base64,AAAA',
        endBg: '#16171b',
        endText: '#f3f1ec',
        accent: '#992b32',
        scanName: longScan,
        tagline: longTagline,
        footerNote: longFooter,
        showScanLogo,
        showScanName,
        logoDataUrl: 'data:image/webp;base64,AAAA',
        linkRows: [
          { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
          { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
          { enabled: true, type: 'patreon', label: 'Patreon', url: 'patreon.com/noneone' },
        ],
      }, { isPreview: false })

      const hasLogoLayer = layered.layers.some((l) => l.name === 'Logo del scan')
      const scanTySh = layered.layers.find((l) => l.text && l.name.startsWith('Nombre del scan / cabecera'))
      const tagTySh = layered.layers.find((l) => l.text && l.name.startsWith('Llamada / encabezado'))
      const footerTySh = layered.layers.find((l) => l.text && l.name.startsWith('Pie / llamada'))
      const linkTySh = layered.layers.filter((l) => l.text && l.name.startsWith('Enlace - '))

      assert.equal(hasLogoLayer, showScanLogo, `colophon ${artSide} (${showScanLogo},${showScanName}): capa logo`)
      assert.equal(Boolean(scanTySh), showScanName, `colophon ${artSide} (${showScanLogo},${showScanName}): capa TySh nombre`)
      if (scanTySh) {
        assert.equal(scanTySh.text.value, longScan)
        assert.equal(scanTySh.text.justification, artSide === 'center' ? 'center' : 'left')
      }
      assert.ok(tagTySh, `colophon ${artSide}: capa TySh tagline`)
      assert.equal(tagTySh.text.justification, artSide === 'center' ? 'center' : 'left')
      assert.ok(footerTySh && footerTySh.text.value === longFooter, `colophon ${artSide}: capa TySh pie completo`)
      assert.equal(footerTySh.text.justification, 'center')

      // Todas las filas de enlace comparten la misma guía vertical x y justificación izquierda, sin elipsis y con piso legible
      assert.ok(linkTySh.length >= 6, `colophon ${artSide}: exporta etiquetas y URLs de enlace en TySh`)
      const xs = new Set(linkTySh.map((l) => l.text.x))
      assert.equal(xs.size, 1, `colophon ${artSide}: todas las filas de enlaces alinean en la misma columna x (${[...xs].join(',')})`)
      for (const l of linkTySh) {
        assert.equal(l.text.justification, 'left')
        assert.doesNotMatch(String(l.text.value), /…|\.\.\./)
        assert.ok(l.text.fontSize >= 20, `piso tipográfico 2x >= 20px (obtuvo ${l.text.fontSize})`)
      }
    }
  }

  // 3g) Enlaces (2 webs + 1 Discord) en TODOS los 5 presets de inicio (Vertical y Horizontal) con capas TySh sin elipsis
  const startLinksMatrix = [
    { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
    { enabled: true, type: 'web', label: 'Sitio web', url: 'capibaratraductor.com/noneone' },
    { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
  ]
  for (const startPreset of ['editorial-clean', 'cover-ribbon', 'minimal-dark', 'poster-links', 'geo-panels']) {
    for (const startOrientation of ['vertical', 'horizontal']) {
      const layered = await vmCtx.ceRenderLayeredExport({
        slot: 'start',
        startPreset,
        startOrientation,
        heading: 'Obra Con Enlaces',
        showChapter: true,
        chapterPreview: '15',
        startShowLinks: true,
        showCover: true,
        coverDataUrl: 'data:image/webp;base64,AAAA',
        logoDataUrl: 'data:image/webp;base64,AAAA',
        staff: { tl: 'Aoi', cl: 'Mina', ty: 'Ren' },
        linkRows: startLinksMatrix,
      }, { isPreview: false })

      const linkTySh = layered.layers.filter((l) => l.text && l.name.startsWith('Enlace - '))
      assert.equal(linkTySh.length, 3, `${startPreset} ${startOrientation}: exporta los 3 enlaces (2 webs + Discord) como TySh`)
      const vals = Array.from(linkTySh, (l) => l.text.value)
      assert.deepEqual(vals, ['noneonescan.xyz', 'capibaratraductor.com/noneone', 'discord.gg/noneone'], `${startPreset} ${startOrientation}: texto completo sin elipsis`)
      const names = new Set(linkTySh.map((l) => l.name))
      assert.equal(names.size, 3, `${startPreset} ${startOrientation}: nombres de capa únicos para 2 webs`)
      for (const l of linkTySh) {
        assert.equal(l.text.justification, 'left', `${startPreset} ${startOrientation}: enlace alineado a la izquierda`)
        assert.doesNotMatch(l.text.value, /…|\.\.\./)
        assert.ok(l.text.x > 0 && l.text.x < layered.width, `${startPreset} ${startOrientation}: x dentro del lienzo (${l.text.x})`)
        assert.ok(l.text.y > 0 && l.text.y < layered.height, `${startPreset} ${startOrientation}: y dentro del lienzo (${l.text.y})`)
      }
    }
  }
  // Retrocompatibilidad: sin enlaces activos no emite capas de enlace
  const noLinkPlan = Array.from(vmCtx.cePlanPsdLayers({
    slot: 'start',
    startPreset: 'minimal-dark',
    startShowLinks: true,
    linkRows: [{ enabled: true, type: 'web', label: 'Web 2', url: '' }],
  }), (p) => p.name)
  assert.ok(!noLinkPlan.some((n) => n.startsWith('Enlace - ')), 'URL vacía no genera capa fantasma')

  // 3h) Nuevo preset opt-in de inicio: poster-skew-cards (Vertical 1600×2240 y Horizontal 2560×1440) + TySh sin elipsis
  for (const startOrientation of ['vertical', 'horizontal']) {
    const layered = await vmCtx.ceRenderLayeredExport({
      slot: 'start',
      startPreset: 'poster-skew-cards',
      startOrientation,
      startBgMode: 'blurred',
      scanName: 'NoneOne Scan',
      heading: 'Cool na Eikoku Bishoujo wa Orenchi ni Homestay Shitairashii',
      altHeading: 'A Cool British Girl Seems to be Staying at My Home',
      showChapter: true,
      chapterPreview: '5',
      showScanLogo: true,
      showScanName: true,
      showCover: true,
      coverDataUrl: 'data:image/webp;base64,AAAA',
      logoDataUrl: 'data:image/webp;base64,AAAA',
      startShowLinks: true,
      staff: { tl: 'Lunarik', cl: '', rd: '', ty: 'Lunarik' },
      linkRows: [
        { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/xtSxGmpbYb' },
        { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
        { enabled: true, type: 'web', label: 'Sitio web', url: 'capibaratraductor.com/noneone' },
      ],
    }, { isPreview: false })

    const expected = startOrientation === 'horizontal'
      ? { width: 2560, height: 1440 }
      : { width: 1600, height: 2240 }
    assert.deepEqual({ width: layered.width, height: layered.height }, expected)

    const headingTySh = layered.layers.find((l) => l.text && l.name.startsWith('Título principal'))
    const altTySh = layered.layers.find((l) => l.text && l.name.startsWith('Título alternativo'))
    const capTySh = layered.layers.find((l) => l.text && l.name.startsWith('Placa de capítulo'))
    const linkTySh = layered.layers.filter((l) => l.text && l.name.startsWith('Enlace - '))

    assert.ok(headingTySh, `poster-skew-cards ${startOrientation}: capa TySh de título`)
    assert.equal(headingTySh.text.value.replace(/\r/g, ' '), 'COOL NA EIKOKU BISHOUJO WA ORENCHI NI HOMESTAY SHITAIRASHII')
    assert.ok(altTySh, `poster-skew-cards ${startOrientation}: capa TySh de subtítulo`)
    assert.equal(altTySh.text.value.replace(/\r/g, ' '), 'A Cool British Girl Seems to be Staying at My Home')
    assert.ok(capTySh && capTySh.text.value === 'CAPÍTULO 5' && capTySh.text.justification === 'center')
    assert.ok(layered.layers.some((l) => l.name.startsWith('Staff - Traductor')))
    assert.ok(layered.layers.some((l) => l.name.startsWith('Staff - Typer')))
    assert.ok(!layered.layers.some((l) => l.name.startsWith('Staff - Cleaner') || l.name.startsWith('Staff - Redraw')), 'omite roles vacíos sin huecos')
    assert.equal(linkTySh.length, 3, `poster-skew-cards ${startOrientation}: exporta 3 enlaces en TySh`)
    assert.equal(new Set(linkTySh.map((l) => l.name)).size, 3, 'nombres únicos para 2 webs + Discord')
    assert.deepEqual(
      Array.from(linkTySh, (l) => l.text.value),
      ['discord.gg/xtSxGmpbYb', 'noneonescan.xyz', 'capibaratraductor.com/noneone'],
    )
    for (const l of layered.layers.filter((x) => x.text)) {
      assert.doesNotMatch(String(l.text.value), /…|\.\.\./)
      assert.ok(l.text.x > 0 && l.text.x < layered.width)
      assert.ok(l.text.y > 0 && l.text.y < layered.height)
    }
  }

  // 3i) Nuevos presets opt-in: split-staff-avatars y fullbleed-overlay (Vertical + Horizontal) + TySh sin elipsis
  for (const startOrientation of ['horizontal', 'vertical']) {
    const splitLayered = await vmCtx.ceRenderLayeredExport({
      slot: 'start',
      startPreset: 'split-staff-avatars',
      startOrientation,
      startBgMode: 'blurred',
      scanName: 'Bakaguya Scanlation',
      heading: 'Hanazono Twins',
      startAuthor: 'Nena Kitajima',
      showChapter: true,
      chapterPreview: '73',
      showCover: true,
      coverDataUrl: 'data:image/webp;base64,AAAA',
      logoDataUrl: 'data:image/webp;base64,AAAA',
      staff: { tl: 'Fubuyame-Simp', cl: '', rd: 'Koropol', ty: 'Shadow' },
      staffAvatars: { tl: 'data:image/webp;base64,AAAA' },
      startShowLinks: true,
      linkRows: [
        { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/sp8hKXR' },
        { enabled: true, type: 'facebook', label: 'Facebook', url: 'fb.com/BakaguyaScan' },
        { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
      ],
    }, { isPreview: false })

    const splitLinks = splitLayered.layers.filter((l) => l.text && l.name.startsWith('Enlace - '))
    assert.equal(splitLinks.length, 3, `split-staff-avatars ${startOrientation}: exporta Discord, Facebook y Web en TySh`)
    assert.deepEqual(Array.from(splitLinks, (l) => l.text.value), ['discord.gg/sp8hKXR', 'fb.com/BakaguyaScan', 'noneonescan.xyz'])
    assert.ok(splitLayered.layers.some((l) => l.text && l.name.startsWith('Autor') && l.text.value.includes('Nena Kitajima')))
    assert.ok(splitLayered.layers.some((l) => l.text && l.name.startsWith('Placa de capítulo') && l.text.value === 'Capítulo:73'))
    assert.ok(!splitLayered.layers.some((l) => l.name.startsWith('Staff - Cleaner')), 'omite roles vacíos')
    for (const l of splitLayered.layers.filter((x) => x.text)) {
      assert.doesNotMatch(String(l.text.value), /…|\.\.\./)
    }

    const fbLayered = await vmCtx.ceRenderLayeredExport({
      slot: 'start',
      startPreset: 'fullbleed-overlay',
      startOrientation,
      scanName: 'Daisuki na Fansub',
      heading: 'Natsume Arata no Kekkon',
      altHeading: 'El Mismo Olor',
      showChapter: true,
      chapterPreview: '88',
      showCover: true,
      coverDataUrl: 'data:image/webp;base64,AAAA',
      logoDataUrl: 'data:image/webp;base64,AAAA',
      staff: { tl: 'Zeratul', cl: 'Yesky', rd: 'Yesky', ty: 'Vuridan' },
      startShowLinks: true,
      linkRows: [
        { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
        { enabled: true, type: 'web', label: 'Sitio web', url: 'capibaratraductor.com/noneone' },
        { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
      ],
    }, { isPreview: false })

    const fbCap = fbLayered.layers.find((l) => l.text && l.name.startsWith('Placa de capítulo'))
    const fbAlt = fbLayered.layers.find((l) => l.text && l.name.startsWith('Título alternativo'))
    const fbLinks = fbLayered.layers.filter((l) => l.text && l.name.startsWith('Enlace - '))
    assert.ok(fbCap && fbCap.text.value === 'CAPÍTULO 88', `fullbleed-overlay ${startOrientation}: capítulo en TySh`)
    assert.ok(fbAlt && fbAlt.text.value === 'EL MISMO OLOR', `fullbleed-overlay ${startOrientation}: subtítulo en TySh`)
    assert.equal(fbLinks.length, 3, `fullbleed-overlay ${startOrientation}: 3 enlaces en TySh`)
    assert.equal(new Set(fbLinks.map((l) => l.name)).size, 3, 'nombres únicos para 2 webs + Discord')
    for (const l of fbLayered.layers.filter((x) => x.text)) {
      assert.doesNotMatch(String(l.text.value), /…|\.\.\./)
    }
  }

  // Enlaces fijos persistentes por scan + fallback global
  const savedLinks = credits.saveDefaultLinks({
    scopeKey: 'scan:noneone:noneone',
    rows: [
      { enabled: true, type: 'web', label: 'Sitio web', url: 'noneonescan.xyz' },
      { enabled: true, type: 'facebook', label: 'Facebook', url: 'fb.com/noneone' },
      { enabled: true, type: 'discord', label: 'Discord', url: 'discord.gg/noneone' },
    ],
  })
  assert.equal(savedLinks.rows.length, 3)
  assert.equal(credits.getDefaultLinks('scan:noneone:noneone').rows[1].type, 'facebook')
  assert.equal(credits.getDefaultLinks('scan:otro:nuevo').scopeKey, 'global', 'cae a global cuando el scan aún no tiene fijos propios')

  // 3j) Personalización en Créditos de inicio: arte de fondo propio + overrides de color de fondo y texto (Canvas + PSD TySh)
  const customArtSrc = 'data:image/png;base64,CUSTOM_BG_ART'
  const prevLoadedCount = loadedSrcs.length
  const customStartLayered = await vmCtx.ceRenderLayeredExport({
    slot: 'start',
    startPreset: 'minimal-dark',
    startOrientation: 'vertical',
    startBgMode: 'clean',
    showCover: false,
    startBgArtDataUrl: customArtSrc,
    startBgArtVeil: 60,
    startBgColor: '#1b263b',
    startTextColor: '#ffd166',
    heading: 'Obra Personalizada',
    altHeading: 'Custom Background & Colors',
    showChapter: true,
    chapterPreview: '9',
    staff: { tl: 'Aoi' },
  }, { isPreview: false })
  assert.ok(loadedSrcs.slice(prevLoadedCount).includes(customArtSrc), 'carga el arte de fondo personalizado independiente de la portada')
  assert.ok(customStartLayered.layers.some((l) => l.name === 'Ilustración / arte'), 'exporta capa PSD de arte de fondo personalizado')
  const customHeadingTySh = customStartLayered.layers.find((l) => l.text && l.name.startsWith('Título principal'))
  assert.ok(customHeadingTySh, 'exporta título principal como capa TySh')
  assert.deepEqual(Array.from(customHeadingTySh.text.color), [0xff, 0xd1, 0x66, 255], 'TySh conserva el color de texto personalizado exacto (#ffd166)')

  // Sin overrides de color ni arte propio, ceNormalizeConfig los deja vacíos/null (retrocompatibilidad)
  const defaultNorm = vmCtx.ceNormalizeConfig({ slot: 'start', startPreset: 'editorial-clean' })
  assert.equal(defaultNorm.startBgColor, '')
  assert.equal(defaultNorm.startTextColor, '')
  assert.equal(defaultNorm.startBgArtDataUrl, null)

  // 4) Retrocompatibilidad de plantillas anteriores (links[] y support) en renderTemplateToDataUrl
  const legacyNorm = vmCtx.ceNormalizeConfig({
    slot: 'end',
    links: ['noneonescan.xyz', 'discord.gg/noneone'],
    support: 'ko-fi.com/noneone',
  })
  assert.equal(legacyNorm.linkRows.length, 3)
  assert.equal(legacyNorm.linkRows[1].type, 'discord')
  assert.equal(legacyNorm.linkRows[2].type, 'kofi')
  const exported = await vmCtx.renderTemplateToDataUrl({ slot: 'start', heading: 'Obra', showChapter: true, autoChapter: true }, { chapterNumber: 27 })
  assert.match(exported.dataUrl, /^data:image\/webp;base64,/)

  // 5) Cumplimiento CSP style-src 'self' en el editor y bloque HTML del modal
  assert.doesNotMatch(editorCode, /\bstyle\s*=|<style\b|\.style\./)
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8')
  const modalHtml = html.slice(html.indexOf('id="creditEditorModal"'))
  assert.doesNotMatch(modalHtml, /\bstyle\s*=|<style\b/)
})

test('PSD writer: genera PSD v1 válido con PackBits RLE, 3 capas nombradas y vista combinada', () => {
  // Round-trip de PackBits con repeticiones y literales
  const row = Buffer.from([1, 2, 3, 7, 7, 7, 7, 7, 7, 7, 9, 10, 11, 12, 0, 0, 0, 0])
  const enc = psdWriter.packBitsEncode(row)
  const dec = psdWriter.packBitsDecode(enc, row.length)
  assert.deepEqual(dec, row)

  const w = 4
  const h = 3
  const mkSolid = (r, g, b, a) => {
    const buf = Buffer.alloc(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      buf[i * 4] = r
      buf[i * 4 + 1] = g
      buf[i * 4 + 2] = b
      buf[i * 4 + 3] = a
    }
    return buf
  }
  const layers = [
    { name: 'Fondo y arte', rgba: mkSolid(240, 230, 220, 255) },
    { name: 'Portada y logo', left: 1, top: 1, width: 2, height: 1, rgba: Buffer.from([100, 120, 200, 128, 100, 120, 200, 255]) },
    { name: 'Textos y créditos', rgba: mkSolid(20, 20, 20, 255) },
  ]
  const buf = psdWriter.encodePsd({ width: w, height: h, dpi: 300, layers })
  assert.equal(buf.toString('ascii', 0, 4), '8BPS')
  assert.equal(buf.readUInt16BE(4), 1)
  assert.equal(buf.readUInt16BE(12), 4)
  assert.equal(buf.readUInt32BE(14), h)
  assert.equal(buf.readUInt32BE(18), w)
  assert.equal(buf.readUInt16BE(22), 8)
  assert.equal(buf.readUInt16BE(24), 3)

  // Verificar Color Mode (0) + Image Resources (ResolutionInfo 0x03ED = 300 PPI) + Layer and Mask Info
  let off = 26
  assert.equal(buf.readUInt32BE(off), 0); off += 4
  const irLen = buf.readUInt32BE(off); off += 4
  assert.equal(irLen, 28, 'incluye bloque ResolutionInfo')
  assert.equal(buf.toString('ascii', off, off + 4), '8BIM')
  assert.equal(buf.readUInt16BE(off + 4), 1005, 'ID 0x03ED ResolutionInfo')
  assert.equal(buf.readUInt32BE(off + 12), 300 << 16, 'resolución horizontal 300 PPI')
  assert.equal(buf.readUInt32BE(off + 20), 300 << 16, 'resolución vertical 300 PPI')
  off += irLen
  const lmLen = buf.readUInt32BE(off); off += 4
  const liLen = buf.readUInt32BE(off)
  const layerCount = buf.readInt16BE(off + 4)
  assert.equal(layerCount, -3, '3 capas con alfa global')
  assert.equal(liLen % 2, 0, 'longitud de layer info par')
  const lmEnd = off + lmLen
  assert.ok(lmEnd < buf.length, 'hay datos de imagen combinada después de las capas')
  assert.equal(buf.readUInt16BE(lmEnd), 1, 'imagen combinada en RLE PackBits')

  // Verificar nombres UTF-16BE ('luni') presentes
  const u16Credits = Buffer.alloc('Textos y créditos'.length * 2)
  for (let i = 0; i < 'Textos y créditos'.length; i++) u16Credits.writeUInt16BE('Textos y créditos'.charCodeAt(i), i * 2)
  assert.ok(buf.includes(u16Credits), 'incluye nombre unicode en bloque luni')

  // buildDownloadBuffer en credits.js para psd, png y webp
  const dlPsd = credits.buildDownloadBuffer({ format: 'psd', width: w, height: h, layers })
  assert.equal(dlPsd.ext, '.psd')
  assert.equal(dlPsd.buf.toString('ascii', 0, 4), '8BPS')

  const pngDataUrl = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64')}`
  const dlPng = credits.buildDownloadBuffer({ format: 'png', dataUrl: pngDataUrl })
  assert.equal(dlPng.ext, '.png')
  assert.equal(dlPng.format, 'png')
  assert.equal(dlPng.report, null)
  assert.ok(dlPsd.report && Array.isArray(dlPsd.report.textLayers))
})

test('PSD writer: bloques TySh de texto editable, fallback raster y lector estructural exacto', () => {
  assert.equal(psdWriter.resolvePostScriptName('"Impact", sans-serif', 900, false), 'Impact')
  assert.equal(psdWriter.resolvePostScriptName('Georgia, serif', 400, false), 'Georgia')
  assert.equal(psdWriter.resolvePostScriptName('Georgia, serif', 800, false), 'Georgia-Bold')
  assert.equal(psdWriter.resolvePostScriptName('"Segoe UI Black", sans-serif', 900, true), 'SegoeUI-BlackItalic')
  assert.equal(psdWriter.resolvePostScriptName('FuenteDesconocida', 700, false), 'Arial-BoldMT')

  const w = 8
  const h = 6
  const solid = (r, g, b, a) => {
    const buf = Buffer.alloc(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      buf[i * 4] = r; buf[i * 4 + 1] = g; buf[i * 4 + 2] = b; buf[i * 4 + 3] = a
    }
    return buf
  }
  const detailed = psdWriter.encodePsdDetailed({
    width: w,
    height: h,
    dpi: 300,
    layers: [
      { name: 'Fondo', rgba: solid(20, 20, 24, 255) },
      {
        name: 'Título editable',
        rgba: solid(255, 255, 255, 255),
        text: {
          value: 'Capa Test',
          x: 40,
          y: 60,
          fontSize: 68,
          family: 'Georgia',
          weight: 800,
          justification: 'left',
          color: [30, 27, 29, 255],
        },
      },
      {
        name: 'Texto inválido',
        rgba: solid(255, 0, 0, 255),
        text: { value: 'Mal', x: 0, y: 0, fontSize: NaN, color: [0, 0, 0, 255] },
      },
    ],
  })

  assert.deepEqual(detailed.textLayers, ['Título editable'])
  assert.equal(detailed.rasterFallback.length, 1)
  assert.equal(detailed.rasterFallback[0].name, 'Texto inválido')

  // Lector estructural mínimo del PSD hasta EOF
  const buf = detailed.buffer
  assert.equal(buf.toString('ascii', 0, 4), '8BPS')
  let off = 26
  const colorLen = buf.readUInt32BE(off); off += 4 + colorLen
  const irLen = buf.readUInt32BE(off); off += 4 + irLen
  const lmLen = buf.readUInt32BE(off); off += 4
  const lmEnd = off + lmLen
  const liLen = buf.readUInt32BE(off); off += 4
  const liEnd = off + liLen
  const count = Math.abs(buf.readInt16BE(off)); off += 2
  assert.equal(count, 3)

  const parsedRecords = []
  let totalChannelBytes = 0
  for (let i = 0; i < count; i++) {
    off += 16 // rect
    const numCh = buf.readUInt16BE(off); off += 2
    for (let c = 0; c < numCh; c++) {
      off += 2 // id
      totalChannelBytes += buf.readUInt32BE(off)
      off += 4
    }
    assert.equal(buf.toString('ascii', off, off + 4), '8BIM'); off += 4
    off += 8 // blend key + opacity + clipping + flags + filler
    const extraLen = buf.readUInt32BE(off); off += 4
    const extraEnd = off + extraLen
    const maskLen = buf.readUInt32BE(off); off += 4 + maskLen
    const blendRangesLen = buf.readUInt32BE(off); off += 4 + blendRangesLen
    const nameLen = buf.readUInt8(off)
    const nameTotal = 1 + nameLen
    const namePad = (4 - (nameTotal % 4)) % 4
    off += nameTotal + namePad
    const blocks = {}
    while (off < extraEnd) {
      assert.equal(buf.toString('ascii', off, off + 4), '8BIM'); off += 4
      const key = buf.toString('ascii', off, off + 4); off += 4
      const bLen = buf.readUInt32BE(off); off += 4
      blocks[key] = buf.subarray(off, off + bLen)
      off += bLen
    }
    assert.equal(off, extraEnd)
    parsedRecords.push(blocks)
  }

  // Verificar que los canales cuadran exactamente con liEnd (permitiendo 1 byte de relleno par)
  const remaining = liEnd - off
  assert.ok(remaining === totalChannelBytes || remaining === totalChannelBytes + 1, 'canales alineados con layer info')
  assert.ok(lmEnd < buf.length && buf.readUInt16BE(lmEnd) === 1, 'imagen combinada RLE presente tras layer & mask')

  // Todas las capas llevan luni; solo 'Título editable' lleva TySh
  assert.ok(parsedRecords.every((b) => Boolean(b.luni)))
  assert.equal(Boolean(parsedRecords[0].TySh), false)
  assert.equal(Boolean(parsedRecords[1].TySh), true)
  assert.equal(Boolean(parsedRecords[2].TySh), false)

  // Inspeccionar bloque TySh
  const ty = parsedRecords[1].TySh
  assert.equal(ty.readInt16BE(0), 1, 'TySh version 1')
  assert.equal(ty.readDoubleBE(2 + 32), 40, 'transform tx = 40')
  assert.equal(ty.readDoubleBE(2 + 40), 60, 'transform ty = 60')
  assert.equal(ty.readInt16BE(50), 50, 'text version 50')
  assert.equal(ty.readInt32BE(52), 16, 'descriptor version 16')
  const txLrUni = Buffer.alloc('Capa Test'.length * 2)
  for (let i = 0; i < 'Capa Test'.length; i++) txLrUni.writeUInt16BE('Capa Test'.charCodeAt(i), i * 2)
  assert.ok(ty.includes(txLrUni), 'descriptor TxLr incluye Txt Capa Test')
  const tyAscii = ty.toString('latin1')
  assert.ok(tyAscii.includes('/EngineDict'), 'EngineData incluye /EngineDict')
  assert.ok(tyAscii.includes('/FontSize 68.0'), 'EngineData incluye /FontSize 68.0')
  const psFontU16 = Buffer.alloc('Georgia-Bold'.length * 2)
  for (let i = 0; i < 'Georgia-Bold'.length; i++) psFontU16.writeUInt16BE('Georgia-Bold'.charCodeAt(i), i * 2)
  assert.ok(ty.includes(psFontU16), 'EngineData incluye nombre PostScript Georgia-Bold')
})

test('Créditos (presets reutilizables): guarda, filtra por slot/alcance, actualiza y borra sin afectar hojas', () => {
  const sheetsBefore = credits.list().length
  const p1 = credits.savePreset({
    name: 'Editorial Horiz',
    slot: 'start',
    scope: 'work',
    scopeKey: 'work:manhwaweb:u:1',
    config: { startOrientation: 'horizontal', accent: '#992b32', scanName: 'NoneOne' },
  })
  const p2 = credits.savePreset({
    name: 'Banner Final',
    slot: 'end',
    scope: 'scan',
    scopeKey: 'scan:manhwaweb:u',
    config: { endBg: '#afa59e', artSide: 'center', artVeil: 50 },
  })
  assert.ok(p1.preset.id && p2.preset.id)
  assert.equal(credits.listPresets({ slot: 'start', scopeKeys: ['work:manhwaweb:u:1', 'scan:manhwaweb:u'] }).length, 1)
  assert.equal(credits.listPresets({ slot: 'end', scopeKeys: ['work:manhwaweb:u:1', 'scan:manhwaweb:u'] }).length, 1)

  const updated = credits.savePreset({
    id: p1.preset.id,
    name: 'Editorial Horiz v2',
    slot: 'start',
    scope: 'work',
    scopeKey: 'work:manhwaweb:u:1',
    config: { startOrientation: 'horizontal', accent: '#1d4ed8' },
  })
  assert.equal(updated.preset.name, 'Editorial Horiz v2')
  assert.equal(updated.list.length, 1)

  const deleted = credits.deletePreset(p1.preset.id, { slot: 'start', scopeKeys: ['work:manhwaweb:u:1'] })
  assert.equal(deleted.list.length, 0)
  assert.equal(credits.list().length, sheetsBefore, 'presets no alteran las hojas guardadas')
})
