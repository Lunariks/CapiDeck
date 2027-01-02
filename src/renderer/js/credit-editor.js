'use strict'

/* =========================================================
   Editor <canvas> editorial / orgánico de hojas de créditos
   (inicio y finales) inspirado en composiciones reales de scan.
   Cumple CSP estricta (style-src 'self'): sin estilos inline.
   ========================================================= */

const CE_START_WIDTH = 800
const CE_START_HEIGHT = 1120
const CE_START_H_WIDTH = 1280
const CE_START_H_HEIGHT = 720
const CE_RENDER_SCALE = 2
const CE_PSD_DPI = 300
const CE_WIDTH = CE_START_WIDTH
const CE_HEIGHT = CE_START_HEIGHT
const CE_MAX_LINKS = 5

const CE_START_LINK_PRESETS = new Set(['poster-links', 'geo-panels', 'split-staff-avatars'])
const CE_LABEL_YELLOW = '#f4c430'
// Tipografía editable del título principal en "Paneles geométricos + banderín" (soporte completo ¡¿ÁÉÍÓÚÑ)
const CE_GEO_TITLE_STYLE = {
  family: '"Barlow Condensed", "Oswald", "Bahnschrift SemiCondensed", "Bahnschrift", "Segoe UI", sans-serif',
  weight: 700,
  letterSpacingEm: 0.03,
}
const CE_BRAND_ICON_PATHS = {
  discord: 'assets/icon-discord.png',
  kofi: 'assets/icon-kofi.png',
  patreon: 'assets/icon-patreon.png',
}

const CE_PALETTES = {
  warm: { bg: '#afa59e', text: '#1c1816', accent: '#992b32' },
  ink: { bg: '#f5f1ea', text: '#1b1917', accent: '#b45309' },
  dark: { bg: '#16171b', text: '#f3f1ec', accent: '#d97706' },
  sage: { bg: '#e6ebe7', text: '#17211c', accent: '#2c6650' },
}

const CE_LINK_TYPES = [
  { value: 'web', label: 'Web', defaultLabel: 'Sitio web', placeholder: 'tuscan.xyz', tab: 'WEB OFICIAL' },
  { value: 'discord', label: 'Discord', defaultLabel: 'Discord', placeholder: 'discord.gg/tuscan', tab: '' },
  { value: 'facebook', label: 'Facebook', defaultLabel: 'Facebook', placeholder: 'fb.com/tuscan', tab: '' },
  { value: 'kofi', label: 'Ko-fi', defaultLabel: 'Apóyanos en Ko-fi', placeholder: 'ko-fi.com/tuscan', tab: 'APOYO' },
  { value: 'patreon', label: 'Patreon', defaultLabel: 'Patreon', placeholder: 'patreon.com/tuscan', tab: 'APOYO' },
]

const CE_START_PRESET_DEFAULTS = {
  'editorial-clean': { bg: '#f7f3ec', text: '#1e1b1d' },
  'cover-ribbon': { bg: '#fff9eb', text: '#201b17' },
  'minimal-dark': { bg: '#14151a', text: '#f7f5f0' },
  'poster-links': { bg: '#111216', text: '#ffffff' },
  'geo-panels': { bg: '#14161d', text: '#f4c430' },
  'poster-skew-cards': { bg: '#141a35', text: '#ffffff' },
  'split-staff-avatars': { bg: '#2d3037', text: '#ffffff' },
  'fullbleed-overlay': { bg: '#111216', text: '#ffffff' },
}

const ce = {
  slot: 'start',
  startOrientation: 'vertical',
  byOrientation: {
    vertical: { offsetX: 0, offsetY: 0, coverFrame: 'full', startBgMode: 'integrated' },
    horizontal: { offsetX: 0, offsetY: 0, coverFrame: 'medium', startBgMode: 'integrated' },
  },
  endOffset: { offsetX: 0, offsetY: 0 },
  offsetX: 0,
  offsetY: 0,
  presets: [],
  coverDataUrl: null,
  customCover: false,
  logoDataUrl: null,
  customLogo: false,
  logoName: '',
  startBgArtDataUrl: null,
  startBgArtName: '',
  artDataUrl: null,
  artName: '',
  linkRows: [],
  initializedEndDefaults: false,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  dragBaseX: 0,
  dragBaseY: 0,
  onSaved: null,
  renderSeq: 0,
}

let ceActiveSkipTokens = null

function ceDrawOn(mask, token) {
  if (ceActiveSkipTokens && ceActiveSkipTokens.has(token)) return false
  return !mask || mask === 'all' || mask === token
}

function ceLayerFlags(mask) {
  const m = mask || 'all'
  return {
    bg: m === 'all' || m === 'bg',
    media: m === 'all' || m === 'media',
    text: m === 'all' || m === 'text',
  }
}

async function ceLoadBrandIcons() {
  const entries = await Promise.all(
    Object.entries(CE_BRAND_ICON_PATHS).map(async ([key, src]) => [key, await ceLoadImage(src)]),
  )
  return Object.fromEntries(entries)
}

function ceDefaultOrientationMap(raw = {}) {
  const baseFrame = ['full', 'medium', 'compact'].includes(raw.coverFrame) ? raw.coverFrame : 'full'
  const baseBg = ['integrated', 'blurred', 'clean'].includes(raw.startBgMode) ? raw.startBgMode : 'integrated'
  const baseOx = Number(raw.offsetX) || 0
  const baseOy = Number(raw.offsetY) || 0
  const ori = raw.startOrientation === 'horizontal' ? 'horizontal' : 'vertical'
  const src = raw.byOrientation && typeof raw.byOrientation === 'object' ? raw.byOrientation : {}
  const normOne = (key, fallbackFrame, fallbackBg, fallbackOx, fallbackOy) => {
    const item = src[key] && typeof src[key] === 'object' ? src[key] : {}
    return {
      offsetX: item.offsetX != null ? (Number(item.offsetX) || 0) : fallbackOx,
      offsetY: item.offsetY != null ? (Number(item.offsetY) || 0) : fallbackOy,
      coverFrame: ['full', 'medium', 'compact'].includes(item.coverFrame) ? item.coverFrame : fallbackFrame,
      startBgMode: ['integrated', 'blurred', 'clean'].includes(item.startBgMode) ? item.startBgMode : fallbackBg,
    }
  }
  return {
    vertical: normOne('vertical', ori === 'vertical' ? baseFrame : 'full', ori === 'vertical' ? baseBg : 'integrated', ori === 'vertical' ? baseOx : 0, ori === 'vertical' ? baseOy : 0),
    horizontal: normOne('horizontal', ori === 'horizontal' ? baseFrame : 'medium', ori === 'horizontal' ? baseBg : 'integrated', ori === 'horizontal' ? baseOx : 0, ori === 'horizontal' ? baseOy : 0),
  }
}

const ceImageCache = new Map()
const cePatternCache = new Map()

/* ---------- Utilidades de color ---------- */

function ceParseHex(hex, fallback = '#1c1917') {
  const src = /^#[0-9a-f]{6}$/i.test(String(hex || '').trim()) ? String(hex).trim() : fallback
  return {
    r: parseInt(src.slice(1, 3), 16),
    g: parseInt(src.slice(3, 5), 16),
    b: parseInt(src.slice(5, 7), 16),
  }
}

function ceHexToRgba(hex, alpha, fallback = '#1c1917') {
  const { r, g, b } = ceParseHex(hex, fallback)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function ceMixHex(hexA, hexB, t) {
  const a = ceParseHex(hexA)
  const b = ceParseHex(hexB)
  const clamp = Math.max(0, Math.min(1, Number(t) || 0))
  const mix = (x, y) => Math.round(x + (y - x) * clamp).toString(16).padStart(2, '0')
  return `#${mix(a.r, b.r)}${mix(a.g, b.g)}${mix(a.b, b.b)}`
}

function ceIsDark(hex) {
  const { r, g, b } = ceParseHex(hex, '#f5f1ea')
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.44
}

/* ---------- Carga y optimización de imágenes ---------- */

function ceLoadImage(src) {
  if (!src) return Promise.resolve(null)
  if (ceImageCache.has(src)) return ceImageCache.get(src)
  const pr = new Promise((resolve) => {
    if (typeof Image !== 'function') { resolve(null); return }
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
  ceImageCache.set(src, pr)
  return pr
}

async function ceOptimizeDataUrl(dataUrl, maxSide = 2400) {
  if (!dataUrl || typeof document === 'undefined') return dataUrl
  const img = await ceLoadImage(dataUrl)
  if (!img || !img.width || !img.height) return dataUrl
  const longest = Math.max(img.width, img.height)
  if (longest <= maxSide && dataUrl.length < 1800000) return dataUrl
  const ratio = Math.min(1, maxSide / longest)
  const tmp = document.createElement('canvas')
  tmp.width = Math.max(1, Math.round(img.width * ratio))
  tmp.height = Math.max(1, Math.round(img.height * ratio))
  const tctx = tmp.getContext('2d')
  if (!tctx) return dataUrl
  tctx.imageSmoothingEnabled = true
  tctx.imageSmoothingQuality = 'high'
  tctx.drawImage(img, 0, 0, tmp.width, tmp.height)
  try {
    return tmp.toDataURL('image/webp', 0.9)
  } catch {
    return dataUrl
  }
}

async function ceFetchSafeDataUrl(url) {
  if (!url) return null
  const clean = String(url).trim()
  if (/^data:image\//i.test(clean)) return clean
  if (/^assets\/[a-z0-9._/-]+$/i.test(clean) && !clean.includes('..')) return clean
  if (typeof window === 'undefined' || !window.capi?.credits?.fetchImage) return null
  const res = await window.capi.credits.fetchImage(clean)
  return res?.ok && res.data ? res.data : null
}

/* ---------- Primitivas geométricas y editoriales ---------- */

function ceRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function ceChamferRect(ctx, x, y, w, h, cut = 12, corners = 'all') {
  const c = Math.max(0, Math.min(cut, w / 2, h / 2))
  const tl = corners === 'all' || corners === 'top' ? c : 0
  const tr = corners === 'all' || corners === 'top' ? c : 0
  const br = corners === 'all' || corners === 'bottom' ? c : 0
  const bl = corners === 'all' || corners === 'bottom' ? c : 0
  ctx.beginPath()
  ctx.moveTo(x + tl, y)
  ctx.lineTo(x + w - tr, y)
  if (tr) ctx.lineTo(x + w, y + tr)
  ctx.lineTo(x + w, y + h - br)
  if (br) ctx.lineTo(x + w - br, y + h)
  ctx.lineTo(x + bl, y + h)
  if (bl) ctx.lineTo(x, y + h - bl)
  ctx.lineTo(x, y + tl)
  if (tl) ctx.lineTo(x + tl, y)
  ctx.closePath()
}

function ceHexagonTag(ctx, x, y, w, h, point = 14) {
  const p = Math.min(point, w * 0.2, h * 0.52)
  ctx.beginPath()
  ctx.moveTo(x + p, y)
  ctx.lineTo(x + w - p, y)
  ctx.lineTo(x + w, y + h / 2)
  ctx.lineTo(x + w - p, y + h)
  ctx.lineTo(x + p, y + h)
  ctx.lineTo(x, y + h / 2)
  ctx.closePath()
}

function ceDrawDiamond(ctx, cx, cy, r, fill) {
  ctx.save()
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx + r, cy)
  ctx.lineTo(cx, cy + r)
  ctx.lineTo(cx - r, cy)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/** Placa editorial con esquinas biseladas/punta, borde doble y rombos laterales. */
function ceDrawBeveledPlaque(ctx, x, y, w, h, { fill, border, accent, point = 14, diamonds = true }) {
  ctx.save()
  ceHexagonTag(ctx, x, y, w, h, point)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = border
  ctx.lineWidth = 2
  ctx.stroke()

  // Borde doble interno
  ceHexagonTag(ctx, x + 4, y + 3.5, w - 8, h - 7, Math.max(8, point - 3))
  ctx.strokeStyle = ceHexToRgba(accent, 0.55)
  ctx.lineWidth = 1
  ctx.stroke()

  if (diamonds) {
    ceDrawDiamond(ctx, x + point * 0.85, y + h / 2, 3.8, accent)
    ceDrawDiamond(ctx, x + w - point * 0.85, y + h / 2, 3.8, accent)
  }
  ctx.restore()
}

/** Cinta horizontal con muescas cola de golondrina (referencia 2). */
function ceDrawSwallowtailRibbon(ctx, cx, y, w, h, { fill, border, text, textColor }) {
  const x = cx - w / 2
  const notch = Math.min(18, h * 0.48)
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w - notch, y + h / 2)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x, y + h)
  ctx.lineTo(x + notch, y + h / 2)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = border
  ctx.lineWidth = 1.6
  ctx.stroke()

  if (text) {
    ctx.textAlign = 'center'
    ctx.fillStyle = textColor
    ctx.font = '700 17px "Segoe UI", system-ui, sans-serif'
    ctx.fillText(ceClipText(ctx, text, w - notch * 2.4), cx, y + h / 2 + 6)
  }
  ctx.restore()
}

/** Pleca ornamental fina con rizo editorial (sin emojis). */
function ceDrawFlourish(ctx, cx, y, width, color) {
  const half = width / 2
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.6
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(cx - half, y)
  ctx.lineTo(cx - 14, y)
  ctx.moveTo(cx + 14, y)
  ctx.lineTo(cx + half, y)
  ctx.stroke()
  ceDrawDiamond(ctx, cx, y, 4.2, color)
  ctx.beginPath()
  ctx.arc(cx - half - 4, y - 4, 4, Math.PI * 0.2, Math.PI * 1.3)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx + half + 4, y - 4, 4, -Math.PI * 0.3, Math.PI * 0.8)
  ctx.stroke()
  ctx.restore()
}

function ceDrawContainImage(ctx, img, x, y, maxW, maxH, alignX = 0.5, alignY = 0.5) {
  const iw = img.width || maxW
  const ih = img.height || maxH
  const scale = Math.min(maxW / iw, maxH / ih)
  const dw = iw * scale
  const dh = ih * scale
  const dx = x + (maxW - dw) * alignX
  const dy = y + (maxH - dh) * alignY
  ctx.drawImage(img, dx, dy, dw, dh)
  return { x: dx, y: dy, w: dw, h: dh }
}

function ceDrawCoverImage(ctx, img, x, y, w, h, r = 0, focusY = 0.25) {
  ctx.save()
  if (r > 0) ceRoundRect(ctx, x, y, w, h, r)
  else { ctx.beginPath(); ctx.rect(x, y, w, h) }
  ctx.clip()
  const iw = img.width || w
  const ih = img.height || h
  const scale = Math.max(w / iw, h / ih)
  const dw = iw * scale
  const dh = ih * scale
  const dx = x + (w - dw) / 2
  const dy = y + (h - dh) * focusY
  ctx.drawImage(img, dx, dy, dw, dh)
  ctx.restore()
}

function ceDrawOutlinedText(ctx, text, x, y, { fill, stroke, strokeWidth = 5 }) {
  ctx.save()
  if (stroke) {
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.strokeStyle = stroke
    ctx.lineWidth = strokeWidth
    ctx.strokeText(text, x, y)
  }
  ctx.fillStyle = fill
  ctx.fillText(text, x, y)
  ctx.restore()
}

function ceWrapLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const lines = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const test = line ? `${line} ${w}` : w
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = w
      if (lines.length >= maxLines - 1) {
        const rest = [line, ...words.slice(i + 1)].join(' ')
        let tail = rest
        while (tail.length > 1 && ctx.measureText(tail).width > maxWidth) {
          tail = `${tail.slice(0, -2).trimEnd()}…`
        }
        lines.push(tail)
        return lines
      }
    } else {
      line = test
    }
  }
  if (line && lines.length < maxLines) lines.push(line)
  return lines
}

function ceClipText(ctx, text, maxWidth) {
  const s = String(text || '').trim()
  if (!s || ctx.measureText(s).width <= maxWidth) return s
  let out = s
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1)
  return `${out.trimEnd()}…`
}

function ceWrapWordsNoEllipsis(ctx, text, maxWidth) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const lines = []
  let line = ''
  const pushLongWord = (word) => {
    let chunk = ''
    for (const ch of word) {
      const test = `${chunk}${ch}`
      if (chunk && ctx.measureText(test).width > maxWidth) {
        lines.push(chunk)
        chunk = ch
      } else {
        chunk = test
      }
    }
    return chunk
  }
  for (const w of words) {
    const test = line ? `${line} ${w}` : w
    if (ctx.measureText(test).width <= maxWidth) {
      line = test
      continue
    }
    if (line) {
      lines.push(line)
      line = ''
    }
    if (ctx.measureText(w).width > maxWidth) {
      line = pushLongWord(w)
    } else {
      line = w
    }
  }
  if (line) lines.push(line)
  return lines
}

/** Ajusta tamaño de fuente en una sola línea sin truncar con «…». */
function ceFitSingleLine(ctx, text, { maxWidth, maxFontSize = 28, minFontSize = 11, fontTemplate }) {
  const raw = String(text || '').trim()
  if (!raw) return { text: '', fontSize: maxFontSize }
  const start = Math.max(minFontSize, Math.round(maxFontSize))
  const floor = Math.max(8, Math.round(minFontSize))
  for (let sz = start; sz >= floor; sz -= 1) {
    ctx.font = fontTemplate(sz)
    if (ctx.measureText(raw).width <= maxWidth) return { text: raw, fontSize: sz }
  }
  ctx.font = fontTemplate(floor)
  return { text: raw, fontSize: floor }
}

/** Ajusta tamaño de fuente y saltos de línea sin truncar nunca con «…». */
function ceFitWrappedText(ctx, text, { maxWidth, maxLines = 3, maxFontSize = 32, minFontSize = 14, fontTemplate, lineHeightRatio = 1.15 }) {
  const raw = String(text || '').trim()
  if (!raw) return { lines: [], fontSize: maxFontSize, lineHeight: Math.round(maxFontSize * lineHeightRatio) }
  const start = Math.max(minFontSize, Math.round(maxFontSize))
  const floor = Math.max(8, Math.round(minFontSize))
  for (let sz = start; sz >= floor; sz -= 2) {
    ctx.font = fontTemplate(sz)
    const lines = ceWrapWordsNoEllipsis(ctx, raw, maxWidth)
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxWidth)) {
      return { lines, fontSize: sz, lineHeight: Math.round(sz * lineHeightRatio) }
    }
  }
  for (let sz = start - 1; sz >= floor; sz -= 2) {
    ctx.font = fontTemplate(sz)
    const lines = ceWrapWordsNoEllipsis(ctx, raw, maxWidth)
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxWidth)) {
      return { lines, fontSize: sz, lineHeight: Math.round(sz * lineHeightRatio) }
    }
  }
  ctx.font = fontTemplate(floor)
  const lines = ceWrapWordsNoEllipsis(ctx, raw, maxWidth)
  return { lines, fontSize: floor, lineHeight: Math.round(floor * lineHeightRatio) }
}

function ceApplyTexture(ctx, w, h, kind, isDark) {
  if (!kind || kind === 'none' || typeof document === 'undefined') return
  const key = `${kind}:${isDark ? 'd' : 'l'}`
  let tile = cePatternCache.get(key)
  if (!tile) {
    tile = document.createElement('canvas')
    const tctx = tile.getContext('2d')
    if (!tctx) return
    if (kind === 'halftone') {
      tile.width = 14
      tile.height = 14
      tctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.032)' : 'rgba(24, 22, 18, 0.034)'
      tctx.beginPath()
      tctx.arc(3.5, 3.5, 1.05, 0, Math.PI * 2)
      tctx.arc(10.5, 10.5, 1.05, 0, Math.PI * 2)
      tctx.fill()
    } else {
      tile.width = 72
      tile.height = 72
      let seed = 1337
      const rand = () => {
        seed = (seed * 16807) % 2147483647
        return (seed - 1) / 2147483646
      }
      for (let y = 0; y < tile.height; y += 2) {
        for (let x = 0; x < tile.width; x += 2) {
          const r = rand()
          if (r < 0.36) continue
          const alpha = ((r - 0.36) * 0.05).toFixed(3)
          tctx.fillStyle = isDark ? `rgba(255,255,255,${alpha})` : `rgba(38,32,24,${alpha})`
          tctx.fillRect(x, y, 2, 2)
        }
      }
    }
    cePatternCache.set(key, tile)
  }
  if (typeof ctx.createPattern !== 'function') return
  const pat = ctx.createPattern(tile, 'repeat')
  if (!pat) return
  ctx.save()
  ctx.fillStyle = pat
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

/* ---------- Iconos vectoriales ---------- */

function ceDrawLinkGlyph(ctx, type, cx, cy, color) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 2.1
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (type === 'discord') {
    ceRoundRect(ctx, cx - 12, cy - 9, 24, 15, 6)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - 4, cy + 6)
    ctx.lineTo(cx - 8, cy + 12)
    ctx.lineTo(cx + 2, cy + 6)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx - 4.5, cy - 1.5, 1.9, 0, Math.PI * 2)
    ctx.arc(cx + 4.5, cy - 1.5, 1.9, 0, Math.PI * 2)
    ctx.fill()
  } else if (type === 'facebook') {
    ctx.beginPath()
    ctx.moveTo(cx + 4, cy - 9)
    ctx.lineTo(cx + 1, cy - 9)
    ctx.arcTo(cx - 2, cy - 9, cx - 2, cy - 5, 3)
    ctx.lineTo(cx - 2, cy + 10)
    ctx.moveTo(cx - 6, cy - 1)
    ctx.lineTo(cx + 4, cy - 1)
    ctx.stroke()
  } else if (type === 'kofi') {
    ceRoundRect(ctx, cx - 11, cy - 7, 17, 14, 4)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx + 6.5, cy - 0.5, 4.5, -Math.PI / 2, Math.PI / 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx - 2.5, cy + 0.5, 2.5, 0, Math.PI * 2)
    ctx.fill()
  } else if (type === 'patreon') {
    ctx.fillRect(cx - 10, cy - 11, 4, 22)
    ctx.beginPath()
    ctx.arc(cx + 2.5, cy - 3.5, 7.2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    const r = 11
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - r, cy)
    ctx.lineTo(cx + r, cy)
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse?.(cx, cy, 5.4, r, 0, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
}

function ceDrawRoleIconGlyph(ctx, key, cx, cy, color) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 1.9
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (key === 'tl') {
    ceRoundRect(ctx, cx - 8.5, cy - 7, 17, 11.5, 3.5)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - 3.5, cy + 4.5)
    ctx.lineTo(cx - 6, cy + 8.5)
    ctx.lineTo(cx + 0.5, cy + 4.5)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - 4, cy - 2)
    ctx.lineTo(cx + 4, cy - 2)
    ctx.moveTo(cx - 4, cy + 1.5)
    ctx.lineTo(cx + 1.5, cy + 1.5)
    ctx.stroke()
  } else if (key === 'cl') {
    // Borrador inclinado (ref. 1)
    ctx.translate(cx, cy)
    ctx.rotate(-Math.PI / 4)
    ceRoundRect(ctx, -8.5, -5, 17, 10, 2.5)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, -5)
    ctx.lineTo(0, 5)
    ctx.stroke()
  } else if (key === 'rd') {
    ctx.beginPath()
    ctx.moveTo(cx - 6.5, cy + 6.5)
    ctx.lineTo(cx + 4.8, cy - 4.8)
    ctx.lineTo(cx + 7.2, cy - 2.4)
    ctx.lineTo(cx - 4, cy + 8.5)
    ctx.closePath()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - 7, cy + 8.5)
    ctx.lineTo(cx + 6.5, cy + 8.5)
    ctx.stroke()
  } else {
    // Teclado vectorial (sin texto para no crear capa TySh en el PSD)
    ceRoundRect(ctx, cx - 9, cy - 6, 18, 12, 2.5)
    ctx.stroke()
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        ctx.fillRect(cx - 5.75 + col * 4.5, cy - 3.25 + row * 4, 2.5, 2.5)
      }
    }
  }
  ctx.restore()
}

function ceDrawLogoOrMonogram(ctx, logoImg, x, y, size, scanName, accent, textHex, isDark, { circular = false, doubleRing = false, frameless = false, alignX = 0.5, maxW = null } = {}) {
  const boxW = maxW || size
  if (frameless) {
    if (logoImg) {
      ctx.save()
      ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(20, 18, 15, 0.14)'
      ctx.shadowBlur = isDark ? 12 : 8
      ctx.shadowOffsetY = 2
      ceDrawContainImage(ctx, logoImg, x, y, boxW, size, alignX, 0.5)
      ctx.restore()
      return
    }
    // Monograma tipográfico limpio sin caja pesada
    ctx.save()
    ctx.textAlign = 'center'
    ctx.fillStyle = accent
    ctx.font = `900 ${Math.round(size * 0.72)}px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif`
    ctx.fillText((scanName || 'S').charAt(0).toUpperCase(), x + boxW / 2, y + size * 0.76)
    ctx.restore()
    return
  }
  const radius = circular ? size / 2 : Math.round(size * 0.22)
  if (circular && doubleRing) {
    ctx.save()
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(x + size / 2, y + size / 2, size / 2 + 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = accent
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.restore()
  }
  if (logoImg) {
    ceDrawCoverImage(ctx, logoImg, x, y, size, size, radius, 0.5)
    ctx.strokeStyle = ceHexToRgba(textHex, isDark ? 0.22 : 0.16)
    ctx.lineWidth = 1.2
    ceRoundRect(ctx, x, y, size, size, radius)
    ctx.stroke()
    return
  }
  ctx.save()
  ctx.fillStyle = isDark ? ceMixHex('#16171b', '#ffffff', 0.1) : '#1e1c1a'
  ceRoundRect(ctx, x, y, size, size, radius)
  ctx.fill()
  ctx.strokeStyle = accent
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillStyle = '#f8f6f2'
  ctx.font = `800 ${Math.round(size * 0.5)}px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif`
  ctx.fillText((scanName || 'S').charAt(0).toUpperCase(), x + size / 2, y + size * 0.67)
  ctx.restore()
}

/* ---------- Datos y normalización ---------- */

function ceActiveScanName() {
  if (typeof isCapibara === 'function' && isCapibara()) return activeProfile()?.name || 'Mi Scan'
  if (state.platform === 'mangadex' && typeof md !== 'undefined' && !md.noGroup && md.groups?.[0]?.name) {
    return md.groups[0].name
  }
  return (typeof accountName === 'function' && accountName(state.platform)) || plat().full || 'Mi Scan'
}

const CE_PLATFORM_LOGO_ASSETS = {
  capibara: 'assets/logo-capibara.png',
  lectorxd: 'assets/logo-lectorxd.png',
  mangadex: 'assets/logo-mangadex.svg',
  noneone: 'assets/logo-noneone.png',
}

const CE_LOGO_URL_KEYS = [
  'fullLogo', 'logoFull', 'scanLogoUrl', 'scanLogo',
  'logoUrl', 'logo', 'logo_url', 'imageUrl', 'image',
  'avatarUrl', 'avatar', 'avatar_url', 'iconUrl', 'icon',
]

function cePickLogoUrl(obj) {
  if (!obj || typeof obj !== 'object') return null
  for (const k of CE_LOGO_URL_KEYS) {
    const raw = obj[k]
    const v = typeof raw === 'string' ? raw : (raw && typeof raw === 'object' ? raw.url || raw.src || raw.path : '')
    const clean = String(v || '').trim()
    if (!clean) continue
    if (/^https?:\/\//i.test(clean) || /^data:image\//i.test(clean)) return clean
    if (clean.startsWith('//')) return `https:${clean}`
    if (/^assets\/[a-z0-9._/-]+$/i.test(clean) && !clean.includes('..')) return clean
  }
  return null
}

function ceActiveScanAvatar(platformId = state?.platform) {
  const pid = String(platformId || 'capibara')
  // 1) Logo completo/principal del perfil o grupo activo de la plataforma actual
  if (pid === 'capibara') {
    const prof = typeof activeProfile === 'function' ? activeProfile() : null
    const profLogo = cePickLogoUrl(prof)
    if (profLogo) return profLogo
  } else if (pid === 'lectorxd') {
    const user = state?.sessions?.lectorxd?.user
    const activeGroup = user?.groups?.find((g) => g.slug === user.activeGroup)
    const groupLogo = cePickLogoUrl(activeGroup) || cePickLogoUrl(user)
    if (groupLogo) return groupLogo
  } else if (pid === 'noneone') {
    const userLogo = cePickLogoUrl(state?.sessions?.noneone?.user)
    if (userLogo) return userLogo
  } else {
    const user = state?.sessions?.[pid]?.user
    const activeGroup = user?.groups?.find((g) => g.slug === user.activeGroup)
    const remoteLogo = cePickLogoUrl(activeGroup) || cePickLogoUrl(user)
    if (remoteLogo) return remoteLogo
  }

  // 2) Logo configurado del scan en Ajustes → Discord (evita caer al isotipo/monograma)
  const discordAvatar = typeof $ === 'function' ? String($('#prefDiscordAvatar')?.value || '').trim() : ''
  if (/^https:\/\//i.test(discordAvatar)) return discordAvatar

  // 3) Fallback cruzado entre perfiles/sesiones conectados (Capibara / LectorXD / NoneOne)
  if (Array.isArray(state?.profiles)) {
    const activeCap = state.profiles.find((p) => p.id === state.activeScanId)
    const capLogo = cePickLogoUrl(activeCap) || cePickLogoUrl(state.profiles.find((p) => cePickLogoUrl(p)))
    if (capLogo) return capLogo
  }
  for (const altId of ['noneone', 'lectorxd']) {
    if (altId === pid) continue
    const altUser = state?.sessions?.[altId]?.user
    const altGroup = altUser?.groups?.find((g) => g.slug === altUser.activeGroup)
    const altLogo = cePickLogoUrl(altGroup) || cePickLogoUrl(altUser)
    if (altLogo) return altLogo
  }

  // 4) Respaldo final: logo empaquetado de la plataforma (antes del monograma de letra)
  return CE_PLATFORM_LOGO_ASSETS[pid] || null
}

function ceDefaultLinkRows(scanName = '') {
  const slug = String(scanName || 'tuscan').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'tuscan'
  return [
    { enabled: true, type: 'web', label: 'Sitio web', url: `${slug}.xyz` },
    { enabled: true, type: 'web', label: 'Web alternativa', url: '' },
    { enabled: true, type: 'discord', label: 'Discord', url: `discord.gg/${slug}` },
    { enabled: true, type: 'kofi', label: 'Apóyanos en Ko-fi', url: `ko-fi.com/${slug}` },
  ]
}

function ceGuessLinkType(text) {
  const s = String(text || '').toLowerCase()
  if (s.includes('discord')) return 'discord'
  if (s.includes('facebook') || s.includes('fb.com') || s.includes('fb.me')) return 'facebook'
  if (s.includes('ko-fi') || s.includes('kofi') || s.includes('cafecito')) return 'kofi'
  if (s.includes('patreon')) return 'patreon'
  return 'web'
}

function ceNormalizeLinkRows(cfg = {}) {
  if (Array.isArray(cfg.linkRows) && cfg.linkRows.length) {
    return cfg.linkRows.map((r) => {
      const type = CE_LINK_TYPES.some((t) => t.value === r?.type) ? r.type : ceGuessLinkType(r?.url || r?.label)
      const meta = CE_LINK_TYPES.find((t) => t.value === type) || CE_LINK_TYPES[0]
      return {
        enabled: r?.enabled !== false,
        type,
        label: String(r?.label || meta.defaultLabel).trim().slice(0, 50),
        url: String(r?.url || '').trim().slice(0, 90),
      }
    })
  }
  const out = []
  if (Array.isArray(cfg.links)) {
    for (const raw of cfg.links) {
      const clean = String(raw || '').trim()
      if (!clean) continue
      const type = ceGuessLinkType(clean)
      const meta = CE_LINK_TYPES.find((t) => t.value === type) || CE_LINK_TYPES[0]
      out.push({ enabled: true, type, label: meta.defaultLabel, url: clean })
    }
  }
  if (cfg.support) {
    const clean = String(cfg.support).trim()
    if (clean) {
      const type = ceGuessLinkType(clean) === 'patreon' ? 'patreon' : 'kofi'
      out.push({ enabled: true, type, label: 'Apóyanos', url: clean })
    }
  }
  return out
}

function ceStartActiveLinks(cfg) {
  if (cfg.startShowLinks === false) return []
  return (cfg.linkRows || []).filter((r) => r.enabled && String(r.url || '').trim())
}

function ceDrawBrandIcon(ctx, row, x, y, size, { brandIcons = null, scanLogoImg = null, fallbackColor = '#ffffff' } = {}) {
  const img = (brandIcons && brandIcons[row.type]) || (row.type === 'web' ? scanLogoImg : null)
  if (img) {
    ceDrawContainImage(ctx, img, x, y, size, size, 0.5, 0.5)
    return
  }
  ceDrawLinkGlyph(ctx, row.type, x + size / 2, y + size / 2, fallbackColor)
}

/** Bloque compacto y sobrio de enlaces para presets de inicio (2 webs + Discord, sin elipsis, 100% TySh). */
function ceDrawStartLinkStrip(ctx, links, x, y, w, {
  isDark = false,
  accent = '#992b32',
  textHex = '#1c1917',
  brandIcons = null,
  scanLogoImg = null,
  linkOnlyIdx = null,
  rowH = 30,
  gap = 6,
} = {}) {
  const visible = (links || []).slice(0, 3)
  if (!visible.length) return 0
  const fillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 252, 249, 0.88)'
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.16)' : ceHexToRgba(accent, 0.32)
  const iconFallback = isDark ? '#f3f1ec' : '#1c1917'
  const iconSz = Math.min(20, rowH - 10)

  visible.forEach((row, idx) => {
    if (linkOnlyIdx != null && linkOnlyIdx !== idx) return
    const ry = y + idx * (rowH + gap)
    ctx.save()
    ceRoundRect(ctx, x, ry, w, rowH, 8)
    ctx.fillStyle = fillBg
    ctx.fill()
    ctx.strokeStyle = borderCol
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = row.type === 'discord' ? '#5865f2' : accent
    ceRoundRect(ctx, x, ry, 4, rowH, 2)
    ctx.fill()
    ctx.restore()

    ceDrawBrandIcon(ctx, row, x + 12, ry + Math.round((rowH - iconSz) / 2), iconSz, {
      brandIcons,
      scanLogoImg,
      fallbackColor: iconFallback,
    })

    const textX = x + 12 + iconSz + 10
    const maxTextW = Math.max(80, w - (textX - x) - 12)
    const uFit = ceFitSingleLine(ctx, row.url, {
      maxWidth: maxTextW,
      maxFontSize: 15,
      minFontSize: 11.5,
      fontTemplate: (sz) => `700 ${sz}px "Segoe UI", system-ui, sans-serif`,
    })
    ctx.textAlign = 'left'
    ctx.font = `700 ${uFit.fontSize}px "Segoe UI", system-ui, sans-serif`
    ctx.fillStyle = textHex
    ctx.fillText(uFit.text, textX, ry + Math.round(rowH * 0.68))
  })
  return visible.length * rowH + Math.max(0, visible.length - 1) * gap
}

function cePentagonArrow(ctx, x, y, w, h, point = 40) {
  const p = Math.min(point, w * 0.35)
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w - p, y)
  ctx.lineTo(x + w, y + h / 2)
  ctx.lineTo(x + w - p, y + h)
  ctx.lineTo(x, y + h)
  ctx.closePath()
}

