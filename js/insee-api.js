// Accès aux données Insee (API Melodi) et au référentiel geo.api.gouv.fr.
//
// `pullAll` n'est exécuté que par Node, lors de la régénération de l'artefact
// (scripts/build-data.mjs) et du test de bout en bout. Le navigateur n'utilise de
// ce module que les constantes, les libellés et `checkArtefact`.
//
// Les jeux de données sont lus dans leur version intégrale (ZIP CSV) : l'API JSON
// /data est paginée et soumise à une limite de débit, donc inadaptée à une
// extraction complète.
//
//   - Catalogue : GET /melodi/catalog/{DS} → JSON, dont product[].accessURL
//   - Fichier :   GET /melodi/file/{DS}/{PRODUIT} → ZIP contenant
//                 {DS}_AAAA_data.csv et {DS}_AAAA_metadata.csv
//
// Taille des ZIP : populations ~6 Mo, stocks ~35 Mo, créations ~198 Mo (ce
// dernier couvre entreprises et établissements, sur plusieurs zonages).

import { streamCsvFromZip } from './zip-csv.js';

const MELODI_FILE = 'https://api.insee.fr/melodi/file';
const GEO_BASE = 'https://geo.api.gouv.fr';

// Identifiants des fichiers retenus (catalogue Melodi, product[].accessURL).
// Exportés pour `scripts/check-datasets.mjs`, qui les confronte chaque semaine au
// catalogue de l'Insee.
export const PRODUCTS = {
  populations: { ds: 'DS_POPULATIONS_HISTORIQUES', product: 'DS_POPULATIONS_HISTORIQUES_CSV_FR',   data: /POPULATIONS_HISTORIQUES.*_data\.csv$/ },
  stocks:      { ds: 'DS_SIDE_STOCKS_COM',         product: 'DS_SIDE_STOCKS_COM_2024_CSV_FR',        data: /STOCKS_COM.*_data\.csv$/ },
  creations:   { ds: 'DS_SIDE_CREA_COM',           product: 'DS_SIDE_CREA_COM_2025_CSV_FR',          data: /CREA_COM.*_data\.csv$/ }
};

export const A10_SECTORS = ['BE', 'FZ', 'GI', 'JZ', 'KZ', 'LZ', 'MN', 'OQ', 'RU'];
const A10_SET = new Set(A10_SECTORS);

export const SECTOR_LABELS = {
  BE: 'Industrie',
  FZ: 'Construction',
  GI: 'Commerce, transports, hébergement',
  JZ: 'Information, communication',
  KZ: 'Activités financières',
  LZ: 'Activités immobilières',
  MN: 'Services scientifiques, soutien',
  OQ: 'Enseignement, santé, action sociale',
  RU: 'Services aux ménages'
};

// Sections A21 regroupées dans chaque secteur A10, affichées en infobulle. À
// l'échelle communale, l'Insee diffuse les stocks en A10 ; la ventilation en A21
// est publiée aux niveaux départemental, régional et national. Les sections O, T
// et U, hors du champ de Side, n'y figurent pas.
export const SECTOR_DETAILS = {
  BE: 'B Industries extractives · C Industrie manufacturière · D Production et distribution d\'électricité, gaz, vapeur · E Eau, déchets, dépollution',
  FZ: 'F Construction (bâtiment, travaux publics, génie civil)',
  GI: 'G Commerce, réparation d\'automobiles et de motocycles · H Transports et entreposage · I Hébergement et restauration',
  JZ: 'J Édition, audiovisuel, télécommunications, informatique, services d\'information',
  KZ: 'K Activités financières et d\'assurance (banques, assurances, gestion d\'actifs)',
  LZ: 'L Activités immobilières (location, transactions, gestion)',
  MN: 'M Activités juridiques, comptables, conseil, ingénierie, R&D, publicité · N Services administratifs et de soutien (intérim, sécurité, nettoyage, location)',
  OQ: 'P Enseignement · Q Santé humaine et action sociale',
  RU: 'R Arts, spectacles, activités récréatives · S Autres services (associations, réparation, services personnels)'
};

export const STOCK_YEAR = '2024';
export const STOCK_BASELINE_YEAR = '2014';
// Créations et population sont disponibles pour des années plus récentes : l'année
// des stocks est retenue, pour que tous les indicateurs portent sur la même.
export const CREA_YEAR = STOCK_YEAR;
export const POP_YEAR = STOCK_YEAR;

