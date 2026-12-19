// Calcule le nom du cache du service worker à partir d'une empreinte SHA-256 des
// fichiers listés dans SHELL (sw.js). Toute modification de l'un d'eux change ce
// nom, ce qui conduit les navigateurs à charger la nouvelle version.
//
// Usage : node scripts/compute-sw-version.mjs
// Exécuté par .github/workflows/pages.yml avant chaque déploiement.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const SW_PATH = 'sw.js';
const sw = readFileSync(SW_PATH, 'utf8');

// Extrait les chemins de la liste SHELL.
const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
if (!shellMatch) {
  process.stderr.write('✗ Bloc « const SHELL = [...] » introuvable dans sw.js\n');
  process.exit(1);
}
const files = [...shellMatch[1].matchAll(/'([^']+)'/g)]
  .map(m => m[1].replace(/^\.\//, ''))
  .map(p => p === '' ? 'index.html' : p);  // « ./ » désigne index.html

// Empreinte du nom et du contenu de chaque fichier, dans l'ordre alphabétique pour
// que l'ordre de la liste SHELL soit sans effet.
const hash = createHash('sha256');
for (const f of [...files].sort()) {
  let buf;
  try {
    buf = readFileSync(f);
  } catch (err) {
    process.stderr.write(`✗ Fichier listé dans SHELL mais introuvable : ${f}\n`);
    process.exit(1);
  }
  hash.update(f);
  hash.update(buf);
}
const short = hash.digest('hex').slice(0, 8);
const next = `cec-shell-${short}`;

// Réécriture de la ligne CACHE dans sw.js.
const updated = sw.replace(/const CACHE = '[^']+';/, `const CACHE = '${next}';`);
if (updated === sw) {
  // Empreinte inchangée : aucune écriture.
  process.stderr.write(`✓ Cache du service worker inchangé : ${next} (${files.length} fichiers)\n`);
} else {
  writeFileSync(SW_PATH, updated);
  process.stderr.write(`✓ Cache du service worker mis à jour : ${next} (${files.length} fichiers)\n`);
}
