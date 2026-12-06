#!/usr/bin/env node
'use strict';

/**
 * CapiDeck v1.6.0 — aislamiento de vistas MangaDex / plataformas propias.
 *
 * Ejecutar desde la raíz del repositorio:
 *   node scripts/patch-platform-view-isolation.cjs
 *
 * Modifica:
 *   src/renderer/js/platforms.js
 *   src/renderer/index.html
 *   src/renderer/css/platforms.css
 *
 * El script falla sin sobrescribir si no encuentra exactamente los bloques
 * esperados, para evitar aplicar el parche sobre una versión incompatible.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = process.cwd();

function read(relativePath) {
  const absolutePath = path.join(ROOT, relativePath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`No existe el archivo: ${relativePath}`);
  }
  return { absolutePath, content: fs.readFileSync(absolutePath, 'utf8') };
}

function replaceExactlyOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first === -1) {
    if (source.includes(after)) return source; // ya aplicado
    throw new Error(`No se encontró el bloque esperado (${label}). No se modificó ese archivo.`);
  }
  if (source.indexOf(before, first + before.length) !== -1) {
    throw new Error(`El bloque (${label}) aparece más de una vez. Abortando por seguridad.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function writeIfChanged(relativePath, original, updated) {
  if (original === updated) {
    console.log(`✓ Sin cambios (ya aplicado): ${relativePath}`);
    return;
  }
  fs.writeFileSync(path.join(ROOT, relativePath), updated, 'utf8');
  console.log(`✓ Actualizado: ${relativePath}`);
}

// 1. platforms.js — no asignar display:block a las tarjetas MangaDex.
//    El atributo hidden conserva el display/grid/flex de cada componente.
{
  const file = 'src/renderer/js/platforms.js';
  const data = read(file);

  const oldBlock = `  // Mostrar/ocultar formulario MangaDex según la plataforma activa
  const isMangadex = state.platform === 'mangadex'
  $('#mangaWorkCombo').toggle(isMangadex)
  $('#mangaWorkInfo').toggle(isMangadex)
  $('#mangaWorkCombo ~ .mangadex-only[data-cap="mangadex-chapter"]').toggle(isMangadex)

  // Para plataformas que no son MangaDex, ocultar el formulario MangaDex
  $$('.mangadex-only').forEach(el => {
    if (state.platform !== 'mangadex') el.style.display = 'none'
  })
  if (isMangadex) {
    $$('.mangadex-only').forEach(el => el.style.display = 'block')
  }
  `;

  const newBlock = `  // Aislar los formularios por plataforma.
  // MangaDex tiene su propio selector de obra y sus propias tarjetas.
  // Las demás plataformas conservan su selector/creación de obras.
  // Usar hidden evita sobrescribir el display (grid/flex/block) definido por CSS.
  const isMangadex = state.platform === 'mangadex'
  $('#platformWorkCard').hidden = isMangadex
  $$('.mangadex-only').forEach((el) => { el.hidden = !isMangadex })
  `;

  const updated = replaceExactlyOnce(data.content, oldBlock, newBlock, 'renderPlatform() MangaDex visibility');
  writeIfChanged(file, data.content, updated);
}

// 2. index.html — identificar la tarjeta de selector de obras compartida
//    para poder ocultarla exclusivamente cuando la plataforma activa sea MangaDex.
{
  const file = 'src/renderer/index.html';
  const data = read(file);

  const oldBlock = `      <!-- Obra -->
      <div class="card">`;

  const newBlock = `      <!-- Selector de obra de las plataformas con catálogo propio -->
      <div class="card platform-work-card" id="platformWorkCard">`;

  const updated = replaceExactlyOnce(data.content, oldBlock, newBlock, 'tarjeta genérica de selección de obra');
  writeIfChanged(file, data.content, updated);
}

// 3. platforms.css — reglas de hidden y layout resiliente para MangaDex.
{
  const file = 'src/renderer/css/platforms.css';
  const data = read(file);
  const marker = '/* PATCH: aislamiento de vistas y layout MangaDex (v1.6.0) */';

  let updated = data.content;
  if (!updated.includes(marker)) {
    updated = updated.trimEnd() + `

${marker}
/* hidden debe prevalecer sobre las reglas display de .card, .grid y otros componentes. */
#platformWorkCard[hidden],
.mangadex-only[hidden] {
  display: none !important;
}

/* Evita que labels, notas y controles ensanchen las tarjetas de MangaDex. */
body[data-platform="mangadex"] .mangadex-only .grid-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
}

body[data-platform="mangadex"] .mangadex-only .field,
body[data-platform="mangadex"] .mangadex-only .option,
body[data-platform="mangadex"] .mangadex-only .card-head,
body[data-platform="mangadex"] .mangadex-only .card-head > div {
  min-width: 0;
  max-width: 100%;
}

body[data-platform="mangadex"] .mangadex-only .label {
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  gap: 4px 6px;
  overflow-wrap: anywhere;
}

body[data-platform="mangadex"] .mangadex-only .hint,
body[data-platform="mangadex"] .mangadex-only .option-title,
body[data-platform="mangadex"] .mangadex-only .option-desc {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: normal;
}

body[data-platform="mangadex"] .mangadex-only input:not([type="checkbox"]):not([type="radio"]),
body[data-platform="mangadex"] .mangadex-only select {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

@media (max-width: 520px) {
  body[data-platform="mangadex"] .mangadex-only .grid-2 {
    grid-template-columns: minmax(0, 1fr);
  }
}
`;
  }
  writeIfChanged(file, data.content, updated);
}

// 4. Verificación sintáctica obligatoria de los JavaScript modificados.
const jsFiles = ['src/renderer/js/platforms.js'];
for (const jsFile of jsFiles) {
  const result = spawnSync(process.execPath, ['--check', jsFile], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout || '');
    throw new Error(`Falló node --check: ${jsFile}`);
  }
  console.log(`✓ node --check ${jsFile}`);
}

console.log('\nParche aplicado. Prueba visual recomendada:');
console.log('1. LectorXD / Capibara / Mangation: debe aparecer el selector de obra propio.');
console.log('2. MangaDex: debe desaparecer #platformWorkCard y aparecer solo .mangadex-only.');
console.log('3. Cambiar repetidamente entre MangaDex y LectorXD: sin tarjetas duplicadas ni estilos inline persistentes.');