function ceSlantBar(ctx, x, y, w, h, slant = 24) {
  const s = Math.min(slant, w * 0.25)
  ctx.beginPath()
  ctx.moveTo(x + s, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w - s, y + h)
  ctx.lineTo(x, y + h)
  ctx.closePath()
}

function ceNormalizeConfig(raw = {}) {
  const slot = raw.slot === 'end' ? 'end' : 'start'
  const startOrientation = raw.startOrientation === 'horizontal' ? 'horizontal' : 'vertical'
  const startPreset = [
    'editorial-clean', 'cover-ribbon', 'minimal-dark', 'poster-links', 'geo-panels',
    'poster-skew-cards', 'split-staff-avatars', 'fullbleed-overlay',
  ].includes(raw.startPreset)
    ? raw.startPreset
    : 'editorial-clean'
  const startBgMode = ['integrated', 'blurred', 'clean'].includes(raw.startBgMode)
    ? raw.startBgMode
    : 'integrated'
  const startStaffStyle = ['ribbon', 'line', 'pill'].includes(raw.startStaffStyle)
    ? raw.startStaffStyle
    : 'ribbon'
  const endPreset = ['editorial-art', 'community-banner', 'editorial-colophon'].includes(raw.endPreset)
    ? raw.endPreset
    : 'editorial-art'
  const endRatio = ['auto', 'wide', 'vertical'].includes(raw.endRatio) ? raw.endRatio : 'auto'
  const coverFrame = ['full', 'medium', 'compact'].includes(raw.coverFrame) ? raw.coverFrame : 'full'
  const texture = ['grain', 'halftone', 'none'].includes(raw.texture) ? raw.texture : 'grain'
  const endBg = /^#[0-9a-f]{6}$/i.test(raw.endBg || '') ? raw.endBg : '#afa59e'
  const endText = /^#[0-9a-f]{6}$/i.test(raw.endText || '') ? raw.endText : (ceIsDark(endBg) ? '#f3f1ec' : '#1c1816')
  const startBgColor = /^#[0-9a-f]{6}$/i.test(raw.startBgColor || '') ? raw.startBgColor : ''
  const startTextColor = /^#[0-9a-f]{6}$/i.test(raw.startTextColor || '') ? raw.startTextColor : ''
  const startBgArtDataUrl = typeof raw.startBgArtDataUrl === 'string' && raw.startBgArtDataUrl ? raw.startBgArtDataUrl : null
  const startBgArtVeil = raw.startBgArtVeil != null ? Math.max(0, Math.min(85, Number(raw.startBgArtVeil) || 0)) : 50
  const rawAccent = /^#[0-9a-f]{6}$/i.test(raw.accent || '') ? raw.accent : '#992b32'
  const artSide = raw.artSide === 'left' ? 'left' : (raw.artSide === 'center' ? 'center' : 'right')
  const artScale = Math.max(70, Math.min(140, Number(raw.artScale) || 100))
  const artOpacity = Math.max(20, Math.min(100, Number(raw.artOpacity) || 96))
  const artVeil = raw.artVeil != null ? Math.max(0, Math.min(85, Number(raw.artVeil) || 0)) : 45
  const endAlign = raw.endAlign === 'center' ? 'center' : 'left'
  const endSpacing = ['compact', 'normal', 'airy'].includes(raw.endSpacing) ? raw.endSpacing : 'normal'
  const endScale = Math.max(85, Math.min(115, Number(raw.endScale) || 100))
  const byOrientation = ceDefaultOrientationMap({ ...raw, startOrientation, coverFrame, startBgMode })
  const activeOri = byOrientation[startOrientation]
  const afterRaw = Math.floor(Number(raw.afterPage || 1))
  const format = raw.format === 'png' ? 'png' : (raw.format === 'psd' ? 'psd' : 'webp')
  const showScanLogo = raw.showScanLogo !== undefined ? Boolean(raw.showScanLogo) : (raw.showStartLogo !== false)
  const showScanName = raw.showScanName !== false
  return {
    ...raw,
    slot,
    format,
    startOrientation,
    byOrientation,
    startPreset,
    startBgMode,
    startStaffStyle,
    endPreset,
    endRatio,
    coverFrame,
    texture,
    endBg,
    endText,
    startBgColor,
    startTextColor,
    startBgArtDataUrl,
    startBgArtVeil,
    accent: rawAccent,
    artSide,
    artScale,
    artOpacity,
    artVeil,
    endAlign,
    endSpacing,
    endScale,
    altHeading: String(raw.altHeading || '').trim(),
    startAuthor: String(raw.startAuthor || '').trim().slice(0, 80),
    startNote: String(raw.startNote || '').trim().slice(0, 80),
    startShowLinks: raw.startShowLinks !== false,
    showScanLogo,
    showStartLogo: showScanLogo,
    showScanName,
    tagline: String(raw.tagline ?? '¡Lee tus proyectos y mangas favoritos! Únete a nosotros y disfruta cada capítulo').trim(),
    footerNote: String(raw.footerNote ?? '¡Te esperamos!').trim(),
    linkRows: ceNormalizeLinkRows(raw),
    position: slot === 'start' && raw.position === 'after' ? 'after' : (slot === 'start' ? 'first' : 'last'),
    afterPage: Number.isFinite(afterRaw) && afterRaw >= 1 ? afterRaw : 1,
    staff: slot === 'end'
      ? { tl: '', cl: '', rd: '', ty: '' }
      : {
        tl: String(raw.staff?.tl || '').trim(),
        cl: String(raw.staff?.cl || '').trim(),
        rd: String(raw.staff?.rd || '').trim(),
        ty: String(raw.staff?.ty || '').trim(),
      },
    offsetX: slot === 'start' && raw.offsetX == null ? activeOri.offsetX : (Number(raw.offsetX) || 0),
    offsetY: slot === 'start' && raw.offsetY == null ? activeOri.offsetY : (Number(raw.offsetY) || 0),
  }
}

function ceStaffEntries(staff) {
  const defs = [
    ['tl', 'Traductor', staff?.tl],
    ['cl', 'Cleaner', staff?.cl],
    ['rd', 'Redraw', staff?.rd],
    ['ty', 'Typer', staff?.ty],
  ]
  return defs
    .map(([key, role, val]) => ({ key, role, person: String(val || '').trim() }))
    .filter((d) => Boolean(d.person))
}

/** Tamaño dinámico del lienzo para colapsar todo espacio blanco sobrante en finales (sin staff). */
function ceComputeEndLayoutMetrics(cfg, { hasArt = false, hasCover = false } = {}) {
  const activeLinks = (cfg.linkRows || []).filter((r) => r.enabled && (r.url || r.label))
  const gapMul = cfg.endSpacing === 'compact' ? 0.85 : (cfg.endSpacing === 'airy' ? 1.15 : 1)
  const useCenterArt = hasArt && cfg.artSide === 'center'
  const isWide = cfg.endRatio === 'wide' || (cfg.endRatio === 'auto' && hasArt && !useCenterArt)
  const useSideArt = hasArt && !useCenterArt && cfg.endRatio !== 'vertical'
  const alignCenter = (cfg.endAlign === 'center' && !useSideArt) || useCenterArt
  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false
  const isColophon = cfg.endPreset === 'editorial-colophon'
  const cardH = isColophon
    ? Math.round((isWide ? 66 : 68) * (cfg.endSpacing === 'compact' ? 0.92 : (cfg.endSpacing === 'airy' ? 1.1 : 1)))
    : Math.round((isWide ? 82 : 86) * (cfg.endSpacing === 'compact' ? 0.9 : 1))
  const cardGap = isColophon ? 0 : Math.round((isWide ? 14 : 13) * gapMul)
  const logoSz = hasLogo && !hasScanName ? (isWide ? 184 : 158) : (isWide ? 138 : 118)
  const logoMaxW = hasLogo && !hasScanName ? (isWide ? 420 : 340) : logoSz
  let headerH = 0
  if (hasLogo && hasScanName) headerH = alignCenter ? (logoSz + 76) : (logoSz + 26)
  else if (hasLogo) headerH = logoSz + 18
  else if (hasScanName) headerH = isWide ? 72 : 64
  const taglineH = cfg.tagline ? (isWide ? 60 : 54) : 0
  const coverH = hasCover ? (isWide ? 96 : 112) : 0
  const linksH = activeLinks.length ? activeLinks.length * cardH + (activeLinks.length - 1) * cardGap : 0
  const footerH = cfg.footerNote ? 68 : 22
  const contentH = headerH + (headerH ? 18 : 0) + taglineH + (coverH ? coverH + 18 : 0) + linksH + footerH

  if (isWide) {
    const width = 1280
    const height = Math.max(660, Math.min(980, Math.round((contentH + 88) * (cfg.endScale / 100))))
    return { width, height, isWide: true, useSideArt, useCenterArt, alignCenter, logoSz, logoMaxW, hasLogo, hasScanName, headerH, cardH, cardGap, contentH, activeLinks }
  }
  if (cfg.endRatio === 'vertical') {
    const artBannerH = hasArt && !useCenterArt ? 280 : 0
    const width = 800
    const height = Math.max(440, Math.round((artBannerH + contentH + 74) * (useCenterArt ? (cfg.endScale / 100) : 1)))
    return { width, height, isWide: false, useSideArt: false, useCenterArt, alignCenter, logoSz, logoMaxW, hasLogo, hasScanName, headerH, artBannerH, cardH, cardGap, contentH, activeLinks }
  }
  if (useCenterArt) {
    const width = 980
    const height = Math.max(520, Math.round((contentH + 92) * (cfg.endScale / 100)))
    return { width, height, isWide: false, useSideArt: false, useCenterArt: true, alignCenter, logoSz, logoMaxW, hasLogo, hasScanName, headerH, artBannerH: 0, cardH, cardGap, contentH, activeLinks }
  }
  // Auto-compacto sin arte: colapsa al ancho y alto útil exacto (cero bandas vacías)
  const width = 880
  const height = Math.max(380, Math.round(contentH + 80))
  return { width, height, isWide: false, useSideArt: false, useCenterArt: false, alignCenter, logoSz, logoMaxW, hasLogo, hasScanName, headerH, artBannerH: 0, cardH, cardGap, contentH, activeLinks }
}

function ceComputeCanvasSize(rawCfg, assets = {}) {
  const cfg = ceNormalizeConfig(rawCfg)
  const scale = Number(assets.scale) || CE_RENDER_SCALE
  let logicalWidth
  let logicalHeight
  if (cfg.slot === 'start') {
    if (cfg.startOrientation === 'horizontal') {
      logicalWidth = CE_START_H_WIDTH
      logicalHeight = CE_START_H_HEIGHT
    } else {
      logicalWidth = CE_START_WIDTH
      logicalHeight = CE_START_HEIGHT
    }
  } else {
    const hasArt = Boolean(assets.hasArt || assets.artImg || assets.artDataUrl || cfg.artDataUrl)
    const hasCover = Boolean(cfg.showCover && (assets.hasCover || assets.coverImg || assets.coverDataUrl || cfg.coverDataUrl))
    const m = ceComputeEndLayoutMetrics(cfg, { hasArt, hasCover })
    logicalWidth = m.width
    logicalHeight = m.height
  }
  return {
    width: Math.round(logicalWidth * scale),
    height: Math.round(logicalHeight * scale),
    logicalWidth,
    logicalHeight,
    scale,
  }
}

/* ---------- Fondo y staff para Créditos de inicio ---------- */

function ceDrawBlurredBg(ctx, w, h, img, dark, tintHex, { renderScale = CE_RENDER_SCALE, drawTint = true, drawImage = true } = {}) {
  if (!img || typeof document === 'undefined') return
  if (drawImage) {
    const off = document.createElement('canvas')
    off.width = Math.max(1, Math.round(w * renderScale))
    off.height = Math.max(1, Math.round(h * renderScale))
    const octx = off.getContext('2d')
    if (octx) {
      octx.save()
      octx.scale(renderScale, renderScale)
      octx.imageSmoothingEnabled = true
      octx.imageSmoothingQuality = 'high'
      octx.filter = `blur(${Math.round(22 * renderScale)}px)`
      ceDrawCoverImage(octx, img, -28, -28, w + 56, h + 56, 0, 0.35)
      octx.restore()
      ctx.drawImage(off, 0, 0, w, h)
    }
  }
  if (drawTint) {
    ctx.fillStyle = ceHexToRgba(tintHex, dark ? 0.62 : 0.56)
    ctx.fillRect(0, 0, w, h)
  }
}

function ceDrawStartStaff(ctx, entries, x, y, width, { staffStyle, textHex, mutedHex, accent, isDark, previewGuide = false, columns = 1, onlyIndex = null }) {
  // Sin cajas grises vacías: se omiten roles vacíos (en vista previa sin datos se muestran 2 ejemplos tenues)
  const active = entries.length
    ? entries
    : (previewGuide
      ? [
        { key: 'tl', role: 'Traductor', person: 'Tu nombre' },
        { key: 'ty', role: 'Typer', person: 'Tu nombre' },
      ]
      : [])
  if (!active.length) return y

  const cols = columns === 2 && active.length >= 2 ? 2 : 1
  const colGap = 18
  const colW = cols === 2 ? Math.floor((width - colGap) / 2) : width

  const drawOne = (item, ix, iy, iw, idxInCol, totalInCol) => {
    if (staffStyle === 'line') {
      const iconSz = 28
      ceDrawRoleIconGlyph(ctx, item.key, ix + iconSz / 2, iy + 18, accent)
      ctx.textAlign = 'left'
      ctx.fillStyle = mutedHex
      ctx.font = '700 11.5px "Segoe UI", system-ui, sans-serif'
      ctx.fillText(item.role.toUpperCase(), ix + 38, iy + 22)

      ctx.textAlign = 'right'
      ctx.fillStyle = textHex
      ctx.font = `700 ${cols === 2 ? 18 : 20}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      ctx.fillText(ceClipText(ctx, item.person, iw * 0.54), ix + iw, iy + 24)

      if (idxInCol < totalInCol - 1) {
        ctx.strokeStyle = ceHexToRgba(textHex, isDark ? 0.14 : 0.15)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(ix, iy + 39)
        ctx.lineTo(ix + iw, iy + 39)
        ctx.stroke()
      }
      return cols === 2 ? 48 : 52
    }
    if (staffStyle === 'pill') {
      const hPill = cols === 2 ? 46 : 52
      ctx.fillStyle = isDark ? 'rgba(20, 21, 26, 0.72)' : 'rgba(255, 255, 255, 0.86)'
      ceRoundRect(ctx, ix, iy, iw, hPill, hPill / 2)
      ctx.fill()
      ctx.strokeStyle = ceHexToRgba(accent, isDark ? 0.55 : 0.42)
      ctx.lineWidth = 1.5
      ctx.stroke()

      const rIcon = cols === 2 ? 17 : 20
      ctx.fillStyle = accent
      ctx.beginPath()
      ctx.arc(ix + rIcon + 6, iy + hPill / 2, rIcon, 0, Math.PI * 2)
      ctx.fill()
      ceDrawRoleIconGlyph(ctx, item.key, ix + rIcon + 6, iy + hPill / 2, '#ffffff')

      ctx.textAlign = 'left'
      ctx.fillStyle = mutedHex
      ctx.font = '700 10px "Segoe UI", system-ui, sans-serif'
      ctx.fillText(item.role.toUpperCase(), ix + (cols === 2 ? 48 : 56), iy + (cols === 2 ? 18 : 20))
      ctx.fillStyle = textHex
      ctx.font = `700 ${cols === 2 ? 17 : 19.5}px "Segoe UI", system-ui, sans-serif`
      ctx.fillText(ceClipText(ctx, item.person, iw - (cols === 2 ? 60 : 74)), ix + (cols === 2 ? 48 : 56), iy + (cols === 2 ? 36 : 41))
      return hPill + (cols === 2 ? 9 : 11)
    }
    // Cinta / muesca biselada con doble borde e insignia superpuesta (ref. 1)
    ctx.textAlign = 'left'
    const labelColor = isDark ? '#f8f6f2' : '#1e1b18'
    ctx.font = '800 11.5px "Segoe UI", system-ui, sans-serif'
    if (!isDark) {
      ceDrawOutlinedText(ctx, item.role.toUpperCase(), ix + 48, iy + 13, {
        fill: labelColor,
        stroke: 'rgba(255, 255, 255, 0.92)',
        strokeWidth: 4,
      })
    } else {
      ctx.fillStyle = ceHexToRgba(labelColor, 0.88)
      ctx.fillText(item.role.toUpperCase(), ix + 48, iy + 13)
    }

    const py = iy + 18
    const ph = cols === 2 ? 38 : 42
    const px = ix + 22
    const pw = iw - 22
    ceDrawBeveledPlaque(ctx, px, py, pw, ph, {
      fill: isDark ? 'rgba(24, 25, 31, 0.9)' : 'rgba(255, 250, 248, 0.94)',
      border: isDark ? ceHexToRgba(accent, 0.72) : '#463f43',
      accent,
      point: 12,
      diamonds: cols === 1,
    })

    ctx.textAlign = 'center'
    ctx.fillStyle = isDark ? '#f8f6f2' : '#1f1c1d'
    ctx.font = `700 ${cols === 2 ? 17.5 : 20}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
    ctx.fillText(ceClipText(ctx, item.person, pw - 42), px + pw / 2 + 6, py + (cols === 2 ? 25 : 28))

    const bSz = cols === 2 ? 36 : 40
    ctx.fillStyle = isDark ? '#1a1b20' : '#ffffff'
    ceRoundRect(ctx, ix, py + 1, bSz, bSz, 9)
    ctx.fill()
    ctx.strokeStyle = isDark ? accent : '#463f43'
    ctx.lineWidth = 1.8
    ctx.stroke()
    ceDrawRoleIconGlyph(ctx, item.key, ix + bSz / 2, py + 1 + bSz / 2, isDark ? accent : '#292524')
    return cols === 2 ? 64 : 72
  }

  ctx.save()
  if (!entries.length) ctx.globalAlpha *= 0.5

  let maxY = y
  if (cols === 2) {
    const perCol = Math.ceil(active.length / 2)
    for (let i = 0; i < active.length; i++) {
      const c = i % 2
      const r = Math.floor(i / 2)
      const ix = x + c * (colW + colGap)
      const step = staffStyle === 'line' ? 48 : (staffStyle === 'pill' ? 55 : 64)
      const iy = y + r * step
      if (onlyIndex == null || onlyIndex === i) {
        drawOne(active[i], ix, iy, colW, r, perCol)
      }
      if (iy + step > maxY) maxY = iy + step
    }
  } else {
    let cursorY = y
    for (let i = 0; i < active.length; i++) {
      const step = staffStyle === 'line' ? 52 : (staffStyle === 'pill' ? 63 : 72)
      if (onlyIndex == null || onlyIndex === i) {
        drawOne(active[i], x, cursorY, width, i, active.length)
      }
      cursorY += step
    }
    maxY = cursorY
  }

  ctx.restore()
  return maxY
}

/* ---------- 3 Presets orgánicos de Créditos de inicio (Vertical + Horizontal) ---------- */

function ceRenderStartEditorial(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const activeLinks = ceStartActiveLinks(cfg).slice(0, 3)
  const accent = cfg.accent || '#992b32'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = cfg.scanName || ceActiveScanName()
  const entries = ceStaffEntries(cfg.staff)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE

  if (showBg) {
    if (!coverImg || cfg.startBgMode === 'clean') {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, '#f7f3ec')
      g.addColorStop(1, '#ece4d7')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    ceApplyTexture(ctx, w, h, cfg.texture, false)

    ctx.save()
    ctx.fillStyle = '#1b1d26'
    ctx.beginPath()
    ctx.moveTo(w - 135, 0)
    ctx.lineTo(w, 0)
    ctx.lineTo(w, 128)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = accent
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(w - 150, 0)
    ctx.lineTo(w, 142)
    ctx.stroke()
    ctx.restore()
  }

  if (showArt && coverImg && cfg.startBgMode === 'integrated') {
    ceDrawCoverImage(ctx, coverImg, 0, 0, w, h, 0, 0.25)
  } else if (coverImg && cfg.startBgMode === 'blurred') {
    if (showArt || showVeil) {
      ceDrawBlurredBg(ctx, w, h, coverImg, false, '#f4efe7', {
        renderScale,
        drawImage: showArt,
        drawTint: showVeil,
      })
    }
  }

  if (showCover && coverImg && cfg.startBgMode !== 'integrated') {
    const fw = isHorizontal
      ? (cfg.coverFrame === 'compact' ? 300 : (cfg.coverFrame === 'medium' ? 350 : 390))
      : (cfg.coverFrame === 'compact' ? 300 : (cfg.coverFrame === 'medium' ? 344 : 382))
    const maxFh = isHorizontal ? h - 130 : h - 160
    const fh = Math.min(maxFh, Math.round(fw * 1.42))
    const fx = w - fw - (isHorizontal ? 62 : 44)
    const fy = isHorizontal ? Math.round((h - 54 - fh) / 2) : (Math.round((h - fh) / 2) - 18)
    ctx.save()
    ctx.shadowColor = 'rgba(20, 17, 14, 0.24)'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 10
    ctx.fillStyle = '#ffffff'
    ceRoundRect(ctx, fx - 7, fy - 7, fw + 14, fh + 14, 8)
    ctx.fill()
    ctx.restore()
    ceDrawCoverImage(ctx, coverImg, fx, fy, fw, fh, 5, 0.5)
  }

  const colX = isHorizontal ? 44 : 36
  const colW = isHorizontal ? (cfg.startBgMode === 'integrated' ? 620 : 660) : 360
  const previewGuide = Boolean(assets.isPreview)
  const activeCount = entries.length || (previewGuide ? 2 : 0)

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  if (isHorizontal) {
    const topPanelH = cfg.altHeading ? 316 : 278
    if (showVeil) {
      ctx.save()
      ceChamferRect(ctx, colX, 20, colW, topPanelH, 22, 'all')
      ctx.fillStyle = 'rgba(255, 252, 249, 0.8)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.restore()
    }

    const hasLogo = cfg.showScanLogo !== false
    const hasScanName = cfg.showScanName !== false
    let ty = 34
    if (hasLogo && hasScanName) {
      const logoSz = 126
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, colX + 24, ty, logoSz, scanName, accent, '#1b1917', false, { frameless: true, alignX: 0 })
      }
      if (showScan) {
        ctx.textAlign = 'left'
        ctx.fillStyle = '#292524'
        ctx.font = '800 22px "Segoe UI Variable Display", "Segoe UI", sans-serif'
        ctx.fillText(ceClipText(ctx, scanName, colW - logoSz - 64), colX + logoSz + 40, ty + logoSz * 0.56)
      }
      ty += logoSz + 8
    } else if (hasLogo) {
      const logoSz = 152
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, colX + 28, ty - 8, logoSz, scanName, accent, '#1b1917', false, { frameless: true, maxW: colW - 56 })
      }
      ty += logoSz - 4
    } else if (hasScanName) {
      if (showScan) {
        ctx.textAlign = 'left'
        ctx.fillStyle = '#1b1917'
        ctx.font = '900 30px "Segoe UI Variable Display", "Segoe UI", sans-serif'
        ctx.fillText(ceClipText(ctx, scanName.toUpperCase(), colW - 56), colX + 28, ty + 32)
      }
      ty += 52
    } else {
      ty += 12
    }

    ctx.textAlign = 'left'
    const hFit = ceFitWrappedText(ctx, cfg.heading || 'Título de la obra', {
      maxWidth: colW - 56,
      maxLines: 2,
      maxFontSize: 34,
      minFontSize: 18,
      fontTemplate: (sz) => `800 ${sz}px Georgia, "Palatino Linotype", serif`,
      lineHeightRatio: 1.15,
    })
    ctx.font = `800 ${hFit.fontSize}px Georgia, "Palatino Linotype", serif`
    if (showHeading) {
      hFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, colX + 28, ty + hFit.fontSize * 0.88 + i * hFit.lineHeight, {
          fill: '#1e1b1d',
          stroke: 'rgba(255, 255, 255, 0.94)',
          strokeWidth: 6,
        })
      })
    }
    ty += Math.max(1, hFit.lines.length) * hFit.lineHeight + 6

    if (cfg.altHeading && showAlt) {
      const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
        maxWidth: colW - 56,
        maxLines: 2,
        maxFontSize: 16,
        minFontSize: 12,
        fontTemplate: (sz) => `italic 500 ${sz}px Georgia, "Palatino Linotype", serif`,
        lineHeightRatio: 1.2,
      })
      ctx.fillStyle = 'rgba(30, 27, 29, 0.74)'
      ctx.font = `italic 500 ${aFit.fontSize}px Georgia, "Palatino Linotype", serif`
      aFit.lines.forEach((line, i) => ctx.fillText(line, colX + 28, ty + aFit.fontSize + i * aFit.lineHeight))
    }

    if (cfg.showChapter && showChapter) {
      const chLabel = `Capítulo: ${chNum}`
      const pw = 248
      const px = colX + colW - pw - 22
      const py = 20 + topPanelH - 22
      ceDrawBeveledPlaque(ctx, px, py, pw, 46, {
        fill: 'rgba(255, 248, 246, 0.96)',
        border: '#3f383b',
        accent,
        point: 15,
        diamonds: true,
      })
      ctx.textAlign = 'center'
      ctx.fillStyle = '#1e1b1d'
      ctx.font = '800 21px "Segoe UI Variable Display", "Segoe UI", sans-serif'
      ctx.fillText(chLabel, px + pw / 2, py + 30)
    }

    const linkRowH = activeLinks.length >= 3 ? 28 : 30
    const linkGap = 5
    const linksH = activeLinks.length ? (activeLinks.length * linkRowH + (activeLinks.length - 1) * linkGap) : 0
    let linksTopY = 20 + topPanelH + 38
    if (activeCount > 0) {
      const rows = Math.ceil(activeCount / 2)
      const unitH = cfg.startStaffStyle === 'line' ? 48 : (cfg.startStaffStyle === 'pill' ? 55 : 64)
      const panelH = rows * unitH + 40
      const maxStaffBottom = h - 54 - 14 - (linksH ? linksH + 12 : 0)
      const panelY = Math.max(20 + topPanelH + 26, Math.min(maxStaffBottom - panelH, 20 + topPanelH + 38))
      if (showVeil) {
        ctx.save()
        ceChamferRect(ctx, colX, panelY, colW, panelH, 20, 'all')
        ctx.fillStyle = 'rgba(255, 252, 249, 0.8)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.restore()
      }
      if (showStaff) {
        ceDrawStartStaff(ctx, entries, colX + 22, panelY + 20, colW - 44, {
          staffStyle: cfg.startStaffStyle,
          textHex: '#1c1917',
          mutedHex: '#3f3a38',
          accent,
          isDark: false,
          previewGuide,
          columns: 2,
          onlyIndex: staffOnlyIdx,
        })
      }
      linksTopY = panelY + panelH + 12
    }
    if (activeLinks.length && showLinks) {
      const safeLinksY = Math.min(h - 54 - 10 - linksH, linksTopY)
      ceDrawStartLinkStrip(ctx, activeLinks, colX, safeLinksY, colW, {
        isDark: false,
        accent,
        textHex: '#1c1917',
        brandIcons,
        scanLogoImg: logoImg,
        linkOnlyIdx,
        rowH: linkRowH,
        gap: linkGap,
      })
    }
  } else {
    // Vertical lógico 800×1120 (exporta 1600×2240 a 2x)
    const topPanelH = cfg.altHeading ? 386 : 348
    if (showVeil) {
      ctx.save()
      ceChamferRect(ctx, colX, 0, colW, topPanelH, 22, 'bottom')
      ctx.fillStyle = 'rgba(255, 252, 249, 0.78)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.restore()
    }

    const hasLogo = cfg.showScanLogo !== false
    const hasScanName = cfg.showScanName !== false
    let ty = 18
    if (hasLogo && hasScanName) {
      const logoSz = 118
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, colX + (colW - logoSz) / 2, ty, logoSz, scanName, accent, '#1b1917', false, { frameless: true })
      }
      ty += logoSz + 10
      if (showScan) {
        ctx.textAlign = 'center'
        ctx.fillStyle = '#292524'
        ctx.font = '800 17px "Segoe UI Variable Display", "Segoe UI", sans-serif'
        ctx.fillText(ceClipText(ctx, scanName, colW - 36), colX + colW / 2, ty + 14)
      }
      ty += 26
    } else if (hasLogo) {
      const logoSz = 158
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, colX + 16, ty - 4, logoSz, scanName, accent, '#1b1917', false, { frameless: true, maxW: colW - 32 })
      }
      ty += logoSz + 8
    } else if (hasScanName) {
      if (showScan) {
        ctx.textAlign = 'center'
        ctx.fillStyle = '#1b1917'
        ctx.font = '900 26px "Segoe UI Variable Display", "Segoe UI", sans-serif'
        ctx.fillText(ceClipText(ctx, scanName.toUpperCase(), colW - 32), colX + colW / 2, ty + 32)
      }
      ty += 52
    } else {
      ty += 16
    }

    ctx.textAlign = 'center'
    const hFit = ceFitWrappedText(ctx, cfg.heading || 'Título de la obra', {
      maxWidth: colW - 36,
      maxLines: 3,
      maxFontSize: 32,
      minFontSize: 17,
      fontTemplate: (sz) => `800 ${sz}px Georgia, "Palatino Linotype", serif`,
      lineHeightRatio: 1.15,
    })
    ctx.font = `800 ${hFit.fontSize}px Georgia, "Palatino Linotype", serif`
    if (showHeading) {
      hFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, colX + colW / 2, ty + hFit.fontSize * 0.88 + i * hFit.lineHeight, {
          fill: '#1e1b1d',
          stroke: 'rgba(255, 255, 255, 0.94)',
          strokeWidth: 6,
        })
      })
    }
    ty += Math.max(1, hFit.lines.length) * hFit.lineHeight + 8

    if (cfg.altHeading && showAlt) {
      const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
        maxWidth: colW - 40,
        maxLines: 2,
        maxFontSize: 15.5,
        minFontSize: 12,
        fontTemplate: (sz) => `italic 500 ${sz}px Georgia, "Palatino Linotype", serif`,
        lineHeightRatio: 1.2,
      })
      ctx.fillStyle = 'rgba(30, 27, 29, 0.74)'
      ctx.font = `italic 500 ${aFit.fontSize}px Georgia, "Palatino Linotype", serif`
      aFit.lines.forEach((line, i) => ctx.fillText(line, colX + colW / 2, ty + aFit.fontSize + i * aFit.lineHeight))
    }

    if (cfg.showChapter && showChapter) {
      const chLabel = `Capítulo: ${chNum}`
      const pw = Math.min(colW - 24, 260)
      const px = colX + (colW - pw) / 2
      const py = topPanelH - 22
      ceDrawBeveledPlaque(ctx, px, py, pw, 48, {
        fill: 'rgba(255, 248, 246, 0.96)',
        border: '#3f383b',
        accent,
        point: 16,
        diamonds: true,
      })
      ctx.textAlign = 'center'
      ctx.fillStyle = '#1e1b1d'
      ctx.font = '800 23px "Segoe UI Variable Display", "Segoe UI", sans-serif'
      ctx.fillText(chLabel, px + pw / 2, py + 32)
    }

    const vLinkRowH = 30
    const vLinkGap = 6
    const vLinksH = activeLinks.length ? (activeLinks.length * vLinkRowH + (activeLinks.length - 1) * vLinkGap) : 0
    let vLinksTopY = topPanelH + 44
    if (activeCount > 0) {
      const unitH = cfg.startStaffStyle === 'line' ? 52 : (cfg.startStaffStyle === 'pill' ? 63 : 72)
      const panelH = activeCount * unitH + 40
      const bottomReserve = vLinksH ? (54 + 20 + vLinksH + 14) : 110
      const panelY = Math.max(topPanelH + 40, h - panelH - bottomReserve)
      if (showVeil) {
        ctx.save()
        ceChamferRect(ctx, colX, panelY, colW, panelH, 20, 'all')
        ctx.fillStyle = 'rgba(255, 252, 249, 0.78)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.restore()
      }
      if (showStaff) {
        ceDrawStartStaff(ctx, entries, colX + 20, panelY + 20, colW - 40, {
          staffStyle: cfg.startStaffStyle,
          textHex: '#1c1917',
          mutedHex: '#3f3a38',
          accent,
          isDark: false,
          previewGuide,
          onlyIndex: staffOnlyIdx,
        })
      }
      vLinksTopY = panelY + panelH + 14
    }
    if (activeLinks.length && showLinks) {
      const safeLinksY = Math.min(h - 54 - 14 - vLinksH, Math.max(vLinksTopY, h - 54 - 16 - vLinksH))
      ceDrawStartLinkStrip(ctx, activeLinks, colX, safeLinksY, colW, {
        isDark: false,
        accent,
        textHex: '#1c1917',
        brandIcons,
        scanLogoImg: logoImg,
        linkOnlyIdx,
        rowH: vLinkRowH,
        gap: vLinkGap,
      })
    }
  }

  ctx.restore()

  if (showVeil) {
    ctx.save()
    ctx.fillStyle = 'rgba(255, 252, 249, 0.84)'
    ctx.fillRect(0, h - 54, w, 54)
    ctx.fillStyle = accent
    ctx.fillRect(0, h - 56, w, 2.5)
    ctx.restore()
  }
  if (showScan && cfg.showScanName !== false) {
    ctx.save()
    ctx.textAlign = 'center'
    ctx.fillStyle = '#292524'
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif'
    ctx.fillText(scanName, w / 2, h - 22)
    ctx.restore()
  }
}

