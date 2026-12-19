// Sonde de disponibilité des sources de données — exécutée chaque lundi par
// .github/workflows/datasets-watch.yml.
//
// Les identifiants du catalogue Melodi peuvent changer d'une publication à
// l'autre. Le site n'en est pas affecté, puisqu'il lit l'artefact déjà publié,
// mais la régénération annuelle échouerait : ce contrôle le signale à l'avance.
//
// À partir des identifiants déclarés dans js/insee-api.js, la sonde vérifie que :
//   1. le jeu de données figure au catalogue ;
//   2. le fichier CSV retenu figure parmi ses produits ;
//   3. l'adresse de téléchargement répond (HEAD 200) ;
//   4. aucun millésime plus récent n'est publié pour les stocks d'entreprises, dont
//      l'année est retenue pour tous les indicateurs.
//
// Code de sortie 1 si l'un des contrôles échoue ; le workflow ouvre alors une
// issue dans le dépôt.
//
// Usage : node scripts/check-datasets.mjs

import { PRODUCTS, OBSERVATION_YEARS, STOCK_BASELINE_YEAR } from '../js/insee-api.js';

const CATALOG_URL = 'https://api.insee.fr/melodi/catalog/all';
const FILE_BASE = 'https://api.insee.fr/melodi/file';
// Référentiel géographique, interrogé lors de la régénération des données.
// /regions est la ressource la plus légère : elle suffit à tester l'API.
const GEO_PROBE = 'https://geo.api.gouv.fr/regions';

const problems = [];
const lines = [];

function ok(msg) { lines.push(`  ok    ${msg}`); }
function fail(kind, msg) { lines.push(`  ${kind}  ${msg}`); problems.push(`[${kind}] ${msg}`); }

// Millésime = année en suffixe de l'identifiant produit (…_2024_CSV_FR).
function millesimeOf(productId) {
  const m = /_(\d{4})_CSV_FR$/.exec(productId);
  return m ? Number(m[1]) : null;
}

// Année d'un horodatage de catalogue (« 2025-01-01T00:00:00 » → 2025).
function anneeDe(horodatage) {
  const m = /^(\d{4})/.exec(String(horodatage || ''));
  return m ? Number(m[1]) : null;
}

const catalogRes = await fetch(CATALOG_URL);
if (!catalogRes.ok) {
  console.error(`✗ Catalogue Melodi inaccessible : HTTP ${catalogRes.status} sur ${CATALOG_URL}`);
  process.exit(1);
}
const catalog = await catalogRes.json();
if (!Array.isArray(catalog)) {
  console.error('✗ Catalogue Melodi : format inattendu (tableau attendu).');
  process.exit(1);
}

console.log(`Catalogue Melodi : ${catalog.length} jeux de données\n`);

for (const [key, { ds, product }] of Object.entries(PRODUCTS)) {
  lines.push(`${key} — ${ds} / ${product}`);

  const entry = catalog.find(d => d.identifier === ds);
  if (!entry) {
    // Jeu renommé ou retiré : les identifiants voisins sont proposés.
    const stem = ds.replace(/^DS_/, '').split('_').slice(0, 2).join('_');
    const near = catalog.map(d => d.identifier).filter(id => id.includes(stem));
    fail('ABSENT', `${ds} ne figure plus dans le catalogue (renommé ou retiré).`
      + (near.length ? ` Candidats : ${near.join(', ')}` : ''));
    lines.push('');
    continue;
  }
  ok(`jeu de données présent (modifié le ${String(entry.modified).slice(0, 10)})`);

  const products = (entry.product || [])
    .map(p => p.accessURL || '')
    .map(u => u.split('/').pop())
    .filter(Boolean);

  if (!products.includes(product)) {
    fail('PRODUIT', `${product} ne figure plus parmi les produits de ${ds}.`
      + ` Disponibles : ${products.join(', ')}`);
  } else {
    ok('produit CSV présent au catalogue');
  }

  const url = `${FILE_BASE}/${ds}/${product}`;
  try {
    const head = await fetch(url, { method: 'HEAD' });
    if (!head.ok) {
      fail('HTTP', `HTTP ${head.status} sur ${url}`);
    } else {
      const mb = (Number(head.headers.get('content-length') || 0) / 1e6).toFixed(1);
      ok(`téléchargement disponible (${mb} Mo)`);
    }
  } catch (err) {
    fail('RESEAU', `${url} injoignable : ${err.message}`);
  }

  const pinned = millesimeOf(product);
  const latest = products
    .map(millesimeOf)
    .filter(y => y != null)
    .reduce((a, b) => Math.max(a, b), 0);
  if (pinned && latest > pinned) {
    fail('MILLESIME', `millésime ${latest} publié, ${pinned} déclaré dans js/insee-api.js.`);
  } else if (pinned) {
    ok(`millésime ${pinned} à jour`);
  }

  // Le millésime ci-dessus est celui du nom de fichier. Le catalogue indique aussi
  // la période couverte, contrôlée séparément : une année supplémentaire peut
  // paraître sans que le nom du fichier change.
  const lue = OBSERVATION_YEARS[key];
  const derniere = anneeDe(entry.temporal?.endPeriod);
  const premiere = anneeDe(entry.temporal?.startPeriod);
  if (lue && derniere) {
    if (derniere > Number(lue) && key !== 'stocks') {
      ok(`observations jusqu'en ${derniere} ; l'application retient ${lue}, année des stocks`);
    } else if (derniere > Number(lue)) {
      fail('ANNEE', `observation ${derniere} publiée, l'application lit ${lue} (js/insee-api.js).`);
    } else if (derniere < Number(lue)) {
      fail('ANNEE', `l'application lit ${lue}, absent du jeu qui s'arrête en ${derniere}.`);
    } else {
      ok(`dernière observation ${derniere}, celle que lit l'application`);
    }
  }
  if (key === 'stocks' && premiere && Number(STOCK_BASELINE_YEAR) < premiere) {
    fail('ANNEE', `année de référence ${STOCK_BASELINE_YEAR} antérieure au début de série (${premiere}).`);
  }

  lines.push('');
}

lines.push('geo.api.gouv.fr');
try {
  const geo = await fetch(GEO_PROBE);
  if (!geo.ok) fail('HTTP', `HTTP ${geo.status} sur ${GEO_PROBE}`);
  else ok(`référentiel géographique disponible (${(await geo.json()).length} régions)`);
} catch (err) {
  fail('RESEAU', `${GEO_PROBE} injoignable : ${err.message}`);
}

console.log(lines.join('\n'));

if (problems.length) {
  console.error(`\n✗ ${problems.length} anomalie(s) :`);
  problems.forEach(p => console.error('  - ' + p));
  console.error('\nCorriger les identifiants ou les années dans js/insee-api.js, puis régénérer'
    + " l'artefact avec `npm run build:data`.");
  process.exit(1);
}

console.log('\n✓ Toutes les sources sont disponibles et à jour.');
