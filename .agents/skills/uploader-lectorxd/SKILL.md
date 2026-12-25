---
name: uploader-lectorxd
description: Reglas y flujo de subida de capítulos a LectorXD en CapiDeck (OAuth + Cloudflare, tandas de 4 páginas, programación America/Mexico_City y manejo de duplicados).
---

# Uploader LectorXD (CapiDeck)

Usa esta skill al modificar `src/main/platforms/lectorxd.js`, su registro en `src/main/platforms/index.js`, sus pruebas en `test/platforms.test.js` o sus capacidades en `src/renderer/js/platforms.js`.

## Flujo y arquitectura
- **Autenticación:** OAuth (Google/Discord) + cookie `cf_clearance` mediante ventana Electron; se guardan `cookie` (`auth_session`, `has_session`, `cf_clearance`) y `userAgent` cifrados en `store` (`lectorxdSession`). Ante `401`/`403` marca sesión vencida para reautenticar.
- **Endpoints clave:**
  - `GET /api/user/me` → usuario y grupos del scan.
  - `GET /api/groups/:groupSlug/mangas` (fallback `/api/mangas`) y `GET /api/mangas/:mangaId/chapters`.
  - `POST /api/groups/:groupSlug/upload-chapter` (multipart en 3 fases):
    1. `action=init` (`mangaId`, `chapter`, `title?`, `scheduledFor?`) → `{ chapterId }`.
    2. `action=chunk` (`chapterId`, `startIndex`, `pages[]` en bloques de `CHUNK_SIZE = 4`) → `{ pageUrls, pageDimensions }`.
    3. `action=finish` (`chapterId`, `pageUrls`, `pageDimensions`, `mangaId`, `chapter`, `title?`, `scheduledFor?`) → `{ chapter }`.
- **Límites:** `MAX_CHAPTER_BYTES = 250 MB`.

## Reglas obligatorias
- **Programación:** convierte fechas ISO a hora local `America/Mexico_City` (`YYYY-MM-DDTHH:mm` vía `toMexicoCityLocal`) solo cuando `publishAt`/`scheduledFor` esté presente; en publicación inmediata no envíes `scheduledFor` vacío.
- **Orden de páginas y créditos:** respeta el orden exacto de la lista y anexa hojas de créditos (`src/main/credits.js`) **al final** antes de empaquetar/subir.
- **Logs y diagnóstico:** usa `diagnostics.info('lectorxd', ...)` / `warn` sin registrar cookies ni tokens.
- **Obra nueva:** LectorXD abre el panel web del grupo en el navegador; no inventes creación local sin API oficial.

## Verificación
- Ejecuta `node --check src/main/platforms/lectorxd.js`, `npm run check` y `node --test test/platforms.test.js`.
