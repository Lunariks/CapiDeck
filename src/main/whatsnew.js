/**
 * Ventana «Novedades»: muestra las notas del release de la versión instalada, en una ventana aparte
 * para no tapar la interfaz. Se abre sola una vez después de actualizar (no en la primera
 * instalación) y desde «Ajustes → Ver novedades». Las notas se leen de GitHub o de las notas
 * locales si es una versión personalizada.
 */
const path = require('node:path')
const { app, BrowserWindow, nativeTheme, shell } = require('electron')
const store = require('./store')
const diagnostics = require('./diagnostics')
const { releaseNotes } = require('./markdown')
const { newer, RELEASES_URL } = require('./updater')

const API = 'https://api.github.com/repos/Lunariks/CapiDeck/releases/tags'
const SHOW_DELAY_MS = 1500
const RENDERER = path.join(__dirname, '..', 'renderer')
const BACKGROUND = { dark: '#0a0a0d', light: '#f3f5f8' }

const LOCAL_NOTES = {
  '1.8.2': {
    title: 'CapiDeck v1.8.2: ManhwaWeb, editor de créditos y exportación PSD',
    publishedAt: '2026-12-24T00:00:00Z',
    body: [
      '### ManhwaWeb',
      '- **Integración completa:** búsqueda y resolución real de obras (incluyendo slug o ID), snapshot de obra y compresión preventiva a **6 MB** por página antes de enviar lotes.',
      '- **Discord:** portada incluida en los avisos de ManhwaWeb y diseño más limpio sin emojis decorativos.',
      '',
      '### Editor de hojas de créditos',
      '- **Inicio y finales:** posiciones configurables por hoja (`Primera página` / `Después de la página X` en inicio; `Última página` fija en finales) y orden exclusivo en **Ajustes**.',
      '- **5 estilos de inicio** en **Vertical** (`1600×2240`) y **Horizontal** (`2560×1440`), logo del scan sin marco con toggles independientes de logo/nombre y título sin elipsis.',
      '- **Resolución prioritaria de logo** para **Capibara**, **LectorXD** y **NoneOne** (respetando logos subidos manualmente).',
      '',
      '### Exportación PSD y presets',
      '- Exportación **PSD a 300 PPI** con capas individuales por elemento y texto editable (`TySh`), además de descarga en **WebP** y **PNG**.',
      '- **Presets reutilizables** por orientación y mejora visual de los menús desplegables en tema oscuro y claro.',
      '',
      '### MangaDex',
      '- **Pausado temporalmente** en la interfaz por cambios de API/permisos de Personal Client; el módulo de subida y rollback permanece integrado para reactivarse más adelante.',
    ].join('\n'),
  },
  '1.8.1': {
    title: 'CapiDeck v1.8.1: las hojas de créditos ya se suben',
    publishedAt: '2026-12-19T00:00:00Z',
    body: [
      '### Correcciones',
      '- **Hojas de créditos:** corregido el fallo por el que no se añadían al subir un capítulo aunque el interruptor estuviera encendido.',
      '- El registro (Ajustes → Ver registro) indica ahora si las hojas se adjuntaron o por qué no.',
    ].join('\n'),
  },
  '1.8.0': {
    title: 'CapiDeck v1.8.0: hojas de créditos y aviso de Discord más limpio',
    publishedAt: '2026-12-17T00:00:00Z',
    body: [
      '### Hojas de créditos',
      '- **Guárdalas una vez, úsalas siempre:** en Ajustes agrega hasta 3 hojas (créditos, avisos, mensajes del scan) y ordénalas.',
      '- En el bloque **Publicación** hay un interruptor para añadirlas solas al final del capítulo, sin meterlas a mano. Funciona en una subida, en varios capítulos y en todas las plataformas.',
      '- «Añadirlas por defecto» decide si el interruptor arranca encendido.',
      '',
      '### Aviso de Discord',
      '- Diseño más simple: título, nota, una sola línea «Leer en…» con todas las plataformas, formato y estado, y la portada en grande.',
      '- Sigue incluyendo varias plataformas, el capítulo y tu nota.',
    ].join('\n'),
  },
  '1.7.3': {
    title: 'CapiDeck v1.7.3: NoneOne recuerda el último capítulo y avisos más claros',
    publishedAt: '2026-12-16T00:00:00Z',
    body: [
      '### NoneOne',
      '- **Número de capítulo automático:** CapiDeck detecta el último capítulo de la obra y sugiere el siguiente. Si el servidor no lo informa, recuerda el último que subiste desde la app.',
      '',
      '### Avisos de Discord',
      '- Diseño más limpio: título con 🆕, línea «Disponible en N plataformas» cuando hay varias, y formato y estado en una fila.',
      '- La nota o comentario se mantiene igual.',
    ].join('\n'),
  },
  '1.7.2': {
    title: 'CapiDeck v1.7.2: enlace de NoneOne en los avisos de Discord',
    publishedAt: '2026-12-16T00:00:00Z',
    body: [
      '### Avisos de Discord',
      '- **NoneOne en los avisos:** el anuncio de un capítulo incluye ahora «Leer en NoneOne →», que abre el capítulo; si subes varios, abre la obra.',
      '- Si subes solo a NoneOne, el aviso también lleva la portada, el formato y el estado de la obra.',
    ].join('\n'),
  },
  '1.7.1': {
    title: 'CapiDeck v1.7.1: NoneOne, subida por tandas y modo Scan',
    publishedAt: '2026-12-14T00:00:00Z',
    body: [
      '### NoneOne dentro de CapiDeck',
      '- **Nueva plataforma:** sube capítulos a NoneOne (noneonescan.xyz) y crea obras desde la app. Solo necesitas la **API key** de tu panel de Scan o de administración: la URL ya viene precargada.',
      '- **Modo Scan:** con una key de Scan solo ves las obras aprobadas de tu scan (o vinculadas a él). La app muestra quién está conectado: «@usuario · Scan: nombre» (o «· Admin»).',
      '- **Portadas y listas** de obras y capítulos, con búsqueda en el catálogo y último capítulo.',
      '',
      '### Subida más fiable',
      '- **Compresión automática** a WebP (calidad 80, hasta 1800 px de ancho) para cada página; si una pesa más de 3 MB se recomprime con menos calidad o ancho.',
      '- **Subida por tandas** (máx. 3 MB por envío): un capítulo grande ya no da error 413. Cada petición se reintenta si falla la red.',
      '- Si se corta a mitad de un capítulo, el siguiente intento **continúa desde la tanda que falló** en lugar de empezar de cero.',
      '- Mensajes claros cuando una página o el paquete siguen siendo demasiado grandes.',
      '',
      '### Apariencia',
      '- **Tema de NoneOne** con los colores de su web (negro y ámbar) y su logo en la barra superior, el menú de plataformas y «También a…». Incluye modo claro.',
      '',
      '### Instalador y marca',
      '- El instalador y su desinstalador ahora se llaman **CapiDeck** y muestran el ícono actual, con el banner en ámbar.',
      '- «CapiUploader» pasó a «CapiDeck» en la app, los avisos de actualización y la documentación. Tus scans y ajustes se conservan.',
      '- **Soporte:** noneonescan@proton.me. El README suma una sección de créditos al proyecto base, CapiUploader.',
    ].join('\n'),
  },
  '1.6.0': {
    title: 'CapiDeck v1.6.0: ManhwaWeb, segundo plano y nuevo aviso de Discord',
    publishedAt: '2026-12-06T00:00:00Z',
    body: [
      '### ManhwaWeb dentro de CapiDeck',
      '- **Inicio de sesión** con la ventana de ManhwaWeb: la sesión se guarda cifrada y solo se pide de nuevo si vence.',
      '- **Subida de capítulos** desde la app. ManhwaWeb los deja en «Aprobación» hasta que un administrador los revisa, así que no aparecen al instante.',
      '- **Obras:** el selector busca también en el catálogo de ManhwaWeb (no solo en la lista cargada) y muestra portadas y el último capítulo.',
      '- **Avisos de Discord** y bloque de Publicación también en ManhwaWeb.',
      '',
      '### Avisos de Discord',
      '- **Nuevo diseño:** una línea por plataforma («Leer en Capibara →», «Leer en LectorXD →», «Leer en ManhwaWeb →»), con el título de la obra enlazado, formato, estado y portada.',
      '- ManhwaWeb enlaza a la ficha de la obra.',
      '',
      '### Segundo plano',
      '- **Al cerrar la ventana,** CapiDeck puede quedarse en la bandeja para seguir enviando los avisos programados y no interrumpir subidas en curso.',
      '- Elige qué hacer en la ventana «¿Qué quieres hacer?» o déjalo fijo en **Ajustes → Seguir en segundo plano al cerrar / Preguntar al cerrar**.',
      '',
      '### Apariencia',
      '- **Logos** de Capibara, LectorXD y MangaDex en el menú de plataformas y en «También a…» (Capibara y LectorXD, también en la barra superior).',
      '- El menú de plataformas muestra 5 a la vez (de la sexta en adelante se desliza) y deja las no disponibles al final.',
      '- Tema de ManhwaWeb con su paleta (modo oscuro como el de Capibara, y modo claro propio).',
      '- Selector de color del borde del aviso, más claro.',
      '',
      '### MangaDex',
      '- La subida a MangaDex está lista, pero **no disponible por el momento**: el servidor de MangaDex no entrega todavía credenciales válidas para subir. Se activará cuando funcione.',
    ].join('\n'),
  },
  '1.5.1': {
    title: 'CapiDeck v1.5.1: avisos en Discord',
    publishedAt: '2026-12-05T00:00:00Z',
    body: [
      '### Avisos en Discord',
      '- **Aviso con tu diseño:** nombre, avatar, color, pie y rol del scan, con portada y enlaces (Ajustes → Discord).',
      '- **Un solo aviso por obra** al subir varios capítulos, y con todas las plataformas juntas.',
      '- **Programados:** el aviso sale a la hora de publicación si CapiDeck está abierto; se puede enviar o cancelar en Ajustes.',
      '- **Nota corta** y casilla «Anunciar en Discord» en cada subida.',
      '- Si Discord falla, la subida del capítulo sigue con normalidad.',
    ].join('\n'),
  },
  '1.5.0': {
    title: 'CapiDeck v1.5.0: LectorXD completo',
    publishedAt: '2026-12-04T00:00:00Z',
    body: [
      '### LectorXD dentro de CapiDeck',
      '- **Inicio de sesión y grupos:** entra con Discord o Google, elige tu grupo y publica desde la app, solo o con «También a…».',
      '- **Subida de capítulos:** de uno en uno o varios a la vez, con publicación programada.',
      '',
      '### Crear y vincular obras',
      '- **Nueva obra desde la app:** con portada, sinopsis, tipo y demografía. Se crea como borrador, en emisión y para todo público; lo demás se cambia en la web.',
      '- **Géneros de LectorXD:** el catálogo de la web, con buscador (hasta 30 por obra).',
      '- **Vincular obras existentes:** búscalas por nombre y pide acceso. La app muestra si quedó aprobado.',
      '',
      '### Conversión de imágenes',
      '- **Elige WebP o PNG** en Ajustes. WebP es el recomendado: PNG pesa más y algunas webs pueden volver a convertirlo.',
      '',
      '### Correcciones',
      '- Crear una obra en LectorXD ya no falla con «El título es obligatorio» ni con «Internal Server Error».',
      '- Las portadas del buscador ya no se ven gigantes.',
      '- La barra de progreso de «Varios capítulos» ya no pasa del 100 %.',
      '',
      '### Apariencia',
      '- Nuevo icono de CapiDeck.',
    ].join('\n'),
  },
  '1.4.4': {
    title: 'CapiDeck v1.4.4: LectorXD, programación y mejoras completas',
    publishedAt: '2026-12-03T00:00:00Z',
    body: [
      '### Nuevas funcionalidades en LectorXD',
      '- **Inicio de sesión e integración completos:** Inicia sesión con tu cuenta de LectorXD (vía Discord o Google), selecciona tu grupo de scanlation y publica capítulos directamente desde CapiDeck como plataforma principal o en modo multi-plataforma «También a…».',
      '- **Publicación programada en LectorXD:** Activa la tarjeta «3. Publicación» para elegir la fecha y hora de salida de cada capítulo, con intervalos entre capítulos. La conversión de zona horaria se ajusta automáticamente a `America/Mexico_City` para coincidir exactamente con el servidor de LectorXD.',
      '- **Creación de obras desde la app:** Desde «+ Nueva obra», accede directo al formulario de subida del grupo en LectorXD cuando la obra aún no está vinculada a tu cuenta.',
      '',
      '### Mejoras en numeración y detección',
      '- **Separación de total vs último capítulo:** Distinción clara entre el número total de capítulos publicados (`work.chapters`) y el último número (`work.lastChapter`), evitando bloqueos en obras con capítulos decimales (ej. `.5`) donde el último es 19 pero el total llega a 20.',
      '- **Lectura mejorada de obras sin capítulos previos:** El panel izquierdo muestra `Último cap. #N / CAPÍTULOS N` basándose en el último capítulo detectado, no solo en el conteo total.',
      '- **Reasignación automática al cambiar de plataforma:** Al cambiar entre Capibara y LectorXD con capítulos en cola, la app re-asigna los grupos hacia la obra predeterminada de la nueva plataforma y recalcula la sugerencia de numeración.',
      '',
      '### Mensajes de error claros y precisos',
      '- **Conservación de mensajes reales del servidor:** Ante rechazos HTTP 400/422 en LectorXD, la tarjeta muestra el mensaje exacto devuelto por el servidor en lugar de avisos genéricos de «capítulo ya existe», permitiendo identificar la causa real.',
      '- **Detección mejorada de capítulos duplicados:** La validación preventiva ahora extrae capítulos tanto del HTML estándar como de los bloques JSON/RSC de Next.js (`self.__next_f.push(...)`), devolviendo `{ id, number, title }` ordenados ascendentemente sin duplicados.',
      '',
      '### Mejoras de interfaz de usuario',
      '- **Tarjeta de programación desbloqueada:** Al seleccionar LectorXD, la sección «3. Publicación» se muestra con selector de fecha/hora y campo de intervalo, configurado para zona horaria `America/Mexico_City`.',
      '- **Numeración en encabezado de grupo:** El encabezado de cada grupo de obra muestra `último publicado #X` cuando corresponde, usando `work.lastChapter` como respaldo cuando `latestChapter()` es nulo pero la obra tiene capítulos.',
      '',
      '### Correcciones de errores',
      '- **Manejo HTTP 400 sin falsos positivos:** La lógica `formatStageError` ahora prioriza el error 409 (conflict) primero y, para HTTP 400, muestra el mensaje real del servidor a menos que indique explícitamente capítulo duplicado, eliminando avisos incorrectos como `[Inicio] (HTTP 400) Acción inválida`.',
      '- **Conversión de fecha programada:** `chapter.publishAt` (ISO UTC) se convierte automáticamente al formato `YYYY-MM-DDTHH:mm` (hora local sin zona) que espera el input `type="datetime-local"` del formulario de LectorXD.',
      '- **Validación de payload RSC/Next.js:** `parseChaptersFromHtml` ahora extrae capítulos de bloques `self.__next_f.push(...)` con campos `number`, `chapterNumber`, `slug`, `title`, combinados con la extracción HTML existente, deduplicados y ordenados ascendentemente.',
    ].join('\n'),
  },
}