// Millésimes en vigueur. `js/app.js` compare cette chaîne à celle enregistrée
// dans IndexedDB : une différence indique des données locales d'un millésime
// antérieur, à remplacer pour rester cohérentes avec les libellés affichés.
export const DATA_VERSION = `${POP_YEAR}-${STOCK_BASELINE_YEAR}-${STOCK_YEAR}-${CREA_YEAR}`;

// Date de dernière mise à jour de chaque jeu de données au catalogue de l'Insee,
// que la Licence Ouverte demande de mentionner. À relever dans la sortie de
// `npm run check:datasets` à chaque régénération de l'artefact.
export const SOURCE_UPDATES = {
  populations: '17/12/2026',
  stocks: '23/07/2026',
  creations: '05/08/2026'
};

// Artefact préconstruit : chemin relatif à la racine du site et du dépôt, commun
// à l'application, au script de génération et aux contrôles.
export const ARTEFACT_PATH = 'data/communes-2024.json';

// Contrôle d'un artefact avant indexation : renvoie null s'il est utilisable,
// sinon le motif du refus. Sans ce contrôle, un artefact d'une autre version que
// le code (cache intermédiaire, par exemple) serait enregistré sous la version
// du code et ne serait plus remplacé.
export function checkArtefact(data) {
  if (!data || !Array.isArray(data.records) || !data.records.length) return 'Artefact invalide ou vide';
  if (data.dataVersion !== DATA_VERSION) {
    return `Artefact de version ${data.dataVersion}, version attendue ${DATA_VERSION}`;
  }
  return null;
}

// Deux artefacts ne différant que par leur date de génération ont le même
// contenu. `scripts/build-data.mjs` conserve alors la date précédente : le
// fichier reste identique et la régénération annuelle ne produit pas de commit.
export function sameArtefactContent(a, b) {
  if (!a || !b) return false;
  const withoutDate = ({ builtAt, ...rest }) => rest;
  return JSON.stringify(withoutDate(a)) === JSON.stringify(withoutDate(b));
}

// Contrôles de la régénération : une colonne renommée ou un code modifié par
// l'Insee écarterait toutes les lignes sans provoquer d'erreur. La génération est
// alors interrompue et l'artefact publié reste en place.
export function requireColumns(index, columns, dataset) {
  const missing = columns.filter(c => !Object.hasOwn(index, c));
  if (missing.length) {
    throw new Error(`${dataset} : colonne(s) absente(s) du fichier — ${missing.join(', ')}`);
  }
}

const MIN_RECORDS = 33000;
const MIN_FILLED = 0.8;

export function checkPull({ records, regions, departements }) {
  if (records.length < MIN_RECORDS) {
    throw new Error(`${records.length} territoires obtenus, ${MIN_RECORDS} attendus au moins`);
  }
  if (!regions.length || !departements.length) {
    throw new Error('Liste des régions ou des départements vide');
  }
  const measures = {
    [`entreprises actives ${STOCK_YEAR}`]: c => c.stock > 0,
    [`entreprises actives ${STOCK_BASELINE_YEAR}`]: c => c.stockBaseline > 0,
    [`créations ${CREA_YEAR}`]: c => c.creations > 0,
    'répartition par secteur': c => c.sectorialCoverage >= 0.95
  };
  for (const [label, isFilled] of Object.entries(measures)) {
    const share = records.filter(isFilled).length / records.length;
    if (share < MIN_FILLED) {
      throw new Error(`${label} : valeur présente pour ${Math.round(share * 100)} % des territoires, ${MIN_FILLED * 100} % attendus au moins`);
    }
  }
}

// Année d'observation retenue dans chaque jeu de données, confrontée par
// `scripts/check-datasets.mjs` à la dernière année publiée. L'identifiant du
// fichier n'y suffit pas : une nouvelle année peut paraître sans qu'il change.
export const OBSERVATION_YEARS = {
  populations: POP_YEAR,
  stocks: STOCK_YEAR,
  creations: CREA_YEAR
};

// Niveaux géographiques conservés : communes et arrondissements municipaux. Ce
// filtre est indispensable, un même code pouvant désigner deux territoires de
// niveaux différents (« 71203 » : une commune et une unité urbaine 2020).
const KEEP_LEVELS = new Set(['COM', 'ARM']);

// ---------- téléchargement ----------

