---
name: uploader-capibara
description: Reglas de subida y gestión en Capibara Traductor vía API v1 oficial (URLs firmadas, joints, rate limits X-RateLimit-*, caché de claves 45 min y respeto a protecciones).
---

# Uploader Capibara (CapiDeck)

Usa esta skill al modificar `src/main/api.js`, `src/main/upload.js`, `src/main/works.js`, `src/main/joints.js`, `src/main/download.js` o `src/main/ipc/capibara.js`.

## Flujo y arquitectura
- **API v1 oficial únicamente:** usa la API key (`capi_…`) del scan activo desde el proceso principal (nunca expuesta al renderer). No uses endpoints internos ni login con contraseña web.
- **Subida en 4 pasos (`src/main/upload.js`):**
  1. Valida archivos (`1..500` páginas, `<= 40 MB` c/u).
  2. `POST /uploads` en lotes de `SIGN_BATCH = 100` para firmar URLs.
  3. `PUT` directo al almacenamiento (`UPLOAD_CONCURRENCY = 4`, sin reintentar `4xx`, solo URLs HTTPS válidas).
  4. `POST /works/:id/chapters` (o `POST /joints/:id/chapters` en joints) con claves en orden exacto de lectura y verificación posterior de páginas simples (`single`).
- **Caché de claves:** `uploadedKeys` conserva claves por `45 min` (`CACHE_TTL`); en lotes, `keepOnly` retiene solo las de capítulos fallidos/cancelados.

## Reglas obligatorias
- **Rate limits:** lee `X-RateLimit-Remaining`/`Reset`; si quedan `<= 3`, pausa hasta el reinicio del minuto. Ante `429` largo (límite por hora/día), devuelve `retryAfter` para pausar el lote con cuenta atrás.
- **Extras y joints:** los extras usan `extra: true` (numeración aparte `100000 + N`); en joints respeta roles (`viewer` bloqueado / `api.joint_viewer`) y maneja `quedoEnFicha` si otro scan ocupó el número.
- **Originales y créditos:** a Capibara siempre van los archivos originales (sin conversión WebP); anexa hojas de créditos **al final** respetando el orden de páginas.
- **No saltarse protecciones:** las páginas solo se leen con API v1 y permiso `chapters:write`.

## Verificación
- Ejecuta `node --check src/main/api.js src/main/upload.js`, `npm run check` y `npm test`.
