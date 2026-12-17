/** Hojas de créditos: elegir, ordenar y quitar (Ajustes). */
const { dialog } = require('electron')
const mainWindow = require('../window')
const credits = require('../credits')
const { IMAGE_EXTS } = require('../files')
const { handle } = require('./core')

const asList = (paths) => (Array.isArray(paths) ? paths.map(String) : [])

function register() {
  handle('credits:list', async () => ({ list: credits.list(), max: credits.MAX_SHEETS }))
  handle('credits:pick', async () => {
    const res = await dialog.showOpenDialog(mainWindow.getWindow(), {
      title: 'Elige las hojas de créditos',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Imágenes', extensions: IMAGE_EXTS }],
    })
    return res.canceled ? { list: credits.list(), added: 0, skipped: [] } : credits.add(res.filePaths)
  })
  handle('credits:add', async (paths) => credits.add(asList(paths)))
  handle('credits:remove', async (id) => ({ list: credits.remove(String(id)) }))
  handle('credits:move', async (id, delta) => ({ list: credits.move(String(id), Number(delta)) }))
}

module.exports = { register }