// Télécharge un ZIP par tranches de 4 Mo (requêtes HTTP Range), chacune reprise
// en cas d'échec : un téléchargement volumineux d'un seul tenant peut être
// interrompu. La taille totale est obtenue par une requête HEAD, et la
// progression suit la longueur effectivement reçue.
async function fetchZipAsArrayBuffer(url, { signal, onProgress } = {}) {
  const CHUNK = 4 * 1024 * 1024;
  const MAX_ATTEMPTS = 4;

  async function fetchRange(start, end) {
    let lastErr;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetch(url, {
          signal,
          headers: { Range: `bytes=${start}-${end}`, Accept: 'application/octet-stream' }
        });
        if (res.status !== 206 && res.status !== 200) {
          throw new Error(`HTTP ${res.status} sur ${url}`);
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        return { buf, status: res.status };
      } catch (err) {
        lastErr = err;
        if (signal?.aborted) throw err;
        if (attempt >= MAX_ATTEMPTS) break;
        await new Promise(r => setTimeout(r, 800 * Math.pow(2, attempt - 1)));
      }
    }
    throw lastErr;
  }

  // Taille totale, d'après la requête HEAD
  let total = 0;
  try {
    const head = await fetch(url, { method: 'HEAD', signal });
    if (head.ok) total = Number(head.headers.get('content-length')) || 0;
  } catch (_) { /* repli ci-dessous */ }

  // Première tranche
  const first = await fetchRange(0, CHUNK - 1);
  if (!total) {
    if (first.status === 200) {
      // En-tête Range ignoré par le serveur : la réponse contient le fichier entier.
      if (onProgress) onProgress(1);
      return first.buf.buffer.slice(first.buf.byteOffset, first.buf.byteOffset + first.buf.byteLength);
    }
    // Réponse partielle et taille totale inconnue : seule la première tranche est
    // retenue. Un fichier plus long est alors rejeté à la lecture du ZIP.
    total = first.buf.length;
  }

  if (first.buf.length >= total) {
    if (onProgress) onProgress(1);
    const slice = first.buf.subarray(0, total);
    return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
  }

  const out = new Uint8Array(total);
  out.set(first.buf, 0);
  let received = first.buf.length;
  if (onProgress) onProgress(received / total);

  while (received < total) {
    if (signal?.aborted) throw new Error('aborted');
    const end = Math.min(received + CHUNK - 1, total - 1);
    const piece = await fetchRange(received, end);
    if (!piece.buf.length) {
      throw new Error(`Tranche vide à offset ${received}`);
    }
    out.set(piece.buf, received);
    received += piece.buf.length;
    if (onProgress) onProgress(received / total);
  }
  return out.buffer;
}

// ---------- extraction complète ----------

export async function pullAll(onProgress, signal) {
  const steps = [
    { weight: 4,  label: 'Référentiel géographique',                     fn: pullCommunes },
    { weight: 6,  label: `Population municipale ${POP_YEAR}`,            fn: pullPopulations },
    { weight: 70, label: `Entreprises actives & répartition par secteur — année ${STOCK_YEAR}`, fn: pullStocksAndSectors },
    { weight: 20, label: `Créations d'entreprises ${CREA_YEAR}`,         fn: pullCreations }
  ];

  const totalWeight = steps.reduce((s, x) => s + x.weight, 0);
  let done = 0;
  const ctx = { byCode: new Map(), warnings: [] };

  for (const step of steps) {
    if (signal?.aborted) throw new Error('aborted');
    onProgress({ ratio: done / totalWeight, label: step.label });
    const stepStart = done;
    const stepWeight = step.weight;
    const subProgress = (subRatio, subLabel) => {
      onProgress({
        ratio: (stepStart + stepWeight * Math.max(0, Math.min(1, subRatio))) / totalWeight,
        label: subLabel || step.label
      });
    };
    await step.fn(ctx, signal, subProgress);
    done += step.weight;
    onProgress({ ratio: done / totalWeight, label: step.label + ' — terminé' });
  }

  // Indicateurs dérivés, par commune.
  //
  // sectorialCoverage = Σ(A10) / total. Au millésime 2024, ce rapport vaut 1 pour
  // 33 936 communes et 0 pour 59. L'Insee diffuse les neuf secteurs pour toutes
  // les communes, sans application du secret statistique à ce niveau, et leur
  // somme est égale au total. La valeur 0 correspond aux communes sans unité
  // légale active, dont le profil sectoriel n'est pas défini.
  //
  // Les communes de moins de 50 habitants, ou absentes du fichier des populations
  // de référence, ne sont pas retenues.
  const records = [];
  for (const c of ctx.byCode.values()) {
    if (!c.population || c.population < 50) continue;
    const stock = c.stockTarget || 0;
    const stockBaseline = c.stockBaseline || 0;
    const sectorVec = A10_SECTORS.map(s => c.sectoriel?.[s] || 0);
    const sectorRawSum = sectorVec.reduce((a, b) => a + b, 0);
    const sectorShares = sectorRawSum > 0
      ? sectorVec.map(v => v / sectorRawSum)
      : sectorVec.map(() => 0);
    const sectorialCoverage = stock > 0 ? Math.min(1, sectorRawSum / stock) : 0;

    // Croissance sur dix ans, non calculée (`null`) lorsque la commune comptait
    // moins de 20 unités légales l'année de référence : une seule unité y
    // représente plus de 5 %.
    const growth10y = stockBaseline >= 20 ? (stock - stockBaseline) / stockBaseline : null;

    records.push({
      code: c.code,
      name: c.name,
      dept: c.dept,
      codeRegion: c.codeRegion || null,
      lat: c.lat,
      lon: c.lon,
      isArm: !!c.isArm,
      population: c.population,
      stock,
      stockBaseline,
      density: stock * 1000 / c.population,
      growth10y,
      creations: c.creations || 0,
      sectorShares,
      sectorialCoverage
    });
  }
  const result = {
    records,
    warnings: ctx.warnings,
    regions: ctx.regions || [],
    departements: ctx.departements || []
  };
  checkPull(result);
  return result;
}