function ceRenderStartCorteManga(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const activeLinks = ceStartActiveLinks(cfg).slice(0, 3)
  const accent = cfg.accent || '#e09f00'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = cfg.scanName || ceActiveScanName()
  const entries = ceStaffEntries(cfg.staff)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE

  if (showBg) {
    ctx.fillStyle = '#fff9eb'
    ctx.fillRect(0, 0, w, h)
    ceApplyTexture(ctx, w, h, cfg.texture || 'halftone', false)
  }

  if (isHorizontal) {
    const splitX = Math.round(w * 0.43)
    if (showBg || showArt || showVeil || showCover) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, splitX, h)
      ctx.clip()
      if (coverImg && cfg.startBgMode === 'blurred') {
        if (showArt || showVeil) {
          ceDrawBlurredBg(ctx, splitX, h, coverImg, false, '#fff8e6', {
            renderScale,
            drawImage: showArt,
            drawTint: showVeil,
          })
        }
        if (showCover) {
          const fw = cfg.coverFrame === 'compact' ? 300 : (cfg.coverFrame === 'medium' ? 350 : 390)
          const fh = Math.min(h - 72, Math.round(fw * 1.42))
          ceDrawCoverImage(ctx, coverImg, (splitX - fw) / 2, Math.max(24, (h - fh) / 2), fw, fh, 10, 0.5)
        }
      } else if (coverImg && cfg.startBgMode === 'integrated') {
        if (showArt) ceDrawCoverImage(ctx, coverImg, 0, 0, splitX, h, 0, 0.2)
      } else {
        if (showBg) {
          ctx.fillStyle = ceMixHex('#fff9eb', accent, 0.14)
          ctx.fillRect(0, 0, splitX, h)
        }
        if (showCover && coverImg) {
          const fw = cfg.coverFrame === 'compact' ? 290 : (cfg.coverFrame === 'medium' ? 340 : 380)
          const fh = Math.min(h - 72, Math.round(fw * 1.42))
          ceDrawCoverImage(ctx, coverImg, (splitX - fw) / 2, Math.max(24, (h - fh) / 2), fw, fh, 8, 0.5)
        }
      }
      ctx.restore()
    }

    if (showBg) {
      ctx.fillStyle = accent
      ctx.fillRect(splitX - 4, 0, 10, h)
      ctx.strokeStyle = accent
      ctx.lineWidth = 8
      ctx.strokeRect(4, 4, w - 8, h - 8)
    }

    ctx.save()
    ctx.translate(cfg.offsetX, cfg.offsetY)

    const rx = splitX + 44
    const rw = w - rx - 44
    const rcx = rx + rw / 2
    let ry = 28

    const hasLogo = cfg.showScanLogo !== false
    const hasScanName = cfg.showScanName !== false
    if (hasLogo && hasScanName) {
      const logoSz = 144
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, rcx - logoSz / 2, ry, logoSz, scanName, accent, '#201b17', false, {
          frameless: true,
        })
      }
      ry += logoSz + 8
      if (showScan) {
        ceDrawSwallowtailRibbon(ctx, rcx, ry, Math.min(290, rw - 40), 38, {
          fill: '#ffffff',
          border: '#38302a',
          text: scanName,
          textColor: '#201b17',
        })
      }
      ry += 54
    } else if (hasLogo) {
      const logoSz = 188
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, rx + 12, ry - 4, logoSz, scanName, accent, '#201b17', false, {
          frameless: true,
          maxW: rw - 24,
        })
      }
      ry += logoSz + 8
    } else if (hasScanName) {
      if (showScan) {
        ceDrawSwallowtailRibbon(ctx, rcx, ry + 8, Math.min(360, rw - 24), 48, {
          fill: '#1f1a16',
          border: accent,
          text: scanName,
          textColor: '#ffffff',
        })
      }
      ry += 72
    }

    if (showScan && hasScanName) ceDrawFlourish(ctx, rcx, ry, Math.min(280, rw - 60), '#403630')
    ry += hasScanName ? 26 : 10

    ctx.textAlign = 'center'
    const hFit = ceFitWrappedText(ctx, cfg.heading || 'Título de la obra', {
      maxWidth: rw - 20,
      maxLines: 2,
      maxFontSize: 32,
      minFontSize: 17,
      fontTemplate: (sz) => `800 ${sz}px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif`,
      lineHeightRatio: 1.15,
    })
    ctx.font = `800 ${hFit.fontSize}px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif`
    if (showHeading) {
      ctx.fillStyle = '#201b17'
      hFit.lines.forEach((line, i) => ctx.fillText(line, rcx, ry + hFit.fontSize * 0.4 + i * hFit.lineHeight))
    }
    ry += Math.max(1, hFit.lines.length) * hFit.lineHeight + 4

    if (cfg.altHeading) {
      const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
        maxWidth: rw - 30,
        maxLines: 2,
        maxFontSize: 15.5,
        minFontSize: 12,
        fontTemplate: (sz) => `italic 400 ${sz}px Georgia, serif`,
        lineHeightRatio: 1.2,
      })
      ctx.font = `italic 400 ${aFit.fontSize}px Georgia, serif`
      if (showAlt) {
        ctx.fillStyle = 'rgba(32, 27, 23, 0.66)'
        aFit.lines.forEach((line, i) => ctx.fillText(line, rcx, ry + aFit.fontSize * 0.7 + i * aFit.lineHeight))
      }
      ry += aFit.lines.length * aFit.lineHeight + 8
    }

    if (cfg.showChapter) {
      if (showChapter) {
        const chLabel = `CAPÍTULO #${String(chNum).padStart(2, '0')}`
        const cwRibbon = Math.min(340, rw - 40)
        ctx.fillStyle = accent
        ceRoundRect(ctx, rcx - cwRibbon / 2, ry + 2, cwRibbon, 48, 10)
        ctx.fill()
        ctx.textAlign = 'center'
        ctx.fillStyle = '#ffffff'
        ctx.font = '800 26px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif'
        ctx.fillText(chLabel, rcx, ry + 35)
      }
      ry += 66
    } else {
      ry += 14
    }

    const previewGuide = Boolean(assets.isPreview)
    const activeCount = entries.length || (previewGuide ? 2 : 0)
    const hLinkRowH = activeLinks.length >= 3 ? 28 : 30
    const hLinkGap = 5
    const hLinksH = activeLinks.length ? (activeLinks.length * hLinkRowH + (activeLinks.length - 1) * hLinkGap) : 0
    let hLinksTopY = ry
    if (activeCount > 0) {
      const rows = Math.ceil(activeCount / 2)
      const unitH = cfg.startStaffStyle === 'line' ? 48 : (cfg.startStaffStyle === 'pill' ? 55 : 64)
      const reserveBottom = hLinksH ? (hLinksH + 34) : 26
      const panelH = Math.max(72, Math.min(h - ry - reserveBottom, rows * unitH + 32))
      if (showVeil) {
        ctx.save()
        ceRoundRect(ctx, rx, ry, rw, panelH, 16)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
        ctx.fill()
        ctx.setLineDash([7, 5])
        ctx.strokeStyle = ceHexToRgba(accent, 0.55)
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.restore()
      }
      if (showStaff) {
        ceDrawStartStaff(ctx, entries, rx + 20, ry + 16, rw - 40, {
          staffStyle: cfg.startStaffStyle,
          textHex: '#231f1b',
          mutedHex: '#574f48',
          accent,
          isDark: false,
          previewGuide,
          columns: 2,
          onlyIndex: staffOnlyIdx,
        })
      }
      hLinksTopY = ry + panelH + 12
    }
    if (activeLinks.length && showLinks) {
      const safeLinksY = Math.min(h - 20 - hLinksH, hLinksTopY)
      ceDrawStartLinkStrip(ctx, activeLinks, rx, safeLinksY, rw, {
        isDark: false,
        accent,
        textHex: '#231f1b',
        brandIcons,
        scanLogoImg: logoImg,
        linkOnlyIdx,
        rowH: hLinkRowH,
        gap: hLinkGap,
      })
    }

    ctx.restore()
    return
  }

  // Vertical lógico 800×1120 (exporta 1600×2240 a 2x)
  const splitY = Math.round(h * 0.52)
  if (showBg || showArt || showVeil || showCover) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, splitY)
    ctx.clip()
    if (coverImg && cfg.startBgMode === 'blurred') {
      if (showArt || showVeil) {
        ceDrawBlurredBg(ctx, w, splitY, coverImg, false, '#fff8e6', {
          renderScale,
          drawImage: showArt,
          drawTint: showVeil,
        })
      }
      if (showCover) {
        const fw = cfg.coverFrame === 'compact' ? 280 : (cfg.coverFrame === 'medium' ? 320 : 350)
        const fh = Math.round(fw * 1.42)
        ceDrawCoverImage(ctx, coverImg, (w - fw) / 2, Math.max(18, (splitY - fh) / 2), fw, fh, 10, 0.5)
      }
    } else if (coverImg && cfg.startBgMode === 'integrated') {
      if (showArt) ceDrawCoverImage(ctx, coverImg, 0, 0, w, splitY, 0, 0.2)
    } else {
      if (showBg) {
        ctx.fillStyle = ceMixHex('#fff9eb', accent, 0.14)
        ctx.fillRect(0, 0, w, splitY)
      }
      if (showCover && coverImg) {
        const fw = 320
        const fh = Math.round(fw * 1.42)
        ceDrawCoverImage(ctx, coverImg, (w - fw) / 2, Math.max(18, (splitY - fh) / 2), fw, fh, 8, 0.5)
      }
    }
    ctx.restore()
  }

  if (showBg) {
    ctx.fillStyle = accent
    ctx.fillRect(0, splitY - 4, w, 10)
    ctx.strokeStyle = accent
    ctx.lineWidth = 8
    ctx.strokeRect(4, 4, w - 8, h - 8)
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  const leftX = 34
  const leftW = 396
  let ly = splitY + 34

  if (cfg.showChapter) {
    if (showChapter) {
      const chLabel = `CAPÍTULO #${String(chNum).padStart(2, '0')}`
      ctx.fillStyle = accent
      ceRoundRect(ctx, leftX, ly, leftW, 56, 10)
      ctx.fill()
      ctx.textAlign = 'center'
      ctx.fillStyle = '#ffffff'
      ctx.font = '800 31px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif'
      ctx.fillText(chLabel, leftX + leftW / 2, ly + 39)
    }
    ly += 76
  }

  const previewGuide = Boolean(assets.isPreview)
  const activeCount = entries.length || (previewGuide ? 2 : 0)
  const vLinkRowH = activeLinks.length >= 3 ? 28 : 30
  const vLinkGap = 5
  const vLinksH = activeLinks.length ? (activeLinks.length * vLinkRowH + (activeLinks.length - 1) * vLinkGap) : 0
  let vLinksTopY = ly
  if (activeCount > 0) {
    const unitH = cfg.startStaffStyle === 'line' ? 52 : (cfg.startStaffStyle === 'pill' ? 63 : 72)
    const reserveBottom = vLinksH ? (vLinksH + 36) : 32
    const panelH = Math.max(88, Math.min(h - ly - reserveBottom, activeCount * unitH + 38))
    if (showVeil) {
      ctx.save()
      ceRoundRect(ctx, leftX, ly, leftW, panelH, 16)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)'
      ctx.fill()
      ctx.setLineDash([7, 5])
      ctx.strokeStyle = ceHexToRgba(accent, 0.55)
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.restore()
    }
    if (showStaff) {
      ceDrawStartStaff(ctx, entries, leftX + 18, ly + 19, leftW - 36, {
        staffStyle: cfg.startStaffStyle,
        textHex: '#231f1b',
        mutedHex: '#574f48',
        accent,
        isDark: false,
        previewGuide,
        onlyIndex: staffOnlyIdx,
      })
    }
    vLinksTopY = ly + panelH + 12
  }
  if (activeLinks.length && showLinks) {
    const safeLinksY = Math.min(h - 22 - vLinksH, vLinksTopY)
    ceDrawStartLinkStrip(ctx, activeLinks, leftX, safeLinksY, leftW, {
      isDark: false,
      accent,
      textHex: '#231f1b',
      brandIcons,
      scanLogoImg: logoImg,
      linkOnlyIdx,
      rowH: vLinkRowH,
      gap: vLinkGap,
    })
  }

  const rightX = leftX + leftW + 32
  const rightW = w - rightX - 34
  const rcx = rightX + rightW / 2
  let ry = splitY + 34

  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false
  if (showScan && hasScanName) ceDrawFlourish(ctx, rcx, ry, Math.min(220, rightW - 24), '#403630')
  ry += 28

  ctx.textAlign = 'center'
  const hFit = ceFitWrappedText(ctx, cfg.heading || 'Título de la obra', {
    maxWidth: rightW - 12,
    maxLines: 3,
    maxFontSize: 30,
    minFontSize: 16,
    fontTemplate: (sz) => `800 ${sz}px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif`,
    lineHeightRatio: 1.16,
  })
  ctx.font = `800 ${hFit.fontSize}px "Segoe UI Variable Display", "M PLUS Rounded 1c", "Segoe UI", sans-serif`
  if (showHeading) {
    ctx.fillStyle = '#201b17'
    hFit.lines.forEach((line, i) => ctx.fillText(line, rcx, ry + hFit.fontSize * 0.35 + i * hFit.lineHeight))
  }
  ry += Math.max(1, hFit.lines.length) * hFit.lineHeight + 4

  if (cfg.altHeading) {
    const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
      maxWidth: rightW - 18,
      maxLines: 2,
      maxFontSize: 15.5,
      minFontSize: 12,
      fontTemplate: (sz) => `italic 400 ${sz}px Georgia, serif`,
      lineHeightRatio: 1.2,
    })
    ctx.font = `italic 400 ${aFit.fontSize}px Georgia, serif`
    if (showAlt) {
      ctx.fillStyle = 'rgba(32, 27, 23, 0.64)'
      aFit.lines.forEach((line, i) => ctx.fillText(line, rcx, ry + aFit.fontSize * 0.68 + i * aFit.lineHeight))
    }
    ry += aFit.lines.length * aFit.lineHeight + 8
  }

  if (showScan && hasScanName) ceDrawFlourish(ctx, rcx, ry + 8, Math.min(220, rightW - 24), '#403630')
  ry += hasScanName ? 26 : 16

  if (hasLogo && hasScanName) {
    const logoSz = 184
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, rcx - logoSz / 2, ry, logoSz, scanName, accent, '#201b17', false, {
        frameless: true,
      })
    }
    ry += logoSz + 18
    if (showScan) {
      ceDrawSwallowtailRibbon(ctx, rcx, Math.min(h - 76, ry), Math.min(250, rightW - 6), 42, {
        fill: '#ffffff',
        border: '#38302a',
        text: scanName,
        textColor: '#201b17',
      })
    }
  } else if (hasLogo) {
    const logoSz = 224
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, rightX + 4, Math.min(h - logoSz - 28, ry), logoSz, scanName, accent, '#201b17', false, {
        frameless: true,
        maxW: rightW - 8,
      })
    }
  } else if (hasScanName) {
    if (showScan) {
      ceDrawSwallowtailRibbon(ctx, rcx, Math.min(h - 84, ry + 18), Math.min(286, rightW - 4), 52, {
        fill: '#1f1a16',
        border: accent,
        text: scanName,
        textColor: '#ffffff',
      })
    }
  }

  ctx.restore()
}

