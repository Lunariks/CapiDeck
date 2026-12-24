cd C:\CapiTest
@'
# AGENTS.md — CapiDeck (C:\CapiTest)

## Proyecto
- App de escritorio Electron para subir capítulos a NoneOne, CapibaraTraductor, LectorXD, ManhwaWeb y MangaDex.
- Empaquetado en Windows con `npx electron-builder` cuando corresponda.

## Reglas de terminal (Windows PowerShell 5.1)
- Usar `;` como separador (nunca `&&`).
- Usar `-LiteralPath` y `Set-Content -Encoding UTF8` para texto con acentos.

## Convenciones obligatorias
- Orden de páginas: respetar el orden exacto de la lista y anexar hojas de créditos (`src/main/credits.js`) **al final** antes de convertir a WebP.
- En `src/main/platforms/index.js`: no usar variables antes de declararlas (Temporal Dead Zone) y registrar logs claros con `diagnostics.info(scope, message)`.
- NoneOne (Vercel): usar `noneone-pack.js` (WebP calidad 0.8, ancho <= 1800 px) y envío por tandas `< 3.0 MB` (`BATCH_MAX`).
- Hojas de créditos (`src/renderer/js/credits.js`): mantener sincronizados `#prefCreditsDefault` y `#creditsToggle`.

## Verificación antes de cerrar tarea
1. Revisar sintaxis de los archivos `.js` modificados con `node --check <archivo>`.
2. Confirmar que los cambios no rompen el flujo de subida por tandas ni el log en Diagnóstico.
'@ | Set-Content -LiteralPath "AGENTS.md" -Encoding UTF8; Write-Output "Creado: C:\CapiTest\AGENTS.md"