// ---------- 1. Référentiel géographique (geo.api.gouv.fr) ----------

async function pullCommunes(ctx, signal, progress) {
  // Communes, arrondissements municipaux, puis régions et départements.
  const fields = 'fields=code,nom,codeDepartement,codeRegion,centre&format=json&geometry=centre';
  const sources = [
    [`${GEO_BASE}/communes?${fields}`, 'communes', false],
    [`${GEO_BASE}/communes?type=arrondissement-municipal&${fields}`, 'arrondissements municipaux', true]
  ];
  for (let i = 0; i < sources.length; i++) {
    const [url, label, isArm] = sources[i];
    progress(i / (sources.length + 1), `Référentiel — ${label}`);
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} sur ${url}`);
    const arr = await res.json();
    for (const f of arr) {
      const code = f.code;
      if (!code) continue;
      const centre = f.centre?.coordinates || [null, null];
      ctx.byCode.set(code, {
        code,
        name: f.nom,
        dept: f.codeDepartement || code.slice(0, 2),
        codeRegion: f.codeRegion || null,
        lon: centre[0],
        lat: centre[1],
        isArm
      });
    }
  }
  progress(sources.length / (sources.length + 1), 'Référentiel — régions et départements');
  const [regions, departements] = await Promise.all([
    fetch(`${GEO_BASE}/regions`, { signal }).then(r => r.ok ? r.json() : []),
    fetch(`${GEO_BASE}/departements?fields=code,nom,codeRegion`, { signal }).then(r => r.ok ? r.json() : [])
  ]);
  ctx.regions = regions;
  ctx.departements = departements;
}

// ---------- lecture des ZIP CSV ----------

const FRIENDLY_LABELS = {
  populations: 'population municipale',
  stocks:      'entreprises actives & secteurs d\'activité',
  creations:   'créations d\'entreprises'
};

async function downloadAndStream(productKey, signal, progress, downloadShare = 0.5) {
  const { ds, product, data } = PRODUCTS[productKey];
  const url = `${MELODI_FILE}/${ds}/${product}`;
  const friendly = FRIENDLY_LABELS[productKey] || ds;
  progress(0, `Téléchargement — ${friendly}…`);
  const buffer = await fetchZipAsArrayBuffer(url, {
    signal,
    onProgress: frac => progress(frac * downloadShare, `Téléchargement — ${friendly} (${Math.round(frac * 100)} %)`)
  });
  return { buffer, dataPattern: data, ds, friendly };
}

// ---------- 2. Populations ----------

async function pullPopulations(ctx, signal, progress) {
  const { buffer, dataPattern, friendly } = await downloadAndStream('populations', signal, progress, 0.6);
  progress(0.6, `Lecture du fichier — ${friendly}…`);

  let h;
  await streamCsvFromZip(buffer, dataPattern, {
    onHeader: (_, idx) => { requireColumns(idx, ['GEO', 'GEO_OBJECT', 'POPREF_MEASURE', 'TIME_PERIOD', 'OBS_VALUE'], friendly); h = idx; },
    onRow: (row) => {
      if (row[h.POPREF_MEASURE] !== 'PMUN') return;
      if (row[h.TIME_PERIOD] !== POP_YEAR) return;
      if (!KEEP_LEVELS.has(row[h.GEO_OBJECT])) return;
      const c = ctx.byCode.get(row[h.GEO]);
      if (!c) return;
      c.population = Number(row[h.OBS_VALUE]);
    },
    onProgress: n => progress(0.6 + 0.4 * Math.min(1, n / 880_000), `Lecture — population municipale (${n.toLocaleString('fr-FR')} lignes traitées)`)
  });
}

// ---------- 3. Stocks d'unités légales et profil sectoriel ----------

async function pullStocksAndSectors(ctx, signal, progress) {
  // DS_SIDE_STOCKS_COM contient toutes les années (2014-2024), les deux mesures
  // (unités légales et établissements) et tous les zonages. Sont retenues les
  // unités légales (LEGAL_UNIT) des communes et arrondissements municipaux : le
  // total (_T) en 2014 et 2024, et les neuf secteurs A10 en 2024.
  const { buffer, dataPattern, friendly } = await downloadAndStream('stocks', signal, progress, 0.4);
  progress(0.4, `Lecture du fichier — ${friendly}…`);

  let h;
  await streamCsvFromZip(buffer, dataPattern, {
    onHeader: (_, idx) => { requireColumns(idx, ['GEO', 'GEO_OBJECT', 'SIDE_MEASURE', 'ACTIVITY', 'TIME_PERIOD', 'OBS_VALUE'], friendly); h = idx; },
    onRow: (row) => {
      if (row[h.SIDE_MEASURE] !== 'LEGAL_UNIT') return;
      if (!KEEP_LEVELS.has(row[h.GEO_OBJECT])) return;
      const tp = row[h.TIME_PERIOD];
      const act = row[h.ACTIVITY];

      const targetIsTotal = act === '_T';
      const targetIsSector = A10_SET.has(act);
      if (!targetIsTotal && !targetIsSector) return;

      const c = ctx.byCode.get(row[h.GEO]);
      if (!c) return;
      const v = Number(row[h.OBS_VALUE]);

      if (targetIsTotal) {
        if (tp === STOCK_YEAR) c.stockTarget = v;
        else if (tp === STOCK_BASELINE_YEAR) c.stockBaseline = v;
      } else if (targetIsSector && tp === STOCK_YEAR) {
        if (!c.sectoriel) c.sectoriel = {};
        c.sectoriel[act] = v;
      }
    },
    onProgress: n => progress(0.4 + 0.6 * Math.min(1, n / 9_200_000), `Lecture — entreprises actives & secteurs (${n.toLocaleString('fr-FR')} lignes traitées)`)
  });
}

// ---------- 4. Créations ----------

async function pullCreations(ctx, signal, progress) {
  const { buffer, dataPattern, friendly } = await downloadAndStream('creations', signal, progress, 0.5);
  progress(0.5, `Lecture du fichier — ${friendly}…`);

  let h;
  await streamCsvFromZip(buffer, dataPattern, {
    onHeader: (_, idx) => { requireColumns(idx, ['GEO', 'GEO_OBJECT', 'SIDE_MEASURE', 'ACTIVITY', 'LEGAL_FORM', 'TIME_PERIOD', 'OBS_VALUE'], friendly); h = idx; },
    onRow: (row) => {
      if (row[h.SIDE_MEASURE] !== 'BURE') return;
      if (row[h.ACTIVITY] !== '_T') return;
      if (row[h.LEGAL_FORM] !== '_T') return;
      if (row[h.TIME_PERIOD] !== CREA_YEAR) return;
      if (!KEEP_LEVELS.has(row[h.GEO_OBJECT])) return;
      const c = ctx.byCode.get(row[h.GEO]);
      if (!c) return;
      c.creations = Number(row[h.OBS_VALUE]);
    },
    onProgress: n => progress(0.5 + 0.5 * Math.min(1, n / 9_000_000), `Lecture — créations d'entreprises (${n.toLocaleString('fr-FR')} lignes traitées)`)
  });
}
