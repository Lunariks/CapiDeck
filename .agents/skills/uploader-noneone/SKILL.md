---
name: uploader-noneone
description: Reglas de subida por tandas a NoneOne sobre Vercel (noneone-pack.js WebP q0.8 <= 1800 px, lotes < 3.0 MB, flujo init/pages/finish y reanudación).
---

# Uploader NoneOne (CapiDeck)

Usa esta skill al modificar `src/main/platforms/noneone.js`, `src/main/utils/noneone-pack.js` o su manejo en `src/main/platforms/index.js`.

## Flujo y arquitectura
- **Autenticación:** `{ baseUrl, apiKey, scope, scanName }` guardado cifrado en `store` (`noneoneSession`) y enviado en la cabecera `X-CapiDeck-Key`. Base por defecto: `https://www.noneonescan.xyz`.
- **Endpoints clave:**
  - `GET /api/integrations/capideck/series` y `POST /api/integrations/capideck/series` (multipart: meta + cover).
  - `POST /api/integrations/capideck/chapters` (envío único cuando el cuerpo completo cabe bajo `SINGLE_MAX = 3.1 MB`).
  - Flujo por tandas (límite Vercel 4,5 MB por petición):
    1. `POST /api/integrations/capideck/chapters/init` → `{ uploadId, chapterId }`.
    2. `POST /api/integrations/capideck/chapters/:id/pages` en tandas `< BATCH_MAX` (`3.0 MB`).
    3. `POST /api/integrations/capideck/chapters/:id/finish` → `{ chapterId, ... }`.

## Reglas obligatorias
- **Empaquetado (`src/main/utils/noneone-pack.js`):** todas las páginas deben pasar por `packPages` (`WebP`, calidad `0.8`, ancho `<= 1800 px`, `force: true`). Nunca envíes originales sin convertir. Si una página supera `PAGE_LIMIT` (`3.0 MB`), aplica los escalones `STEPS` hasta bajar de límite o falla antes de subir (`noneone.page_too_large`, 413).
- **Orden y créditos:** anexa hojas de créditos (`src/main/credits.js`) **al final** antes de convertir a WebP.
- **Sin Temporal Dead Zone:** en `src/main/platforms/index.js`, declara toda variable antes de usarla y registra el avance de tandas con `diagnostics.info('noneone', ...)`.
- **Reanudación:** ante fallo de una tanda, reanuda desde la tanda fallida sin duplicar páginas ya aceptadas.

## Verificación
- Ejecuta `node --check src/main/platforms/noneone.js src/main/utils/noneone-pack.js src/main/platforms/index.js` y `npm run check`.
