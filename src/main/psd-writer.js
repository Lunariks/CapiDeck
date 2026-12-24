/**
 * Escritor puro en Node de archivos Adobe Photoshop PSD v1 (RGB 8 bits, 4 canales RGBA)
 * con soporte de múltiples capas, compresión PackBits RLE por scanline, metadato
 * ResolutionInfo (300 PPI), nombres Unicode (`luni`) y capas de texto editables (`TySh`).
 *
 * Nota técnica:
 *  - Cada capa de texto editable incluye el bloque `TySh` con descriptor `TxLr` y
 *    `EngineData` compatible con Photoshop y Photopea, y SIEMPRE conserva sus píxeles
 *    RGBA como respaldo visual.
 *  - No se emite la caché global `Txt2` (opcional en el formato PSD) para evitar riesgo
 *    de corrupción entre versiones de visores.
 *  - Textos con contornos (`strokeText`), rellenos no sólidos (degradados/patrones) o
 *    texto rotado quedan rasterizados y se reportan en `rasterFallback`.
 */

const MAX_DIM = 8192

/* ---------- Helpers binarios big-endian y descriptores Adobe ---------- */

function u16(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff, 0); return b }
function i16(v) { const b = Buffer.alloc(2); b.writeInt16BE(v, 0); return b }
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b }
function i32(v) { const b = Buffer.alloc(4); b.writeInt32BE(v | 0, 0); return b }
function f64(v) { const b = Buffer.alloc(8); b.writeDoubleBE(Number(v) || 0, 0); return b }

function descUnicode(str) {
  const s = String(str ?? '')
  const out = Buffer.alloc(4 + s.length * 2 + 2)
  out.writeUInt32BE(s.length + 1, 0)
  for (let i = 0; i < s.length; i++) out.writeUInt16BE(s.charCodeAt(i), 4 + i * 2)
  out.writeUInt16BE(0, 4 + s.length * 2)
  return out
}

function descId(id) {
  const s = String(id ?? '')
  if (s.length === 4) {
    const out = Buffer.alloc(8)
    out.writeUInt32BE(0, 0)
    out.write(s, 4, 'ascii')
    return out
  }
  const strBuf = Buffer.from(s, 'ascii')
  return Buffer.concat([u32(strBuf.length), strBuf])
}

function encodeDescValue(type, value) {
  const tag = Buffer.from(type, 'ascii')
  if (type === 'TEXT') return Buffer.concat([tag, descUnicode(value)])
  if (type === 'enum') return Buffer.concat([tag, descId(value[0]), descId(value[1])])
  if (type === 'long') return Buffer.concat([tag, i32(value)])
  if (type === 'doub') return Buffer.concat([tag, f64(value)])
  if (type === 'UntF') return Buffer.concat([tag, Buffer.from(value[0], 'ascii'), f64(value[1])])
  if (type === 'tdta') {
    const raw = Buffer.isBuffer(value) ? value : Buffer.from(value)
    return Buffer.concat([tag, u32(raw.length), raw])
  }
  if (type === 'Objc') return Buffer.concat([tag, encodeDescriptor(value[0], value[1])])
  throw new Error(`Tipo de descriptor PSD no soportado: ${type}`)
}

function encodeDescriptor(classId, items) {
  const chunks = [descUnicode(''), descId(classId), u32(items.length)]
  for (const [key, type, value] of items) {
    chunks.push(descId(key), encodeDescValue(type, value))
  }
  return Buffer.concat(chunks)
}

function psUtf16String(str) {
  const s = String(str ?? '')
  const bytes = [0x28, 0xfe, 0xff] // '(' + UTF-16BE BOM
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    const hi = (code >> 8) & 0xff
    const lo = code & 0xff
    if (hi === 0x28 || hi === 0x29 || hi === 0x5c) bytes.push(0x5c)
    bytes.push(hi)
    if (lo === 0x28 || lo === 0x29 || lo === 0x5c) bytes.push(0x5c)
    bytes.push(lo)
  }
  bytes.push(0x29) // ')'
  return Buffer.from(bytes)
}

