---
name: uploader-mangation
description: Reglas y flujo de subida a Mangation en CapiDeck (cookie __Host-manga_session, conversión WebP con caché, envío único <= 200 MB y verificación post-corte).
---

# Uploader Mangation (CapiDeck)

Usa esta skill al modificar `src/main/platforms/mangation.js`, el convertidor `src/main/webp.js`, su integración en `src/main/platforms/index.js` o `src/renderer/js/newwork-alt.js`.

## Flujo y arquitectura
- **Autenticación:** `POST /api/auth/login` en `api.mangation.com` (origen `creator.mangation.com`). Nunca guardes la contraseña: solo la cookie `__Host-manga_session` cifrada en `store` (`mangationCookie`). Si `Set-Cookie` la renueva, persístela en `onResponse`.
- **Endpoints clave:**
  - `GET /api/mangas/mine?ownerId`, `GET /api/genres` (caché 1 h), `POST /api/mangas` (multipart + portada obligatoria `<= 5 MB`, hasta 15 géneros).
  - `GET /api/mangas/:slug/chapters`, `POST /api/mangas/:slug/chapters` (multipart único con `number`, `title` y `pages` en orden), `DELETE /api/mangas/:slug/chapters/:id`.
- **Límites:** `MAX_CHAPTER_BYTES = 200 MB`, `MAX_COVER_BYTES = 5 MB`, `MAX_GENRES = 15`, `MAX_TITLE = 180`, `MAX_DESCRIPTION = 10000`.

## Reglas obligatorias
- **Conversión WebP:** pasa páginas por `src/main/webp.js` (caché 3 días en `%APPDATA%\CapiDeck\cache\webp`, lado máx. 16 383 px; si ya es WebP o el WebP pesa más que el original, conserva el menor). Anexa hojas de créditos **al final** antes de convertir a WebP.
- **Idempotencia ante cortes:** el capítulo viaja en una sola petición multipart; nunca reintentes a ciegas. Si la conexión se corta, consulta `listChapters` para confirmar si llegó antes de reportar error.
- **Capacidades UI:** Mangation solo soporta número y título (`caps: []`, sin programación ni avisos).
- **Diagnóstico:** registra eventos en `diagnostics` sin exponer la cookie.

## Verificación
- Ejecuta `node --check src/main/platforms/mangation.js`, `npm run check` y `node --test test/platforms.test.js`.