function ceRenderStartAtmosferico(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const activeLinks = ceStartActiveLinks(cfg).slice(0, 3)
  const accent = cfg.accent || '#d97706'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = cfg.scanName || ceActiveScanName()
  const entries = ceStaffEntries(cfg.staff)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE

  if (showBg) {
    if (!coverImg || cfg.startBgMode === 'clean') {
      const g = ctx.createLinearGradient(0, 0, 0, h)
      g.addColorStop(0, '#18191e')
      g.addColorStop(1, '#101115')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    ceApplyTexture(ctx, w, h, cfg.texture, true)
  }

  if (coverImg && cfg.startBgMode === 'blurred') {
    if (showArt || showVeil) {
      ceDrawBlurredBg(ctx, w, h, coverImg, true, '#111216', {
        renderScale,
        drawImage: showArt,
        drawTint: showVeil,
      })
    }
  } else if (coverImg && cfg.startBgMode === 'integrated') {
    if (showArt) ceDrawCoverImage(ctx, coverImg, 0, 0, w, h, 0, 0.25)
    if (showVeil) {
      const ov = ctx.createLinearGradient(0, 0, isHorizontal ? w : 0, isHorizontal ? 0 : h)
      ov.addColorStop(0, isHorizontal ? 'rgba(12, 13, 17, 0.88)' : 'rgba(14, 15, 19, 0.45)')
      ov.addColorStop(0.55, 'rgba(14, 15, 19, 0.78)')
      ov.addColorStop(1, isHorizontal ? 'rgba(14, 15, 19, 0.42)' : 'rgba(12, 13, 17, 0.94)')
      ctx.fillStyle = ov
      ctx.fillRect(0, 0, w, h)
    }
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  const padX = isHorizontal ? 64 : 56
  const contentW = w - padX * 2
  const hasCoverCard = Boolean(coverImg)
  const cw = isHorizontal
    ? (cfg.coverFrame === 'compact' ? 300 : (cfg.coverFrame === 'medium' ? 350 : 390))
    : (cfg.coverFrame === 'compact' ? 248 : (cfg.coverFrame === 'medium' ? 286 : 316))
  const ch = isHorizontal ? Math.min(h - 96, Math.round(cw * 1.42)) : Math.round(cw * 1.42)
  const topY = isHorizontal ? Math.round((h - ch) / 2) : 64

  if (showCover && hasCoverCard) {
    const cx = w - padX - cw
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 12
    ctx.fillStyle = '#1b1c22'
    ceRoundRect(ctx, cx - 6, topY - 6, cw + 12, ch + 12, 8)
    ctx.fill()
    ctx.restore()
    ceDrawCoverImage(ctx, coverImg, cx, topY, cw, ch, 4, 0.5)
    ctx.strokeStyle = ceHexToRgba('#f3f1ec', 0.25)
    ctx.lineWidth = 1.5
    ceRoundRect(ctx, cx - 6, topY - 6, cw + 12, ch + 12, 8)
    ctx.stroke()
  }

  const leftW = hasCoverCard ? contentW - cw - (isHorizontal ? 54 : 34) : contentW
  let ly = isHorizontal ? 38 : (topY + 4)

  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false
  if (hasLogo && hasScanName) {
    const logoSz = isHorizontal ? 134 : 124
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, padX, ly, logoSz, scanName, accent, '#f3f1ec', true, { frameless: true, alignX: 0 })
    }
    if (showScan) {
      ctx.textAlign = 'left'
      ctx.fillStyle = '#f3f1ec'
      ctx.font = `800 ${isHorizontal ? 24 : 21}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      ctx.fillText(ceClipText(ctx, scanName, leftW - logoSz - 24), padX + logoSz + 18, ly + logoSz * 0.56)
    }
    ly += logoSz + (isHorizontal ? 16 : 22)
  } else if (hasLogo) {
    const logoSz = isHorizontal ? 166 : 164
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, padX, ly, logoSz, scanName, accent, '#f3f1ec', true, { frameless: true, alignX: 0, maxW: leftW })
    }
    ly += logoSz + (isHorizontal ? 14 : 20)
  } else if (hasScanName) {
    if (showScan) {
      ctx.textAlign = 'left'
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${isHorizontal ? 34 : 30}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      ctx.fillText(ceClipText(ctx, scanName.toUpperCase(), leftW), padX, ly + 30)
      ctx.fillStyle = accent
      ctx.fillRect(padX, ly + 40, Math.min(180, leftW), 3)
    }
    ly += 56
  } else {
    ly += 16
  }

  const tTop = ly
  const hFit = ceFitWrappedText(ctx, cfg.heading || 'Título de la obra', {
    maxWidth: leftW - 22,
    maxLines: isHorizontal ? 3 : 4,
    maxFontSize: isHorizontal ? 40 : 36,
    minFontSize: 18,
    fontTemplate: (sz) => `700 ${sz}px Georgia, "Palatino Linotype", serif`,
    lineHeightRatio: 1.16,
  })
  ctx.font = `700 ${hFit.fontSize}px Georgia, "Palatino Linotype", serif`
  if (showHeading) {
    ctx.fillStyle = '#f7f5f0'
    hFit.lines.forEach((line, i) => ctx.fillText(line, padX + 18, ly + hFit.fontSize * 0.85 + i * hFit.lineHeight))
  }
  ly += Math.max(1, hFit.lines.length) * hFit.lineHeight + 6

  if (cfg.altHeading) {
    const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
      maxWidth: leftW - 22,
      maxLines: 2,
      maxFontSize: 17,
      minFontSize: 12,
      fontTemplate: (sz) => `italic 400 ${sz}px Georgia, serif`,
      lineHeightRatio: 1.22,
    })
    ctx.font = `italic 400 ${aFit.fontSize}px Georgia, serif`
    if (showAlt) {
      ctx.fillStyle = 'rgba(243, 241, 236, 0.62)'
      aFit.lines.forEach((line, i) => ctx.fillText(line, padX + 18, ly + aFit.fontSize * 0.9 + i * aFit.lineHeight))
    }
    ly += aFit.lines.length * aFit.lineHeight + 8
  }
  if (showHeading) {
    ctx.fillStyle = accent
    ctx.fillRect(padX, tTop + 4, 4, Math.max(48, ly - tTop - 4))
  }
  ly += isHorizontal ? 18 : 22

  if (cfg.showChapter) {
    if (showChapter) {
      const chLabel = `CAPÍTULO ${chNum}`
      ctx.font = '800 18px "Segoe UI Variable Display", "Segoe UI", sans-serif'
      const pw = Math.max(138, ctx.measureText(chLabel).width + 36)
      ceDrawBeveledPlaque(ctx, padX, ly, pw, 44, {
        fill: ceHexToRgba(accent, 0.2),
        border: accent,
        accent: '#f3f1ec',
        point: 12,
        diamonds: false,
      })
      ctx.textAlign = 'center'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(chLabel, padX + pw / 2, ly + 29)
    }
    ly += isHorizontal ? 60 : 64
  }

  const linkRowH = activeLinks.length >= 3 ? 28 : 30
  const linkGap = 5
  const linksH = activeLinks.length ? (activeLinks.length * linkRowH + (activeLinks.length - 1) * linkGap) : 0
  const previewGuide = Boolean(assets.isPreview)
  const staffRows = Math.max(1, Math.ceil((entries.length || (previewGuide ? 2 : 0)) / (isHorizontal ? 2 : 1)))
  const staffUnitH = cfg.startStaffStyle === 'line' ? 48 : (cfg.startStaffStyle === 'pill' ? 54 : 62)
  const staffBlockH = (entries.length || previewGuide) ? (18 + staffRows * staffUnitH) : 0
  const staffY = isHorizontal
    ? Math.min(h - (linksH ? (linksH + 34 + staffBlockH) : 170), ly + 6)
    : Math.max(hasCoverCard ? topY + ch + 40 : ly + 20, ly + 16)
  if ((entries.length || previewGuide) && showStaff) {
    if (staffOnlyIdx == null) {
      ctx.textAlign = 'left'
      ctx.fillStyle = 'rgba(243, 241, 236, 0.52)'
      ctx.font = '700 11.5px "Segoe UI", system-ui, sans-serif'
      ctx.fillText('EQUIPO DEL CAPÍTULO', padX, staffY)
    }
    ceDrawStartStaff(ctx, entries, padX, staffY + 18, isHorizontal ? leftW : contentW, {
      staffStyle: cfg.startStaffStyle,
      textHex: '#f3f1ec',
      mutedHex: 'rgba(243, 241, 236, 0.58)',
      accent,
      isDark: true,
      previewGuide,
      columns: isHorizontal ? 2 : 1,
      onlyIndex: staffOnlyIdx,
    })
  }
  if (activeLinks.length && showLinks) {
    const linksW = isHorizontal ? leftW : contentW
    const linksY = Math.min(h - 22 - linksH, staffY + staffBlockH + 14)
    ceDrawStartLinkStrip(ctx, activeLinks, padX, linksY, linksW, {
      isDark: true,
      accent,
      textHex: '#f3f1ec',
      brandIcons,
      scanLogoImg: logoImg,
      linkOnlyIdx,
      rowH: linkRowH,
      gap: linkGap,
    })
  }

  ctx.restore()
}

function ceRenderStartPosterLinks(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showAuthor = ceDrawOn(mask, 'author')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const accent = cfg.accent || '#992b32'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = (cfg.scanName || ceActiveScanName()).toUpperCase()
  const entries = ceStaffEntries(cfg.staff)
  const previewGuide = Boolean(assets.isPreview)
  const staffActive = entries.length ? entries : (previewGuide ? [
    { key: 'tl', role: 'Traductor', person: 'Tu nombre' },
    { key: 'ty', role: 'Typer', person: 'Tu nombre' },
  ] : [])
  const activeLinks = ceStartActiveLinks(cfg)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE
  const condFont = '"Impact", "Haettenschweiler", "Arial Narrow", sans-serif'

  if (showBg) {
    ctx.fillStyle = '#0f1014'
    ctx.fillRect(0, 0, w, h)
    ceApplyTexture(ctx, w, h, cfg.texture, true)
  }

  if (showArt && coverImg) {
    if (cfg.startBgMode === 'blurred') {
      ceDrawBlurredBg(ctx, w, h, coverImg, true, '#0a0b0e', { renderScale, drawImage: true, drawTint: false })
    } else if (cfg.startBgMode === 'integrated') {
      ceDrawCoverImage(ctx, coverImg, 0, 0, w, h, 0, 0.25)
    }
  }

  if (showVeil) {
    ctx.fillStyle = 'rgba(10, 11, 14, 0.58)'
    ctx.fillRect(0, 0, w, h)
    const vg = ctx.createLinearGradient(0, 0, 0, h)
    vg.addColorStop(0, 'rgba(0, 0, 0, 0.2)')
    vg.addColorStop(1, 'rgba(0, 0, 0, 0.82)')
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, w, h)
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  if (isHorizontal) {
    // Cabecera horizontal 1280×720
    const hasLogo = cfg.showScanLogo !== false
    const hasScanName = cfg.showScanName !== false
    if (hasLogo && hasScanName) {
      const logoSz = 104
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, 48, 32, logoSz, scanName, accent, '#f5f5f5', true, { frameless: true, alignX: 0 })
      }
      if (showScan) {
        ctx.textAlign = 'left'
        ctx.font = `900 46px ${condFont}`
        ceDrawOutlinedText(ctx, ceClipText(ctx, scanName, 1020), 174, 100, {
          fill: '#ffffff',
          stroke: '#000000',
          strokeWidth: 7,
        })
      }
    } else if (hasLogo) {
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, 48, 22, 122, scanName, accent, '#f5f5f5', true, { frameless: true, alignX: 0, maxW: 720 })
      }
    } else if (hasScanName && showScan) {
      const nFit = ceFitWrappedText(ctx, scanName, {
        maxWidth: 1180,
        maxLines: 1,
        maxFontSize: 58,
        minFontSize: 30,
        fontTemplate: (sz) => `900 ${sz}px ${condFont}`,
      })
      ctx.textAlign = 'left'
      ctx.font = `900 ${nFit.fontSize}px ${condFont}`
      nFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, 48, 98 + i * nFit.lineHeight, {
          fill: '#ffffff',
          stroke: '#000000',
          strokeWidth: 8,
        })
      })
    }

    // Portada izquierda con borde blanco fino
    if (showCover && coverImg) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(43, 155, 310, 436)
      ceDrawCoverImage(ctx, coverImg, 48, 160, 300, 426, 0, 0.5)
    }

    // Columna media: título condensado + alt + autor + capítulo + enlaces abajo
    const midX = 380
    const midW = 440
    let my = 160
    ctx.textAlign = 'left'
    const hFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
      maxWidth: midW,
      maxLines: 3,
      maxFontSize: 66,
      minFontSize: 26,
      fontTemplate: (sz) => `900 ${sz}px ${condFont}`,
      lineHeightRatio: 0.98,
    })
    ctx.font = `900 ${hFit.fontSize}px ${condFont}`
    if (showHeading) {
      hFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, midX, my + hFit.fontSize * 0.85 + i * hFit.lineHeight, {
          fill: '#ffffff',
          stroke: '#000000',
          strokeWidth: 8,
        })
      })
    }
    my += Math.max(1, hFit.lines.length) * hFit.lineHeight + 8

    if (cfg.altHeading) {
      const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
        maxWidth: midW,
        maxLines: 2,
        maxFontSize: 18,
        minFontSize: 12,
        fontTemplate: (sz) => `italic 500 ${sz}px Georgia, serif`,
        lineHeightRatio: 1.2,
      })
      ctx.font = `italic 500 ${aFit.fontSize}px Georgia, serif`
      if (showAlt) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.74)'
        aFit.lines.forEach((line, i) => ctx.fillText(line, midX, my + aFit.fontSize + i * aFit.lineHeight))
      }
      my += aFit.lines.length * aFit.lineHeight + 8
    }
    if (cfg.startAuthor) {
      if (showAuthor) {
        ctx.font = '600 16px "Segoe UI", system-ui, sans-serif'
        ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
        ctx.fillText(ceClipText(ctx, `Autor: ${cfg.startAuthor}`, midW), midX, my + 24)
      }
      my += 30
    }
    if (cfg.showChapter) {
      const chY = my + 16
      if (showChapter) {
        ctx.fillStyle = accent
        ctx.fillRect(midX, chY, midW, 46)
        ctx.textAlign = 'center'
        ctx.font = `900 28px ${condFont}`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(`CAPÍTULO ${chNum}`, midX + midW / 2, chY + 33)
      }
      my = chY + 60
    }

    // Columna derecha: staff separado por filetes horizontales
    const sx = 860
    const sw = 372
    let sy = 160
    ctx.save()
    if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
    staffActive.forEach((item, idx) => {
      if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
        ctx.textAlign = 'center'
        ctx.font = `900 30px ${condFont}`
        ceDrawOutlinedText(ctx, item.role.toUpperCase(), sx + sw / 2, sy + 28, {
          fill: '#ffffff',
          stroke: '#000000',
          strokeWidth: 5,
        })
        ctx.font = '500 26px "Segoe UI", system-ui, sans-serif'
        ctx.fillStyle = '#ffffff'
        ctx.fillText(ceClipText(ctx, item.person, sw - 12), sx + sw / 2, sy + 68)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(sx, sy + 86, sw, 3)
      }
      sy += 104
    })
    ctx.restore()

    // Enlaces en la base de la columna media (sin pisar título/capítulo ni truncar con …)
    if (activeLinks.length) {
      const visible = activeLinks.slice(0, 3)
      const availH = Math.max(120, 720 - 30 - my)
      const step = Math.min(52, Math.max(38, Math.floor(availH / visible.length)))
      const iconSz = Math.min(38, step - 8)
      const startY = Math.max(my + 6, 720 - 28 - visible.length * step)
      visible.forEach((row, idx) => {
        const ry = startY + idx * step
        if (showLinks && (linkOnlyIdx == null || linkOnlyIdx === idx)) {
          ceDrawBrandIcon(ctx, row, midX, ry + Math.round((step - iconSz) / 2), iconSz, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#ffffff' })
          const uFit = ceFitSingleLine(ctx, row.url, {
            maxWidth: midW - iconSz - 16,
            maxFontSize: 22,
            minFontSize: 13,
            fontTemplate: (sz) => `400 ${sz}px Georgia, serif`,
          })
          ctx.textAlign = 'left'
          ctx.font = `400 ${uFit.fontSize}px Georgia, serif`
          ctx.fillStyle = '#ffffff'
          ctx.fillText(uFit.text, midX + iconSz + 12, ry + Math.round(step * 0.62))
        }
      })
    }
    ctx.restore()
    return
  }

  // Vertical 800×1120
  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false
  if (hasLogo && hasScanName) {
    const logoSz = 112
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 48, 40, logoSz, scanName, accent, '#f5f5f5', true, { frameless: true, alignX: 0 })
    }
    if (showScan) {
      const nx = 184
      const nw = w - nx - 44
      ctx.textAlign = 'left'
      const nFit = ceFitWrappedText(ctx, scanName, {
        maxWidth: nw,
        maxLines: 2,
        maxFontSize: 50,
        minFontSize: 28,
        fontTemplate: (sz) => `900 ${sz}px ${condFont}`,
        lineHeightRatio: 1.0,
      })
      ctx.font = `900 ${nFit.fontSize}px ${condFont}`
      const startNy = nFit.lines.length > 1 ? 88 : 112
      nFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, nx, startNy + i * nFit.lineHeight, {
          fill: '#ffffff',
          stroke: '#000000',
          strokeWidth: 7,
        })
      })
    }
  } else if (hasLogo) {
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 48, 28, 146, scanName, accent, '#f5f5f5', true, { frameless: true, maxW: w - 96 })
    }
  } else if (hasScanName && showScan) {
    const nFit = ceFitWrappedText(ctx, scanName, {
      maxWidth: w - 96,
      maxLines: 2,
      maxFontSize: 62,
      minFontSize: 32,
      fontTemplate: (sz) => `900 ${sz}px ${condFont}`,
      lineHeightRatio: 0.98,
    })
    ctx.textAlign = 'center'
    ctx.font = `900 ${nFit.fontSize}px ${condFont}`
    const startNy = nFit.lines.length > 1 ? 88 : 118
    nFit.lines.forEach((line, i) => {
      ceDrawOutlinedText(ctx, line, w / 2, startNy + i * nFit.lineHeight, {
        fill: '#ffffff',
        stroke: '#000000',
        strokeWidth: 8,
      })
    })
  }

  // Portada izquierda con borde blanco fino
  if (showCover && coverImg) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(43, 195, 350, 494)
    ceDrawCoverImage(ctx, coverImg, 48, 200, 340, 484, 0, 0.5)
  }

  // Columna derecha: capítulo opcional + staff con filetes
  const sx = 424
  const sw = 328
  let sy = 200
  if (cfg.showChapter) {
    if (showChapter) {
      ctx.fillStyle = accent
      ctx.fillRect(sx, sy, sw, 50)
      ctx.textAlign = 'center'
      ctx.font = `900 30px ${condFont}`
      ctx.fillStyle = '#ffffff'
      ctx.fillText(`CAPÍTULO ${chNum}`, sx + sw / 2, sy + 36)
    }
    sy += 74
  }
  ctx.save()
  if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
  staffActive.forEach((item, idx) => {
    if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
      ctx.textAlign = 'center'
      ctx.font = `900 34px ${condFont}`
      ceDrawOutlinedText(ctx, item.role.toUpperCase(), sx + sw / 2, sy + 34, {
        fill: '#ffffff',
        stroke: '#000000',
        strokeWidth: 6,
      })
      ctx.font = '500 30px "Segoe UI", system-ui, sans-serif'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(ceClipText(ctx, item.person, sw - 12), sx + sw / 2, sy + 80)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(sx, sy + 100, sw, 3)
    }
    sy += 118
  })
  ctx.restore()

  // Título condensado bajo portada + alt + autor (sin elipsis)
  let ty = 708
  const tw = 380
  ctx.textAlign = 'left'
  const hFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
    maxWidth: tw,
    maxLines: 3,
    maxFontSize: 60,
    minFontSize: 24,
    fontTemplate: (sz) => `900 ${sz}px ${condFont}`,
    lineHeightRatio: 0.98,
  })
  ctx.font = `900 ${hFit.fontSize}px ${condFont}`
  if (showHeading) {
    hFit.lines.forEach((line, i) => {
      ceDrawOutlinedText(ctx, line, 48, ty + hFit.fontSize * 0.85 + i * hFit.lineHeight, {
        fill: '#ffffff',
        stroke: '#000000',
        strokeWidth: 8,
      })
    })
  }
  ty += Math.max(1, hFit.lines.length) * hFit.lineHeight + 8
  if (cfg.altHeading) {
    const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
      maxWidth: tw,
      maxLines: 2,
      maxFontSize: 18,
      minFontSize: 12,
      fontTemplate: (sz) => `italic 500 ${sz}px Georgia, serif`,
      lineHeightRatio: 1.2,
    })
    ctx.font = `italic 500 ${aFit.fontSize}px Georgia, serif`
    if (showAlt) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.74)'
      aFit.lines.forEach((line, i) => ctx.fillText(line, 48, ty + aFit.fontSize + i * aFit.lineHeight))
    }
    ty += aFit.lines.length * aFit.lineHeight + 8
  }
  if (cfg.startAuthor) {
    if (showAuthor) {
      ctx.font = '600 16px "Segoe UI", system-ui, sans-serif'
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
      ctx.fillText(ceClipText(ctx, `Autor: ${cfg.startAuthor}`, tw), 48, ty + 20)
    }
    ty += 28
  }

  // Filas inferiores de enlaces con icono + URL en serif (sin elipsis)
  if (activeLinks.length) {
    const visible = activeLinks.slice(0, 3)
    const availH = Math.max(120, 1120 - 24 - (ty + 16))
    const step = Math.min(62, Math.max(42, Math.floor(availH / visible.length)))
    const iconSz = Math.min(46, step - 10)
    const startY = Math.max(ty + 16, 1120 - 30 - visible.length * step)
    visible.forEach((row, idx) => {
      const ry = startY + idx * step
      if (showLinks && (linkOnlyIdx == null || linkOnlyIdx === idx)) {
        ceDrawBrandIcon(ctx, row, 56, ry + Math.round((step - iconSz) / 2), iconSz, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#ffffff' })
        const uFit = ceFitSingleLine(ctx, row.url, {
          maxWidth: 800 - 120 - 40,
          maxFontSize: 24,
          minFontSize: 13,
          fontTemplate: (sz) => `400 ${sz}px Georgia, serif`,
        })
        ctx.textAlign = 'left'
        ctx.font = `400 ${uFit.fontSize}px Georgia, serif`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(uFit.text, 120, ry + Math.round(step * 0.6))
      }
    })
  }

  ctx.restore()
}

function ceRenderStartGeoPanels(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showAuthor = ceDrawOn(mask, 'author')
  const showChapter = ceDrawOn(mask, 'chapter')
  const showNote = ceDrawOn(mask, 'note')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const accent = cfg.accent || '#2f3fb3'
  const pennantFill = ceMixHex('#25275e', accent, 0.25)
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = (cfg.scanName || ceActiveScanName()).toUpperCase()
  const entries = ceStaffEntries(cfg.staff)
  const previewGuide = Boolean(assets.isPreview)
  const staffActive = entries.length ? entries : (previewGuide ? [
    { key: 'tl', role: 'Traductor', person: 'Tu nombre' },
    { key: 'ty', role: 'Typer', person: 'Tu nombre' },
  ] : [])
  const activeLinks = ceStartActiveLinks(cfg)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE
  const condFont = '"Impact", "Haettenschweiler", "Arial Narrow", sans-serif'
  const linkColorFor = (type) => (
    type === 'discord' ? '#2f3fb3' : (type === 'patreon' ? '#e05a1a' : (type === 'kofi' ? '#d94862' : accent))
  )

  if (showBg) {
    ctx.fillStyle = '#14161d'
    ctx.fillRect(0, 0, w, h)
    ceApplyTexture(ctx, w, h, cfg.texture, true)
  }

  if (showArt && coverImg) {
    if (cfg.startBgMode === 'blurred') {
      ceDrawBlurredBg(ctx, w, h, coverImg, true, '#10121a', { renderScale, drawImage: true, drawTint: false })
    } else if (cfg.startBgMode === 'integrated') {
      ceDrawCoverImage(ctx, coverImg, 0, 0, w, h, 0, 0.25)
    }
  }

  if (showVeil) {
    ctx.fillStyle = 'rgba(16, 18, 26, 0.72)'
    ctx.fillRect(0, 0, w, h)
    if (typeof ctx.createRadialGradient === 'function') {
      const rg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72)
      rg.addColorStop(0, 'rgba(0, 0, 0, 0)')
      rg.addColorStop(1, 'rgba(0, 0, 0, 0.45)')
      ctx.fillStyle = rg
      ctx.fillRect(0, 0, w, h)
    }
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  if (isHorizontal) {
    // Placa superior de título (fuerte, cuadrada y legible con letter-spacing, sin elipsis)
    const geoTitleFont = (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`
    const titleFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
      maxWidth: 344,
      maxLines: 2,
      maxFontSize: 26,
      minFontSize: 15,
      fontTemplate: geoTitleFont,
      lineHeightRatio: 1.14,
    })
    const plateH = titleFit.lines.length > 1 ? 68 : 50
    const plateShift = plateH - 50
    if (showHeading) {
      ceChamferRect(ctx, 40, 28, 380, plateH, 10, 'all')
      ctx.fillStyle = 'rgba(28, 30, 38, 0.92)'
      ctx.fill()
      ctx.save()
      ctx.textAlign = 'center'
      ctx.font = geoTitleFont(titleFit.fontSize)
      ctx.letterSpacing = `${(titleFit.fontSize * CE_GEO_TITLE_STYLE.letterSpacingEm).toFixed(2)}px`
      ctx.fillStyle = CE_LABEL_YELLOW
      const totalH = titleFit.lines.length * titleFit.lineHeight
      const startY = 28 + (plateH - totalH) / 2 + titleFit.fontSize * 0.84
      titleFit.lines.forEach((line, i) => ctx.fillText(line, 230, startY + i * titleFit.lineHeight))
      ctx.restore()
    }

    // Panel portada + autor
    const panelY = 92 + plateShift
    const panelH = (cfg.startAuthor ? 470 : 440) - plateShift
    const coverH = 420 - plateShift
    if (showCover) {
      ceChamferRect(ctx, 40, panelY, 380, panelH, 12, 'all')
      ctx.fillStyle = 'rgba(36, 38, 48, 0.9)'
      ctx.fill()
      if (coverImg) ceDrawCoverImage(ctx, coverImg, 54, panelY + 12, 352, coverH, 0, 0.5)
    }
    if (cfg.startAuthor && showAuthor) {
      ctx.textAlign = 'left'
      ctx.font = `800 20px ${condFont}`
      ctx.fillStyle = CE_LABEL_YELLOW
      ctx.fillText(ceClipText(ctx, `AUTOR: ${cfg.startAuthor.toUpperCase()}`, 340), 60, panelY + panelH - 14)
    }

    // Banderín pentagonal de capítulo + nota (~0.95x respecto al original, centrado entre portada y columna derecha)
    const pX = 452
    const pY = 82
    const pW = 292
    const pH = 250
    const pPoint = 44
    const pennantCx = pX + (pW - pPoint * 0.5) / 2
    const capLabel = `CAP. ${chNum}`
    const capMaxW = pW - pPoint - 34
    const capFit = ceFitWrappedText(ctx, capLabel, {
      maxWidth: capMaxW,
      maxLines: 1,
      maxFontSize: 78,
      minFontSize: 38,
      fontTemplate: (sz) => `400 ${sz}px ${condFont}`,
      lineHeightRatio: 1.0,
    })
    const noteFit = cfg.startNote
      ? ceFitWrappedText(ctx, cfg.startNote.toUpperCase(), {
        maxWidth: capMaxW,
        maxLines: 3,
        maxFontSize: 26,
        minFontSize: 15,
        fontTemplate: (sz) => `400 ${sz}px ${condFont}`,
        lineHeightRatio: 1.14,
      })
      : null
    const capH = cfg.showChapter ? capFit.fontSize * 0.72 : 0
    const noteGap = cfg.showChapter && noteFit?.lines.length ? 18 : 0
    const noteH = noteFit?.lines.length ? noteFit.lines.length * noteFit.lineHeight : 0
    const blockH = capH + noteGap + noteH
    const blockTop = pY + (pH - blockH) / 2
    const capBaselineY = blockTop + capH
    const noteStartY = (cfg.showChapter ? capBaselineY + noteGap : blockTop) + (noteFit ? noteFit.fontSize * 0.85 : 0)

    if (cfg.showChapter && showChapter) {
      ctx.save()
      cePentagonArrow(ctx, pX + 8, pY + 8, pW, pH, pPoint)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
      ctx.fill()
      cePentagonArrow(ctx, pX, pY, pW, pH, pPoint)
      ctx.fillStyle = pennantFill
      ctx.fill()
      ctx.restore()
      ctx.textAlign = 'center'
      ctx.font = `400 ${capFit.fontSize}px ${condFont}`
      ctx.fillStyle = '#ffffff'
      ctx.fillText(capLabel, pennantCx, capBaselineY)
    }
    if (noteFit?.lines.length && showNote) {
      ctx.textAlign = 'center'
      ctx.font = `400 ${noteFit.fontSize}px ${condFont}`
      ctx.fillStyle = '#ffffff'
      noteFit.lines.forEach((line, i) => ctx.fillText(line, pennantCx, noteStartY + i * noteFit.lineHeight))
    }
    if (cfg.altHeading && showAlt) {
      const altFit = ceFitWrappedText(ctx, cfg.altHeading, {
        maxWidth: 300,
        maxLines: 2,
        maxFontSize: 16,
        minFontSize: 12,
        fontTemplate: (sz) => `italic 500 ${sz}px Georgia, serif`,
        lineHeightRatio: 1.2,
      })
      ctx.textAlign = 'left'
      ctx.font = `italic 500 ${altFit.fontSize}px Georgia, serif`
      ctx.fillStyle = 'rgba(255, 255, 255, 0.76)'
      altFit.lines.forEach((line, i) => ctx.fillText(line, 452, 364 + i * altFit.lineHeight))
    }

    // Logo y nombre del scan derecha
    const hasLogo = cfg.showScanLogo !== false
    const hasScanName = cfg.showScanName !== false
    if (hasLogo && hasScanName) {
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, 1020 - 85, 28, 170, scanName, accent, '#f5f5f5', true, { frameless: true })
      }
      if (showScan) {
        ctx.textAlign = 'center'
        ctx.font = 'italic 900 46px "Segoe UI Black", "Segoe UI", sans-serif'
        ctx.fillStyle = '#ffffff'
        ctx.fillText(ceClipText(ctx, scanName, 440), 1020, 242)
      }
    } else if (hasLogo) {
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, 800, 24, 220, scanName, accent, '#f5f5f5', true, { frameless: true, maxW: 440 })
      }
    } else if (hasScanName && showScan) {
      const nFit = ceFitWrappedText(ctx, scanName, {
        maxWidth: 440,
        maxLines: 2,
        maxFontSize: 58,
        minFontSize: 30,
        fontTemplate: (sz) => `italic 900 ${sz}px "Segoe UI Black", "Segoe UI", sans-serif`,
        lineHeightRatio: 1.05,
      })
      ctx.textAlign = 'center'
      ctx.font = `italic 900 ${nFit.fontSize}px "Segoe UI Black", "Segoe UI", sans-serif`
      ctx.fillStyle = '#ffffff'
      const syName = nFit.lines.length > 1 ? 132 : 168
      nFit.lines.forEach((line, i) => ctx.fillText(line, 1020, syName + i * nFit.lineHeight))
    }

    // Pila escalonada de barras oscuras de staff (columna derecha)
    const visibleLinks = activeLinks.slice(0, 3)
    const hasLinks = visibleLinks.length > 0
    const staffStartY = hasLinks ? 268 : 290
    const staffBarH = hasLinks
      ? (staffActive.length >= 4 ? 44 : (staffActive.length === 3 ? 50 : 56))
      : 62
    const staffStep = hasLinks ? staffBarH + 8 : 72
    const staffFontSz = staffBarH <= 44 ? 21 : (staffBarH <= 50 ? 23 : 25)
    let staffEndY = staffStartY
    ctx.save()
    if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
    staffActive.forEach((item, idx) => {
      const barX = 816 - idx * 12
      const barY = staffStartY + idx * staffStep
      const barW = 1240 - barX
      staffEndY = barY + staffBarH
      if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
        const slant = Math.round(staffBarH * 0.42)
        ceSlantBar(ctx, barX, barY, barW, staffBarH, slant)
        ctx.fillStyle = 'rgba(46, 48, 58, 0.92)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(barX + slant, barY)
        ctx.lineTo(barX + barW, barY)
        ctx.stroke()
        ceDrawRoleIconGlyph(ctx, item.key, barX + slant + 16, barY + staffBarH / 2, '#f5f5f5')
        ctx.textAlign = 'left'
        ctx.font = `italic 800 ${staffFontSz}px "Segoe UI", system-ui, sans-serif`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(ceClipText(ctx, `${item.role}: ${item.person}`, barW - slant - 66), barX + slant + 48, barY + Math.round(staffBarH * 0.65))
      }
    })
    ctx.restore()

    // Barras anguladas de enlaces en columna derecha, debajo del staff (sin tocar la portada)
    if (hasLinks) {
      const compactLinks = staffActive.length >= 4 && visibleLinks.length >= 3
      const linkH = compactLinks ? 46 : 52
      const linkGap = compactLinks ? 8 : 10
      const linkStep = linkH + linkGap
      const linksBlockH = visibleLinks.length * linkH + (visibleLinks.length - 1) * linkGap
      const accentBarH = 12
      const minStartY = staffEndY + 28
      const startY = Math.max(minStartY, 692 - linksBlockH)
      visibleLinks.forEach((row, idx) => {
        if (showLinks && (linkOnlyIdx == null || linkOnlyIdx === idx)) {
          const lx = 776 + idx * 10
          const ly = startY + idx * linkStep
          const lw = 1240 - lx
          const slant = Math.round(linkH * 0.48)
          if (idx === 0 && startY - staffEndY >= 24) {
            ceSlantBar(ctx, 792, startY - accentBarH - 8, 1240 - 792, accentBarH, 10)
            ctx.fillStyle = accent
            ctx.fill()
          }
          ceSlantBar(ctx, lx, ly, lw, linkH, slant)
          ctx.fillStyle = linkColorFor(row.type)
          ctx.fill()
          const circleR = Math.round(linkH * 0.39)
          const circleCx = lx + slant + circleR - 2
          const circleCy = ly + linkH / 2
          ctx.fillStyle = '#ffffff'
          ctx.beginPath()
          ctx.arc(circleCx, circleCy, circleR, 0, Math.PI * 2)
          ctx.fill()
          const iconSz = Math.round(circleR * 1.4)
          ceDrawBrandIcon(ctx, row, circleCx - iconSz / 2, circleCy - iconSz / 2, iconSz, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#1a1b20' })
          const textX = circleCx + circleR + 14
          const maxUrlW = Math.max(120, 1240 - textX - 18)
          const urlFit = ceFitSingleLine(ctx, row.url, {
            maxWidth: maxUrlW,
            maxFontSize: compactLinks ? 20 : 22,
            minFontSize: 13,
            fontTemplate: (sz) => `800 ${sz}px "Segoe UI", system-ui, sans-serif`,
          })
          ctx.textAlign = 'left'
          ctx.font = `800 ${urlFit.fontSize}px "Segoe UI", system-ui, sans-serif`
          ctx.fillStyle = '#ffffff'
          ctx.fillText(urlFit.text, textX, ly + Math.round(linkH * 0.66))
        }
      })
    }
    ctx.restore()
    return
  }

  // Vertical 800×1120 (sin elipsis en barra superior)
  const titleFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
    maxWidth: 690,
    maxLines: 2,
    maxFontSize: 28,
    minFontSize: 16,
    fontTemplate: (sz) => `800 ${sz}px ${condFont}`,
    lineHeightRatio: 1.12,
  })
  const plateH = titleFit.lines.length > 1 ? 74 : 54
  const plateShift = plateH - 54
  if (showHeading) {
    ceChamferRect(ctx, 40, 32, 720, plateH, 10, 'all')
    ctx.fillStyle = 'rgba(28, 30, 38, 0.92)'
    ctx.fill()
    ctx.textAlign = 'center'
    ctx.font = `800 ${titleFit.fontSize}px ${condFont}`
    ctx.fillStyle = CE_LABEL_YELLOW
    const totalH = titleFit.lines.length * titleFit.lineHeight
    const startY = 32 + (plateH - totalH) / 2 + titleFit.fontSize * 0.84
    titleFit.lines.forEach((line, i) => ctx.fillText(line, 400, startY + i * titleFit.lineHeight))
  }

  const panelY = 106 + plateShift
  const panelH = (cfg.startAuthor ? 560 : 526) - plateShift
  const coverH = 500 - plateShift
  if (showCover) {
    ceChamferRect(ctx, 40, panelY, 380, panelH, 12, 'all')
    ctx.fillStyle = 'rgba(36, 38, 48, 0.9)'
    ctx.fill()
    if (coverImg) ceDrawCoverImage(ctx, coverImg, 52, panelY + 12, 356, coverH, 0, 0.5)
  }
  if (cfg.startAuthor && showAuthor) {
    ctx.textAlign = 'left'
    ctx.font = `800 20px ${condFont}`
    ctx.fillStyle = CE_LABEL_YELLOW
    ctx.fillText(ceClipText(ctx, `AUTOR: ${cfg.startAuthor.toUpperCase()}`, 348), 58, panelY + panelH - 18)
  }

  // Columna derecha: logo + nombre + banderín + alt
  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false
  if (hasLogo && hasScanName) {
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 610 - 80, 120 + plateShift, 160, scanName, accent, '#f5f5f5', true, { frameless: true })
    }
    if (showScan) {
      ctx.textAlign = 'center'
      ctx.font = 'italic 900 36px "Segoe UI Black", "Segoe UI", sans-serif'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(ceClipText(ctx, scanName, 320), 610, 320 + plateShift)
    }
  } else if (hasLogo) {
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 450, 114 + plateShift, 204, scanName, accent, '#f5f5f5', true, { frameless: true, maxW: 320 })
    }
  } else if (hasScanName && showScan) {
    const nFit = ceFitWrappedText(ctx, scanName, {
      maxWidth: 320,
      maxLines: 2,
      maxFontSize: 46,
      minFontSize: 26,
      fontTemplate: (sz) => `italic 900 ${sz}px "Segoe UI Black", "Segoe UI", sans-serif`,
      lineHeightRatio: 1.06,
    })
    ctx.textAlign = 'center'
    ctx.font = `italic 900 ${nFit.fontSize}px "Segoe UI Black", "Segoe UI", sans-serif`
    ctx.fillStyle = '#ffffff'
    const syName = (nFit.lines.length > 1 ? 210 : 244) + plateShift
    nFit.lines.forEach((line, i) => ctx.fillText(line, 610, syName + i * nFit.lineHeight))
  }

  const pX = 444
  const pY = 360 + plateShift
  const pW = 316
  const pH = 220
  const pPoint = 40
  const pennantCx = pX + (pW - pPoint * 0.5) / 2
  const capLabel = `CAP. ${chNum}`
  const capMaxW = pW - pPoint - 34
  const capFit = ceFitWrappedText(ctx, capLabel, {
    maxWidth: capMaxW,
    maxLines: 1,
    maxFontSize: 70,
    minFontSize: 34,
    fontTemplate: (sz) => `400 ${sz}px ${condFont}`,
    lineHeightRatio: 1.0,
  })
  const noteFit = cfg.startNote
    ? ceFitWrappedText(ctx, cfg.startNote.toUpperCase(), {
      maxWidth: capMaxW,
      maxLines: 3,
      maxFontSize: 25,
      minFontSize: 15,
      fontTemplate: (sz) => `400 ${sz}px ${condFont}`,
      lineHeightRatio: 1.14,
    })
    : null
  const capH = cfg.showChapter ? capFit.fontSize * 0.72 : 0
  const noteGap = cfg.showChapter && noteFit?.lines.length ? 16 : 0
  const noteH = noteFit?.lines.length ? noteFit.lines.length * noteFit.lineHeight : 0
  const blockH = capH + noteGap + noteH
  const blockTop = pY + (pH - blockH) / 2
  const capBaselineY = blockTop + capH
  const noteStartY = (cfg.showChapter ? capBaselineY + noteGap : blockTop) + (noteFit ? noteFit.fontSize * 0.85 : 0)

  if (cfg.showChapter && showChapter) {
    ctx.save()
    cePentagonArrow(ctx, pX + 8, pY + 8, pW, pH, pPoint)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.fill()
    cePentagonArrow(ctx, pX, pY, pW, pH, pPoint)
    ctx.fillStyle = pennantFill
    ctx.fill()
    ctx.restore()
    ctx.textAlign = 'center'
    ctx.font = `400 ${capFit.fontSize}px ${condFont}`
    ctx.fillStyle = '#ffffff'
    ctx.fillText(capLabel, pennantCx, capBaselineY)
  }
  if (noteFit?.lines.length && showNote) {
    ctx.textAlign = 'center'
    ctx.font = `400 ${noteFit.fontSize}px ${condFont}`
    ctx.fillStyle = '#ffffff'
    noteFit.lines.forEach((line, i) => ctx.fillText(line, pennantCx, noteStartY + i * noteFit.lineHeight))
  }
  if (cfg.altHeading && showAlt) {
    const altFit = ceFitWrappedText(ctx, cfg.altHeading, {
      maxWidth: 300,
      maxLines: 2,
      maxFontSize: 16,
      minFontSize: 12,
      fontTemplate: (sz) => `italic 500 ${sz}px Georgia, serif`,
      lineHeightRatio: 1.2,
    })
    ctx.textAlign = 'center'
    ctx.font = `italic 500 ${altFit.fontSize}px Georgia, serif`
    ctx.fillStyle = 'rgba(255, 255, 255, 0.76)'
    altFit.lines.forEach((line, i) => ctx.fillText(line, 602, 604 + plateShift + i * altFit.lineHeight))
  }

  // Staff escalonado desde y 690
  let staffEndY = 690
  ctx.save()
  if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
  staffActive.forEach((item, idx) => {
    const barX = 40 + idx * 20
    const barY = 690 + idx * 60
    const barW = 760 - barX
    if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
      ceSlantBar(ctx, barX, barY, barW, 52, 22)
      ctx.fillStyle = 'rgba(46, 48, 58, 0.92)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(barX + 22, barY)
      ctx.lineTo(barX + barW, barY)
      ctx.stroke()
      ceDrawRoleIconGlyph(ctx, item.key, barX + 42, barY + 26, '#f5f5f5')
      ctx.textAlign = 'left'
      ctx.font = 'italic 800 24px "Segoe UI", system-ui, sans-serif'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(ceClipText(ctx, `${item.role}: ${item.person}`, barW - 96), barX + 76, barY + 35)
    }
    staffEndY = barY + 52
  })
  ctx.restore()

  // Barras anguladas de enlaces ancho completo abajo (sin elipsis)
  if (activeLinks.length) {
    const visible = activeLinks.slice(0, 3)
    const availH = Math.max(120, 1120 - 24 - (staffEndY + 14))
    const step = Math.min(56, Math.max(44, Math.floor(availH / visible.length)))
    const barH = Math.min(48, step - 8)
    const startY = Math.max(staffEndY + 14, 1120 - 26 - visible.length * step)
    visible.forEach((row, idx) => {
      if (showLinks && (linkOnlyIdx == null || linkOnlyIdx === idx)) {
        const ly = startY + idx * step
        ceSlantBar(ctx, 40, ly, 720, barH, 24)
        ctx.fillStyle = linkColorFor(row.type)
        ctx.fill()
        const circleR = Math.round(barH * 0.42)
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(82, ly + barH / 2, circleR, 0, Math.PI * 2)
        ctx.fill()
        const iconSz = Math.round(circleR * 1.45)
        ceDrawBrandIcon(ctx, row, 82 - iconSz / 2, ly + barH / 2 - iconSz / 2, iconSz, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#1a1b20' })
        const uFit = ceFitSingleLine(ctx, row.url, {
          maxWidth: 600,
          maxFontSize: 24,
          minFontSize: 13,
          fontTemplate: (sz) => `800 ${sz}px "Segoe UI", system-ui, sans-serif`,
        })
        ctx.textAlign = 'left'
        ctx.font = `800 ${uFit.fontSize}px "Segoe UI", system-ui, sans-serif`
        ctx.fillStyle = '#ffffff'
        ctx.fillText(uFit.text, 116, ly + Math.round(barH * 0.68))
      }
    })
  }

  ctx.restore()
}

