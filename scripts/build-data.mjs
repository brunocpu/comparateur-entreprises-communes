// Génère `data/communes-2024.json`, l'artefact lu par le site, à partir des
// fichiers de l'Insee et de geo.api.gouv.fr (~239 Mo téléchargés, ~13 Mo retenus,
// ~2,5 Mo une fois compressés).
//
// Usage : node scripts/build-data.mjs
// Exécuté chaque année par .github/workflows/build-data.yml

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { pullAll, STOCK_YEAR, DATA_VERSION, ARTEFACT_PATH, sameArtefactContent } from '../js/insee-api.js';

const t0 = Date.now();
let lastLog = 0;
function onProgress({ ratio, label }) {
  const now = Date.now();
  if (now - lastLog < 500 && ratio < 1) return;
  lastLog = now;
  const pct = (ratio * 100).toFixed(1).padStart(5, ' ');
  const elapsed = ((now - t0) / 1000).toFixed(1) + 's';
  process.stderr.write(`\r[${pct}%] ${elapsed.padStart(7)} — ${label.slice(0, 80).padEnd(80)}`);
}

try {
  const { records, warnings, regions, departements } = await pullAll(onProgress);
  process.stderr.write('\n');

  mkdirSync('data', { recursive: true });
  const out = {
    builtAt: new Date().toISOString(),
    millesime: Number(STOCK_YEAR),
    dataVersion: DATA_VERSION,
    warnings,
    regions,
    departements,
    records
  };
  const path = ARTEFACT_PATH;

  // Contenu inchangé : la date de génération précédente est conservée, pour que
  // le fichier reste identique et que le workflow ne produise pas de commit.
  let previous = null;
  try { previous = JSON.parse(readFileSync(path, 'utf8')); } catch { /* première génération */ }
  const unchanged = sameArtefactContent(previous, out);
  if (unchanged) out.builtAt = previous.builtAt;

  const json = JSON.stringify(out);
  writeFileSync(path, json);

  const rawMb = (json.length / 1024 / 1024).toFixed(2);
  const gzMb  = (gzipSync(json).length / 1024 / 1024).toFixed(2);
  process.stderr.write(`\n✓ Écrit ${path}${unchanged ? ' — contenu inchangé, date de génération conservée' : ''}\n`);
  process.stderr.write(`  ${records.length.toLocaleString('fr-FR')} communes\n`);
  process.stderr.write(`  ${rawMb} Mo · ~${gzMb} Mo compressés (gzip)\n`);
  process.stderr.write(`  Total : ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
  if (warnings.length) {
    process.stderr.write(`  ${warnings.length} avertissement(s) :\n`);
    warnings.forEach(w => process.stderr.write('    - ' + w + '\n'));
  }
} catch (err) {
  process.stderr.write('\n✗ Échec de la génération : ' + err.message + '\n');
  console.error(err.stack);
  process.exit(1);
}