let win = null

const theme = () => store.get('resolvedTheme') || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')

/** Notas del release de `version` (primero locales si existen, luego GitHub). */
async function notes(version) {
  const local = LOCAL_NOTES[version]
  if (local) {
    return {
      title: local.title || `CapiDeck ${version}`,
      html: releaseNotes(local.body),
      url: '',
      publishedAt: local.publishedAt || null,
    }
  }

  for (const tag of [`v${version}`, version]) {
    const res = await fetch(`${API}/${encodeURIComponent(tag)}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `CapiDeck/${version}` },
      signal: AbortSignal.timeout(10e3),
    })
    if (res.status === 404) continue
    if (!res.ok) throw new Error(`GitHub respondió ${res.status}.`)
    const r = await res.json()
    return { title: r.name || `CapiDeck ${version}`, html: releaseNotes(r.body), url: r.html_url, publishedAt: r.published_at }
  }
  return { title: `CapiDeck ${version}`, html: '', url: `${RELEASES_URL}/tag/v${version}`, publishedAt: null, missing: true }
}

/** Lo que pide la ventana al abrirse. */
async function data() {
  const version = app.getVersion()
  try {
    return { version, theme: theme(), ...(await notes(version)) }
  } catch (err) {
    diagnostics.warn('novedades', 'No se pudieron leer las notas del release.', err)
    return { version, theme: theme(), title: `CapiDeck ${version}`, html: '', url: `${RELEASES_URL}/tag/v${version}`, error: err.message }
  }
}

/** Abre (o enfoca) la ventana de novedades, junto a la principal. */
function open(parent) {
  if (win && !win.isDestroyed()) { win.focus(); return win }
  const t = theme()
  win = new BrowserWindow({
    width: 640,
    height: 720,
    minWidth: 480,
    minHeight: 420,
    parent: parent || undefined,
    show: false,
    title: 'Novedades de CapiDeck',
    backgroundColor: BACKGROUND[t] || BACKGROUND.light,
    autoHideMenuBar: true,
    icon: path.join(RENDERER, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'whatsnew.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.removeMenu()
  win.loadFile(path.join(RENDERER, 'whatsnew.html'))
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => { win = null })
  // Los enlaces de las notas se abren en el navegador; la ventana nunca navega a otro sitio.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  return win
}

/**
 * Al arrancar: si la versión cambió desde la última vez (una actualización, no la primera
 * instalación), abre las novedades. En desarrollo, CAPI_WHATSNEW_TEST=1 la abre siempre.
 */
function showIfUpdated(parent) {
  const current = app.getVersion()
  const last = store.get('lastVersionSeen')
  if (last !== current) store.set('lastVersionSeen', current)
  const forced = !app.isPackaged && process.env.CAPI_WHATSNEW_TEST === '1'
  if (!forced && !(last && newer(current, last))) return false
  diagnostics.info('novedades', `Actualizada de ${last || '¿?'} a ${current}: se muestran las novedades.`)
  setTimeout(() => open(parent), SHOW_DELAY_MS).unref?.()
  return true
}

const close = () => { if (win && !win.isDestroyed()) win.close() }

module.exports = { open, close, data, showIfUpdated }