function ceDrawSkewChapterPlaque(ctx, x, y, w, h, chLabel, accent) {
  const slant = Math.round(h * 0.24)
  // Sombra desplazada
  ctx.save()
  ceSlantBar(ctx, x + 7, y + 9, w, h, slant)
  ctx.fillStyle = 'rgba(7, 10, 22, 0.55)'
  ctx.fill()
  // Capa trasera de acento (asoma arriba-derecha y abajo-izquierda)
  ceSlantBar(ctx, x - 6, y + 7, w * 0.94, h * 0.92, slant)
  ctx.fillStyle = accent
  ctx.fill()
  ceSlantBar(ctx, x + 8, y - 7, w * 0.94, h * 0.88, slant)
  ctx.fillStyle = accent
  ctx.fill()
  // Placa principal índigo oscuro con borde fino
  ceSlantBar(ctx, x, y, w, h, slant)
  ctx.fillStyle = '#1c2345'
  ctx.fill()
  ctx.strokeStyle = 'rgba(154, 178, 232, 0.48)'
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.restore()

  const maxTextW = Math.max(100, w - slant * 2 - 24)
  const capFit = ceFitSingleLine(ctx, chLabel, {
    maxWidth: maxTextW,
    maxFontSize: Math.round(h * 0.46),
    minFontSize: 18,
    fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
  })
  ctx.save()
  ctx.textAlign = 'center'
  ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${capFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
  ctx.fillStyle = '#ffffff'
  ctx.fillText(capFit.text, x + w / 2, y + Math.round(h * 0.67))
  ctx.restore()
}

function ceDrawSkewStaffCard(ctx, item, x, y, w, h, accent) {
  const slant = Math.round(h * 0.24)
  const iconBoxW = Math.round(h * 1.18)
  const tabH = Math.round(h * 0.34)
  const bodyY = y + Math.round(h * 0.26)
  const bodyH = h - Math.round(h * 0.26)
  const bodyX = x + iconBoxW - Math.round(slant * 0.55)
  const bodyW = w - (bodyX - x)

  ctx.save()
  // Pestaña superior de rol
  const tabW = Math.min(bodyW - 14, Math.max(132, Math.round(bodyW * 0.68)))
  ceSlantBar(ctx, bodyX + 4, y, tabW, tabH + 4, Math.round(tabH * 0.35))
  ctx.fillStyle = '#242e52'
  ctx.fill()
  ctx.strokeStyle = 'rgba(154, 178, 232, 0.35)'
  ctx.lineWidth = 1.2
  ctx.stroke()

  // Cuerpo principal del nombre con borde de acento
  ceSlantBar(ctx, bodyX, bodyY, bodyW, bodyH, Math.round(bodyH * 0.28))
  ctx.fillStyle = '#141a33'
  ctx.fill()
  ctx.strokeStyle = ceHexToRgba(accent, 0.85)
  ctx.lineWidth = 1.8
  ctx.stroke()

  // Insignia inclinada izquierda del icono
  ceSlantBar(ctx, x, y, iconBoxW, h, slant)
  ctx.fillStyle = '#1a2240'
  ctx.fill()
  ctx.strokeStyle = 'rgba(154, 178, 232, 0.45)'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.restore()

  ceDrawRoleIconGlyph(ctx, item.key, x + Math.round(iconBoxW * 0.5), y + Math.round(h * 0.52), '#ffffff')

  // Etiqueta del rol (TySh)
  const textX = bodyX + 22
  const maxTextW = Math.max(80, bodyW - 42)
  const roleFit = ceFitSingleLine(ctx, item.role.toUpperCase(), {
    maxWidth: Math.max(80, tabW - 24),
    maxFontSize: Math.max(12, Math.round(tabH * 0.58)),
    minFontSize: 10,
    fontTemplate: (sz) => `800 ${sz}px "Segoe UI", system-ui, sans-serif`,
  })
  ctx.textAlign = 'left'
  ctx.font = `800 ${roleFit.fontSize}px "Segoe UI", system-ui, sans-serif`
  ctx.fillStyle = '#eef2ff'
  ctx.fillText(roleFit.text, textX, y + Math.round(tabH * 0.72))

  // Nombre del miembro (TySh, sin elipsis)
  const personFit = ceFitSingleLine(ctx, item.person, {
    maxWidth: maxTextW,
    maxFontSize: Math.max(16, Math.round(bodyH * 0.46)),
    minFontSize: 13,
    fontTemplate: (sz) => `700 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
  })
  ctx.font = `700 ${personFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
  ctx.fillStyle = '#ffffff'
  ctx.fillText(personFit.text, textX, bodyY + Math.round(bodyH * 0.68))
}

function ceDrawSkewLinkPill(ctx, row, x, y, w, h, { accent, brandIcons = null, scanLogoImg = null } = {}) {
  const slant = Math.round(h * 0.34)
  const capW = Math.min(72, Math.round(h * 1.48))
  const capColor = row.type === 'discord'
    ? '#4c5bc4'
    : (row.type === 'kofi' ? '#3b7c9c' : (row.type === 'patreon' ? '#c24d2c' : ceMixHex('#2f3c66', accent, 0.35)))

  ctx.save()
  // Cuerpo oscuro derecho
  ceSlantBar(ctx, x, y, w, h, slant)
  ctx.fillStyle = 'rgba(18, 25, 50, 0.92)'
  ctx.fill()
  ctx.strokeStyle = row.type === 'kofi' ? 'rgba(98, 190, 214, 0.55)' : 'rgba(148, 172, 230, 0.42)'
  ctx.lineWidth = 1.4
  ctx.stroke()

  // Tapa izquierda inclinada con color de marca
  ceSlantBar(ctx, x, y, capW, h, slant)
  ctx.fillStyle = capColor
  ctx.fill()
  ctx.restore()

  const iconSz = Math.min(24, Math.round(h * 0.52))
  ceDrawBrandIcon(ctx, row, x + Math.round((capW - iconSz) / 2), y + Math.round((h - iconSz) / 2), iconSz, {
    brandIcons,
    scanLogoImg,
    fallbackColor: '#ffffff',
  })

  const textX = x + capW + 12
  const maxUrlW = Math.max(70, w - capW - slant - 18)
  const urlFit = ceFitSingleLine(ctx, row.url, {
    maxWidth: maxUrlW,
    maxFontSize: 18,
    minFontSize: 11.5,
    fontTemplate: (sz) => `700 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
  })
  ctx.textAlign = 'left'
  ctx.font = `700 ${urlFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
  ctx.fillStyle = '#ffffff'
  ctx.fillText(urlFit.text, textX, y + Math.round(h * 0.66))
}

function ceRenderStartPosterSkewCards(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const accent = cfg.accent || '#b8256a'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = (cfg.scanName || ceActiveScanName()).toUpperCase()
  const entries = ceStaffEntries(cfg.staff)
  const previewGuide = Boolean(assets.isPreview)
  const staffActive = entries.length ? entries : (previewGuide ? [
    { key: 'tl', role: 'Traductor', person: 'Tu nombre' },
    { key: 'ty', role: 'Typer', person: 'Tu nombre' },
  ] : [])
  const activeLinks = ceStartActiveLinks(cfg).slice(0, 3)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE
  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false

  // Fondo índigo oscuro atmosférico
  if (showBg) {
    const bgGrad = ctx.createLinearGradient(0, 0, w, h)
    bgGrad.addColorStop(0, '#141a35')
    bgGrad.addColorStop(0.5, '#192a4d')
    bgGrad.addColorStop(1, '#0e1429')
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, w, h)
    ceApplyTexture(ctx, w, h, cfg.texture, true)
  }

  if (showArt && coverImg) {
    if (cfg.startBgMode === 'blurred') {
      ceDrawBlurredBg(ctx, w, h, coverImg, true, '#111830', { renderScale, drawImage: true, drawTint: false })
    } else if (cfg.startBgMode === 'integrated') {
      ceDrawCoverImage(ctx, coverImg, 0, 0, w, h, 0, 0.22)
    }
  }

  if (showVeil) {
    const veilGrad = ctx.createLinearGradient(0, 0, w, h)
    veilGrad.addColorStop(0, 'rgba(18, 22, 52, 0.78)')
    veilGrad.addColorStop(0.55, 'rgba(16, 30, 62, 0.72)')
    veilGrad.addColorStop(1, 'rgba(12, 18, 40, 0.84)')
    ctx.fillStyle = veilGrad
    ctx.fillRect(0, 0, w, h)
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  if (isHorizontal) {
    // Horizontal 1280×720 (exporta 2560×1440 a 2x)
    const leftX = 44
    const leftW = 340
    const coverY = 32
    const coverH = 468
    if (showCover) {
      ctx.save()
      ctx.fillStyle = 'rgba(6, 9, 20, 0.55)'
      ctx.fillRect(leftX + 7, coverY + 9, leftW, coverH)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(leftX, coverY, leftW, coverH)
      ctx.restore()
      if (coverImg) ceDrawCoverImage(ctx, coverImg, leftX + 5, coverY + 5, leftW - 10, coverH - 10, 0, 0.5)
    }

    // Título principal + subtítulo centrados debajo de portada (sin elipsis)
    const titleCx = leftX + leftW / 2
    let ty = coverY + coverH + 16
    const hFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
      maxWidth: leftW,
      maxLines: 3,
      maxFontSize: 28,
      minFontSize: 15,
      fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      lineHeightRatio: 1.12,
    })
    if (showHeading) {
      ctx.textAlign = 'center'
      ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${hFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
      hFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, titleCx, ty + hFit.fontSize * 0.85 + i * hFit.lineHeight, {
          fill: '#ffffff',
          stroke: 'rgba(10, 14, 30, 0.88)',
          strokeWidth: 4,
        })
      })
    }
    ty += Math.max(1, hFit.lines.length) * hFit.lineHeight + 6
    if (cfg.altHeading) {
      if (showHeading) {
        ctx.fillStyle = 'rgba(176, 198, 240, 0.45)'
        ctx.fillRect(titleCx - 64, ty, 128, 1.5)
      }
      ty += 8
      const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
        maxWidth: leftW,
        maxLines: 2,
        maxFontSize: 14,
        minFontSize: 11,
        fontTemplate: (sz) => `600 ${sz}px "Segoe UI", system-ui, sans-serif`,
        lineHeightRatio: 1.18,
      })
      if (showAlt) {
        ctx.textAlign = 'center'
        ctx.font = `600 ${aFit.fontSize}px "Segoe UI", system-ui, sans-serif`
        ctx.fillStyle = 'rgba(232, 238, 255, 0.84)'
        aFit.lines.forEach((line, i) => ctx.fillText(line, titleCx, ty + aFit.fontSize * 0.9 + i * aFit.lineHeight))
      }
    }

    // Cabecera superior derecha: logo sin marco + nombre del scan + placa de capítulo
    const rightX = 424
    const rightW = 812
    const brandW = cfg.showChapter ? 410 : rightW
    if (hasLogo && hasScanName) {
      const logoSz = 104
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, rightX, 34, logoSz, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0 })
      }
      if (showScan) {
        const nx = rightX + logoSz + 18
        const nw = brandW - logoSz - 18
        const nFit = ceFitWrappedText(ctx, scanName, {
          maxWidth: nw,
          maxLines: 2,
          maxFontSize: 40,
          minFontSize: 22,
          fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
          lineHeightRatio: 1.0,
        })
        ctx.textAlign = 'left'
        ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${nFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
        const syName = 34 + (logoSz - nFit.lines.length * nFit.lineHeight) / 2 + nFit.fontSize * 0.84
        nFit.lines.forEach((line, i) => {
          ceDrawOutlinedText(ctx, line, nx, syName + i * nFit.lineHeight, {
            fill: '#ffffff',
            stroke: 'rgba(10, 14, 30, 0.9)',
            strokeWidth: 5,
          })
        })
      }
    } else if (hasLogo) {
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, rightX, 28, 118, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0, maxW: brandW })
      }
    } else if (hasScanName && showScan) {
      const nFit = ceFitWrappedText(ctx, scanName, {
        maxWidth: brandW,
        maxLines: 2,
        maxFontSize: 46,
        minFontSize: 24,
        fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
        lineHeightRatio: 1.0,
      })
      ctx.textAlign = 'left'
      ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${nFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
      const syName = 42 + nFit.fontSize * 0.84
      nFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, rightX, syName + i * nFit.lineHeight, {
          fill: '#ffffff',
          stroke: 'rgba(10, 14, 30, 0.9)',
          strokeWidth: 5,
        })
      })
    }

    if (cfg.showChapter && showChapter) {
      ceDrawSkewChapterPlaque(ctx, 868, 42, 368, 84, `CAPÍTULO ${chNum}`, accent)
    }

    // Placas inclinadas de staff (2 columnas si hay 3-4 roles, 1 columna si hay 1-2)
    const linksH = activeLinks.length ? 68 : 0
    if (staffActive.length) {
      const cols = staffActive.length >= 3 ? 2 : 1
      const colGap = 24
      const cardW = cols === 2 ? Math.floor((rightW - colGap) / 2) : Math.min(480, rightW)
      const cardH = cols === 2 ? 84 : 92
      const rowGap = 24
      const rows = Math.ceil(staffActive.length / cols)
      const gridH = rows * cardH + (rows - 1) * rowGap
      const availTop = 178
      const availBot = h - 30 - linksH
      const startY = Math.max(availTop, Math.round(availTop + (availBot - availTop - gridH) / 2))
      const startX = cols === 2 ? rightX : rightX + Math.round((rightW - cardW) / 2)

      ctx.save()
      if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
      staffActive.forEach((item, idx) => {
        if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
          const c = idx % cols
          const r = Math.floor(idx / cols)
          ceDrawSkewStaffCard(ctx, item, startX + c * (cardW + colGap), startY + r * (cardH + rowGap), cardW, cardH, accent)
        }
      })
      ctx.restore()
    }

    // Fila inferior derecha de enlaces (hasta 3 píldoras inclinadas)
    if (activeLinks.length && showLinks) {
      const pillH = 46
      const pillGap = 16
      const count = activeLinks.length
      const pillW = count === 1 ? 380 : Math.floor((rightW - pillGap * (count - 1)) / count)
      const totalW = count * pillW + (count - 1) * pillGap
      const lx0 = rightX + Math.round((rightW - totalW) / 2)
      const ly = h - 30 - pillH
      activeLinks.forEach((row, idx) => {
        if (linkOnlyIdx == null || linkOnlyIdx === idx) {
          ceDrawSkewLinkPill(ctx, row, lx0 + idx * (pillW + pillGap), ly, pillW, pillH, {
            accent,
            brandIcons,
            scanLogoImg: logoImg,
          })
        }
      })
    }

    ctx.restore()
    return
  }

  // Vertical 800×1120 (exporta 1600×2240 a 2x — fiel a la referencia)
  if (hasLogo && hasScanName) {
    const logoSz = 136
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 54, 42, logoSz, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0 })
    }
    if (showScan) {
      const nx = 210
      const nw = 520
      const nFit = ceFitWrappedText(ctx, scanName, {
        maxWidth: nw,
        maxLines: 2,
        maxFontSize: 56,
        minFontSize: 28,
        fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
        lineHeightRatio: 0.98,
      })
      ctx.textAlign = 'left'
      ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${nFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
      const syName = 42 + (logoSz - nFit.lines.length * nFit.lineHeight) / 2 + nFit.fontSize * 0.84
      nFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, nx, syName + i * nFit.lineHeight, {
          fill: '#ffffff',
          stroke: 'rgba(10, 14, 30, 0.9)',
          strokeWidth: 6,
        })
      })
    }
  } else if (hasLogo) {
    if (showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 54, 34, 154, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0, maxW: 480 })
    }
  } else if (hasScanName && showScan) {
    const nFit = ceFitWrappedText(ctx, scanName, {
      maxWidth: 680,
      maxLines: 2,
      maxFontSize: 62,
      minFontSize: 30,
      fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      lineHeightRatio: 0.98,
    })
    ctx.textAlign = 'left'
    ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${nFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
    const syName = 52 + nFit.fontSize * 0.84
    nFit.lines.forEach((line, i) => {
      ceDrawOutlinedText(ctx, line, 54, syName + i * nFit.lineHeight, {
        fill: '#ffffff',
        stroke: 'rgba(10, 14, 30, 0.9)',
        strokeWidth: 6,
      })
    })
  }

  // Placa inclinada de capítulo arriba-derecha
  if (cfg.showChapter && showChapter) {
    ceDrawSkewChapterPlaque(ctx, 418, 214, 336, 86, `CAPÍTULO ${chNum}`, accent)
  }

  // Columna izquierda: portada con marco blanco fino + título completo + subtítulo
  const leftX = 48
  const leftW = 318
  const coverY = 246
  const coverH = 462
  if (showCover) {
    ctx.save()
    ctx.fillStyle = 'rgba(6, 9, 20, 0.55)'
    ctx.fillRect(leftX + 8, coverY + 10, leftW, coverH)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(leftX, coverY, leftW, coverH)
    ctx.restore()
    if (coverImg) ceDrawCoverImage(ctx, coverImg, leftX + 6, coverY + 6, leftW - 12, coverH - 12, 0, 0.5)
  }

  const titleCx = leftX + leftW / 2
  let ty = coverY + coverH + 20
  const hFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
    maxWidth: leftW + 12,
    maxLines: 3,
    maxFontSize: 28,
    minFontSize: 15,
    fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
    lineHeightRatio: 1.12,
  })
  if (showHeading) {
    ctx.textAlign = 'center'
    ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${hFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
    hFit.lines.forEach((line, i) => {
      ceDrawOutlinedText(ctx, line, titleCx, ty + hFit.fontSize * 0.85 + i * hFit.lineHeight, {
        fill: '#ffffff',
        stroke: 'rgba(10, 14, 30, 0.88)',
        strokeWidth: 4.5,
      })
    })
  }
  ty += Math.max(1, hFit.lines.length) * hFit.lineHeight + 8
  if (cfg.altHeading) {
    if (showHeading) {
      ctx.fillStyle = 'rgba(176, 198, 240, 0.5)'
      ctx.fillRect(titleCx - 74, ty, 148, 1.5)
    }
    ty += 10
    const aFit = ceFitWrappedText(ctx, cfg.altHeading, {
      maxWidth: leftW + 12,
      maxLines: 2,
      maxFontSize: 14.5,
      minFontSize: 11,
      fontTemplate: (sz) => `600 ${sz}px "Segoe UI", system-ui, sans-serif`,
      lineHeightRatio: 1.18,
    })
    if (showAlt) {
      ctx.textAlign = 'center'
      ctx.font = `600 ${aFit.fontSize}px "Segoe UI", system-ui, sans-serif`
      ctx.fillStyle = 'rgba(232, 238, 255, 0.88)'
      aFit.lines.forEach((line, i) => ctx.fillText(line, titleCx, ty + aFit.fontSize * 0.9 + i * aFit.lineHeight))
    }
  }

  // Columna derecha: pila de placas inclinadas de staff (omite roles vacíos sin huecos)
  if (staffActive.length) {
    const sx = 408
    const sw = 346
    const cardH = 86
    const gap = 22
    const topBase = cfg.showChapter ? 344 : 254
    ctx.save()
    if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
    staffActive.forEach((item, idx) => {
      if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
        ceDrawSkewStaffCard(ctx, item, sx, topBase + idx * (cardH + gap), sw, cardH, accent)
      }
    })
    ctx.restore()
  }

  // Base inferior: 2 píldoras arriba + 1 centrada abajo (o 1–2 centradas), sin huecos si vacío
  if (activeLinks.length && showLinks) {
    const pillH = 48
    const rowGap = 18
    const colGap = 24
    if (activeLinks.length === 1) {
      const pw = 420
      if (linkOnlyIdx == null || linkOnlyIdx === 0) {
        ceDrawSkewLinkPill(ctx, activeLinks[0], Math.round((w - pw) / 2), h - 46 - pillH, pw, pillH, {
          accent,
          brandIcons,
          scanLogoImg: logoImg,
        })
      }
    } else if (activeLinks.length === 2) {
      const pw = 340
      const startX = Math.round((w - (pw * 2 + colGap)) / 2)
      const ly = h - 46 - pillH
      activeLinks.forEach((row, idx) => {
        if (linkOnlyIdx == null || linkOnlyIdx === idx) {
          ceDrawSkewLinkPill(ctx, row, startX + idx * (pw + colGap), ly, pw, pillH, {
            accent,
            brandIcons,
            scanLogoImg: logoImg,
          })
        }
      })
    } else {
      const pw = 340
      const startX = Math.round((w - (pw * 2 + colGap)) / 2)
      const row2Y = h - 36 - pillH
      const row1Y = row2Y - rowGap - pillH
      if (linkOnlyIdx == null || linkOnlyIdx === 0) {
        ceDrawSkewLinkPill(ctx, activeLinks[0], startX, row1Y, pw, pillH, { accent, brandIcons, scanLogoImg: logoImg })
      }
      if (linkOnlyIdx == null || linkOnlyIdx === 1) {
        ceDrawSkewLinkPill(ctx, activeLinks[1], startX + pw + colGap, row1Y, pw, pillH, { accent, brandIcons, scanLogoImg: logoImg })
      }
      if (linkOnlyIdx == null || linkOnlyIdx === 2) {
        const pw3 = 356
        ceDrawSkewLinkPill(ctx, activeLinks[2], Math.round((w - pw3) / 2), row2Y, pw3, pillH, { accent, brandIcons, scanLogoImg: logoImg })
      }
    }
  }

  ctx.restore()
}

