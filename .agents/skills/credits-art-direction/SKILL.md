---
name: credits-art-direction
description: Reglas de dirección artística y composición para hojas de créditos iniciales y finales en CapiDeck (canvas, presets, logos sin marco y jerarquía tipográfica).
---

# Credits Art Direction (CapiDeck)

Usa esta skill al modificar presets, layouts, tipografía, contrastes o logos en el editor de créditos (`credit-editor.js`, `credits.css`, `index.html`).

## Reglas de composición
- **Safe zones y proporciones:** respeta márgenes de seguridad en **Vertical** (`1600×2240`) y **Horizontal** (`2560×1440`). Nada de staff, enlaces ni `CAP. X` debe tocar el borde ni invadir el área principal de la portada.
- **Títulos y textos sin truncar:** evita `...`/`…` en títulos principales, alternativos, nombre del scan, llamada y pie de finales (`ceFitWrappedText` / `ceFitSingleLine`); ajusta escala con piso legible y salto controlado, manteniendo coherencia con las capas `TySh` del PSD.
- **Centrado geométrico:** en `geo-panels`, centra `CAP. X` (y su nota opcional) respecto al centro visual real del polígono banderín, no al borde de la caja.
- **Presets vigentes y variantes editoriales:** no reescribas el layout base de los 5 presets de inicio ni de los 2 presets de finales existentes; agrega nuevas estéticas como presets opt-in (en inicio: `poster-skew-cards`, `split-staff-avatars` con divisor inclinado y avatares opcionales por rol, y `fullbleed-overlay` a sangre con velo inferior; en finales: `editorial-colophon` impreso), manteniendo 100% compatibilidad con `TySh` y enlaces fijos persistentes.

## Marca y logos del scan
- **Toggles independientes:** soporta mostrar/ocultar logo y nombre por separado en inicio y finales.
- **Solo logo:** agranda el encuadre sin marco (`frameless`) asumiendo que el logo puede incluir el nombre integrado; prioriza logo completo antes que monograma (`N`).
- **Solo nombre:** sube peso, escala y contraste sin añadir cajas o bordes extra.
- **Ambos activos:** mantén separación limpia y sin solapes.

## Contraste y restricciones técnicas
- **Legibilidad sobre arte:** aplica velos, viñetas o contornos (`strokeText`) suaves cuando el fondo difuminado, integrado o arte de fondo personalizado (`startBgArtDataUrl` + `startBgArtVeil`) compita con el texto.
- **Overrides de color en inicio:** `startBgColor` y `startTextColor` son opcionales (vacíos por defecto para preservar cada preset) y deben reflejarse con paridad exacta en capas `TySh` del PSD.
- **CSP y estilos:** respeta `style-src 'self'` (sin estilos inline, `.style.` ni `<style>` inyectado).