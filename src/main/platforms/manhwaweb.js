/**
 * ManhwaWeb: PLATAFORMA EN PAUSA.
 *
 * El borrador anterior quedó con funciones mezcladas y sin uploadChapter, normUser, normWork ni
 * normChapter, así que no se podía cargar. Se conserva tal cual en manhwaweb.wip.txt (no se carga)
 * para rehacerlo con calma. Mientras tanto este módulo existe solo para que la app arranque.
 */
const { PlatformError } = require('./http')

const ID = 'manhwaweb'
const LABEL = 'ManhwaWeb'

const unavailable = () => new PlatformError('ManhwaWeb no está disponible por el momento.', `${ID}.unavailable`, 503)
const fail = async () => { throw unavailable() }

const status = () => ({ loggedIn: false, user: null, expiresAt: null })

module.exports = {
  ID,
  LABEL,
  status,
  signIn: fail,
  signOut: () => true,
  withSession: fail,
  listWorks: fail,
  listChapters: fail,
  createWork: fail,
  uploadChapter: fail,
  listGenres: () => [],
}