function ceDrawSplitStaffCard(ctx, item, x, y, w, h, { accent, avatarImg = null } = {}) {
  const avatarSz = Math.min(72, Math.round(h * 0.48))
  const avatarCx = x + Math.round(w * 0.42)
  const avatarCy = y + Math.round(avatarSz / 2)
  const boxY = y + avatarSz - 6
  const boxH = Math.max(46, h - (avatarSz - 6))

  // Avatar circular opcional o insignia circular de icono por rol
  ctx.save()
  ctx.beginPath()
  ctx.arc(avatarCx, avatarCy, avatarSz / 2, 0, Math.PI * 2)
  ctx.closePath()
  if (avatarImg) {
    ctx.clip()
    ceDrawCoverImage(ctx, avatarImg, avatarCx - avatarSz / 2, avatarCy - avatarSz / 2, avatarSz, avatarSz, 0, 0.35)
    ctx.restore()
    ctx.save()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(avatarCx, avatarCy, avatarSz / 2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  } else {
    ctx.fillStyle = '#1d1f26'
    ctx.fill()
    ctx.strokeStyle = accent
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.restore()
    ceDrawRoleIconGlyph(ctx, item.key, avatarCx, avatarCy, '#ffffff')
  }

  // Caja negra con filete de acento en L (izquierda + abajo)
  ctx.save()
  ctx.fillStyle = '#07080b'
  ctx.fillRect(x, boxY, w, boxH)
  ctx.fillStyle = accent
  ctx.fillRect(x, boxY, 5, boxH)
  ctx.fillRect(x, boxY + boxH - 5, w, 5)
  ctx.restore()

  // Etiqueta de rol arriba a la derecha del avatar (TySh)
  const roleLabel = item.role.toUpperCase()
  const roleFit = ceFitSingleLine(ctx, roleLabel, {
    maxWidth: Math.max(76, w - avatarSz * 0.45),
    maxFontSize: 15,
    minFontSize: 10.5,
    fontTemplate: (sz) => `800 ${sz}px "Segoe UI", system-ui, sans-serif`,
  })
  ctx.textAlign = 'left'
  ctx.font = `800 ${roleFit.fontSize}px "Segoe UI", system-ui, sans-serif`
  ceDrawOutlinedText(ctx, roleFit.text, x + Math.round(w * 0.38), boxY - 6, {
    fill: '#ffffff',
    stroke: '#0b0c10',
    strokeWidth: 4,
  })

  // Nombre del miembro en la caja negra (TySh, sin elipsis)
  const personFit = ceFitWrappedText(ctx, item.person.toUpperCase(), {
    maxWidth: w - 26,
    maxLines: 2,
    maxFontSize: 22,
    minFontSize: 13,
    fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
    lineHeightRatio: 1.08,
  })
  ctx.textAlign = 'center'
  ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${personFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
  ctx.fillStyle = '#ffffff'
  const totalH = personFit.lines.length * personFit.lineHeight
  const py = boxY + (boxH - 5 - totalH) / 2 + personFit.fontSize * 0.84
  personFit.lines.forEach((line, i) => ctx.fillText(line, x + (w + 5) / 2, py + i * personFit.lineHeight))
}

function ceRenderStartSplitStaffAvatars(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAuthor = ceDrawOn(mask, 'author')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const staffAvatars = assets.staffAvatars || {}
  const accent = cfg.accent || '#d81b2a'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = (cfg.scanName || ceActiveScanName()).toUpperCase()
  const entries = ceStaffEntries(cfg.staff)
  const previewGuide = Boolean(assets.isPreview)
  const staffActive = entries.length ? entries : (previewGuide ? [
    { key: 'tl', role: 'Traducción', person: 'Tu nombre' },
    { key: 'ty', role: 'Typesetter', person: 'Tu nombre' },
  ] : [])
  const activeLinks = ceStartActiveLinks(cfg).slice(0, 3)
  const isHorizontal = w > h
  const renderScale = assets.renderScale || CE_RENDER_SCALE
  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false

  const splitTopX = isHorizontal ? Math.round(w * 0.56) : w
  const splitBotX = isHorizontal ? Math.round(w * 0.53) : w
  const splitY = isHorizontal ? h : Math.round(h * 0.49)

  // Fondo: lado izquierdo con portada difuminada/integrada + lado derecho carbón con franjas diagonales
  if (showBg) {
    ctx.fillStyle = '#2d3037'
    ctx.fillRect(0, 0, w, h)
    ctx.save()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)'
    ctx.lineWidth = 10
    for (let d = -h; d < w + h; d += 44) {
      ctx.beginPath()
      ctx.moveTo(d, h)
      ctx.lineTo(d + h * 0.9, 0)
      ctx.stroke()
    }
    ctx.restore()
    ceApplyTexture(ctx, w, h, cfg.texture, true)
  }

  if (showArt && coverImg) {
    ctx.save()
    ctx.beginPath()
    if (isHorizontal) {
      ctx.moveTo(0, 0); ctx.lineTo(splitTopX, 0); ctx.lineTo(splitBotX, h); ctx.lineTo(0, h)
    } else {
      ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w, splitY - 14); ctx.lineTo(0, splitY + 14)
    }
    ctx.closePath()
    ctx.clip()
    if (cfg.startBgMode === 'blurred') {
      ceDrawBlurredBg(ctx, w, h, coverImg, true, '#181a20', { renderScale, drawImage: true, drawTint: false })
    } else if (cfg.startBgMode === 'integrated') {
      ceDrawCoverImage(ctx, coverImg, 0, 0, isHorizontal ? splitTopX + 20 : w, isHorizontal ? h : splitY + 20, 0, 0.28)
    }
    ctx.restore()
  }

  if (showVeil) {
    ctx.save()
    ctx.beginPath()
    if (isHorizontal) {
      ctx.moveTo(0, 0); ctx.lineTo(splitTopX, 0); ctx.lineTo(splitBotX, h); ctx.lineTo(0, h)
    } else {
      ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w, splitY - 14); ctx.lineTo(0, splitY + 14)
    }
    ctx.closePath()
    ctx.fillStyle = 'rgba(18, 20, 26, 0.56)'
    ctx.fill()
    // Divisor inclinado con acento
    ctx.strokeStyle = accent
    ctx.lineWidth = 9
    ctx.beginPath()
    if (isHorizontal) {
      ctx.moveTo(splitTopX, 0)
      ctx.lineTo(splitBotX, h)
    } else {
      ctx.moveTo(0, splitY + 14)
      ctx.lineTo(w, splitY - 14)
    }
    ctx.stroke()
    ctx.restore()
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  if (isHorizontal) {
    // Zona izquierda: título + autor + portada + logo y nombre del scan abajo
    const leftW = splitBotX - 54
    const leftCx = 28 + leftW / 2
    let ly = 26
    const hFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
      maxWidth: leftW - 12,
      maxLines: 2,
      maxFontSize: 44,
      minFontSize: 22,
      fontTemplate: (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
      lineHeightRatio: 1.04,
    })
    if (showHeading) {
      ctx.textAlign = 'center'
      ctx.font = `900 ${hFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      hFit.lines.forEach((line, i) => {
        ceDrawOutlinedText(ctx, line, leftCx, ly + hFit.fontSize * 0.85 + i * hFit.lineHeight, {
          fill: '#ffffff',
          stroke: '#111216',
          strokeWidth: 7,
        })
      })
    }
    ly += Math.max(1, hFit.lines.length) * hFit.lineHeight + 8

    if (cfg.startAuthor) {
      const aFit = ceFitSingleLine(ctx, `Por: ${cfg.startAuthor}`, {
        maxWidth: leftW - 24,
        maxFontSize: 24,
        minFontSize: 14,
        fontTemplate: (sz) => `700 ${sz}px "Segoe UI", system-ui, sans-serif`,
      })
      if (showAuthor) {
        ctx.textAlign = 'center'
        ctx.font = `700 ${aFit.fontSize}px "Segoe UI", system-ui, sans-serif`
        ceDrawOutlinedText(ctx, aFit.text, leftCx, ly + aFit.fontSize * 0.85, {
          fill: '#f5f5f5',
          stroke: '#111216',
          strokeWidth: 4.5,
        })
      }
      ly += aFit.fontSize + 14
    }

    const brandBandH = (hasLogo || hasScanName) ? 94 : 24
    const availCoverH = Math.max(220, h - ly - brandBandH - 18)
    const cw = Math.min(316, Math.round(availCoverH * 0.71))
    const ch = Math.min(availCoverH, Math.round(cw * 1.41))
    const cx = Math.round(leftCx - cw / 2)
    const cy = Math.round(ly + (availCoverH - ch) / 2)
    if (showCover) {
      ctx.save()
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
      ctx.fillRect(cx + 8, cy + 10, cw, ch)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(cx, cy, cw, ch)
      ctx.restore()
      if (coverImg) ceDrawCoverImage(ctx, coverImg, cx + 5, cy + 5, cw - 10, ch - 10, 0, 0.5)
    }

    // Marca abajo a la izquierda
    const by = h - 84
    if (hasLogo && hasScanName) {
      const logoSz = 74
      if (showLogo) ceDrawLogoOrMonogram(ctx, logoImg, 24, by, logoSz, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0 })
      if (showScan) {
        const sFit = ceFitSingleLine(ctx, scanName, {
          maxWidth: splitBotX - 120,
          maxFontSize: 40,
          minFontSize: 20,
          fontTemplate: (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
        })
        ctx.textAlign = 'left'
        ctx.font = `900 ${sFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
        ceDrawOutlinedText(ctx, sFit.text, 108, by + 54, { fill: accent, stroke: '#0c0d10', strokeWidth: 6 })
      }
    } else if (hasLogo && showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, 28, h - 98, 84, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0, maxW: leftW })
    } else if (hasScanName && showScan) {
      const sFit = ceFitSingleLine(ctx, scanName, {
        maxWidth: leftW,
        maxFontSize: 44,
        minFontSize: 22,
        fontTemplate: (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
      })
      ctx.textAlign = 'center'
      ctx.font = `900 ${sFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      ceDrawOutlinedText(ctx, sFit.text, leftCx, h - 30, { fill: accent, stroke: '#0c0d10', strokeWidth: 6 })
    }

    // Zona derecha: badge capítulo arriba-derecha + grilla 2x2 de staff + filas de enlaces
    const rx = splitTopX + 26
    const rw = w - rx - 30
    if (cfg.showChapter && showChapter) {
      const bw = Math.min(340, rw)
      const bx = w - bw
      const byCap = 24
      const bh = 68
      ctx.save()
      ceSlantBar(ctx, bx - 10, byCap + 8, bw + 10, bh, 24)
      ctx.fillStyle = '#07080b'
      ctx.fill()
      ceSlantBar(ctx, bx, byCap, bw, bh, 24)
      ctx.fillStyle = accent
      ctx.fill()
      ctx.restore()
      const capFit = ceFitSingleLine(ctx, `Capítulo:${chNum}`, {
        maxWidth: bw - 44,
        maxFontSize: 40,
        minFontSize: 22,
        fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      })
      ctx.textAlign = 'center'
      ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${capFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
      ctx.fillStyle = '#ffffff'
      ctx.fillText(capFit.text, bx + bw / 2 + 4, byCap + 48)
    }

    const linksBlockH = activeLinks.length ? (activeLinks.length * 46 + 18) : 0
    if (staffActive.length) {
      const cols = staffActive.length >= 2 ? 2 : 1
      const colGap = 24
      const rowGap = 20
      const cardW = cols === 2 ? Math.floor((rw - colGap) / 2) : Math.min(280, rw)
      const rows = Math.ceil(staffActive.length / cols)
      const topY = 118
      const availH = h - topY - linksBlockH - 22
      const cardH = Math.min(156, Math.max(112, Math.floor((availH - (rows - 1) * rowGap) / rows)))
      const gridH = rows * cardH + (rows - 1) * rowGap
      const sy0 = Math.max(topY, Math.round(topY + (availH - gridH) / 2))
      const sx0 = cols === 2 ? rx : rx + Math.round((rw - cardW) / 2)

      ctx.save()
      if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
      staffActive.forEach((item, idx) => {
        if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
          const c = idx % cols
          const r = Math.floor(idx / cols)
          ceDrawSplitStaffCard(ctx, item, sx0 + c * (cardW + colGap), sy0 + r * (cardH + rowGap), cardW, cardH, {
            accent,
            avatarImg: staffAvatars[item.key] || null,
          })
        }
      })
      ctx.restore()
    }

    if (activeLinks.length && showLinks) {
      const rowStep = 44
      const startY = h - 22 - activeLinks.length * rowStep
      activeLinks.forEach((row, idx) => {
        if (linkOnlyIdx != null && linkOnlyIdx !== idx) return
        const lyRow = startY + idx * rowStep
        const badgeSz = 34
        const bx = rx + 24
        const badgeColor = row.type === 'discord' ? '#5865f2' : (row.type === 'facebook' ? '#1877f2' : (row.type === 'kofi' ? '#d94862' : accent))
        ctx.save()
        ceRoundRect(ctx, bx, lyRow, badgeSz, badgeSz, 7)
        ctx.fillStyle = badgeColor
        ctx.fill()
        ctx.restore()
        ceDrawBrandIcon(ctx, row, bx + 5, lyRow + 5, badgeSz - 10, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#ffffff' })
        const uFit = ceFitSingleLine(ctx, row.url, {
          maxWidth: rw - 84,
          maxFontSize: 22,
          minFontSize: 13,
          fontTemplate: (sz) => `700 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
        })
        ctx.textAlign = 'left'
        ctx.font = `700 ${uFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
        ceDrawOutlinedText(ctx, uFit.text, bx + badgeSz + 14, lyRow + 25, {
          fill: row.type === 'facebook' ? '#70a8ff' : '#d6deff',
          stroke: '#0d0e12',
          strokeWidth: 4,
        })
      })
    }

    ctx.restore()
    return
  }

  // Adaptación Vertical 800×1120 (exporta 1600×2240 a 2x)
  const hFit = ceFitWrappedText(ctx, String(cfg.heading || 'Título de la obra').toUpperCase(), {
    maxWidth: w - 80,
    maxLines: 2,
    maxFontSize: 40,
    minFontSize: 20,
    fontTemplate: (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
    lineHeightRatio: 1.06,
  })
  let ty = 26
  if (showHeading) {
    ctx.textAlign = 'center'
    ctx.font = `900 ${hFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
    hFit.lines.forEach((line, i) => {
      ceDrawOutlinedText(ctx, line, w / 2, ty + hFit.fontSize * 0.85 + i * hFit.lineHeight, {
        fill: '#ffffff',
        stroke: '#111216',
        strokeWidth: 6,
      })
    })
  }
  ty += Math.max(1, hFit.lines.length) * hFit.lineHeight + 8
  if (cfg.startAuthor) {
    const aFit = ceFitSingleLine(ctx, `Por: ${cfg.startAuthor}`, {
      maxWidth: w - 100,
      maxFontSize: 20,
      minFontSize: 13,
      fontTemplate: (sz) => `700 ${sz}px "Segoe UI", system-ui, sans-serif`,
    })
    if (showAuthor) {
      ctx.textAlign = 'center'
      ctx.font = `700 ${aFit.fontSize}px "Segoe UI", system-ui, sans-serif`
      ceDrawOutlinedText(ctx, aFit.text, w / 2, ty + aFit.fontSize * 0.85, { fill: '#f5f5f5', stroke: '#111216', strokeWidth: 4 })
    }
    ty += aFit.fontSize + 10
  }

  const cw = 236
  const ch = Math.min(splitY - ty - 28, 336)
  const cx = Math.round((w - cw) / 2)
  if (showCover) {
    ctx.save()
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
    ctx.fillRect(cx + 7, ty + 8, cw, ch)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(cx, ty, cw, ch)
    ctx.restore()
    if (coverImg) ceDrawCoverImage(ctx, coverImg, cx + 5, ty + 5, cw - 10, ch - 10, 0, 0.5)
  }

  // Zona inferior carbón: marca izq + capítulo der + grilla 2x2 de staff + enlaces
  const bandY = splitY + 28
  if (hasLogo && hasScanName) {
    if (showLogo) ceDrawLogoOrMonogram(ctx, logoImg, 36, bandY, 58, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0 })
    if (showScan) {
      const sFit = ceFitSingleLine(ctx, scanName, {
        maxWidth: 360,
        maxFontSize: 28,
        minFontSize: 16,
        fontTemplate: (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
      })
      ctx.textAlign = 'left'
      ctx.font = `900 ${sFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      ceDrawOutlinedText(ctx, sFit.text, 104, bandY + 40, { fill: accent, stroke: '#0c0d10', strokeWidth: 5 })
    }
  } else if (hasLogo && showLogo) {
    ceDrawLogoOrMonogram(ctx, logoImg, 36, bandY, 64, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0, maxW: 360 })
  } else if (hasScanName && showScan) {
    const sFit = ceFitSingleLine(ctx, scanName, {
      maxWidth: 420,
      maxFontSize: 32,
      minFontSize: 18,
      fontTemplate: (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
    })
    ctx.textAlign = 'left'
    ctx.font = `900 ${sFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
    ceDrawOutlinedText(ctx, sFit.text, 36, bandY + 42, { fill: accent, stroke: '#0c0d10', strokeWidth: 5 })
  }

  if (cfg.showChapter && showChapter) {
    const bw = 270
    const bx = w - bw
    ctx.save()
    ceSlantBar(ctx, bx - 8, bandY + 6, bw + 8, 56, 20)
    ctx.fillStyle = '#07080b'
    ctx.fill()
    ceSlantBar(ctx, bx, bandY, bw, 56, 20)
    ctx.fillStyle = accent
    ctx.fill()
    ctx.restore()
    const capFit = ceFitSingleLine(ctx, `Capítulo:${chNum}`, {
      maxWidth: bw - 36,
      maxFontSize: 34,
      minFontSize: 20,
      fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
    })
    ctx.textAlign = 'center'
    ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${capFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
    ctx.fillStyle = '#ffffff'
    ctx.fillText(capFit.text, bx + bw / 2 + 4, bandY + 40)
  }

  const vLinksH = activeLinks.length ? (activeLinks.length * 42 + 16) : 0
  if (staffActive.length) {
    const cols = staffActive.length >= 2 ? 2 : 1
    const colGap = 24
    const rowGap = 18
    const innerW = w - 72
    const cardW = cols === 2 ? Math.floor((innerW - colGap) / 2) : Math.min(340, innerW)
    const rows = Math.ceil(staffActive.length / cols)
    const topY = bandY + 76
    const availH = h - topY - vLinksH - 22
    const cardH = Math.min(144, Math.max(106, Math.floor((availH - (rows - 1) * rowGap) / rows)))
    const sx0 = cols === 2 ? 36 : Math.round((w - cardW) / 2)
    ctx.save()
    if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
    staffActive.forEach((item, idx) => {
      if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
        const c = idx % cols
        const r = Math.floor(idx / cols)
        ceDrawSplitStaffCard(ctx, item, sx0 + c * (cardW + colGap), topY + r * (cardH + rowGap), cardW, cardH, {
          accent,
          avatarImg: staffAvatars[item.key] || null,
        })
      }
    })
    ctx.restore()
  }

  if (activeLinks.length && showLinks) {
    const rowStep = 40
    const startY = h - 24 - activeLinks.length * rowStep
    activeLinks.forEach((row, idx) => {
      if (linkOnlyIdx != null && linkOnlyIdx !== idx) return
      const lyRow = startY + idx * rowStep
      const badgeSz = 30
      const bx = 48
      const badgeColor = row.type === 'discord' ? '#5865f2' : (row.type === 'facebook' ? '#1877f2' : (row.type === 'kofi' ? '#d94862' : accent))
      ctx.save()
      ceRoundRect(ctx, bx, lyRow, badgeSz, badgeSz, 6)
      ctx.fillStyle = badgeColor
      ctx.fill()
      ctx.restore()
      ceDrawBrandIcon(ctx, row, bx + 4, lyRow + 4, badgeSz - 8, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#ffffff' })
      const uFit = ceFitSingleLine(ctx, row.url, {
        maxWidth: w - 120,
        maxFontSize: 20,
        minFontSize: 13,
        fontTemplate: (sz) => `700 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`,
      })
      ctx.textAlign = 'left'
      ctx.font = `700 ${uFit.fontSize}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
      ceDrawOutlinedText(ctx, uFit.text, bx + badgeSz + 12, lyRow + 22, {
        fill: row.type === 'facebook' ? '#70a8ff' : '#d6deff',
        stroke: '#0d0e12',
        strokeWidth: 3.5,
      })
    })
  }

  ctx.restore()
}

function ceRenderStartFullbleedOverlay(ctx, w, h, cfg, assets) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showHeading = ceDrawOn(mask, 'heading')
  const showAlt = ceDrawOn(mask, 'alt-heading')
  const showChapter = ceDrawOn(mask, 'chapter')
  const staffOnlyIdx = mask.startsWith('staff:') ? Number(mask.slice(6)) : null
  const showStaff = mask === 'all' || staffOnlyIdx != null
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const coverImg = cfg.showCover ? assets.coverImg : null
  const logoImg = cfg.showStartLogo ? assets.logoImg : null
  const brandIcons = assets.brandIcons || null
  const accent = cfg.accent || '#e67324'
  const chNum = assets.chapterNumber ?? cfg.chapterPreview ?? '1'
  const scanName = (cfg.scanName || ceActiveScanName()).toUpperCase()
  const entries = ceStaffEntries(cfg.staff)
  const previewGuide = Boolean(assets.isPreview)
  const staffActive = entries.length ? entries : (previewGuide ? [
    { key: 'tl', role: 'Traductor', person: 'Tu nombre' },
    { key: 'ty', role: 'Typesetter', person: 'Tu nombre' },
  ] : [])
  const activeLinks = ceStartActiveLinks(cfg).slice(0, 3)
  const isHorizontal = w > h
  const hasLogo = cfg.showScanLogo !== false
  const hasScanName = cfg.showScanName !== false

  // Base oscura + arte/portada a sangre completa (0,0 -> w,h)
  if (showBg) {
    ctx.fillStyle = '#111216'
    ctx.fillRect(0, 0, w, h)
  }
  if ((showArt || showCover) && coverImg) {
    ceDrawCoverImage(ctx, coverImg, 0, 0, w, h, 0, 0.25)
  }
  if (showVeil) {
    // Degradado inferior nítido para máxima legibilidad sin tapar el arte principal
    const scrimTop = Math.round(h * (isHorizontal ? 0.62 : 0.72))
    const grad = ctx.createLinearGradient(0, scrimTop, 0, h)
    grad.addColorStop(0, 'rgba(6, 7, 10, 0)')
    grad.addColorStop(0.45, 'rgba(6, 7, 10, 0.78)')
    grad.addColorStop(1, 'rgba(6, 7, 10, 0.96)')
    ctx.fillStyle = grad
    ctx.fillRect(0, scrimTop, w, h - scrimTop)
  }

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  // Marca en esquina superior izquierda (cápsula oscura translúcida)
  if (hasLogo || hasScanName) {
    const padX = isHorizontal ? 34 : 22
    const padY = isHorizontal ? 26 : 20
    const pillH = 62
    if (hasLogo && hasScanName) {
      const sFit = ceFitSingleLine(ctx, scanName, {
        maxWidth: 260,
        maxFontSize: 22,
        minFontSize: 14,
        fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      })
      ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${sFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
      const textW = Math.min(260, ctx.measureText(sFit.text).width)
      const pillW = Math.round(textW + 84)
      if (showVeil) {
        ctx.save()
        ceRoundRect(ctx, padX, padY, pillW, pillH, 14)
        ctx.fillStyle = 'rgba(14, 15, 19, 0.8)'
        ctx.fill()
        ctx.restore()
      }
      if (showScan) {
        ctx.textAlign = 'left'
        ctx.fillStyle = accent
        ctx.fillText(sFit.text, padX + 16, padY + 39)
      }
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, padX + pillW - 56, padY + 6, 50, scanName, accent, '#ffffff', true, { frameless: true })
      }
    } else if (hasLogo && showLogo) {
      ceDrawLogoOrMonogram(ctx, logoImg, padX, padY, 72, scanName, accent, '#ffffff', true, { frameless: true, alignX: 0, maxW: 240 })
    } else if (hasScanName && showScan) {
      const sFit = ceFitSingleLine(ctx, scanName, {
        maxWidth: 300,
        maxFontSize: 24,
        minFontSize: 15,
        fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      })
      ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${sFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
      const pillW = Math.round(Math.min(300, ctx.measureText(sFit.text).width) + 34)
      if (showVeil) {
        ctx.save()
        ceRoundRect(ctx, padX, padY, pillW, 48, 12)
        ctx.fillStyle = 'rgba(14, 15, 19, 0.8)'
        ctx.fill()
        ctx.restore()
      }
      ctx.textAlign = 'left'
      ctx.fillStyle = accent
      ctx.fillText(sFit.text, padX + 16, padY + 32)
    }
  }

  // Etiqueta discreta lateral izquierda para título principal (opcional)
  if (cfg.heading && showHeading) {
    const hBoxW = isHorizontal ? 310 : 214
    const hFit = ceFitWrappedText(ctx, String(cfg.heading).toUpperCase(), {
      maxWidth: hBoxW - 28,
      maxLines: 2,
      maxFontSize: isHorizontal ? 24 : 20,
      minFontSize: 13,
      fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      lineHeightRatio: 1.12,
    })
    const boxH = hFit.lines.length * hFit.lineHeight + 24
    const boxY = Math.round(h * (isHorizontal ? 0.44 : 0.48))
    ctx.save()
    ceRoundRect(ctx, 0, boxY, hBoxW, boxH, 12)
    ctx.fillStyle = 'rgba(14, 15, 19, 0.72)'
    ctx.fill()
    ctx.restore()
    ctx.textAlign = 'left'
    ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${hFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
    ctx.fillStyle = '#ffffff'
    hFit.lines.forEach((line, i) => ctx.fillText(line, 18, boxY + 12 + hFit.fontSize * 0.84 + i * hFit.lineHeight))
  }

  // Franja inferior: staff en 2 columnas abajo-izquierda + capítulo y subtítulo abajo-derecha
  const marginX = isHorizontal ? 44 : 28
  const linksBandH = activeLinks.length ? 36 : 0
  const footerBaseY = h - 24 - linksBandH
  const rightColW = isHorizontal ? 380 : 270
  const staffAreaW = w - marginX * 2 - rightColW - 24

  if (staffActive.length) {
    const cols = staffActive.length >= 2 ? 2 : 1
    const colW = Math.floor((staffAreaW - (cols === 2 ? 18 : 0)) / cols)
    const rowsPerCol = Math.ceil(staffActive.length / cols)
    const lineH = isHorizontal ? 32 : 28
    const startY = footerBaseY - rowsPerCol * lineH + 18

    ctx.save()
    if (!entries.length && previewGuide) ctx.globalAlpha *= 0.5
    staffActive.forEach((item, idx) => {
      if (showStaff && (staffOnlyIdx == null || staffOnlyIdx === idx)) {
        const col = Math.floor(idx / rowsPerCol)
        const row = idx % rowsPerCol
        const sx = marginX + col * (colW + 18)
        const sy = startY + row * lineH
        const lineText = `${item.role.toUpperCase()}: ${item.person.toUpperCase()}`
        const sFit = ceFitSingleLine(ctx, lineText, {
          maxWidth: colW,
          maxFontSize: isHorizontal ? 21 : 19,
          minFontSize: 12,
          fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
        })
        ctx.textAlign = 'left'
        ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${sFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
        const prefix = `${item.role.toUpperCase()}: `
        const prefixW = ctx.measureText(prefix).width
        ctx.fillStyle = '#ffffff'
        ctx.fillText(prefix, sx, sy)
        ctx.fillStyle = accent
        ctx.fillText(item.person.toUpperCase(), sx + prefixW, sy)
      }
    })
    ctx.restore()
  }

  // Abajo-derecha: CAPÍTULO X + subtítulo (altHeading)
  const rightCx = w - marginX - rightColW / 2
  const hasSub = Boolean(cfg.altHeading)
  const capY = hasSub ? footerBaseY - 46 : footerBaseY - 14
  if (cfg.showChapter && showChapter) {
    const capFit = ceFitSingleLine(ctx, `CAPÍTULO ${chNum}`, {
      maxWidth: rightColW,
      maxFontSize: isHorizontal ? 46 : 42,
      minFontSize: 22,
      fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
    })
    ctx.textAlign = 'center'
    ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${capFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
    ctx.fillStyle = accent
    ctx.fillText(capFit.text, rightCx, capY)
  }
  if (hasSub && showAlt) {
    const subFit = ceFitWrappedText(ctx, String(cfg.altHeading).toUpperCase(), {
      maxWidth: rightColW,
      maxLines: 2,
      maxFontSize: isHorizontal ? 21 : 18,
      minFontSize: 12,
      fontTemplate: (sz) => `${CE_GEO_TITLE_STYLE.weight} ${sz}px ${CE_GEO_TITLE_STYLE.family}`,
      lineHeightRatio: 1.12,
    })
    ctx.textAlign = 'center'
    ctx.font = `${CE_GEO_TITLE_STYLE.weight} ${subFit.fontSize}px ${CE_GEO_TITLE_STYLE.family}`
    ctx.fillStyle = '#ffffff'
    subFit.lines.forEach((line, i) => ctx.fillText(line, rightCx, capY + 26 + i * subFit.lineHeight))
  }

  // Franja discreta de enlaces en la base solo si hay enlaces activos
  if (activeLinks.length && showLinks) {
    const count = activeLinks.length
    const gap = 14
    const availW = w - marginX * 2
    const itemW = Math.floor((availW - gap * (count - 1)) / count)
    const ly = h - 32
    activeLinks.forEach((row, idx) => {
      if (linkOnlyIdx != null && linkOnlyIdx !== idx) return
      const lx = marginX + idx * (itemW + gap)
      ceDrawBrandIcon(ctx, row, lx, ly - 15, 18, { brandIcons, scanLogoImg: logoImg, fallbackColor: '#ffffff' })
      const uFit = ceFitSingleLine(ctx, row.url, {
        maxWidth: Math.max(70, itemW - 26),
        maxFontSize: 14,
        minFontSize: 11,
        fontTemplate: (sz) => `700 ${sz}px "Segoe UI", system-ui, sans-serif`,
      })
      ctx.textAlign = 'left'
      ctx.font = `700 ${uFit.fontSize}px "Segoe UI", system-ui, sans-serif`
      ctx.fillStyle = 'rgba(243, 244, 248, 0.92)'
      ctx.fillText(uFit.text, lx + 24, ly)
    })
  }

  ctx.restore()
}

function ceCreateStartTextColorProxy(ctx, textColor) {
  if (!textColor || typeof Proxy !== 'function') return ctx
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'fillText') {
        return (...args) => {
          const prev = target.fillStyle
          target.fillStyle = textColor
          try {
            return target.fillText(...args)
          } finally {
            target.fillStyle = prev
          }
        }
      }
      const val = target[prop]
      return typeof val === 'function' ? val.bind(target) : val
    },
    set(target, prop, value) {
      target[prop] = value
      return true
    },
  })
}

function ceDispatchStartPreset(ctx, w, h, cfg, assets) {
  if (cfg.startPreset === 'cover-ribbon') return ceRenderStartCorteManga(ctx, w, h, cfg, assets)
  if (cfg.startPreset === 'minimal-dark') return ceRenderStartAtmosferico(ctx, w, h, cfg, assets)
  if (cfg.startPreset === 'poster-links') return ceRenderStartPosterLinks(ctx, w, h, cfg, assets)
  if (cfg.startPreset === 'geo-panels') return ceRenderStartGeoPanels(ctx, w, h, cfg, assets)
  if (cfg.startPreset === 'poster-skew-cards') return ceRenderStartPosterSkewCards(ctx, w, h, cfg, assets)
  if (cfg.startPreset === 'split-staff-avatars') return ceRenderStartSplitStaffAvatars(ctx, w, h, cfg, assets)
  if (cfg.startPreset === 'fullbleed-overlay') return ceRenderStartFullbleedOverlay(ctx, w, h, cfg, assets)
  return ceRenderStartEditorial(ctx, w, h, cfg, assets)
}

function ceRenderStart(ctx, w, h, cfg, assets = {}) {
  const mask = assets.layerMask || 'all'
  const customBg = cfg.startBgColor || ''
  const customArt = assets.startBgArtImg || null
  if (!customBg && !customArt) {
    return ceDispatchStartPreset(ctx, w, h, cfg, assets)
  }

  const presetDef = CE_START_PRESET_DEFAULTS[cfg.startPreset] || CE_START_PRESET_DEFAULTS['editorial-clean']
  const baseBg = customBg || presetDef.bg
  const isDarkBg = ceIsDark(baseBg)
  const renderScale = assets.renderScale || CE_RENDER_SCALE
  const skip = new Set()

  if (customBg) {
    if (mask === 'all' || mask === 'bg-base') {
      ctx.save()
      ctx.fillStyle = baseBg
      ctx.fillRect(0, 0, w, h)
      ceApplyTexture(ctx, w, h, cfg.texture, isDarkBg)
      ctx.restore()
    }
    skip.add('bg-base')
  }

  if (customArt) {
    if (mask === 'all' || mask === 'art') {
      if (cfg.startBgMode === 'blurred') {
        ceDrawBlurredBg(ctx, w, h, customArt, isDarkBg, baseBg, { renderScale, drawImage: true, drawTint: false })
      } else {
        ceDrawCoverImage(ctx, customArt, 0, 0, w, h, 0, 0.25)
      }
    }
    if (mask === 'all' || mask === 'veil') {
      const veilAlpha = Math.max(0, Math.min(0.85, (cfg.startBgArtVeil ?? 50) / 100))
      if (veilAlpha > 0) {
        ctx.save()
        ctx.fillStyle = ceHexToRgba(baseBg, veilAlpha)
        ctx.fillRect(0, 0, w, h)
        ctx.restore()
      }
    }
    skip.add('art')
  }

  const prevSkip = ceActiveSkipTokens
  ceActiveSkipTokens = skip
  try {
    return ceDispatchStartPreset(ctx, w, h, cfg, assets)
  } finally {
    ceActiveSkipTokens = prevSkip
  }
}

/* ---------- Créditos finales: sin espacios sobrantes + tarjetas bicolor ---------- */

function ceDrawEndSideArt(mainCtx, w, h, artImg, cfg, renderScale = CE_RENDER_SCALE) {
  if (!artImg || typeof document === 'undefined') return
  const off = document.createElement('canvas')
  off.width = Math.max(1, Math.round(w * renderScale))
  off.height = Math.max(1, Math.round(h * renderScale))
  const octx = off.getContext('2d')
  if (!octx) return

  const bleedW = Math.round(w * 0.48)
  const isRight = cfg.artSide !== 'left'
  const zoneX = isRight ? w - bleedW : 0
  const iw = artImg.width || bleedW
  const ih = artImg.height || h
  const baseScale = Math.max(bleedW / iw, (h * 0.98) / ih) * (cfg.artScale / 100)
  const dw = iw * baseScale
  const dh = ih * baseScale
  const dx = zoneX + (bleedW - dw) / 2
  const dy = h - dh

  octx.save()
  octx.scale(renderScale, renderScale)
  octx.imageSmoothingEnabled = true
  octx.imageSmoothingQuality = 'high'
  octx.beginPath()
  octx.rect(zoneX, 0, bleedW, h)
  octx.clip()
  octx.drawImage(artImg, dx, dy, dw, dh)

  // Degradado suave en la costura interior para integrar la ilustración con el fondo
  octx.globalCompositeOperation = 'destination-out'
  const fadeW = Math.round(bleedW * 0.36)
  const grad = isRight
    ? octx.createLinearGradient(zoneX, 0, zoneX + fadeW, 0)
    : octx.createLinearGradient(zoneX + bleedW, 0, zoneX + bleedW - fadeW, 0)
  grad.addColorStop(0, 'rgba(0, 0, 0, 1)')
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.38)')
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
  octx.fillStyle = grad
  octx.fillRect(zoneX, 0, bleedW, h)
  octx.restore()

  mainCtx.save()
  mainCtx.globalAlpha = cfg.artOpacity / 100
  mainCtx.drawImage(off, 0, 0, w, h)
  mainCtx.restore()
}

function ceDrawEndLinkCardBicolor(ctx, row, x, y, w, h, { accentHex, isDark, showTab = false, brandIcons = null, scanLogoImg = null }) {
  const outerFill = isDark ? 'rgba(242, 239, 235, 0.94)' : '#f4f2ef'
  const innerBg = row.type === 'discord' ? '#253147' : '#262426'
  const meta = CE_LINK_TYPES.find((t) => t.value === row.type) || CE_LINK_TYPES[0]
  const topLabel = (row.label || meta.defaultLabel).toUpperCase()
  const mainVal = row.url || meta.placeholder

  ctx.save()
  ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(24, 20, 18, 0.14)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetY = 5
  ctx.fillStyle = outerFill
  ceRoundRect(ctx, x, y, w, h, 14)
  ctx.fill()
  ctx.restore()

  ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(28, 24, 22, 0.12)'
  ctx.lineWidth = 1
  ceRoundRect(ctx, x, y, w, h, 14)
  ctx.stroke()

  // Compartimento de logo real (se ensancha si el PNG es panorámico, ej. Patreon)
  const pad = 8
  const brandImg = (brandIcons && brandIcons[row.type]) || (row.type === 'web' ? scanLogoImg : null)
  const imgRatio = brandImg && brandImg.width && brandImg.height ? brandImg.width / brandImg.height : 1
  const baseBoxW = h - pad * 2 + 10
  const iconBoxW = brandImg && imgRatio > 1.8
    ? Math.min(Math.round(w * 0.29), Math.round((h - pad * 2) * 2.4))
    : baseBoxW
  if (brandImg) {
    const innerPad = imgRatio > 1.8 ? 8 : 10
    ceDrawContainImage(ctx, brandImg, x + pad + innerPad, y + pad + innerPad, Math.max(12, iconBoxW - innerPad * 2), Math.max(12, h - pad * 2 - innerPad * 2), 0.5, 0.5)
  } else {
    const iconColor = row.type === 'discord' ? '#5865f2' : (row.type === 'kofi' ? '#d94862' : '#1b1a1b')
    ceDrawLinkGlyph(ctx, row.type, x + pad + iconBoxW / 2, y + h / 2, iconColor)
  }

  // Barra interior oscura de alto contraste (ref. 5)
  const barX = x + pad + iconBoxW + 6
  const barY = y + pad
  const barW = w - (barX - x) - pad
  const barH = h - pad * 2
  ctx.fillStyle = innerBg
  ceRoundRect(ctx, barX, barY, barW, barH, 9)
  ctx.fill()

  const maxTextW = barW - 34
  ctx.textAlign = 'left'
  ctx.fillStyle = row.type === 'discord' ? 'rgba(186, 200, 255, 0.92)' : 'rgba(218, 214, 210, 0.78)'
  ctx.font = '700 12.5px "Segoe UI", system-ui, sans-serif'
  ctx.fillText(ceClipText(ctx, topLabel, maxTextW), barX + 18, barY + barH * 0.37)

  ctx.fillStyle = '#ffffff'
  ctx.font = '700 22px "Segoe UI Variable Display", "Segoe UI", sans-serif'
  ctx.fillText(ceClipText(ctx, mainVal, maxTextW), barX + 18, barY + barH * 0.78)

  if (showTab && meta.tab) {
    const tabW = 118
    const tabH = 22
    const tx = x + w - tabW - 14
    const ty = y - 10
    ctx.save()
    ctx.fillStyle = accentHex
    ceChamferRect(ctx, tx, ty, tabW, tabH, 6, 'all')
    ctx.fill()
    ctx.textAlign = 'center'
    ctx.fillStyle = '#ffffff'
    ctx.font = '800 10.5px "Segoe UI", system-ui, sans-serif'
    ctx.fillText(meta.tab, tx + tabW / 2, ty + 14.5)
    ctx.restore()
  }
}

function ceColophonIconColWidth(activeLinks, cardH, brandIcons, scanLogoImg) {
  const iconSz = Math.min(30, cardH - 18)
  let maxW = Math.max(32, iconSz)
  for (const row of activeLinks || []) {
    const brandImg = (brandIcons && brandIcons[row.type]) || (row.type === 'web' ? scanLogoImg : null)
    if (brandImg && brandImg.width && brandImg.height && (brandImg.width / brandImg.height) > 1.8) {
      maxW = Math.max(maxW, Math.min(78, Math.round(iconSz * 2.2)))
    }
  }
  return maxW
}

function ceDrawEndLinkRowEditorial(ctx, row, x, y, w, h, { textHex, accentHex, isDark, brandIcons = null, scanLogoImg = null, isFirst = false, iconColW = 36 }) {
  const meta = CE_LINK_TYPES.find((t) => t.value === row.type) || CE_LINK_TYPES[0]
  const topLabel = (row.label || meta.defaultLabel).toUpperCase()
  const mainVal = row.url || meta.placeholder
  const ruleColor = ceHexToRgba(textHex, isDark ? 0.24 : 0.2)
  const topY = Math.round(y) + 0.5
  const botY = Math.round(y + h) + 0.5

  if (isFirst) {
    ctx.strokeStyle = ruleColor
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, topY)
    ctx.lineTo(x + w, topY)
    ctx.stroke()
  }

  ctx.strokeStyle = ruleColor
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x, botY)
  ctx.lineTo(x + w, botY)
  ctx.stroke()

  const iconSz = Math.min(30, h - 18)
  const brandImg = (brandIcons && brandIcons[row.type]) || (row.type === 'web' ? scanLogoImg : null)
  const imgRatio = brandImg && brandImg.width && brandImg.height ? brandImg.width / brandImg.height : 1
  const iconBoxW = brandImg && imgRatio > 1.8 ? Math.min(iconColW, Math.round(iconSz * 2.2)) : Math.min(iconColW, iconSz)
  const iconY = Math.round(y + (h - iconSz) / 2)

  if (brandImg) {
    ceDrawContainImage(ctx, brandImg, x + 2, iconY, iconBoxW, iconSz, 0, 0.5)
  } else {
    ceDrawLinkGlyph(ctx, row.type, x + Math.round(iconBoxW / 2) + 2, y + h / 2, accentHex)
  }

  const textX = x + iconColW + 16
  const maxTextW = Math.max(100, w - (textX - x) - 8)
  ctx.textAlign = 'left'

  const lblFit = ceFitSingleLine(ctx, topLabel, {
    maxWidth: maxTextW,
    maxFontSize: 11.5,
    minFontSize: 10,
    fontTemplate: (sz) => `700 ${sz}px "Segoe UI", system-ui, sans-serif`,
  })
  const labelColor = isDark && ceIsDark(accentHex) ? ceMixHex(accentHex, textHex, 0.45) : accentHex
  ctx.fillStyle = labelColor
  ctx.font = `700 ${lblFit.fontSize}px "Segoe UI", system-ui, sans-serif`
  ctx.fillText(lblFit.text, textX, Math.round(y + h * 0.37))

  const valFit = ceFitSingleLine(ctx, mainVal, {
    maxWidth: maxTextW,
    maxFontSize: 19,
    minFontSize: 13,
    fontTemplate: (sz) => `700 ${sz}px Georgia, "Times New Roman", serif`,
  })
  ctx.fillStyle = textHex
  ctx.font = `700 ${valFit.fontSize}px Georgia, "Times New Roman", serif`
  ctx.fillText(valFit.text, textX, Math.round(y + h * 0.77))
}

function ceDrawEndCenterArt(ctx, w, h, artImg, cfg, bgHex, isDark, { drawImage = true, drawVeil = true } = {}) {
  if (!artImg) return
  if (drawImage) {
    const iw = artImg.width || w
    const ih = artImg.height || h
    const scale = Math.max(w / iw, h / ih) * (cfg.artScale / 100)
    const dw = iw * scale
    const dh = ih * scale
    const dx = (w - dw) / 2
    const dy = (h - dh) / 2
    ctx.save()
    ctx.globalAlpha = cfg.artOpacity / 100
    ctx.drawImage(artImg, dx, dy, dw, dh)
    ctx.restore()
  }

  if (drawVeil) {
    const veilAlpha = Math.max(0, Math.min(0.85, (cfg.artVeil ?? 45) / 100))
    if (veilAlpha > 0) {
      const tint = isDark ? '#0e0f13' : bgHex
      ctx.save()
      ctx.fillStyle = ceHexToRgba(tint, veilAlpha)
      ctx.fillRect(0, 0, w, h)
      if (typeof ctx.createRadialGradient === 'function') {
        const rg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.12, w / 2, h / 2, Math.max(w, h) * 0.65)
        rg.addColorStop(0, ceHexToRgba(tint, Math.min(0.32, veilAlpha * 0.45)))
        rg.addColorStop(1, ceHexToRgba(tint, 0))
        ctx.fillStyle = rg
        ctx.fillRect(0, 0, w, h)
      }
      ctx.restore()
    }
  }
}

function ceRenderEnd(ctx, w, h, cfg, assets = {}) {
  const mask = assets.layerMask || 'all'
  const showBg = ceDrawOn(mask, 'bg-base')
  const showArt = ceDrawOn(mask, 'art')
  const showVeil = ceDrawOn(mask, 'veil')
  const showCover = ceDrawOn(mask, 'cover')
  const showLogo = ceDrawOn(mask, 'logo')
  const showScan = ceDrawOn(mask, 'scan-name')
  const showTagline = ceDrawOn(mask, 'tagline')
  const showFooter = ceDrawOn(mask, 'footer')
  const linkOnlyIdx = mask.startsWith('link:') ? Number(mask.slice(5)) : null
  const showLinks = mask === 'all' || linkOnlyIdx != null

  const bgHex = cfg.endBg || '#afa59e'
  const textHex = cfg.endText || '#1c1816'
  const accentHex = cfg.accent || '#992b32'
  const isDark = ceIsDark(bgHex)
  const bgEnd = isDark ? ceMixHex(bgHex, '#000000', 0.16) : ceMixHex(bgHex, '#8c8077', 0.18)
  const renderScale = assets.renderScale || CE_RENDER_SCALE

  const artImg = assets.artImg || null
  const logoImg = assets.logoImg || null
  const coverImg = cfg.showCover ? assets.coverImg : null
  const brandIcons = assets.brandIcons || null
  const isColophon = cfg.endPreset === 'editorial-colophon'
  const m = ceComputeEndLayoutMetrics(cfg, { hasArt: Boolean(artImg), hasCover: Boolean(coverImg) })

  const drawColophonFrame = () => {
    const inset = 22
    const fx = inset + 0.5
    const fy = inset + 0.5
    const fw = w - inset * 2 - 1
    const fh = h - inset * 2 - 1
    const tick = 16
    ctx.save()
    ctx.strokeStyle = ceHexToRgba(textHex, isDark ? 0.24 : 0.22)
    ctx.lineWidth = 1
    ctx.strokeRect(fx, fy, fw, fh)
    ctx.strokeStyle = ceHexToRgba(accentHex, isDark ? 0.55 : 0.48)
    ctx.lineWidth = 1.5
    ctx.lineCap = 'square'
    ctx.beginPath()
    ctx.moveTo(fx, fy + tick); ctx.lineTo(fx, fy); ctx.lineTo(fx + tick, fy)
    ctx.moveTo(fx + fw - tick, fy); ctx.lineTo(fx + fw, fy); ctx.lineTo(fx + fw, fy + tick)
    ctx.moveTo(fx, fy + fh - tick); ctx.lineTo(fx, fy + fh); ctx.lineTo(fx + tick, fy + fh)
    ctx.moveTo(fx + fw - tick, fy + fh); ctx.lineTo(fx + fw, fy + fh); ctx.lineTo(fx + fw, fy + fh - tick)
    ctx.stroke()
    ctx.restore()
  }

  if (showBg) {
    if (isColophon) {
      ctx.fillStyle = bgHex
      ctx.fillRect(0, 0, w, h)
      ceApplyTexture(ctx, w, h, cfg.texture, isDark)
      if (!artImg) drawColophonFrame()
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, bgHex)
      g.addColorStop(1, bgEnd)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
      ceApplyTexture(ctx, w, h, cfg.texture, isDark)
    }
  }

  if (m.useCenterArt && artImg) {
    ceDrawEndCenterArt(ctx, w, h, artImg, cfg, bgHex, isDark, {
      drawImage: showArt,
      drawVeil: showVeil,
    })
  } else if (m.useSideArt && artImg && showArt) {
    ceDrawEndSideArt(ctx, w, h, artImg, cfg, renderScale)
  } else if (m.artBannerH && artImg) {
    if (showArt) ceDrawCoverImage(ctx, artImg, 0, 0, w, m.artBannerH, 0, 0.22)
    if (showVeil) {
      const fade = ctx.createLinearGradient(0, m.artBannerH - 64, 0, m.artBannerH)
      fade.addColorStop(0, ceHexToRgba(bgHex, 0))
      fade.addColorStop(1, bgHex)
      ctx.fillStyle = fade
      ctx.fillRect(0, m.artBannerH - 64, w, 64)
    }
  }

  if (isColophon && artImg && (mask === 'all' || (m.useCenterArt ? showVeil : showBg))) {
    drawColophonFrame()
  }

  const artOnRight = cfg.artSide !== 'left'
  const padX = m.isWide ? 66 : 56
  const colW = m.useSideArt ? Math.round(w * 0.51) : (m.useCenterArt ? Math.min(720, w - padX * 2) : (w - padX * 2))
  const alignCenter = m.alignCenter
  const colX = m.useSideArt ? (artOnRight ? padX : w - padX - colW) : Math.round((w - colW) / 2)
  const anchorX = alignCenter ? colX + colW / 2 : colX

  ctx.save()
  ctx.translate(cfg.offsetX, cfg.offsetY)

  const topOrigin = m.artBannerH ? m.artBannerH + 14 : Math.max(36, Math.round((h - m.contentH) / 2))
  let y = topOrigin

  const logoSz = m.logoSz
  const logoMaxW = m.logoMaxW || logoSz
  const hasLogo = m.hasLogo !== false
  const hasScanName = m.hasScanName !== false
  const scanDisplayFont = isColophon
    ? (sz) => `700 ${sz}px Georgia, "Times New Roman", serif`
    : (sz) => `800 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`
  const scanSoloFont = isColophon
    ? (sz) => `700 ${sz}px Georgia, "Times New Roman", serif`
    : (sz) => `900 ${sz}px "Segoe UI Variable Display", "Segoe UI", sans-serif`

  if (hasLogo && hasScanName) {
    if (alignCenter) {
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, anchorX - logoSz / 2, y, logoSz, cfg.scanName || 'Mi Scan', accentHex, textHex, isDark, { frameless: true })
      }
      y += logoSz + 14
      if (showScan) {
        ctx.textAlign = 'center'
        ctx.fillStyle = textHex
        const sFit = ceFitSingleLine(ctx, cfg.scanName || 'Mi Scan', {
          maxWidth: colW,
          maxFontSize: 36,
          minFontSize: 18,
          fontTemplate: scanDisplayFont,
        })
        ctx.font = scanDisplayFont(sFit.fontSize)
        ctx.fillText(sFit.text, anchorX, y + 28)
        ctx.fillStyle = accentHex
        ctx.fillRect(anchorX - 24, y + 40, 48, isColophon ? 2 : 3)
      }
      y += 62
    } else {
      if (showLogo) {
        ceDrawLogoOrMonogram(ctx, logoImg, colX, y, logoSz, cfg.scanName || 'Mi Scan', accentHex, textHex, isDark, { frameless: true, alignX: 0 })
      }
      if (showScan) {
        const bx = colX + logoSz + 22
        const bw = colW - logoSz - 22
        ctx.textAlign = 'left'
        ctx.fillStyle = textHex
        const sFit = ceFitSingleLine(ctx, cfg.scanName || 'Mi Scan', {
          maxWidth: bw,
          maxFontSize: m.isWide ? 40 : 34,
          minFontSize: 18,
          fontTemplate: scanDisplayFont,
        })
        ctx.font = scanDisplayFont(sFit.fontSize)
        ctx.fillText(sFit.text, bx, y + logoSz * 0.56)
        ctx.fillStyle = accentHex
        ctx.fillRect(bx, y + logoSz * 0.72, 46, isColophon ? 2 : 3.5)
      }
      y += logoSz + 24
    }
  } else if (hasLogo) {
    if (showLogo) {
      const lx = alignCenter ? (anchorX - logoMaxW / 2) : colX
      ceDrawLogoOrMonogram(ctx, logoImg, lx, y, logoSz, cfg.scanName || 'Mi Scan', accentHex, textHex, isDark, {
        frameless: true,
        alignX: alignCenter ? 0.5 : 0,
        maxW: logoMaxW,
      })
    }
    y += logoSz + 22
  } else if (hasScanName) {
    if (showScan) {
      const sFit = ceFitSingleLine(ctx, cfg.scanName || 'Mi Scan', {
        maxWidth: colW,
        maxFontSize: m.isWide ? 50 : 44,
        minFontSize: 20,
        fontTemplate: scanSoloFont,
      })
      ctx.font = scanSoloFont(sFit.fontSize)
      ctx.textAlign = alignCenter ? 'center' : 'left'
      ctx.fillStyle = textHex
      ctx.fillText(sFit.text, anchorX, y + sFit.fontSize * 0.85)
      ctx.fillStyle = accentHex
      if (alignCenter) ctx.fillRect(anchorX - 36, y + sFit.fontSize + 6, 72, isColophon ? 2 : 4)
      else ctx.fillRect(colX, y + sFit.fontSize + 6, 68, isColophon ? 2 : 4)
    }
    y += (m.isWide ? 72 : 64) + 18
  }

  if (cfg.tagline) {
    const tagFont = isColophon
      ? (sz) => `italic 400 ${sz}px Georgia, "Times New Roman", serif`
      : (sz) => `600 ${sz}px "Segoe UI", system-ui, sans-serif`
    const tFit = ceFitWrappedText(ctx, cfg.tagline, {
      maxWidth: colW,
      maxLines: 2,
      maxFontSize: m.isWide ? 22 : 19,
      minFontSize: 13,
      fontTemplate: tagFont,
      lineHeightRatio: 1.25,
    })
    if (showTagline) {
      ctx.textAlign = alignCenter ? 'center' : 'left'
      ctx.fillStyle = ceHexToRgba(textHex, 0.88)
      ctx.font = tagFont(tFit.fontSize)
      tFit.lines.forEach((line, i) => ctx.fillText(line, anchorX, y + 20 + i * tFit.lineHeight))
    }
    y += tFit.lines.length * tFit.lineHeight + 20
  }

  if (coverImg) {
    const miniW = 58
    const miniH = 82
    const boxH = miniH + 16
    if (showVeil) {
      ctx.fillStyle = ceHexToRgba(textHex, isDark ? 0.1 : 0.08)
      ceRoundRect(ctx, colX, y, colW, boxH, 12)
      ctx.fill()
    }
    if (showCover) {
      ceDrawCoverImage(ctx, coverImg, colX + 10, y + 8, miniW, miniH, 5, 0.5)
    }
    if (showCover) {
      ctx.textAlign = 'left'
      ctx.fillStyle = ceHexToRgba(textHex, 0.62)
      ctx.font = '700 11px "Segoe UI", system-ui, sans-serif'
      ctx.fillText('OBRA ACTUAL', colX + miniW + 22, y + 36)
      ctx.fillStyle = textHex
      const workName = cfg.heading || (typeof state !== 'undefined' && state.selectedWork?.title) || 'Obra'
      const wFit = ceFitWrappedText(ctx, workName, {
        maxWidth: colW - miniW - 34,
        maxLines: 2,
        maxFontSize: 20,
        minFontSize: 13,
        fontTemplate: (sz) => `700 ${sz}px Georgia, serif`,
        lineHeightRatio: 1.15,
      })
      ctx.font = `700 ${wFit.fontSize}px Georgia, serif`
      wFit.lines.forEach((line, i) => ctx.fillText(line, colX + miniW + 22, y + (wFit.lines.length > 1 ? 56 : 64) + i * wFit.lineHeight))
    }
    y += boxH + 18
  }

  let webTabUsed = false
  const colophonIconColW = isColophon ? ceColophonIconColWidth(m.activeLinks, m.cardH, brandIcons, logoImg) : 0
  m.activeLinks.forEach((row, idx) => {
    const showTab = row.type === 'web' && !webTabUsed
    if (showTab) webTabUsed = true
    if (showLinks && (linkOnlyIdx == null || linkOnlyIdx === idx)) {
      if (isColophon) {
        ceDrawEndLinkRowEditorial(ctx, row, colX, y, colW, m.cardH, {
          textHex,
          accentHex,
          isDark,
          brandIcons,
          scanLogoImg: logoImg,
          isFirst: idx === 0,
          iconColW: colophonIconColW,
        })
      } else {
        ceDrawEndLinkCardBicolor(ctx, row, colX, y, colW, m.cardH, {
          accentHex,
          isDark,
          showTab,
          brandIcons,
          scanLogoImg: logoImg,
        })
      }
    }
    y += m.cardH + m.cardGap
  })

  if (cfg.footerNote && showFooter) {
    y += 14
    const footerFont = isColophon
      ? (sz) => `700 ${sz}px Georgia, "Times New Roman", serif`
      : (sz) => `700 ${sz}px "Segoe UI", system-ui, sans-serif`
    const maxNoteW = Math.max(120, colW - 36)
    const fFit = ceFitSingleLine(ctx, cfg.footerNote, {
      maxWidth: maxNoteW,
      maxFontSize: 13.5,
      minFontSize: 11,
      fontTemplate: footerFont,
    })
    ctx.font = footerFont(fFit.fontSize)
    const measuredW = ctx.measureText(fFit.text).width
    const fcx = alignCenter ? anchorX : colX + colW / 2
    if (isColophon) {
      const ruleSpan = Math.min(colW, Math.max(180, Math.round(measuredW + 56)))
      const sideLen = Math.floor((ruleSpan - measuredW) / 2) - 12
      if (sideLen >= 10) {
        const ruleY = Math.round(y + 15) + 0.5
        ctx.strokeStyle = accentHex
        ctx.lineWidth = 1.25
        ctx.beginPath()
        ctx.moveTo(fcx - ruleSpan / 2, ruleY)
        ctx.lineTo(fcx - measuredW / 2 - 12, ruleY)
        ctx.moveTo(fcx + measuredW / 2 + 12, ruleY)
        ctx.lineTo(fcx + ruleSpan / 2, ruleY)
        ctx.stroke()
      }
      ctx.textAlign = 'center'
      ctx.fillStyle = textHex
      ctx.fillText(fFit.text, fcx, y + 20)
    } else {
      const pillW = Math.min(colW, Math.max(180, Math.round(measuredW + 36)))
      const pillH = 30
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.6)'
      ceRoundRect(ctx, fcx - pillW / 2, y, pillW, pillH, 99)
      ctx.fill()
      ctx.strokeStyle = accentHex
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(fcx - pillW / 2 - 24, y + pillH / 2)
      ctx.lineTo(fcx - pillW / 2 - 8, y + pillH / 2)
      ctx.moveTo(fcx + pillW / 2 + 8, y + pillH / 2)
      ctx.lineTo(fcx + pillW / 2 + 24, y + pillH / 2)
      ctx.stroke()
      ctx.textAlign = 'center'
      ctx.fillStyle = textHex
      ctx.fillText(fFit.text, fcx, y + 20)
    }
  }

  ctx.restore()
}

/* ---------- Punto de entrada ---------- */

async function renderCreditCanvas(canvas, rawCfg, assets = {}) {
  if (!canvas) return { width: CE_START_WIDTH * CE_RENDER_SCALE, height: CE_START_HEIGHT * CE_RENDER_SCALE, logicalWidth: CE_START_WIDTH, logicalHeight: CE_START_HEIGHT, scale: CE_RENDER_SCALE }
  const cfg = ceNormalizeConfig(rawCfg)
  const coverImg = cfg.showCover ? await ceLoadImage(assets.coverDataUrl || cfg.coverDataUrl || null) : null
  const fallbackLogoSrc = cfg.showScanLogo !== false ? ceActiveScanAvatar() : null
  const logoSrc = assets.logoDataUrl || cfg.logoDataUrl || (fallbackLogoSrc && /^(data:image\/|assets\/)/i.test(fallbackLogoSrc) ? fallbackLogoSrc : null)
  const logoImg = cfg.showScanLogo !== false ? await ceLoadImage(logoSrc) : null
  const artImg = cfg.slot === 'end' ? await ceLoadImage(assets.artDataUrl || cfg.artDataUrl || null) : null
  const startBgArtImg = cfg.slot === 'start' ? await ceLoadImage(assets.startBgArtDataUrl || cfg.startBgArtDataUrl || null) : null
  const needBrandIcons = cfg.slot === 'end' || (cfg.slot === 'start' && ceStartActiveLinks(cfg).length > 0)
  const brandIcons = needBrandIcons ? (assets.brandIcons || await ceLoadBrandIcons()) : null
  const staffAvatars = assets.staffAvatars || (cfg.staffAvatars && typeof cfg.staffAvatars === 'object'
    ? Object.fromEntries(await Promise.all(
      Object.entries(cfg.staffAvatars).map(async ([k, v]) => [k, v ? await ceLoadImage(v) : null]),
    ))
    : null)

  const size = ceComputeCanvasSize(cfg, { coverImg, artImg, scale: assets.scale })
  if (canvas.width !== size.width) canvas.width = size.width
  if (canvas.height !== size.height) canvas.height = size.height

  const rawCtx = canvas.getContext('2d')
  if (!rawCtx) return size
  rawCtx.clearRect(0, 0, size.width, size.height)
  const recordedCtx = assets.textCapture
    ? ceCreateTextRecorder(rawCtx, assets.textCapture, { suppressText: Boolean(assets.suppressText) })
    : rawCtx
  const ctx = (cfg.slot === 'start' && cfg.startTextColor)
    ? ceCreateStartTextColorProxy(recordedCtx, cfg.startTextColor)
    : recordedCtx
  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.scale(size.scale, size.scale)

  const mask = assets.layerMask || 'all'
  if (cfg.slot === 'start') {
    ceRenderStart(ctx, size.logicalWidth, size.logicalHeight, cfg, {
      chapterNumber: assets.chapterNumber,
      coverImg,
      logoImg,
      startBgArtImg,
      brandIcons,
      staffAvatars,
      isPreview: assets.isPreview !== false,
      layerMask: mask,
      renderScale: size.scale,
    })
  } else {
    ceRenderEnd(ctx, size.logicalWidth, size.logicalHeight, cfg, {
      coverImg,
      logoImg,
      artImg,
      brandIcons,
      isPreview: assets.isPreview !== false,
      layerMask: mask,
      renderScale: size.scale,
    })
  }
  ctx.restore()
  return size
}

/* ---------- Grabador de texto editable (TySh) para PSD ---------- */

function ceMulMatrix(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

function ceCreateTextRecorder(realCtx, sink, { suppressText = true } = {}) {
  let mat = [1, 0, 0, 1, 0, 0]
  let rotated = false
  const stack = []
  let pendingStroke = null

  const applyMat = (n) => {
    mat = ceMulMatrix(mat, n)
    if (Math.abs(mat[1]) > 1e-4 || Math.abs(mat[2]) > 1e-4) rotated = true
  }

  return new Proxy(realCtx, {
    get(target, prop) {
      if (prop === 'save') {
        return () => {
          stack.push({ mat: mat.slice(), rotated })
          return target.save()
        }
      }
      if (prop === 'restore') {
        return () => {
          const prev = stack.pop()
          if (prev) {
            mat = prev.mat
            rotated = prev.rotated
          }
          return target.restore()
        }
      }
      if (prop === 'translate') {
        return (tx, ty) => {
          applyMat([1, 0, 0, 1, Number(tx) || 0, Number(ty) || 0])
          return target.translate(tx, ty)
        }
      }
      if (prop === 'scale') {
        return (sx, sy) => {
          const ry = sy == null ? sx : sy
          applyMat([Number(sx) || 0, 0, 0, Number(ry) || 0, 0, 0])
          return target.scale(sx, sy)
        }
      }
      if (prop === 'rotate') {
        return (angle) => {
          const c = Math.cos(angle)
          const s = Math.sin(angle)
          rotated = true
          applyMat([c, s, -s, c, 0, 0])
          return target.rotate(angle)
        }
      }
      if (prop === 'transform') {
        return (a, b, c, d, e, f) => {
          applyMat([a, b, c, d, e, f])
          return target.transform(a, b, c, d, e, f)
        }
      }
      if (prop === 'setTransform') {
        return (...args) => {
          if (args.length === 6) {
            mat = [args[0], args[1], args[2], args[3], args[4], args[5]]
            rotated = Math.abs(mat[1]) > 1e-4 || Math.abs(mat[2]) > 1e-4
          } else if (args.length === 1 && args[0] && typeof args[0] === 'object') {
            const m = args[0]
            mat = [m.a ?? 1, m.b ?? 0, m.c ?? 0, m.d ?? 1, m.e ?? 0, m.f ?? 0]
            rotated = Math.abs(mat[1]) > 1e-4 || Math.abs(mat[2]) > 1e-4
          } else {
            mat = [1, 0, 0, 1, 0, 0]
            rotated = false
          }
          return target.setTransform(...args)
        }
      }
      if (prop === 'resetTransform') {
        return () => {
          mat = [1, 0, 0, 1, 0, 0]
          rotated = false
          return target.resetTransform?.()
        }
      }
      if (prop === 'strokeText') {
        return (text, x, y, ...rest) => {
          pendingStroke = {
            text: String(text ?? ''),
            x: Number(x) || 0,
            y: Number(y) || 0,
            color: target.strokeStyle,
            width: Number(target.lineWidth) || 1,
          }
          if (!suppressText) return target.strokeText(text, x, y, ...rest)
        }
      }
      if (prop === 'fillText') {
        return (text, x, y, ...rest) => {
          const str = String(text ?? '')
          const lx = Number(x) || 0
          const ly = Number(y) || 0
          const fillVal = target.fillStyle
          const strokeMatch = pendingStroke && pendingStroke.text === str && pendingStroke.x === lx && pendingStroke.y === ly
            ? { color: pendingStroke.color, width: pendingStroke.width }
            : null
          pendingStroke = null

          if (typeof fillVal !== 'string') {
            sink.fallbacks.push('relleno no sólido')
            if (strokeMatch) target.strokeText(text, x, y, ...rest)
            return target.fillText(text, x, y, ...rest)
          }
          if (rotated) {
            sink.fallbacks.push('texto rotado')
            if (strokeMatch) target.strokeText(text, x, y, ...rest)
            return target.fillText(text, x, y, ...rest)
          }
          if (!str.trim()) return

          const scaleFactor = Math.hypot(mat[0], mat[1]) || 1
          const tx = mat[0] * lx + mat[2] * ly + mat[4]
          const ty = mat[1] * lx + mat[3] * ly + mat[5]
          const measured = Number(target.measureText(str)?.width) || 0
          sink.runs.push({
            text: str,
            x: tx,
            y: ty,
            scale: scaleFactor,
            fontCss: String(target.font || '16px "Segoe UI", sans-serif'),
            align: String(target.textAlign || 'left'),
            fill: fillVal,
            alpha: target.globalAlpha == null ? 1 : Number(target.globalAlpha),
            width: measured * scaleFactor,
            stroke: strokeMatch,
          })
          if (!suppressText) return target.fillText(text, x, y, ...rest)
        }
      }
      const val = target[prop]
      return typeof val === 'function' ? val.bind(target) : val
    },
    set(target, prop, value) {
      target[prop] = value
      return true
    },
  })
}

function ceParseFont(fontCss) {
  const s = String(fontCss || '').trim()
  const m = /^(italic\s+)?(\d{3}|bold|normal)?\s*([\d.]+)px\s+(.+)$/i.exec(s)
  if (!m) return { italic: false, weight: 400, px: 16, family: 'Segoe UI' }
  const italic = Boolean(m[1])
  const rawW = (m[2] || 'normal').toLowerCase()
  const weight = rawW === 'bold' ? 700 : (rawW === 'normal' ? 400 : (Number(rawW) || 400))
  const px = Number(m[3]) || 16
  const family = m[4].split(',')[0].replace(/["']/g, '').trim() || 'Segoe UI'
  return { italic, weight, px, family }
}

function ceParseCssColor(str) {
  const s = String(str || '').trim()
  let m = /^#([0-9a-f]{3})$/i.exec(s)
  if (m) {
    const h = m[1]
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1]
  }
  m = /^#([0-9a-f]{6})$/i.exec(s)
  if (m) {
    const h = m[1]
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1]
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s)
  if (m) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(m[1])))),
      Math.max(0, Math.min(255, Math.round(Number(m[2])))),
      Math.max(0, Math.min(255, Math.round(Number(m[3])))),
      m[4] != null ? Math.max(0, Math.min(1, Number(m[4]))) : 1,
    ]
  }
  return null
}

function ceSameStroke(a, b) {
  if (!a && !b) return true
  if (!a || !b) return false
  return a.color === b.color && Math.abs((a.width || 0) - (b.width || 0)) < 0.1
}

function ceMergeTextRuns(runs) {
  const out = []
  for (const r of runs) {
    const prev = out[out.length - 1]
    if (
      prev
      && prev.fontCss === r.fontCss
      && prev.fill === r.fill
      && prev.align === r.align
      && Math.abs(prev.alpha - r.alpha) < 0.01
      && Math.abs(prev.scale - r.scale) < 0.01
      && Math.abs(prev.x - r.x) < 0.5
      && ceSameStroke(prev.stroke, r.stroke)
    ) {
      const lastY = prev.y + (prev.lines.length - 1) * (prev.leading || 0)
      const step = r.y - lastY
      if (step > 0 && (prev.leading == null || Math.abs(step - prev.leading) <= 1)) {
        prev.leading = prev.leading == null ? step : prev.leading
        prev.lines.push(r.text)
        prev.boxWidth = Math.max(prev.boxWidth, r.width)
        continue
      }
    }
    out.push({
      lines: [r.text],
      x: r.x,
      y: r.y,
      scale: r.scale,
      fontCss: r.fontCss,
      align: r.align,
      fill: r.fill,
      alpha: r.alpha,
      boxWidth: r.width,
      leading: null,
      stroke: r.stroke,
    })
  }
  return out
}

function ceRenderTextRun(canvas, size, run, part) {
  if (canvas.width !== size.width) canvas.width = size.width
  if (canvas.height !== size.height) canvas.height = size.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, size.width, size.height)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const parsed = ceParseFont(run.fontCss)
  const scaledPx = parsed.px * run.scale
  ctx.font = run.fontCss.replace(/([\d.]+)px/i, `${scaledPx.toFixed(2)}px`)
  ctx.textAlign = run.align === 'start' ? 'left' : (run.align === 'end' ? 'right' : run.align)
  const rgba = ceParseCssColor(run.fill)
  const lead = run.leading != null ? run.leading : scaledPx * 1.2

  if (part === 'stroke' && run.stroke) {
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.strokeStyle = run.stroke.color
    ctx.lineWidth = (run.stroke.width || 1) * run.scale
    ctx.globalAlpha = Math.max(0, Math.min(1, run.alpha))
    run.lines.forEach((line, i) => ctx.strokeText(line, run.x, run.y + i * lead))
  } else {
    ctx.fillStyle = rgba ? `rgb(${rgba[0]}, ${rgba[1]}, ${rgba[2]})` : run.fill
    ctx.globalAlpha = part === 'both' ? Math.max(0, Math.min(1, run.alpha)) : 1
    if (part === 'both' && run.stroke) {
      ctx.lineJoin = 'round'
      ctx.miterLimit = 2
      ctx.strokeStyle = run.stroke.color
      ctx.lineWidth = (run.stroke.width || 1) * run.scale
      run.lines.forEach((line, i) => ctx.strokeText(line, run.x, run.y + i * lead))
    }
    run.lines.forEach((line, i) => ctx.fillText(line, run.x, run.y + i * lead))
  }
  ctx.restore()
}

function cePlanPsdLayers(rawCfg, { hasCover = false, hasArt = false, hasStartBgArt = false } = {}) {
  const cfg = ceNormalizeConfig(rawCfg)
  const out = [{ name: 'Fondo', mask: 'bg-base', fullCanvas: true }]
  if (cfg.slot === 'start') {
    const usesLinks = CE_START_LINK_PRESETS.has(cfg.startPreset)
    if (hasStartBgArt || (hasCover && cfg.startBgMode !== 'clean')) out.push({ name: 'Ilustración / arte', mask: 'art' })
    out.push({ name: 'Velo / degradado', mask: 'veil' })
    if (hasCover && (cfg.startBgMode !== 'integrated' || cfg.startPreset === 'minimal-dark' || cfg.startPreset === 'poster-skew-cards' || cfg.startPreset === 'split-staff-avatars' || cfg.startPreset === 'fullbleed-overlay' || usesLinks)) {
      out.push({ name: 'Portada de la obra', mask: 'cover' })
    }
    if (cfg.showScanLogo !== false) out.push({ name: 'Logo del scan', mask: 'logo' })
    if (cfg.showScanName !== false) out.push({ name: 'Nombre del scan / cabecera', mask: 'scan-name' })
    out.push({ name: 'Título principal', mask: 'heading' })
    if (cfg.altHeading) out.push({ name: 'Título alternativo', mask: 'alt-heading' })
    if (usesLinks && cfg.startAuthor) out.push({ name: 'Autor', mask: 'author' })
    if (cfg.showChapter) out.push({ name: 'Placa de capítulo', mask: 'chapter' })
    if (cfg.startPreset === 'geo-panels' && cfg.startNote) out.push({ name: 'Nota corta', mask: 'note' })
    const entries = ceStaffEntries(cfg.staff)
    entries.forEach((entry, idx) => {
      out.push({ name: `Staff - ${entry.role}`, mask: `staff:${idx}` })
    })
    const startLinks = ceStartActiveLinks(cfg).slice(0, 3)
    const seenLabels = new Map()
    startLinks.forEach((row, idx) => {
      const meta = CE_LINK_TYPES.find((t) => t.value === row.type) || CE_LINK_TYPES[0]
      const baseLabel = String(row.label || meta.defaultLabel).trim() || meta.label
      const count = (seenLabels.get(baseLabel) || 0) + 1
      seenLabels.set(baseLabel, count)
      const label = count > 1 ? `${baseLabel} ${count}` : baseLabel
      out.push({ name: `Enlace - ${label}`, mask: `link:${idx}` })
    })
  } else {
    if (hasArt) out.push({ name: 'Ilustración / arte', mask: 'art' })
    if ((hasArt && (cfg.artSide === 'center' || cfg.endRatio === 'vertical')) || hasCover) {
      out.push({ name: 'Velo / degradado', mask: 'veil' })
    }
    if (hasCover) out.push({ name: 'Portada de la obra', mask: 'cover' })
    if (cfg.showScanLogo !== false) out.push({ name: 'Logo del scan', mask: 'logo' })
    if (cfg.showScanName !== false) out.push({ name: 'Nombre del scan / cabecera', mask: 'scan-name' })
    if (cfg.tagline) out.push({ name: 'Llamada / encabezado', mask: 'tagline' })
    const activeLinks = (cfg.linkRows || []).filter((r) => r.enabled && (r.url || r.label))
    activeLinks.forEach((row, idx) => {
      const meta = CE_LINK_TYPES.find((t) => t.value === row.type) || CE_LINK_TYPES[0]
      const label = String(row.label || meta.defaultLabel).trim() || meta.label
      out.push({ name: `Enlace - ${label}`, mask: `link:${idx}` })
    })
    if (cfg.footerNote) out.push({ name: 'Pie / llamada', mask: 'footer' })
  }
  return out
}

function ceExtractTightLayer(ctx, width, height, { fullCanvas = false } = {}) {
  const imgData = ctx.getImageData(0, 0, width, height)
  const data = imgData.data
  if (fullCanvas) {
    return { left: 0, top: 0, width, height, rgba: new Uint8Array(data.buffer.slice(0)) }
  }
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4
    for (let x = 0; x < width; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY) return null
  const cropW = maxX - minX + 1
  const cropH = maxY - minY + 1
  const rgba = new Uint8Array(cropW * cropH * 4)
  for (let y = 0; y < cropH; y++) {
    const srcStart = ((minY + y) * width + minX) * 4
    const srcEnd = srcStart + cropW * 4
    rgba.set(data.subarray(srcStart, srcEnd), y * cropW * 4)
  }
  return { left: minX, top: minY, width: cropW, height: cropH, rgba }
}

async function ceRenderLayeredExport(rawCfg, assets = {}) {
  const cfg = ceNormalizeConfig(rawCfg)
  const editableText = assets.editableText !== false
  const hasCover = Boolean(cfg.showCover && (assets.coverDataUrl || cfg.coverDataUrl))
  const hasArt = Boolean(cfg.slot === 'end' && (assets.artDataUrl || cfg.artDataUrl))
  const hasStartBgArt = Boolean(cfg.slot === 'start' && (assets.startBgArtDataUrl || cfg.startBgArtDataUrl))
  const needBrandIcons = cfg.slot === 'end' || (cfg.slot === 'start' && ceStartActiveLinks(cfg).length > 0)
  const brandIcons = needBrandIcons ? (assets.brandIcons || await ceLoadBrandIcons()) : null
  const staffAvatars = assets.staffAvatars || (cfg.staffAvatars && typeof cfg.staffAvatars === 'object'
    ? Object.fromEntries(await Promise.all(
      Object.entries(cfg.staffAvatars).map(async ([k, v]) => [k, v ? await ceLoadImage(v) : null]),
    ))
    : null)
  const specs = cePlanPsdLayers(cfg, { hasCover, hasArt, hasStartBgArt })

  const scratch = document.createElement('canvas')
  const layers = []
  const rasterFallback = []
  let width = CE_START_WIDTH * CE_RENDER_SCALE
  let height = CE_START_HEIGHT * CE_RENDER_SCALE

  for (const spec of specs) {
    const isRasterOnly = !editableText || spec.mask === 'bg-base' || spec.mask === 'art' || spec.mask === 'veil'
    if (isRasterOnly) {
      const sz = await renderCreditCanvas(scratch, cfg, {
        ...assets,
        brandIcons,
        isPreview: false,
        layerMask: spec.mask,
      })
      width = sz.width
      height = sz.height
      const extracted = ceExtractTightLayer(scratch.getContext('2d'), width, height, { fullCanvas: spec.fullCanvas })
      if (!extracted) continue
      layers.push({ name: spec.name, ...extracted })
      continue
    }

    const capture = { runs: [], fallbacks: [] }
    const sz = await renderCreditCanvas(scratch, cfg, {
      ...assets,
      brandIcons,
      isPreview: false,
      layerMask: spec.mask,
      textCapture: capture,
      suppressText: true,
    })
    width = sz.width
    height = sz.height

    for (const reason of capture.fallbacks) {
      rasterFallback.push({ name: spec.name, reason })
    }

    const mergedRuns = ceMergeTextRuns(capture.runs)
    const shapePixels = ceExtractTightLayer(scratch.getContext('2d'), width, height, { fullCanvas: spec.fullCanvas })
    const hasShape = Boolean(shapePixels)
    const hasRuns = mergedRuns.length > 0

    if (hasShape) {
      layers.push({
        name: hasRuns ? `${spec.name} · forma` : spec.name,
        ...shapePixels,
      })
    }

    if (hasRuns) {
      mergedRuns.forEach((run, idx) => {
        const baseName = mergedRuns.length === 1
          ? (hasShape ? `${spec.name} · texto` : spec.name)
          : `${spec.name} · texto ${idx + 1}`
        const rgba = ceParseCssColor(run.fill)
        if (!rgba) {
          ceRenderTextRun(scratch, sz, run, 'both')
          const px = ceExtractTightLayer(scratch.getContext('2d'), width, height)
          if (px) {
            layers.push({ name: baseName, textFallback: 'color no soportado', ...px })
            rasterFallback.push({ name: baseName, reason: 'color no soportado' })
          }
          return
        }

        if (run.stroke) {
          ceRenderTextRun(scratch, sz, run, 'stroke')
          const strokePx = ceExtractTightLayer(scratch.getContext('2d'), width, height)
          if (strokePx) {
            layers.push({ name: `${baseName} · contorno`, ...strokePx })
          }
        }

        ceRenderTextRun(scratch, sz, run, 'fill')
        const fillPx = ceExtractTightLayer(scratch.getContext('2d'), width, height)
        if (!fillPx) return

        const parsed = ceParseFont(run.fontCss)
        const just = run.align === 'start' ? 'left' : (run.align === 'end' ? 'right' : run.align)
        const opacity = Math.max(0, Math.min(255, Math.round(rgba[3] * (run.alpha == null ? 1 : run.alpha) * 255)))
        layers.push({
          name: baseName,
          opacity,
          ...fillPx,
          text: {
            value: run.lines.join('\r'),
            x: run.x,
            y: run.y,
            fontSize: parsed.px * run.scale,
            family: parsed.family,
            weight: parsed.weight,
            italic: parsed.italic,
            justification: just,
            color: [rgba[0], rgba[1], rgba[2], 255],
            leading: run.leading,
            boxWidth: run.boxWidth,
          },
        })
      })
    }
  }

  await renderCreditCanvas(scratch, cfg, {
    ...assets,
    brandIcons,
    isPreview: false,
    layerMask: 'all',
  })
  const compData = scratch.getContext('2d').getImageData(0, 0, width, height)
  return {
    width,
    height,
    dpi: CE_PSD_DPI,
    layers,
    composite: new Uint8Array(compData.data.buffer.slice(0)),
    rasterFallback,
  }
}

async function renderTemplateToDataUrl(template, { chapterNumber = null, coverUrl = null, scanName = null, scanAvatar = null } = {}) {
  const cfg = ceNormalizeConfig(template || {})
  const canvas = document.createElement('canvas')
  const coverDataUrl = cfg.coverDataUrl || (cfg.showCover && coverUrl ? await ceFetchSafeDataUrl(coverUrl) : null)
  const logoDataUrl = cfg.logoDataUrl || (scanAvatar ? await ceFetchSafeDataUrl(scanAvatar) : null)
  await renderCreditCanvas(canvas, {
    ...cfg,
    scanName: cfg.scanName || scanName || ceActiveScanName(),
  }, {
    chapterNumber: chapterNumber != null ? String(chapterNumber) : cfg.chapterPreview,
    coverDataUrl,
    logoDataUrl,
    artDataUrl: cfg.artDataUrl || null,
    isPreview: false,
  })
  const format = cfg.format === 'png' ? 'png' : 'webp'
  const mime = format === 'png' ? 'image/png' : 'image/webp'
  return { dataUrl: canvas.toDataURL(mime, 0.92), format }
}

/* ---------- Interfaz del editor ---------- */

function ceReadEditorConfig() {
  const slot = ce.slot === 'end' ? 'end' : 'start'
  const startOrientation = ($('#ceStartOrientation')?.value || ce.startOrientation) === 'horizontal' ? 'horizontal' : 'vertical'
  const coverFrame = $('#ceCoverFrame')?.value || 'full'
  const startBgMode = $('#ceStartBgMode')?.value || 'integrated'
  const formatVal = $('#ceFormat')?.value
  const format = formatVal === 'png' ? 'png' : (formatVal === 'psd' ? 'psd' : 'webp')
  const staff = slot === 'end'
    ? { tl: '', cl: '', rd: '', ty: '' }
    : {
      tl: ($('#ceStaffTl')?.value || '').trim(),
      cl: ($('#ceStaffCl')?.value || '').trim(),
      rd: ($('#ceStaffRd')?.value || '').trim(),
      ty: ($('#ceStaffTy')?.value || '').trim(),
    }
  const position = slot === 'start' && $('#cePosition')?.value === 'after' ? 'after' : (slot === 'start' ? 'first' : 'last')
  const afterRaw = Math.floor(Number($('#ceAfterPage')?.value || 1))
  const byOrientation = {
    vertical: { ...(ce.byOrientation?.vertical || { offsetX: 0, offsetY: 0, coverFrame: 'full', startBgMode: 'integrated' }) },
    horizontal: { ...(ce.byOrientation?.horizontal || { offsetX: 0, offsetY: 0, coverFrame: 'medium', startBgMode: 'integrated' }) },
  }
  if (slot === 'start') {
    byOrientation[startOrientation] = {
      offsetX: ce.offsetX,
      offsetY: ce.offsetY,
      coverFrame,
      startBgMode,
    }
  }
  const activeScanName = ceActiveScanName()
  const scanName = slot === 'start'
    ? (($('#ceStartScanName')?.value || '').trim() || activeScanName)
    : (($('#ceScanName')?.value || '').trim() || activeScanName)
  return ceNormalizeConfig({
    slot,
    scope: $('#ceScope')?.value === 'work' && state.selectedWork ? 'work' : 'scan',
    format,
    name: ($('#ceName')?.value || '').trim(),
    startOrientation,
    byOrientation,
    startPreset: $('#ceStartPreset')?.value || 'editorial-clean',
    startBgMode,
    startStaffStyle: $('#ceStartStaffStyle')?.value || 'ribbon',
    coverFrame,
    endPreset: $('#ceEndPreset')?.value || 'editorial-art',
    endRatio: $('#ceEndRatio')?.value || 'auto',
    texture: slot === 'start' ? ($('#ceStartTexture')?.value || 'grain') : ($('#ceEndTexture')?.value || 'grain'),
    heading: ($('#ceHeading')?.value || '').trim() || state.selectedWork?.title || 'Título de la obra',
    altHeading: ($('#ceAltHeading')?.value || '').trim(),
    startAuthor: ($('#ceStartAuthor')?.value || '').trim(),
    startNote: ($('#ceStartNote')?.value || '').trim(),
    startShowLinks: Boolean($('#ceStartShowLinks')?.checked),
    showScanLogo: Boolean($('#ceShowScanLogo')?.checked),
    showScanName: Boolean($('#ceShowScanName')?.checked),
    showChapter: Boolean($('#ceShowChapter')?.checked),
    autoChapter: Boolean($('#ceAutoChapter')?.checked),
    chapterPreview: ($('#ceChapterPreview')?.value || '').trim() || '1',
    accent: slot === 'start' ? ($('#ceAccent')?.value || '#992b32') : ($('#ceEndAccent')?.value || '#992b32'),
    startBgColor: $('#ceStartBgColor')?.dataset?.custom === '1' ? ($('#ceStartBgColor')?.value || '') : '',
    startTextColor: $('#ceStartTextColor')?.dataset?.custom === '1' ? ($('#ceStartTextColor')?.value || '') : '',
    startBgArtDataUrl: ce.startBgArtDataUrl || null,
    startBgArtVeil: Number($('#ceStartBgArtVeil')?.value ?? 50),
    endBg: $('#ceEndBg')?.value || '#afa59e',
    endText: $('#ceEndText')?.value || '#1c1816',
    position,
    afterPage: Number.isFinite(afterRaw) && afterRaw >= 1 ? afterRaw : 1,
    showCover: Boolean($('#ceShowCover')?.checked),
    coverDataUrl: ce.customCover ? ce.coverDataUrl : null,
    scanName,
    tagline: ($('#ceEndTagline')?.value ?? '').trim(),
    footerNote: ($('#ceEndFooter')?.value ?? '').trim(),
    logoDataUrl: ce.customLogo ? ce.logoDataUrl : null,
    artDataUrl: ce.artDataUrl || null,
    artSide: $('#ceArtSide')?.value || 'right',
    artScale: Number($('#ceArtScale')?.value) || 100,
    artOpacity: Number($('#ceArtOpacity')?.value) || 96,
    artVeil: Number($('#ceArtVeil')?.value ?? 45),
    endAlign: $('#ceEndAlign')?.value || 'left',
    endSpacing: $('#ceEndSpacing')?.value || 'normal',
    endScale: Number($('#ceEndScale')?.value) || 100,
    linkRows: ce.linkRows.map((r) => ({ ...r })),
    staff,
    offsetX: ce.offsetX,
    offsetY: ce.offsetY,
  })
}

function ceSwitchStartOrientation(nextOri) {
  const target = nextOri === 'horizontal' ? 'horizontal' : 'vertical'
  const prev = ce.startOrientation === 'horizontal' ? 'horizontal' : 'vertical'
  if (prev !== target) {
    // Guardar ajustes y offsets de la orientación que dejamos
    ce.byOrientation[prev] = {
      offsetX: ce.offsetX,
      offsetY: ce.offsetY,
      coverFrame: $('#ceCoverFrame')?.value || ce.byOrientation[prev]?.coverFrame || 'full',
      startBgMode: $('#ceStartBgMode')?.value || ce.byOrientation[prev]?.startBgMode || 'integrated',
    }
    ce.startOrientation = target
    const saved = ce.byOrientation[target] || { offsetX: 0, offsetY: 0, coverFrame: target === 'horizontal' ? 'medium' : 'full', startBgMode: 'integrated' }
    ce.offsetX = Number(saved.offsetX) || 0
    ce.offsetY = Number(saved.offsetY) || 0
    if ($('#ceCoverFrame')) $('#ceCoverFrame').value = saved.coverFrame || (target === 'horizontal' ? 'medium' : 'full')
    if ($('#ceStartBgMode')) $('#ceStartBgMode').value = saved.startBgMode || 'integrated'
  }
  if ($('#ceStartOrientation')) $('#ceStartOrientation').value = target
  ceRedraw()
}

function ceSyncRangeLabels() {
  if ($('#ceArtScaleVal') && $('#ceArtScale')) $('#ceArtScaleVal').textContent = `${$('#ceArtScale').value}%`
  if ($('#ceArtOpacityVal') && $('#ceArtOpacity')) $('#ceArtOpacityVal').textContent = `${$('#ceArtOpacity').value}%`
  if ($('#ceArtVeilVal') && $('#ceArtVeil')) $('#ceArtVeilVal').textContent = `${$('#ceArtVeil').value}%`
  if ($('#ceStartBgArtVeilVal') && $('#ceStartBgArtVeil')) $('#ceStartBgArtVeilVal').textContent = `${$('#ceStartBgArtVeil').value}%`
  if ($('#ceEndScaleVal') && $('#ceEndScale')) $('#ceEndScaleVal').textContent = `${$('#ceEndScale').value}%`
  const isCenterArt = ($('#ceArtSide')?.value || 'right') === 'center'
  if ($('#ceArtVeilWrap')) $('#ceArtVeilWrap').hidden = !isCenterArt
  if ($('#ceArtRangeGrid')) $('#ceArtRangeGrid').classList.toggle('ce-range-grid-3', isCenterArt)
  if ($('#cePsdRow')) $('#cePsdRow').hidden = ($('#ceFormat')?.value || 'webp') !== 'psd'
}

function ceSyncStartExtrasUI() {
  const usesExtras = CE_START_LINK_PRESETS.has($('#ceStartPreset')?.value || 'editorial-clean')
  if ($('#ceStartExtraFields')) $('#ceStartExtraFields').hidden = !usesExtras
  if ($('#ceLinksCard')) {
    const showLinksInStart = Boolean($('#ceStartShowLinks')?.checked)
    $('#ceLinksCard').hidden = ce.slot === 'start' && !showLinksInStart
  }
}

async function ceRefreshPresets() {
  const sel = $('#cePresetSelect')
  if (!sel || !window.capi?.credits?.listPresets) return
  const scopeKeys = typeof creditScopeKeys === 'function' ? creditScopeKeys() : ['']
  const res = await window.capi.credits.listPresets({ slot: ce.slot, scopeKeys })
  ce.presets = res?.ok && Array.isArray(res.data?.list) ? res.data.list : []
  const prev = sel.value
  sel.replaceChildren(
    el('option', { value: '', text: ce.presets.length ? 'Presets guardados…' : 'Sin presets guardados' }),
    ...ce.presets.map((p) => el('option', {
      value: p.id,
      text: `${p.name} (${p.scope === 'work' ? 'Obra' : 'Scan'})`,
      selected: p.id === prev,
    })),
  )
  const hasSel = Boolean(sel.value && ce.presets.some((p) => p.id === sel.value))
  if ($('#cePresetApply')) $('#cePresetApply').disabled = !hasSel
  if ($('#cePresetDelete')) $('#cePresetDelete').disabled = !hasSel
}

async function ceApplyPresetConfig(preset) {
  if (!preset?.config) return
  const cfg = ceNormalizeConfig({ ...preset.config, slot: ce.slot })
  if ($('#ceFormat')) $('#ceFormat').value = cfg.format
  if (ce.slot === 'start') {
    ce.startOrientation = cfg.startOrientation
    ce.byOrientation = ceDefaultOrientationMap(cfg)
    const active = ce.byOrientation[ce.startOrientation]
    ce.offsetX = active.offsetX
    ce.offsetY = active.offsetY
    if ($('#ceStartOrientation')) $('#ceStartOrientation').value = cfg.startOrientation
    if ($('#ceStartPreset')) $('#ceStartPreset').value = cfg.startPreset
    if ($('#ceStartBgMode')) $('#ceStartBgMode').value = active.startBgMode
    if ($('#ceStartStaffStyle')) $('#ceStartStaffStyle').value = cfg.startStaffStyle
    if ($('#ceCoverFrame')) $('#ceCoverFrame').value = active.coverFrame
    if ($('#ceStartTexture')) $('#ceStartTexture').value = cfg.texture
    if ($('#ceStartScanName')) $('#ceStartScanName').value = cfg.scanName || ceActiveScanName()
    if ($('#ceStartAuthor')) $('#ceStartAuthor').value = cfg.startAuthor || ''
    if ($('#ceStartNote')) $('#ceStartNote').value = cfg.startNote || ''
    if ($('#ceStartShowLinks')) $('#ceStartShowLinks').checked = cfg.startShowLinks !== false
    if ($('#ceShowChapter')) $('#ceShowChapter').checked = cfg.showChapter !== false
    if ($('#ceAutoChapter')) $('#ceAutoChapter').checked = cfg.autoChapter !== false
    if ($('#ceAccent')) $('#ceAccent').value = cfg.accent
    const pDef = CE_START_PRESET_DEFAULTS[cfg.startPreset] || CE_START_PRESET_DEFAULTS['editorial-clean']
    if ($('#ceStartBgColor')) {
      $('#ceStartBgColor').value = cfg.startBgColor || pDef.bg
      if (cfg.startBgColor) $('#ceStartBgColor').dataset.custom = '1'
      else delete $('#ceStartBgColor').dataset.custom
    }
    if ($('#ceStartTextColor')) {
      $('#ceStartTextColor').value = cfg.startTextColor || pDef.text
      if (cfg.startTextColor) $('#ceStartTextColor').dataset.custom = '1'
      else delete $('#ceStartTextColor').dataset.custom
    }
    if ($('#ceStartBgArtVeil')) $('#ceStartBgArtVeil').value = String(cfg.startBgArtVeil ?? 50)
    if (cfg.startBgArtDataUrl) {
      ce.startBgArtDataUrl = cfg.startBgArtDataUrl
      if ($('#ceStartBgArtName')) $('#ceStartBgArtName').textContent = 'Arte del preset'
    } else {
      ce.startBgArtDataUrl = null
      if ($('#ceStartBgArtName')) $('#ceStartBgArtName').textContent = 'Portada / fondo del preset'
    }
    if ($('#cePosition')) $('#cePosition').value = cfg.position === 'after' ? 'after' : 'first'
    if ($('#ceAfterPage')) $('#ceAfterPage').value = String(cfg.afterPage || 1)
    if ($('#ceStaffTl')) $('#ceStaffTl').value = cfg.staff?.tl || ''
    if ($('#ceStaffCl')) $('#ceStaffCl').value = cfg.staff?.cl || ''
    if ($('#ceStaffRd')) $('#ceStaffRd').value = cfg.staff?.rd || ''
    if ($('#ceStaffTy')) $('#ceStaffTy').value = cfg.staff?.ty || ''
  } else {
    ce.endOffset = { offsetX: cfg.offsetX || 0, offsetY: cfg.offsetY || 0 }
    ce.offsetX = ce.endOffset.offsetX
    ce.offsetY = ce.endOffset.offsetY
    if ($('#ceEndPreset')) $('#ceEndPreset').value = cfg.endPreset
    if ($('#ceEndRatio')) $('#ceEndRatio').value = cfg.endRatio
    if ($('#ceEndTexture')) $('#ceEndTexture').value = cfg.texture
    if ($('#ceEndBg')) $('#ceEndBg').value = cfg.endBg
    if ($('#ceEndText')) $('#ceEndText').value = cfg.endText
    if ($('#ceEndAccent')) $('#ceEndAccent').value = cfg.accent
    if ($('#ceScanName')) $('#ceScanName').value = cfg.scanName || ceActiveScanName()
    if ($('#ceEndTagline')) $('#ceEndTagline').value = cfg.tagline || ''
    if ($('#ceEndFooter')) $('#ceEndFooter').value = cfg.footerNote || ''
    if ($('#ceArtSide')) $('#ceArtSide').value = cfg.artSide
    if ($('#ceArtScale')) $('#ceArtScale').value = String(cfg.artScale)
    if ($('#ceArtOpacity')) $('#ceArtOpacity').value = String(cfg.artOpacity)
    if ($('#ceArtVeil')) $('#ceArtVeil').value = String(cfg.artVeil)
    if ($('#ceEndAlign')) $('#ceEndAlign').value = cfg.endAlign
    if ($('#ceEndSpacing')) $('#ceEndSpacing').value = cfg.endSpacing
    if ($('#ceEndScale')) $('#ceEndScale').value = String(cfg.endScale)
    if (cfg.artDataUrl) {
      ce.artDataUrl = cfg.artDataUrl
      if ($('#ceArtName')) $('#ceArtName').textContent = 'Ilustración del preset'
    }
  }
  if (Array.isArray(cfg.linkRows) && cfg.linkRows.length) {
    ce.linkRows = cfg.linkRows.map((r) => ({ ...r }))
    ceRenderLinkRowsUI()
  }
  if (cfg.logoDataUrl) {
    ce.customLogo = true
    ce.logoDataUrl = cfg.logoDataUrl
    if ($('#ceLogoName')) $('#ceLogoName').textContent = 'Logo del preset'
  }
  if ($('#ceShowScanLogo')) $('#ceShowScanLogo').checked = cfg.showScanLogo !== false
  if ($('#ceShowScanName')) $('#ceShowScanName').checked = cfg.showScanName !== false
  if ($('#ceShowCover')) $('#ceShowCover').checked = Boolean(cfg.showCover)
  ceSyncRangeLabels()
  ceSyncStartExtrasUI()
  $('#ceAfterPageWrap').hidden = ce.slot !== 'start' || $('#cePosition').value !== 'after'
  ceRedraw()
  toast('success', 'Preset aplicado', preset.name)
}

async function ceSaveCurrentPreset() {
  const errBox = $('#ceError')
  if (errBox) errBox.textContent = ''
  const nameInput = $('#cePresetName')
  const name = (nameInput?.value || '').trim()
  if (!name) {
    if (errBox) errBox.textContent = 'Escribe un nombre para guardar el preset.'
    nameInput?.focus()
    return
  }
  const cfg = ceReadEditorConfig()
  const scope = cfg.scope === 'work' && state.selectedWork ? 'work' : 'scan'
  const scopeKey = scope === 'work'
    ? (typeof creditWorkScopeKey === 'function' ? creditWorkScopeKey(state.selectedWork?.id) : '')
    : (typeof creditScanScopeKey === 'function' ? creditScanScopeKey() : '')
  const res = await window.capi.credits.savePreset({
    name,
    slot: ce.slot,
    scope,
    scopeKey,
    config: cfg,
    filter: { slot: ce.slot, scopeKeys: typeof creditScopeKeys === 'function' ? creditScopeKeys() : [''] },
  })
  if (!res?.ok) {
    if (errBox) errBox.textContent = res?.error?.message || 'No se pudo guardar el preset.'
    return
  }
  if (nameInput) nameInput.value = ''
  await ceRefreshPresets()
  if ($('#cePresetSelect') && res.data?.preset?.id) {
    $('#cePresetSelect').value = res.data.preset.id
    if ($('#cePresetApply')) $('#cePresetApply').disabled = false
    if ($('#cePresetDelete')) $('#cePresetDelete').disabled = false
  }
  toast('success', 'Preset guardado', res.data?.preset?.name || name)
}

async function ceDeleteSelectedPreset() {
  const sel = $('#cePresetSelect')
  const id = sel?.value
  if (!id) return
  const res = await window.capi.credits.deletePreset(id, {
    slot: ce.slot,
    scopeKeys: typeof creditScopeKeys === 'function' ? creditScopeKeys() : [''],
  })
  if (!res?.ok) {
    if ($('#ceError')) $('#ceError').textContent = res?.error?.message || 'No se pudo borrar el preset.'
    return
  }
  sel.value = ''
  await ceRefreshPresets()
  toast('success', 'Preset eliminado', '')
}

function ceSyncSlotUI() {
  const isStart = ce.slot === 'start'
  $('#ceModeStart').classList.toggle('active', isStart)
  $('#ceModeStart').setAttribute('aria-selected', String(isStart))
  $('#ceModeEnd').classList.toggle('active', !isStart)
  $('#ceModeEnd').setAttribute('aria-selected', String(!isStart))
  $('#ceStartFields').hidden = !isStart
  $('#ceEndFields').hidden = isStart
  if ($('#ceStaffWrap')) $('#ceStaffWrap').hidden = !isStart
  $('#ceAfterPageWrap').hidden = !isStart || $('#cePosition').value !== 'after'
  $('#ceTitle').textContent = isStart ? 'Crear hoja de créditos de inicio' : 'Crear hoja de créditos finales'
  if (isStart) {
    const active = ce.byOrientation[ce.startOrientation] || { offsetX: 0, offsetY: 0 }
    ce.offsetX = active.offsetX || 0
    ce.offsetY = active.offsetY || 0
  } else {
    ce.offsetX = ce.endOffset.offsetX || 0
    ce.offsetY = ce.endOffset.offsetY || 0
  }
  const nameInput = $('#ceName')
  if (!nameInput.dataset.touched) {
    nameInput.value = isStart ? 'Créditos inicio' : 'Créditos finales'
  }
  ceSyncRangeLabels()
  ceSyncStartExtrasUI()
  ceRefreshPresets()
  ceRedraw()
}

async function openCreditEditor(slot = 'start', onSaved = null) {
  ce.slot = slot === 'end' ? 'end' : 'start'
  ce.startOrientation = 'vertical'
  ce.byOrientation = {
    vertical: { offsetX: 0, offsetY: 0, coverFrame: 'full', startBgMode: 'integrated' },
    horizontal: { offsetX: 0, offsetY: 0, coverFrame: 'medium', startBgMode: 'integrated' },
  }
  ce.endOffset = { offsetX: 0, offsetY: 0 }
  ce.offsetX = 0
  ce.offsetY = 0
  ce.customCover = false
  ce.coverDataUrl = null
  ce.onSaved = onSaved
  $('#ceError').textContent = ''
  delete $('#ceName').dataset.touched
  $('#ceName').value = ce.slot === 'start' ? 'Créditos inicio' : 'Créditos finales'
  $('#ceHeading').value = state.selectedWork?.title || ''
  if ($('#ceAltHeading')) {
    const alt = state.selectedWork?.alternativeTitle || (Array.isArray(state.selectedWork?.altTitles) ? state.selectedWork.altTitles[0] : '') || ''
    $('#ceAltHeading').value = String(alt).split('·')[0].trim()
  }
  if ($('#ceStartAuthor')) {
    const w = state.selectedWork
    let author = ''
    if (w?.author) author = String(w.author).trim()
    else if (Array.isArray(w?.authors)) {
      author = w.authors.map((a) => (typeof a === 'string' ? a : (a?.name || ''))).filter(Boolean).join(', ')
    }
    $('#ceStartAuthor').value = author.slice(0, 80)
  }
  if ($('#ceStartNote')) $('#ceStartNote').value = ''
  if ($('#ceStartShowLinks')) $('#ceStartShowLinks').checked = true
  if ($('#ceStartOrientation')) $('#ceStartOrientation').value = 'vertical'
  if ($('#ceShowScanLogo')) $('#ceShowScanLogo').checked = true
  if ($('#ceShowScanName')) $('#ceShowScanName').checked = true
  $('#ceShowChapter').checked = true
  $('#ceAutoChapter').checked = true
  $('#ceChapterPreview').value = $('#chNumber')?.value.trim() || '1'
  $('#cePosition').value = 'first'
  $('#ceAfterPage').value = '1'
  $('#ceShowCover').checked = ce.slot === 'start'
    ? Boolean(state.selectedWork?.coverUrl || state.selectedWork?.cover)
    : false
  $('#ceFormat').value = 'webp'

  const scanName = ceActiveScanName()
  $('#ceScanName').value = scanName
  if ($('#ceStartScanName')) $('#ceStartScanName').value = scanName
  if (!ce.initializedEndDefaults) {
    ce.initializedEndDefaults = true
    $('#ceEndBg').value = CE_PALETTES.warm.bg
    $('#ceEndText').value = CE_PALETTES.warm.text
    $('#ceEndAccent').value = CE_PALETTES.warm.accent
    $('#ceEndTagline').value = '¡Lee tus proyectos y mangas favoritos! Únete a nosotros y disfruta cada capítulo'
    $('#ceEndFooter').value = '¡Te esperamos!'
    const loadedSaved = await ceLoadDefaultLinks({ silent: true })
    if (!loadedSaved) ce.linkRows = ceDefaultLinkRows(scanName)
  } else if (!ce.linkRows.length || ce.linkRows.every((r) => !String(r.url || '').trim())) {
    const loadedSaved = await ceLoadDefaultLinks({ silent: true })
    if (!loadedSaved && !ce.linkRows.length) ce.linkRows = ceDefaultLinkRows(scanName)
  }
  ceRenderLinkRowsUI()
  ceSyncRangeLabels()

  if (!ce.customLogo) $('#ceLogoName').textContent = 'Logo del scan activo'

  const scopeSelect = $('#ceScope')
  const workOpt = scopeSelect.querySelector('option[value="work"]')
  if (workOpt) workOpt.disabled = !state.selectedWork
  scopeSelect.value = state.selectedWork ? 'work' : 'scan'

  $('#creditEditorModal').hidden = false
  ceSyncSlotUI()

  const coverUrl = state.selectedWork?.coverUrl || state.selectedWork?.cover || null
  if (coverUrl) {
    const dataUrl = await ceFetchSafeDataUrl(coverUrl)
    if (!ce.customCover && dataUrl) {
      ce.coverDataUrl = dataUrl
      ceRedraw()
    }
  }
  const avatarUrl = ceActiveScanAvatar()
  if (avatarUrl && !ce.customLogo) {
    const logoUrl = await ceFetchSafeDataUrl(avatarUrl)
    if (!ce.customLogo && logoUrl) {
      ce.logoDataUrl = logoUrl
      ceRedraw()
    }
  }
}

function ceCurrentScanScopeKey() {
  if (typeof creditScopeKeys === 'function') {
    const keys = creditScopeKeys()
    const scanKey = Array.isArray(keys) ? keys.find((k) => String(k).startsWith('scan:')) : ''
    if (scanKey) return scanKey
  }
  return `scan:${state?.platform || 'capibara'}:${ceActiveScanName().toLowerCase()}`
}

async function ceLoadDefaultLinks({ silent = false } = {}) {
  if (!window.capi?.credits?.getDefaultLinks) return false
  const res = await window.capi.credits.getDefaultLinks(ceCurrentScanScopeKey())
  const rows = res?.ok && Array.isArray(res.data?.rows) ? res.data.rows : []
  if (!rows.length) {
    if (!silent && $('#ceError')) $('#ceError').textContent = 'Todavía no hay enlaces fijos guardados para este scan.'
    return false
  }
  ce.linkRows = ceNormalizeLinkRows({ linkRows: rows })
  ceRenderLinkRowsUI()
  ceRedraw()
  if (!silent && $('#ceError')) $('#ceError').textContent = ''
  return true
}

async function ceSaveDefaultLinks() {
  if (!window.capi?.credits?.saveDefaultLinks) return
  const res = await window.capi.credits.saveDefaultLinks({
    scopeKey: ceCurrentScanScopeKey(),
    rows: ce.linkRows.map((r) => ({ ...r })),
  })
  if (res?.ok && $('#ceError')) $('#ceError').textContent = ''
}

function ceRenderLinkRowsUI() {
  const box = $('#ceLinkRows')
  if (!box) return
  box.replaceChildren(...ce.linkRows.map((row, idx) => {
    const check = el('input', {
      type: 'checkbox',
      checked: row.enabled !== false,
      'aria-label': `Activar tarjeta ${idx + 1}`,
      onchange: (e) => {
        row.enabled = e.target.checked
        wrap.classList.toggle('off', !row.enabled)
        ceRedraw()
      },
    })
    const typeSelect = el('select', {
      'aria-label': 'Tipo de enlace',
      onchange: (e) => {
        const prevMeta = CE_LINK_TYPES.find((t) => t.value === row.type)
        row.type = e.target.value
        const nextMeta = CE_LINK_TYPES.find((t) => t.value === row.type) || CE_LINK_TYPES[0]
        if (!row.label || row.label === prevMeta?.defaultLabel) {
          row.label = nextMeta.defaultLabel
          labelInput.value = row.label
        }
        urlInput.placeholder = nextMeta.placeholder
        ceRedraw()
      },
    }, ...CE_LINK_TYPES.map((t) => el('option', { value: t.value, text: t.label, selected: t.value === row.type })))

    const meta = CE_LINK_TYPES.find((t) => t.value === row.type) || CE_LINK_TYPES[0]
    const labelInput = el('input', {
      type: 'text',
      maxlength: '50',
      value: row.label,
      placeholder: meta.defaultLabel,
      autocomplete: 'off',
      oninput: (e) => { row.label = e.target.value; ceRedraw() },
    })
    const urlInput = el('input', {
      type: 'text',
      maxlength: '90',
      value: row.url,
      placeholder: meta.placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      oninput: (e) => { row.url = e.target.value; ceRedraw() },
    })
    const removeBtn = el('button', {
      type: 'button',
      class: 'icon-btn small ghost',
      title: 'Quitar enlace',
      disabled: ce.linkRows.length <= 1,
      html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
      onclick: () => {
        if (ce.linkRows.length <= 1) return
        ce.linkRows.splice(idx, 1)
        ceRenderLinkRowsUI()
        ceRedraw()
      },
    })
    const wrap = el('div', { class: `ce-link-row${row.enabled === false ? ' off' : ''}` },
      check, typeSelect, labelInput, urlInput, removeBtn)
    return wrap
  }))
  const addBtn = $('#ceAddLinkRow')
  if (addBtn) addBtn.disabled = ce.linkRows.length >= CE_MAX_LINKS
}

async function ceRedraw() {
  const seq = ++ce.renderSeq
  const canvas = $('#ceCanvas')
  if (!canvas) return
  const cfg = ceReadEditorConfig()
  const size = await renderCreditCanvas(canvas, cfg, {
    chapterNumber: cfg.chapterPreview,
    coverDataUrl: ce.coverDataUrl,
    logoDataUrl: ce.logoDataUrl,
    artDataUrl: ce.artDataUrl,
    isPreview: true,
  })
  if (seq !== ce.renderSeq) return
  const hint = $('#ceSizeHint')
  if (hint) {
    if (cfg.format === 'psd') {
      const editable = $('#cePsdEditableText')?.checked !== false
      hint.textContent = editable
        ? `${size.width} × ${size.height} px · PSD (capas por elemento · texto editable · ${CE_PSD_DPI} PPI)`
        : `${size.width} × ${size.height} px · PSD (capas por elemento · rasterizado · ${CE_PSD_DPI} PPI)`
    } else {
      const mime = cfg.format === 'png' ? 'image/png' : 'image/webp'
      try {
        const approxBytes = Math.round((canvas.toDataURL(mime, 0.92).length * 3) / 4)
        hint.textContent = `${size.width} × ${size.height} px · ~${formatBytes(approxBytes)}`
      } catch {
        hint.textContent = `${size.width} × ${size.height} px`
      }
    }
  }
}

function closeCreditEditor() {
  $('#creditEditorModal').hidden = true
  ce.dragging = false
  $('#ceCanvas')?.classList.remove('dragging')
}

async function ceSaveSheet() {
  const errBox = $('#ceError')
  errBox.textContent = ''
  const cfg = ceReadEditorConfig()
  if (cfg.scope === 'work' && !state.selectedWork) {
    errBox.textContent = 'Elige una obra en el Paso 1 o guarda para todo el scan.'
    return
  }
  const btn = $('#ceSave')
  btn.disabled = true
  btn.textContent = 'Guardando…'
  try {
    const canvas = $('#ceCanvas')
    await renderCreditCanvas(canvas, cfg, {
      chapterNumber: cfg.chapterPreview,
      coverDataUrl: ce.coverDataUrl,
      logoDataUrl: ce.logoDataUrl,
      artDataUrl: ce.artDataUrl,
      isPreview: false,
    })
    // Si el usuario tiene seleccionado PSD, la hoja guardada para subir capítulos se exporta en WebP.
    const saveFormat = cfg.format === 'png' ? 'png' : 'webp'
    const mime = saveFormat === 'png' ? 'image/png' : 'image/webp'
    const dataUrl = canvas.toDataURL(mime, 0.92)
    const scopeKey = cfg.scope === 'work'
      ? (typeof creditWorkScopeKey === 'function' ? creditWorkScopeKey(state.selectedWork?.id) : '')
      : (typeof creditScanScopeKey === 'function' ? creditScanScopeKey() : '')
    const res = await window.capi.credits.saveGenerated({
      dataUrl,
      format: saveFormat,
      name: cfg.name || (cfg.slot === 'start' ? 'Créditos inicio' : 'Créditos finales'),
      slot: cfg.slot,
      position: cfg.position,
      afterPage: cfg.afterPage,
      scope: cfg.scope,
      scopeKey,
      template: cfg,
      filter: typeof creditFilter === 'function' ? creditFilter() : null,
    })
    if (!res.ok) {
      errBox.textContent = res.error?.message || 'No se pudo guardar la hoja.'
      ceRedraw()
      return
    }
    closeCreditEditor()
    const note = cfg.format === 'psd'
      ? `${res.data?.sheet?.name || ''} (WebP para subir; usa Descargar para obtener .psd)`
      : (res.data?.sheet?.name || '')
    toast('success', 'Hoja de créditos guardada', note)
    if (typeof ce.onSaved === 'function') ce.onSaved(res.data)
    else if (typeof applyCredits === 'function') applyCredits(res.data)
  } catch (err) {
    errBox.textContent = err?.message || 'Error al generar la imagen.'
  } finally {
    btn.disabled = false
    btn.textContent = 'Guardar hoja'
  }
}

async function ceDownloadSheet() {
  const errBox = $('#ceError')
  if (errBox) errBox.textContent = ''
  const btn = $('#ceDownload')
  if (btn) {
    btn.disabled = true
    btn.textContent = 'Exportando…'
  }
  try {
    const cfg = ceReadEditorConfig()
    const name = cfg.name || (cfg.slot === 'start' ? 'Créditos inicio' : 'Créditos finales')
    const assets = {
      chapterNumber: cfg.chapterPreview,
      coverDataUrl: ce.coverDataUrl,
      logoDataUrl: ce.logoDataUrl,
      artDataUrl: ce.artDataUrl,
      isPreview: false,
    }
    let payload
    if (cfg.format === 'psd') {
      const editableText = $('#cePsdEditableText')?.checked !== false
      const layered = await ceRenderLayeredExport(cfg, { ...assets, editableText })
      payload = {
        format: 'psd',
        slot: cfg.slot,
        name,
        width: layered.width,
        height: layered.height,
        dpi: layered.dpi || CE_PSD_DPI,
        editableText,
        layers: layered.layers,
        composite: layered.composite,
      }
      const res = await window.capi.credits.download(payload)
      if (!res?.ok) {
        if (errBox) errBox.textContent = res?.error?.message || 'No se pudo descargar la hoja.'
        return
      }
      if (res.data?.canceled) return
      const fbCount = Array.isArray(res.data?.rasterFallback) ? res.data.rasterFallback.length : 0
      const fbNote = fbCount ? ` · ${fbCount} rasterizados` : ''
      toast('success', 'Hoja descargada', `${formatBytes(res.data?.size || 0)} · ${layered.layers.length} capas · ${res.data?.textLayers || 0} textos editables · ${payload.dpi} PPI${fbNote}`)
      return
    }
    const canvas = document.createElement('canvas')
    await renderCreditCanvas(canvas, cfg, assets)
    const mime = cfg.format === 'png' ? 'image/png' : 'image/webp'
    payload = {
      format: cfg.format,
      slot: cfg.slot,
      name,
      dataUrl: canvas.toDataURL(mime, 0.92),
    }
    const res = await window.capi.credits.download(payload)
    if (!res?.ok) {
      if (errBox) errBox.textContent = res?.error?.message || 'No se pudo descargar la hoja.'
      return
    }
    if (res.data?.canceled) return
    toast('success', 'Hoja descargada', `${formatBytes(res.data?.size || 0)}`)
  } catch (err) {
    if (errBox) errBox.textContent = err?.message || 'Error al exportar la hoja.'
  } finally {
    if (btn) {
      btn.disabled = false
      btn.textContent = 'Descargar'
    }
  }
}

function ceApplyPalette(name) {
  const pal = CE_PALETTES[name]
  if (!pal) return
  $('#ceEndBg').value = pal.bg
  $('#ceEndText').value = pal.text
  $('#ceEndAccent').value = pal.accent
  ceRedraw()
}

function initCreditEditor() {
  const modal = $('#creditEditorModal')
  if (!modal) return
  $('#ceClose').addEventListener('click', closeCreditEditor)
  $('#ceCancel').addEventListener('click', closeCreditEditor)
  $('#ceSave').addEventListener('click', ceSaveSheet)
  $('#ceDownload')?.addEventListener('click', ceDownloadSheet)
  modal.addEventListener('mousedown', (e) => { if (e.target.id === 'creditEditorModal') closeCreditEditor() })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.hidden) { e.stopImmediatePropagation(); closeCreditEditor() }
  })

  $('#ceModeStart').addEventListener('click', () => {
    if (ce.slot === 'end') ce.endOffset = { offsetX: ce.offsetX, offsetY: ce.offsetY }
    ce.slot = 'start'
    $('#ceShowCover').checked = Boolean(ce.coverDataUrl || state.selectedWork?.coverUrl || state.selectedWork?.cover)
    ceSyncSlotUI()
  })
  $('#ceModeEnd').addEventListener('click', () => {
    if (ce.slot === 'start') {
      ce.byOrientation[ce.startOrientation] = {
        ...ce.byOrientation[ce.startOrientation],
        offsetX: ce.offsetX,
        offsetY: ce.offsetY,
        coverFrame: $('#ceCoverFrame')?.value || 'full',
        startBgMode: $('#ceStartBgMode')?.value || 'integrated',
      }
    }
    ce.slot = 'end'
    ceSyncSlotUI()
  })
  $('#ceStartOrientation')?.addEventListener('change', (e) => ceSwitchStartOrientation(e.target.value))
  $('#ceStartPreset')?.addEventListener('change', ceSyncStartExtrasUI)
  $('#ceStartShowLinks')?.addEventListener('change', ceSyncStartExtrasUI)
  $('#ceStartScanReset')?.addEventListener('click', () => {
    if ($('#ceStartScanName')) $('#ceStartScanName').value = ceActiveScanName()
    ceRedraw()
  })
  $('#cePresetSelect')?.addEventListener('change', (e) => {
    const hasSel = Boolean(e.target.value && ce.presets.some((p) => p.id === e.target.value))
    if ($('#cePresetApply')) $('#cePresetApply').disabled = !hasSel
    if ($('#cePresetDelete')) $('#cePresetDelete').disabled = !hasSel
  })
  $('#cePresetApply')?.addEventListener('click', () => {
    const id = $('#cePresetSelect')?.value
    const preset = ce.presets.find((p) => p.id === id)
    if (preset) ceApplyPresetConfig(preset)
  })
  $('#cePresetSave')?.addEventListener('click', ceSaveCurrentPreset)
  $('#cePresetDelete')?.addEventListener('click', ceDeleteSelectedPreset)

  $('#ceName').addEventListener('input', (e) => { e.target.dataset.touched = '1' })
  $('#cePosition').addEventListener('change', () => {
    $('#ceAfterPageWrap').hidden = ce.slot !== 'start' || $('#cePosition').value !== 'after'
  })

  $$('.ce-palette-btn').forEach((btn) => {
    btn.addEventListener('click', () => ceApplyPalette(btn.dataset.palette))
  })

  $('#ceAddLinkRow').addEventListener('click', () => {
    if (ce.linkRows.length >= CE_MAX_LINKS) return
    ce.linkRows.push({ enabled: true, type: 'web', label: 'Enlace', url: '' })
    ceRenderLinkRowsUI()
    ceRedraw()
  })
  $('#ceLinksSaveDefault')?.addEventListener('click', () => ceSaveDefaultLinks())
  $('#ceLinksLoadDefault')?.addEventListener('click', () => ceLoadDefaultLinks({ silent: false }))

  const redrawIds = [
    '#ceStartPreset', '#ceStartBgMode', '#ceStartStaffStyle', '#ceCoverFrame', '#ceStartTexture',
    '#ceStartScanName', '#ceHeading', '#ceAltHeading', '#ceStartAuthor', '#ceStartNote',
    '#ceStartShowLinks', '#ceShowScanLogo', '#ceShowScanName',
    '#ceShowChapter', '#ceAutoChapter', '#ceChapterPreview', '#ceAccent',
    '#ceEndPreset', '#ceEndRatio', '#ceEndTexture', '#ceEndBg', '#ceEndText', '#ceEndAccent',
    '#ceScanName', '#ceEndTagline', '#ceEndFooter',
    '#ceArtSide', '#ceArtScale', '#ceArtOpacity', '#ceArtVeil',
    '#ceEndAlign', '#ceEndSpacing', '#ceEndScale',
    '#ceShowCover', '#ceFormat', '#cePsdEditableText',
    '#ceStaffTl', '#ceStaffCl', '#ceStaffRd', '#ceStaffTy',
  ]
  for (const sel of redrawIds) {
    const n = $(sel)
    if (!n) continue
    n.addEventListener('input', () => { ceSyncRangeLabels(); ceRedraw() })
    n.addEventListener('change', () => { ceSyncRangeLabels(); ceRedraw() })
  }

  $('#ceCoverPick').addEventListener('click', async () => {
    const res = await window.capi.credits.pickImage()
    if (!res.ok || !res.data) return
    ce.customCover = true
    ce.coverDataUrl = await ceOptimizeDataUrl(res.data.dataUrl, 2400)
    $('#ceShowCover').checked = true
    ceRedraw()
  })
  $('#ceCoverReset').addEventListener('click', async () => {
    ce.customCover = false
    ce.coverDataUrl = null
    const coverUrl = state.selectedWork?.coverUrl || state.selectedWork?.cover || null
    if (coverUrl) ce.coverDataUrl = await ceFetchSafeDataUrl(coverUrl)
    ceRedraw()
  })
  $('#ceLogoPick').addEventListener('click', async () => {
    const res = await window.capi.credits.pickImage()
    if (!res.ok || !res.data) return
    ce.customLogo = true
    ce.logoDataUrl = await ceOptimizeDataUrl(res.data.dataUrl, 1024)
    ce.logoName = res.data.name
    $('#ceLogoName').textContent = res.data.name
    ceRedraw()
  })
  $('#ceLogoReset').addEventListener('click', async () => {
    ce.customLogo = false
    ce.logoDataUrl = null
    ce.logoName = ''
    $('#ceLogoName').textContent = 'Logo del scan activo'
    const avatarUrl = ceActiveScanAvatar()
    if (avatarUrl) ce.logoDataUrl = await ceFetchSafeDataUrl(avatarUrl)
    ceRedraw()
  })
  $('#ceStartBgArtPick')?.addEventListener('click', async () => {
    const res = await window.capi.credits.pickImage()
    if (!res.ok || !res.data) return
    ce.startBgArtDataUrl = await ceOptimizeDataUrl(res.data.dataUrl, 2400)
    ce.startBgArtName = res.data.name
    if ($('#ceStartBgArtName')) $('#ceStartBgArtName').textContent = res.data.name
    ceRedraw()
  })
  $('#ceStartBgArtClear')?.addEventListener('click', () => {
    ce.startBgArtDataUrl = null
    ce.startBgArtName = ''
    if ($('#ceStartBgArtName')) $('#ceStartBgArtName').textContent = 'Portada / fondo del preset'
    ceRedraw()
  })
  $('#ceStartBgColor')?.addEventListener('input', () => {
    if ($('#ceStartBgColor')) $('#ceStartBgColor').dataset.custom = '1'
    ceRedraw()
  })
  $('#ceStartTextColor')?.addEventListener('input', () => {
    if ($('#ceStartTextColor')) $('#ceStartTextColor').dataset.custom = '1'
    ceRedraw()
  })
  $('#ceStartColorsReset')?.addEventListener('click', () => {
    const pDef = CE_START_PRESET_DEFAULTS[$('#ceStartPreset')?.value || 'editorial-clean'] || CE_START_PRESET_DEFAULTS['editorial-clean']
    if ($('#ceStartBgColor')) {
      $('#ceStartBgColor').value = pDef.bg
      delete $('#ceStartBgColor').dataset.custom
    }
    if ($('#ceStartTextColor')) {
      $('#ceStartTextColor').value = pDef.text
      delete $('#ceStartTextColor').dataset.custom
    }
    ceRedraw()
  })
  $('#ceStartBgArtVeil')?.addEventListener('input', () => {
    ceSyncRangeLabels()
    ceRedraw()
  })
  $('#ceArtPick').addEventListener('click', async () => {
    const res = await window.capi.credits.pickImage()
    if (!res.ok || !res.data) return
    ce.artDataUrl = await ceOptimizeDataUrl(res.data.dataUrl, 2400)
    ce.artName = res.data.name
    $('#ceArtName').textContent = res.data.name
    ceRedraw()
  })
  $('#ceArtClear').addEventListener('click', () => {
    ce.artDataUrl = null
    ce.artName = ''
    $('#ceArtName').textContent = 'Sin ilustración'
    ceRedraw()
  })
  $('#ceCenterBtn').addEventListener('click', () => {
    ce.offsetX = 0
    ce.offsetY = 0
    if (ce.slot === 'start') {
      ce.byOrientation[ce.startOrientation] = {
        ...ce.byOrientation[ce.startOrientation],
        offsetX: 0,
        offsetY: 0,
      }
    } else {
      ce.endOffset = { offsetX: 0, offsetY: 0 }
    }
    ceRedraw()
  })

  const canvas = $('#ceCanvas')
  canvas.addEventListener('pointerdown', (e) => {
    ce.dragging = true
    ce.dragStartX = e.clientX
    ce.dragStartY = e.clientY
    ce.dragBaseX = ce.offsetX
    ce.dragBaseY = ce.offsetY
    canvas.classList.add('dragging')
    canvas.setPointerCapture?.(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!ce.dragging) return
    const rect = canvas.getBoundingClientRect()
    const scaleX = rect.width ? (canvas.width / CE_RENDER_SCALE) / rect.width : 1
    const scaleY = rect.height ? (canvas.height / CE_RENDER_SCALE) / rect.height : 1
    ce.offsetX = Math.max(-200, Math.min(200, Math.round(ce.dragBaseX + (e.clientX - ce.dragStartX) * scaleX)))
    ce.offsetY = Math.max(-240, Math.min(240, Math.round(ce.dragBaseY + (e.clientY - ce.dragStartY) * scaleY)))
    if (ce.slot === 'start') {
      ce.byOrientation[ce.startOrientation] = {
        ...ce.byOrientation[ce.startOrientation],
        offsetX: ce.offsetX,
        offsetY: ce.offsetY,
      }
    } else {
      ce.endOffset = { offsetX: ce.offsetX, offsetY: ce.offsetY }
    }
    ceRedraw()
  })
  const stopDrag = () => {
    if (!ce.dragging) return
    ce.dragging = false
    canvas.classList.remove('dragging')
  }
  canvas.addEventListener('pointerup', stopDrag)
  canvas.addEventListener('pointercancel', stopDrag)
}
