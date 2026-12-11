/* eslint-env node */
/** NoneOne (noneone.com) - Plataforma propia con API unificada.
 *  Autenticación mediante header X-CapiDeck-Key.
 *  Base URL configurable en Ajustes (electron-store), por defecto http://localhost:3000.
 *
 *  Endpoints:
 *    GET  {baseUrl}/api/integrations/capideck/series   → { ok, series, genres }
 *    POST {baseUrl}/api/integrations/capideck/series   → { ok, series } (multipart: meta + cover)
 *    POST {baseUrl}/api/integrations/capideck/chapters → { ok, chapterId, ... } (multipart: meta + pages o zip)
 *
 *  Formato de respuesta estándar de la API:
 *    { ok: true, data: ... }   o   { ok: false, error: { code: string, message: string } }
 */
const { PlatformError, createClient, createPacer, multipart } = require('./http')
const { cancelled } = require('../util')
const diagnostics = require('../diagnostics')

const ID = 'noneone'
const LABEL = 'NoneOne'
const DEFAULT_BASE = 'http://localhost:3000'

let base = DEFAULT_BASE

const store = () => require('../store')

const client = createClient({
  id: ID,
  label: LABEL,
  base: () => base,
  pacer: createPacer({ concurrency: 3, minGapMs: 200 }),
  auth: (apiKey) => ({ 'X-CapiDeck-Key': apiKey }),
})

const request = client.request

/* ---------- Helpers de normalización ---------- */

function normSeries(s) {
  return {
    id: s.id || s.slug || null,
    slug: s.slug || '',
    title: s.title || '',
    type: s.type || null,
    status: s.status || null,
  }
}

function normGenre(g) {
  return { slug: g.slug || '', name: g.name || '' }
}

/* ---------- API pública ---------- */

/** Obtener obras y géneros de NoneOne. */
async function listSeriesAndGenres(key) {
  const body = await request({
    method: 'GET',
    path: `/api/integrations/capideck/series`,
  })
  if (!body || body.ok === false) {
    const msg = body?.error?.message || 'NoneOne no respondió con datos válidos'
    throw new PlatformError(msg, `${ID}.bad_response`, body?.error?.code || body?.status || 0, {
      serverMessage: body?.error?.message || null,
    })
  }
  const data = body.data || body
  const series = Array.isArray(data.series) ? data.series : (data.series ? [data.series] : [])
  const genres = Array.isArray(data.genres) ? data.genres : (data.genres ? [data.genres] : [])
  return { series: series.map(normSeries), genres: genres.map(normGenre) }
}

/** Crear una nueva obra en NoneOne. */
async function createSeries(key, fields, cover) {
  const meta = {
    title: String(fields.title || '').trim(),
    slug: String(fields.slug || '').trim() || null,
    altTitles: Array.isArray(fields.altTitles) ? fields.altTitles.map(String) : (String(fields.altTitles || '') ? [String(fields.altTitles)] : []),
    synopsis: String(fields.synopsis || '').trim(),
    type: String(fields.type || 'MANGA').trim().toUpperCase(),
    status: String(fields.status || 'ONGOING').trim().toUpperCase(),
    defaultReaderMode: String(fields.defaultReaderMode || 'CASCADE').trim().toUpperCase(),
    genreSlugs: Array.isArray(fields.genreSlugs) ? fields.genreSlugs.map(String) : [],
    author: String(fields.author || '').trim() || null,
    artist: String(fields.artist || '').trim() || null,
    releaseYear: Number(fields.releaseYear || 0) || null,
  }

  const formParts = []
  formParts.push({ name: 'meta', value: JSON.stringify(meta) })

  if (cover && cover.path) {
    const f = await filePart('cover', cover)
    formParts.push(f)
  }

  const form = multipart(formParts)

  const body = await request({
    method: 'POST',
    path: `/api/integrations/capideck/series`,
    form,
  })

  if (!body?.ok) {
    const msg = body?.error?.message || 'NoneOne no creó la obra'
    throw new PlatformError(msg, `${ID}.create_failed`, body?.error?.code || body?.status || 0, {
      serverMessage: body?.error?.message || null,
    })
  }

  return { ok: true, series: body.data || normSeries(body) }
}

/** Subir un capítulo a NoneOne. */
async function uploadChapter(key, { seriesId, chapter, pages = [], zipFile }) {
  const meta = {
    seriesId: String(seriesId),
    Number: Number(chapter.number),
    volume: chapter.volume != null ? Number(chapter.volume) : 1,
    title: String(chapter.title || '').trim() || null,
    translatorNotes: String(chapter.translatorNotes || '').trim() || null,
    credits: chapter.credits || { Traductor: '' },
    publishImmediately: Boolean(chapter.publishImmediately),
    notifyDiscord: Boolean(chapter.notifyDiscord),
  }

  const formParts = []
  formParts.push({ name: 'meta', value: JSON.stringify(meta) })

  if (zipFile && zipFile.path) {
    const f = await filePart('zip', zipFile)
    formParts.push(f)
  } else if (pages && pages.length > 0) {
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i]
      if (p.path) {
        const f = await filePart(`page${i + 1}`, p)
        formParts.push(f)
      }
    }
  }

  const form = multipart(formParts)

  const body = await request({
    method: 'POST',
    path: `/api/integrations/capideck/chapters`,
    form,
  })

  if (!body?.ok) {
    const msg = body?.error?.message || 'NoneOne no subió el capítulo'
    throw new PlatformError(msg, `${ID}.upload_failed`, body?.error?.code || body?.status || 0, {
      serverMessage: body?.error?.message || null,
    })
  }

  return {
    ok: true,
    chapterId: body.data?.chapterId || body?.id || null,
    seriesId: body.data?.seriesId || seriesId,
    number: body.data?.number || chapter.number,
    pagesProcessed: body.data?.pagesProcessed || 0,
    discordNotified: body.data?.discordNotified || false,
  }
}

/** Obtener la base URL configurada. */
function getBase() {
  return base
}

/** Establecer la base URL (usualmente desde los ajustes). */
function setBase(url) {
  base = url || DEFAULT_BASE
}

/** Obtener la información de la plataforma (para el menú). */
function info() {
  return {
    types: ['manga', 'manhwa', 'manhua', 'oneshot'],
    statuses: ['ONGOING', 'COMPLETED', 'HIATUS', 'CANCELLED'],
  }
}

module.exports = {
  ID,
  LABEL,
  getBase,
  setBase,
  listSeriesAndGenres,
  createSeries,
  uploadChapter,
  info,
}