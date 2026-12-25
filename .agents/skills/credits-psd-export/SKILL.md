---
name: credits-psd-export
description: Reglas para generar y exportar hojas de créditos en PSD v1 editable en CapiDeck (PackBits RLE, capas nombradas, bloques TySh/EngineData y sincronización UI).
---

# Credits PSD Export (CapiDeck)

Usa esta skill al modificar `src/main/psd-writer.js`, `src/main/credits.js`, `src/renderer/js/credits.js` o las pruebas de PSD en `test/`.

## Arquitectura del escritor PSD (`src/main/psd-writer.js`)
- **Formato:** Adobe Photoshop PSD v1 puro en Node (RGB 8 bits, 4 canales RGBA, `MAX_DIM = 8192`, `ResolutionInfo` 300 PPI), compresión **PackBits RLE** por scanline y nombres Unicode (`luni`).
- **Capas de texto editables (`TySh`):** cada capa de texto editable escribe descriptor `TxLr` + `EngineData` compatible con Photoshop y Photopea, y **siempre** conserva sus píxeles RGBA como respaldo visual.
- **Sin `Txt2` global:** no emitas la caché global `Txt2` para evitar corrupción entre visores.
- **Fallback raster:** textos con `strokeText`, rellenos no sólidos (degradados/patrones) o texto rotado deben quedar rasterizados y reportarse en `rasterFallback`.

## Reglas de gestión de hojas (`src/main/credits.js` y UI)
- **Límites y alcances:** máximo `MAX_SHEETS = 3` hojas por sección (`start` | `end`) y alcance (`scan` | `work`), hasta `MAX_PRESETS = 30` presets reutilizables; copias guardadas en `%APPDATA%\CapiDeck\credits`.
- **Posición:** las hojas de inicio permiten `first` o `after` página `N`; las finales siempre van fijas al final (`last`).
- **Sincronización UI (`src/renderer/js/credits.js`):** mantén siempre sincronizados `#prefCreditsDefault` y `#creditsToggle`.
- **CSP estricta:** respeta `style-src 'self'` (sin estilos inline ni `.style.`).

## Verificación
- Ejecuta `node --check src/main/psd-writer.js src/main/credits.js src/renderer/js/credits.js`, `npm run check` y las pruebas de créditos/PSD (`node --test test/credits.test.js` o `npm test`).