function psNum(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return '0.0'
  if (Math.abs(n - Math.round(n)) < 1e-6) return Math.round(n).toFixed(1)
  return String(Number(n.toFixed(4)))
}

function resolvePostScriptName(family, weight = 400, italic = false) {
  const first = String(family || '')
    .split(',')[0]
    .replace(/["']/g, '')
    .trim()
    .toLowerCase()
  const w = Number(weight) || 400
  const it = Boolean(italic)

  if (first === 'impact' || first === 'haettenschweiler') return 'Impact'
  if (first === 'georgia' || first === 'palatino linotype') {
    if (w >= 600 && it) return 'Georgia-BoldItalic'
    if (w >= 600) return 'Georgia-Bold'
    if (it) return 'Georgia-Italic'
    return 'Georgia'
  }
  if (first.startsWith('segoe ui')) {
    const isBlack = first.includes('black') || w >= 900
    if (isBlack) return it ? 'SegoeUI-BlackItalic' : 'SegoeUI-Black'
    if (w >= 700) return it ? 'SegoeUI-BoldItalic' : 'SegoeUI-Bold'
    if (w >= 600) return it ? 'SegoeUI-SemiboldItalic' : 'SegoeUI-Semibold'
    return it ? 'SegoeUI-Italic' : 'SegoeUI'
  }
  if (w >= 600 && it) return 'Arial-BoldItalicMT'
  if (w >= 600) return 'Arial-BoldMT'
  if (it) return 'Arial-ItalicMT'
  return 'ArialMT'
}

function normalizeTextMeta(text) {
  if (!text || typeof text !== 'object') return { error: 'metadatos de texto ausentes' }
  const value = String(text.value ?? '').replace(/\r\n|\n/g, '\r')
  if (!value.trim()) return { error: 'texto vacío' }
  if (value.length > 4000) return { error: 'texto demasiado largo' }
  const x = Number(text.x)
  const y = Number(text.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { error: 'coordenadas de texto no finitas' }
  const fontSize = Number(text.fontSize)
  if (!Number.isFinite(fontSize) || fontSize < 1 || fontSize > 2000) return { error: 'tamaño de fuente inválido' }

  const rawJust = String(text.justification || 'left').toLowerCase()
  const justification = rawJust === 'start'
    ? 'left'
    : (rawJust === 'end' ? 'right' : rawJust)
  if (!['left', 'center', 'right'].includes(justification)) {
    return { error: 'alineación de texto no válida' }
  }

  if (!Array.isArray(text.color) || text.color.length < 3 || text.color.length > 4) {
    return { error: 'color de texto inválido' }
  }
  const color = [
    Math.max(0, Math.min(255, Number(text.color[0]))),
    Math.max(0, Math.min(255, Number(text.color[1]))),
    Math.max(0, Math.min(255, Number(text.color[2]))),
    text.color.length === 4 ? Math.max(0, Math.min(255, Number(text.color[3]))) : 255,
  ]
  if (color.some((c) => !Number.isFinite(c))) return { error: 'color de texto con valores no numéricos' }

  const rawLeading = text.leading != null ? Number(text.leading) : null
  const leading = rawLeading != null && Number.isFinite(rawLeading) && rawLeading >= 0 ? rawLeading : null
  const lines = value.split('\r')
  const maxLineLen = Math.max(1, ...lines.map((l) => l.length))
  const rawBoxW = text.boxWidth != null ? Number(text.boxWidth) : null
  const boxWidth = rawBoxW != null && Number.isFinite(rawBoxW) && rawBoxW > 0
    ? rawBoxW
    : fontSize * 0.6 * maxLineLen
  const family = String(text.family || 'Segoe UI').trim() || 'Segoe UI'
  const weight = Number.isFinite(Number(text.weight)) ? Number(text.weight) : 400
  const italic = Boolean(text.italic)

  return {
    value,
    lines,
    x,
    y,
    fontSize,
    justification,
    color,
    leading,
    boxWidth,
    family,
    weight,
    italic,
    postScriptName: resolvePostScriptName(family, weight, italic),
  }
}

function buildEngineData(meta) {
  const full = `${meta.value}\r`
  const n = full.length
  const j = meta.justification === 'left' ? 0 : (meta.justification === 'right' ? 1 : 2)
  const r = psNum(meta.color[0] / 255)
  const g = psNum(meta.color[1] / 255)
  const b = psNum(meta.color[2] / 255)
  const size = psNum(meta.fontSize)
  const leadClause = meta.lines.length > 1 && meta.leading != null && meta.leading > 0
    ? `/AutoLeading false /Leading ${psNum(meta.leading)}`
    : '/AutoLeading true /Leading 0.0'

  const fontNameBuf = psUtf16String(meta.postScriptName)
  const invisFontBuf = psUtf16String('AdobeInvisFont')
  const normalNameBuf = psUtf16String('Normal RGB')
  const textBuf = psUtf16String(full)

  const res = Buffer.concat([
    Buffer.from('<< /KinsokuSet [ ] /MojiKumiSet [ ] /TheNormalStyleSheet 0 /TheNormalParagraphSheet 0 /ParagraphSheetSet [ << /Name ', 'ascii'),
    normalNameBuf,
    Buffer.from(' /DefaultStyleSheet 0 /Properties << /Justification 0 >> >> ] /StyleSheetSet [ << /Name ', 'ascii'),
    normalNameBuf,
    Buffer.from(' /StyleSheetData << /Font 0 /FontSize 12.0 /FillColor << /Type 1 /Values [ 1.0 0.0 0.0 0.0 ] >> >> >> ] /FontSet [ << /Name ', 'ascii'),
    fontNameBuf,
    Buffer.from(' /Script 0 /FontType 0 /Synthetic 0 >> << /Name ', 'ascii'),
    invisFontBuf,
    Buffer.from(' /Script 0 /FontType 0 /Synthetic 0 >> ] /SuperscriptSize .583 /SuperscriptPosition .333 /SubscriptSize .583 /SubscriptPosition .333 /SmallCapSize .7 >>', 'ascii'),
  ])

  return Buffer.concat([
    Buffer.from('\n<<\n/EngineDict\n<<\n/Editor << /Text ', 'ascii'),
    textBuf,
    Buffer.from(' >>\n/ParagraphRun\n<<\n/DefaultRunData << /ParagraphSheet << /DefaultStyleSheet 0 /Properties << >> >> /Adjustments << /Axis [ 1.0 0.0 1.0 ] /XY [ 0.0 0.0 ] >> >>\n/RunArray [ << /ParagraphSheet << /DefaultStyleSheet 0 /Properties << /Justification ', 'ascii'),
    Buffer.from(`${j} /FirstLineIndent 0.0 /StartIndent 0.0 /EndIndent 0.0 /SpaceBefore 0.0 /SpaceAfter 0.0 /AutoHyphenate false /AutoLeading 1.2 /LeadingType 0 /Hanging false /Burasagari false /KinsokuOrder 0 /EveryLineComposer false >> >> /Adjustments << /Axis [ 1.0 0.0 1.0 ] /XY [ 0.0 0.0 ] >> >> ]\n/RunLengthArray [ ${n} ]\n/IsJoinable 1\n>>\n/StyleRun\n<<\n/DefaultRunData << /StyleSheet << /StyleSheetData << >> >> >>\n/RunArray [ << /StyleSheet << /StyleSheetData << /Font 0 /FontSize ${size} /FauxBold false /FauxItalic false ${leadClause} /HorizontalScale 1.0 /VerticalScale 1.0 /Tracking 0 /AutoKerning true /Kerning 0 /BaselineShift 0.0 /FontCaps 0 /FontBaseline 0 /Underline false /Strikethrough false /Ligatures true /DLigatures false /BaselineDirection 2 /Tsume 0.0 /StyleRunAlignment 2 /Language 0 /NoBreak false /FillColor << /Type 1 /Values [ 1.0 ${r} ${g} ${b} ] >> /StrokeColor << /Type 1 /Values [ 1.0 0.0 0.0 0.0 ] >> /FillFlag true /StrokeFlag false /FillFirst true /YUnderline 1 /OutlineWidth 1.0 /CharacterDirection 0 /HindiNumbers false /Kashida 1 /DiacriticPos 2 >> >> >> ]\n/RunLengthArray [ ${n} ]\n/IsJoinable 2\n>>\n/GridInfo << /GridIsOn false /ShowGrid false /GridSize 18.0 /GridLeading 22.0 /GridColor << /Type 1 /Values [ 0.0 0.0 0.0 1.0 ] >> /GridLeadingFillColor << /Type 1 /Values [ 0.0 0.0 0.0 1.0 ] >> /AlignLineHeightToGridFlags false >>\n/AntiAlias 4\n/UseFractionalGlyphWidths true\n/Rendered << /Version 1 /Shapes << /WritingDirection 0 /Children [ << /ShapeType 0 /Procession 0 /Lines << /WritingDirection 0 /Children [ ] >> /Cookie << /Photoshop << /ShapeType 0 /PointBase [ 0.0 0.0 ] /Base << /ShapeType 0 /TransformPoint0 [ 1.0 0.0 ] /TransformPoint1 [ 0.0 1.0 ] /TransformPoint2 [ 0.0 0.0 ] >> >> >> >> ] >> >>\n>>\n/ResourceDict `, 'ascii'),
    res,
    Buffer.from('\n/DocumentResources ', 'ascii'),
    res,
    Buffer.from('\n>>\n', 'ascii'),
  ])
}

function buildTypeToolBlock(meta) {
  const nLines = meta.lines.length
  const w = meta.boxWidth
  const leading = meta.leading != null && meta.leading > 0 ? meta.leading : meta.fontSize * 1.2
  const ascent = meta.fontSize * 0.9
  const descent = (nLines - 1) * leading + meta.fontSize * 0.25
  const bl = meta.justification === 'left' ? 0 : (meta.justification === 'center' ? -w / 2 : -w)
  const br = bl + w
  const bt = -ascent
  const bb = descent

  const boxItems = [
    ['Left', 'UntF', ['#Pnt', bl]],
    ['Top ', 'UntF', ['#Pnt', bt]],
    ['Rght', 'UntF', ['#Pnt', br]],
    ['Btom', 'UntF', ['#Pnt', bb]],
  ]

  const engineData = buildEngineData(meta)
  const txLrDesc = encodeDescriptor('TxLr', [
    ['Txt ', 'TEXT', meta.value],
    ['textGridding', 'enum', ['textGridding', 'None']],
    ['Ornt', 'enum', ['Ornt', 'Hrzn']],
    ['AntA', 'enum', ['Annt', 'AnSm']],
    ['bounds', 'Objc', ['bounds', boxItems]],
    ['boundingBox', 'Objc', ['boundingBox', boxItems]],
    ['TextIndex', 'long', 0],
    ['EngineData', 'tdta', engineData],
  ])

  const warpDesc = encodeDescriptor('warp', [
    ['warpStyle', 'enum', ['warpStyle', 'warpNone']],
    ['warpValue', 'doub', 0],
    ['warpPerspective', 'doub', 0],
    ['warpPerspectiveOther', 'doub', 0],
    ['warpRotate', 'enum', ['Ornt', 'Hrzn']],
  ])

  const body = Buffer.concat([
    i16(1), // TySh version
    f64(1), f64(0), f64(0), f64(1), f64(meta.x), f64(meta.y), // 2D transform
    i16(50), // text version
    i32(16), // descriptor version
    txLrDesc,
    i16(1), // warp version
    i32(16), // warp descriptor version
    warpDesc,
    i32(Math.round(meta.x + bl)),
    i32(Math.round(meta.y + bt)),
    i32(Math.round(meta.x + br)),
    i32(Math.round(meta.y + bb)),
  ])

  const padLen = (4 - (body.length % 4)) % 4
  const paddedLen = body.length + padLen
  const header = Buffer.alloc(12)
  header.write('8BIM', 0, 'ascii')
  header.write('TySh', 4, 'ascii')
  header.writeUInt32BE(paddedLen, 8)
  return padLen ? Buffer.concat([header, body, Buffer.alloc(padLen)]) : Buffer.concat([header, body])
}

function packBitsEncode(row) {
  const len = row.length
  if (!len) return Buffer.alloc(0)
  const out = []
  let i = 0
  while (i < len) {
    // Detectar secuencia repetida (>= 3 bytes iguales, o 2 al final)
    let run = 1
    while (i + run < len && run < 128 && row[i + run] === row[i]) run++
    if (run >= 3) {
      out.push((257 - run) & 0xff, row[i])
      i += run
      continue
    }
    // Secuencia literal
    const start = i
    let lit = 0
    while (i < len && lit < 128) {
      let rep = 1
      while (i + rep < len && rep < 3 && row[i + rep] === row[i]) rep++
      if (rep >= 3 && lit > 0) break
      i++
      lit++
    }
    out.push((lit - 1) & 0xff)
    for (let k = start; k < start + lit; k++) out.push(row[k])
  }
  return Buffer.from(out)
}

function packBitsDecode(buf, expectedLen) {
  const src = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  const out = Buffer.alloc(expectedLen)
  let i = 0
  let o = 0
  while (i < src.length && o < expectedLen) {
    const header = src.readInt8(i++)
    if (header >= 0) {
      const count = header + 1
      for (let k = 0; k < count && i < src.length && o < expectedLen; k++) {
        out[o++] = src[i++]
      }
    } else if (header > -128) {
      const count = 1 - header
      const val = src[i++]
      for (let k = 0; k < count && o < expectedLen; k++) {
        out[o++] = val
      }
    }
  }
  return out
}

function toBuffer(raw, expectedLen, label) {
  if (!raw) throw new Error(`Falta el buffer de píxeles para ${label}.`)
  const buf = Buffer.isBuffer(raw)
    ? raw
    : (raw instanceof Uint8Array || ArrayBuffer.isView(raw)
      ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
      : Buffer.from(raw))
  if (buf.length !== expectedLen) {
    throw new Error(`Tamaño de imagen inválido en ${label}: se esperaban ${expectedLen} bytes y llegaron ${buf.length}.`)
  }
  return buf
}

/** Compone capas RGBA bottom-to-top usando alpha-over estándar y bounding box opcional por capa. */
function compositeLayersRgba(width, height, layers) {
  const pxCount = width * height
  const out = Buffer.alloc(pxCount * 4)
  for (const layer of layers) {
    if (layer.visible === false) continue
    const left = Math.max(0, Math.floor(Number(layer.left) || 0))
    const top = Math.max(0, Math.floor(Number(layer.top) || 0))
    const lw = Math.floor(Number(layer.width) || width)
    const lh = Math.floor(Number(layer.height) || height)
    const src = layer._buf || toBuffer(layer.rgba, lw * lh * 4, layer.name || 'capa')
    const layerOpacity = Math.max(0, Math.min(255, layer.opacity == null ? 255 : Math.round(Number(layer.opacity)))) / 255
    for (let y = 0; y < lh; y++) {
      const dy = top + y
      if (dy < 0 || dy >= height) continue
      for (let x = 0; x < lw; x++) {
        const dx = left + x
        if (dx < 0 || dx >= width) continue
        const sOff = (y * lw + x) * 4
        const sa = (src[sOff + 3] / 255) * layerOpacity
        if (sa <= 0) continue
        const dOff = (dy * width + dx) * 4
        const da = out[dOff + 3] / 255
        const oa = sa + da * (1 - sa)
        if (oa <= 0) continue
        out[dOff] = Math.round((src[sOff] * sa + out[dOff] * da * (1 - sa)) / oa)
        out[dOff + 1] = Math.round((src[sOff + 1] * sa + out[dOff + 1] * da * (1 - sa)) / oa)
        out[dOff + 2] = Math.round((src[sOff + 2] * sa + out[dOff + 2] * da * (1 - sa)) / oa)
        out[dOff + 3] = Math.round(oa * 255)
      }
    }
  }
  return out
}

function encodeChannelRle(rgba, width, height, channelOffset) {
  const rowCounts = Buffer.alloc(height * 2)
  const rows = new Array(height)
  const rowBuf = Buffer.alloc(width)
  let total = 0
  for (let y = 0; y < height; y++) {
    const base = y * width * 4 + channelOffset
    for (let x = 0; x < width; x++) rowBuf[x] = rgba[base + x * 4]
    const enc = packBitsEncode(rowBuf)
    rows[y] = enc
    rowCounts.writeUInt16BE(enc.length, y * 2)
    total += enc.length
  }
  const compression = Buffer.alloc(2)
  compression.writeUInt16BE(1, 0) // RLE PackBits
  return Buffer.concat([compression, rowCounts, ...rows], 2 + rowCounts.length + total)
}

function makePascalName(name) {
  const ascii = String(name || 'Capa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .slice(0, 255) || 'Capa'
  const strBuf = Buffer.from(ascii, 'ascii')
  const rawLen = 1 + strBuf.length
  const padLen = (4 - (rawLen % 4)) % 4
  const out = Buffer.alloc(rawLen + padLen)
  out[0] = strBuf.length
  strBuf.copy(out, 1)
  return out
}

function makeLuniBlock(name) {
  const str = String(name || 'Capa').slice(0, 255)
  const u16 = Buffer.alloc(str.length * 2)
  for (let i = 0; i < str.length; i++) u16.writeUInt16BE(str.charCodeAt(i), i * 2)
  const dataLen = 4 + u16.length
  const pad = dataLen % 2 === 1 ? 1 : 0
  const header = Buffer.alloc(16)
  header.write('8BIM', 0, 'ascii')
  header.write('luni', 4, 'ascii')
  header.writeUInt32BE(dataLen, 8)
  header.writeUInt32BE(str.length, 12)
  return pad ? Buffer.concat([header, u16, Buffer.alloc(pad)]) : Buffer.concat([header, u16])
}

/**
 * Construye el bloque oficial Image Resource 0x03ED (1005 = ResolutionInfo)
 * para que Photoshop, Affinity y Photopea muestren correctamente los PPI.
 */
function buildResolutionResource(dpi = 300) {
  const safeDpi = Math.max(72, Math.min(1200, Math.round(Number(dpi) || 300)))
  const fixedRes = safeDpi << 16 // Fixed 16.16 (px/inch)
  const buf = Buffer.alloc(28)
  buf.write('8BIM', 0, 'ascii')
  buf.writeUInt16BE(1005, 4) // ID 0x03ED ResolutionInfo
  buf.writeUInt16BE(0, 6) // Pascal name vacío + pad a 2 bytes
  buf.writeUInt32BE(16, 8) // Longitud de datos: 16 bytes
  buf.writeUInt32BE(fixedRes, 12) // hRes
  buf.writeUInt16BE(1, 16) // hResUnit = 1 (pixels per inch)
  buf.writeUInt16BE(1, 18) // widthUnit = 1 (inches)
  buf.writeUInt32BE(fixedRes, 20) // vRes
  buf.writeUInt16BE(1, 24) // vResUnit = 1 (pixels per inch)
  buf.writeUInt16BE(1, 26) // heightUnit = 1 (inches)
  return buf
}

function buildLayerRecord(name, channelChunks, { opacity = 255, visible = true, left = 0, top = 0, extraBlocks = [] } = {}) {
  const rect = Buffer.alloc(16)
  rect.writeInt32BE(top, 0) // top
  rect.writeInt32BE(left, 4) // left
  rect.writeInt32BE(top + channelChunks.height, 8) // bottom
  rect.writeInt32BE(left + channelChunks.width, 12) // right

  const numChannels = Buffer.alloc(2)
  numChannels.writeUInt16BE(4, 0)

  // Orden de canales por capa: -1 (A), 0 (R), 1 (G), 2 (B)
  const chIds = [-1, 0, 1, 2]
  const chInfo = Buffer.alloc(4 * 6)
  chIds.forEach((id, idx) => {
    chInfo.writeInt16BE(id, idx * 6)
    chInfo.writeUInt32BE(channelChunks.chunks[idx].length, idx * 6 + 2)
  })

  const blendHeader = Buffer.alloc(12)
  blendHeader.write('8BIM', 0, 'ascii')
  blendHeader.write('norm', 4, 'ascii')
  blendHeader.writeUInt8(Math.max(0, Math.min(255, Math.round(Number(opacity)))), 8)
  blendHeader.writeUInt8(0, 9) // clipping: base
  blendHeader.writeUInt8(visible === false ? 2 : 0, 10) // bit 1 = hidden
  blendHeader.writeUInt8(0, 11) // filler

  const maskLen = Buffer.alloc(4) // 0
  const blendRangesLen = Buffer.alloc(4) // 0
  const pascalName = makePascalName(name)
  const luni = makeLuniBlock(name)
  const extraParts = [maskLen, blendRangesLen, pascalName, luni]
  if (Array.isArray(extraBlocks) && extraBlocks.length) extraParts.push(...extraBlocks)
  const extraBody = Buffer.concat(extraParts)
  const extraLen = Buffer.alloc(4)
  extraLen.writeUInt32BE(extraBody.length, 0)

  return Buffer.concat([rect, numChannels, chInfo, blendHeader, extraLen, extraBody])
}

/**
 * Codifica un PSD válido v1 RGB 8 bits con capas RGBA separadas (soporta bounding box por capa),
 * bloques de texto editable (`TySh`), metadato ResolutionInfo (PPI) e imagen combinada.
 * Devuelve `{ buffer, textLayers, rasterFallback }` con el reporte de qué capas quedaron editables.
 */
function encodePsdDetailed({ width, height, dpi = 300, layers, composite = null, editableText = true } = {}) {
  const w = Math.floor(Number(width))
  const h = Math.floor(Number(height))
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1 || w > MAX_DIM || h > MAX_DIM) {
    throw new Error('Dimensiones PSD inválidas.')
  }
  if (!Array.isArray(layers) || !layers.length) {
    throw new Error('Se necesita al menos una capa para exportar PSD.')
  }
  const textLayers = []
  const rasterFallback = []
  const expectedLen = w * h * 4
  const prepared = layers.map((layer, idx) => {
    const hasBounds = layer?.width != null && layer?.height != null
    const left = hasBounds ? Math.floor(Number(layer.left) || 0) : 0
    const top = hasBounds ? Math.floor(Number(layer.top) || 0) : 0
    const lw = hasBounds ? Math.floor(Number(layer.width)) : w
    const lh = hasBounds ? Math.floor(Number(layer.height)) : h
    if (!Number.isFinite(lw) || !Number.isFinite(lh) || lw < 1 || lh < 1 || left < 0 || top < 0 || left + lw > w || top + lh > h) {
      throw new Error(`Límites de capa inválidos en ${layer?.name || `capa ${idx + 1}`}.`)
    }
    const name = String(layer?.name || `Capa ${idx + 1}`).trim() || `Capa ${idx + 1}`
    const extraBlocks = []
    if (layer?.textFallback && typeof layer.textFallback === 'string') {
      rasterFallback.push({ name, reason: layer.textFallback })
    } else if (layer?.text && editableText !== false) {
      const meta = normalizeTextMeta(layer.text)
      if (meta.error) {
        rasterFallback.push({ name, reason: meta.error })
      } else {
        try {
          extraBlocks.push(buildTypeToolBlock(meta))
          textLayers.push(name)
        } catch (err) {
          rasterFallback.push({ name, reason: err?.message || 'error al serializar TySh' })
        }
      }
    }
    return {
      name,
      opacity: layer?.opacity == null ? 255 : layer.opacity,
      visible: layer?.visible !== false,
      left,
      top,
      width: lw,
      height: lh,
      extraBlocks,
      _buf: toBuffer(layer?.rgba, lw * lh * 4, name),
    }
  })

  // 1) File Header (26 bytes)
  const header = Buffer.alloc(26)
  header.write('8BPS', 0, 'ascii')
  header.writeUInt16BE(1, 4) // PSD v1
  // bytes 6..11 reservados (0)
  header.writeUInt16BE(4, 12) // canales: R, G, B, A
  header.writeUInt32BE(h, 14)
  header.writeUInt32BE(w, 18)
  header.writeUInt16BE(8, 22) // profundidad 8 bits
  header.writeUInt16BE(3, 24) // modo RGB

  // 2) Color Mode Data (vacío)
  const colorMode = Buffer.alloc(4)

  // 3) Image Resources (ResolutionInfo 0x03ED)
  const resBlock = buildResolutionResource(dpi)
  const imageResourcesLen = Buffer.alloc(4)
  imageResourcesLen.writeUInt32BE(resBlock.length, 0)
  const imageResources = Buffer.concat([imageResourcesLen, resBlock])

  // 4) Layer and Mask Information Section
  const layerRecords = []
  const layerChannelBuffers = []
  for (const layer of prepared) {
    // Canales de capa en orden: A (-1), R (0), G (1), B (2)
    const chunks = [
      encodeChannelRle(layer._buf, layer.width, layer.height, 3),
      encodeChannelRle(layer._buf, layer.width, layer.height, 0),
      encodeChannelRle(layer._buf, layer.width, layer.height, 1),
      encodeChannelRle(layer._buf, layer.width, layer.height, 2),
    ]
    layerRecords.push(buildLayerRecord(layer.name, { width: layer.width, height: layer.height, chunks }, layer))
    layerChannelBuffers.push(...chunks)
  }

  const layerCount = Buffer.alloc(2)
  layerCount.writeInt16BE(-prepared.length, 0) // negativo = primer canal alfa es transparencia global
  let layerInfoBody = Buffer.concat([layerCount, ...layerRecords, ...layerChannelBuffers])
  if (layerInfoBody.length % 2 === 1) {
    layerInfoBody = Buffer.concat([layerInfoBody, Buffer.alloc(1)])
  }
  const layerInfoLen = Buffer.alloc(4)
  layerInfoLen.writeUInt32BE(layerInfoBody.length, 0)

  const globalLayerMaskLen = Buffer.alloc(4) // 0
  const layerAndMaskBody = Buffer.concat([layerInfoLen, layerInfoBody, globalLayerMaskLen])
  const layerAndMaskLen = Buffer.alloc(4)
  layerAndMaskLen.writeUInt32BE(layerAndMaskBody.length, 0)

  // 5) Merged Composite Image Data (planar R, G, B, A comprimido PackBits RLE)
  const mergedRgba = composite
    ? toBuffer(composite, expectedLen, 'imagen combinada')
    : compositeLayersRgba(w, h, prepared)
  const totalRows = h * 4
  const mergedRowCounts = Buffer.alloc(totalRows * 2)
  const mergedRows = new Array(totalRows)
  const rowBuf = Buffer.alloc(w)
  let rowIndex = 0
  let mergedDataSize = 0
  for (let ch = 0; ch < 4; ch++) {
    for (let y = 0; y < h; y++) {
      const base = y * w * 4 + ch
      for (let x = 0; x < w; x++) rowBuf[x] = mergedRgba[base + x * 4]
      const enc = packBitsEncode(rowBuf)
      mergedRows[rowIndex] = enc
      mergedRowCounts.writeUInt16BE(enc.length, rowIndex * 2)
      mergedDataSize += enc.length
      rowIndex++
    }
  }
  const mergedCompression = Buffer.alloc(2)
  mergedCompression.writeUInt16BE(1, 0) // RLE PackBits
  const mergedImage = Buffer.concat(
    [mergedCompression, mergedRowCounts, ...mergedRows],
    2 + mergedRowCounts.length + mergedDataSize,
  )

  const buffer = Buffer.concat([
    header,
    colorMode,
    imageResources,
    layerAndMaskLen,
    layerAndMaskBody,
    mergedImage,
  ])
  return { buffer, textLayers, rasterFallback }
}

function encodePsd(opts = {}) {
  return encodePsdDetailed(opts).buffer
}

module.exports = {
  packBitsEncode,
  packBitsDecode,
  buildResolutionResource,
  resolvePostScriptName,
  normalizeTextMeta,
  buildEngineData,
  buildTypeToolBlock,
  compositeLayersRgba,
  encodePsdDetailed,
  encodePsd,
}
