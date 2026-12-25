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

## Agent skills

### Issue tracker

Local Markdown tickets in `docs/tickets/` and specs in `docs/specs/`. Before closing any ticket, run `npm run check` and `npm test`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` at repo root on demand, ADRs in `docs/adr/`, specs in `docs/specs/`). See `docs/agents/domain.md`.

### Project skills

- `uploader-lectorxd`: subida por chunks, OAuth/Cloudflare y programación MX (`.agents/skills/uploader-lectorxd/SKILL.md`).
- `uploader-mangation`: cookie `__Host-manga_session`, WebP y envío único `<= 200 MB` (`.agents/skills/uploader-mangation/SKILL.md`).
- `uploader-capibara`: API v1, URLs firmadas, joints, rate limits y caché 45 min (`.agents/skills/uploader-capibara/SKILL.md`).
- `uploader-noneone`: `noneone-pack.js` (WebP q0.8 `<= 1800 px`) y tandas `< 3.0 MB` (`.agents/skills/uploader-noneone/SKILL.md`).
- `credits-psd-export`: PSD v1 PackBits RLE, bloques `TySh` y gestión de hojas (`.agents/skills/credits-psd-export/SKILL.md`).
- `credits-art-direction`: dirección artística, canvas, presets y logos sin marco (`.agents/skills/credits-arts-direction/SKILL.md`).
