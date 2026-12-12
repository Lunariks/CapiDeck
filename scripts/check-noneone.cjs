// Revisa que la integración de NoneOne esté completa en este árbol: `node scripts/check-noneone.cjs`.
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const problems = []
const check = (ok, msg) => { if (!ok) problems.push(msg) }

try {
  const nn = require('../src/main/platforms/noneone')
  for (const fn of ['status', 'signIn', 'signOut', 'withSession', 'listWorks', 'searchCatalog', 'listChapters', 'listGenres', 'createWork', 'uploadChapter']) {
    check(typeof nn[fn] === 'function', `noneone.js no exporta ${fn}() (¿es una versión vieja del archivo?)`)
  }
} catch (err) {
  problems.push(`noneone.js no carga: ${err.message}`)
}

const index = read('src/main/platforms/index.js')
check(/IDS = \[[^\]]*'noneone'/.test(index), "platforms/index.js: falta 'noneone' en IDS")
check(/const remote = \{[^}]*noneone/.test(index), 'platforms/index.js: noneone no está en `remote`')
check(/noneone: noneone\.status\(\)/.test(index), 'platforms/index.js: sessions() no incluye noneone')

const ipc = read('src/main/ipc/platforms.js')
check(!/listSeriesAndGenres|testNoneOneConnection/.test(ipc), 'ipc/platforms.js: quedan llamadas a funciones que ya no existen (listSeriesAndGenres/testNoneOneConnection)')
check(/noneone\.searchCatalog/.test(ipc), 'ipc/platforms.js: falta la búsqueda de obras de NoneOne')

const ui = read('src/renderer/js/platforms.js')
check(/\n  noneone: \{/.test(ui), 'renderer/js/platforms.js: noneone no está en PLATFORMS (no saldría en el menú)')
check(!/\$\('#account\w+'\)\.(val|attr|data)\(/.test(ui), 'renderer/js/platforms.js: quedan llamadas estilo jQuery (.val/.attr/.data) que rompen el panel de cuenta')
check(!/platformsStore|testNoneOneConnection/.test(ui), 'renderer/js/platforms.js: quedan restos del flujo antiguo de NoneOne')
check(/http:\/\/localhost:\*/.test(read('src/renderer/index.html')), 'index.html: la política de imágenes no permite http://localhost (portadas de NoneOne local)')

if (problems.length) {
  console.error(`NoneOne: ${problems.length} problema(s)\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log('NoneOne: integración completa.')
