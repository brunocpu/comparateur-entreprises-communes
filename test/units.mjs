// Tests unitaires, sans réseau, IndexedDB ni DOM.
// Exécution : `npm test` ou `node --test test/units.mjs`.
//
// Ils couvrent les calculs statistiques, la sélection des comparables, la lecture
// des CSV, la mise en forme, les exports, le contrôle de l'artefact et la
// concordance des textes avec les millésimes du code. L'extraction réelle depuis
// l'API Insee est vérifiée séparément par test-pull.mjs.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  quantile, median, cosine, haversine, relDelta,
  summarizeComparables, countInRadius, findComparables
} from '../js/matching.js';
import { parseCsvLine, headerIndex } from '../js/zip-csv.js';
import { fmtInt, fmtDec1, fmtPct } from '../js/format.js';
import { normalize, escapeHtml, buildSearchIndex, searchCommunes } from '../js/util.js';
// Import en espace de noms : une fonction absente fait échouer son test, pas le fichier.
import * as csv from '../js/export.js';
import * as fmt from '../js/format.js';
import * as api from '../js/insee-api.js';

// ---------- quantile (interpolation linéaire, type 7 de R) ----------

describe('quantile', () => {
  test('médiane d\'une liste impaire', () => assert.equal(quantile([1, 2, 3], 0.5), 2));
  test('médiane d\'une liste paire (interpolation)', () => assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5));
  test('Q1 sur 5 valeurs', () => assert.equal(quantile([1, 2, 3, 4, 5], 0.25), 2));
  test('Q3 sur 5 valeurs', () => assert.equal(quantile([1, 2, 3, 4, 5], 0.75), 4));
  test('singleton', () => assert.equal(quantile([42], 0.5), 42));
  test('liste vide → null', () => assert.equal(quantile([], 0.5), null));
  test('null et undefined filtrés', () => assert.equal(quantile([1, null, 3, undefined, 5], 0.5), 3));
  test('NaN filtrés', () => assert.equal(quantile([1, NaN, 3], 0.5), 2));
  test('valeurs non triées', () => assert.equal(quantile([5, 1, 4, 2, 3], 0.5), 3));
});

describe('median (quantile 0,5)', () => {
  test('cohérent avec quantile', () => assert.equal(median([1, 2, 3, 4, 5]), 3));
});

// ---------- cosine ----------

describe('cosine', () => {
  test('vecteurs identiques → 1', () => assert.equal(cosine([1, 0, 0], [1, 0, 0]), 1));
  test('vecteurs orthogonaux → 0', () => assert.equal(cosine([1, 0], [0, 1]), 0));
  test('vecteurs proportionnels → 1', () => assert.ok(Math.abs(cosine([1, 2, 3], [2, 4, 6]) - 1) < 1e-10));
  test('vecteur nul → 0 (évite NaN)', () => assert.equal(cosine([0, 0, 0], [1, 1, 1]), 0));
});

// ---------- haversine ----------

describe('haversine (km)', () => {
  test('même point → 0', () => assert.equal(haversine(45, 4, 45, 4), 0));
  test('Paris ↔ Marseille ≈ 660 km', () => {
    const d = haversine(48.8566, 2.3522, 43.2965, 5.3698);
    assert.ok(Math.abs(d - 660) < 5, `attendu ~660, obtenu ${d.toFixed(1)}`);
  });
  test('Paris ↔ Lyon ≈ 392 km', () => {
    const d = haversine(48.8566, 2.3522, 45.7640, 4.8357);
    assert.ok(Math.abs(d - 392) < 5, `attendu ~392, obtenu ${d.toFixed(1)}`);
  });
});

// ---------- relDelta ----------

describe('relDelta', () => {
  test('+10 % vs 100', () => assert.equal(relDelta(110, 100), 0.1));
  test('-50 %', () => assert.equal(relDelta(50, 100), -0.5));
  test('null si ref = 0 (évite division par zéro)', () => assert.equal(relDelta(10, 0), null));
  test('null si target null', () => assert.equal(relDelta(null, 100), null));
  test('null si ref null', () => assert.equal(relDelta(100, null), null));
});

// ---------- parseCsvLine ----------

describe('parseCsvLine (CSV Insee Side, séparateur ;)', () => {
  test('ligne basique 3 champs', () => {
    assert.deepEqual(parseCsvLine('A;B;C'), ['A', 'B', 'C']);
  });
  test('guillemets retirés autour des chaînes', () => {
    assert.deepEqual(parseCsvLine('"A";"B";C'), ['A', 'B', 'C']);
  });
  test('chaîne vide → un seul champ vide', () => {
    assert.deepEqual(parseCsvLine(''), ['']);
  });
  test('champs vides intermédiaires', () => {
    assert.deepEqual(parseCsvLine(';;'), ['', '', '']);
  });
  test('chaînes et nombres mêlés (ligne type du fichier Side)', () => {
    assert.deepEqual(
      parseCsvLine('"COM";"75056";"_T";"BURE";2024;58473'),
      ['COM', '75056', '_T', 'BURE', '2024', '58473']
    );
  });
});

// ---------- headerIndex ----------

describe('headerIndex', () => {
  test('noms de colonnes → positions', () => {
    const h = headerIndex(['GEO', 'ACTIVITY', 'TIME_PERIOD', 'OBS_VALUE']);
    assert.equal(h.GEO, 0);
    assert.equal(h.ACTIVITY, 1);
    assert.equal(h.OBS_VALUE, 3);
  });
  test('en-tête vide', () => {
    assert.deepEqual(headerIndex([]), {});
  });
});

// ---------- format ----------

describe('format', () => {
  test('fmtInt avec séparateur de milliers FR', () => {
    // Le séparateur de milliers produit par Intl peut être   ou ' '.
    assert.match(fmtInt(1234), /^1.234$/);
  });
  test('fmtInt null → tiret cadratin', () => assert.equal(fmtInt(null), '—'));
  test('fmtInt NaN → tiret cadratin', () => assert.equal(fmtInt(NaN), '—'));
  test('fmtInt Infinity → tiret', () => assert.equal(fmtInt(Infinity), '—'));
  test('fmtDec1 garde une décimale', () => assert.match(fmtDec1(3.14), /^3,1$/));
  test('fmtPct convertit ratio en %', () => assert.match(fmtPct(0.42), /42.%$/));
});

// ---------- normalize ----------

describe('normalize (recherche de communes)', () => {
  test('minuscules, sans accent', () => assert.equal(normalize('Romans-sur-Isère'), 'romans sur isere'));
  test('apostrophes & ponctuation → espace', () => assert.equal(normalize("L'Île-d'Aix"), 'l ile d aix'));
  test('ponctuations successives → une seule espace', () =>
    assert.equal(normalize('Saint-Paterne - Le Chevain'), 'saint paterne le chevain'));
  test('chaîne vide', () => assert.equal(normalize(''), ''));
  test('espaces de début et de fin retirées', () => assert.equal(normalize('  Paris  '), 'paris'));
  test('ligature développée', () => assert.equal(normalize('Œuilly'), 'oeuilly'));
});

// ---------- recherche de communes ----------

describe('searchCommunes', () => {
  const { records } = JSON.parse(readFileSync(new URL(`../${api.ARTEFACT_PATH}`, import.meta.url), 'utf8'));
  const index = buildSearchIndex(records);
  const codes = (q, n) => searchCommunes(index, q, n).map(c => c.code);

  test('les plus peuplées d\'abord, sur l\'ensemble des communes', () =>
    assert.deepEqual(codes('to', 3), ['31555', '83137', '37261']));
  test('nom commençant par la saisie avant nom la contenant', () =>
    assert.equal(codes('arles')[0], '13004'));
  test('nom exact avant nom plus long d\'une commune plus peuplée', () => {
    for (const [nom, code] of [['Ver', '50626'], ['Mont', '64396'], ['Villé', '67507'], ['Saint-Pierre', '67429']]) {
      assert.ok(codes(nom).includes(code), `${nom} (${code})`);
    }
    assert.deepEqual(codes('Saint-Denis', 2), ['97411', '93066']);
  });
  test('nom contenant des ponctuations successives', () => {
    assert.deepEqual(codes('Saint-Paterne - Le Chevain'), ['72308']);
    assert.deepEqual(codes('Château-Chinon (Ville)'), ['58062']);
    assert.deepEqual(codes('chateau chinon ville'), ['58062']);
  });
  test('code Insee', () => assert.deepEqual(codes('13004'), ['13004']));
  test('code corse, majuscule ou minuscule', () => {
    assert.deepEqual(codes('2A004'), ['2A004']);
    assert.deepEqual(codes('2a004'), ['2A004']);
  });
  test('abréviations « St » et « Ste »', () => {
    assert.equal(codes('st-etienne')[0], '42218');
    assert.deepEqual(codes('Bourg St Maurice', 1), codes('Bourg-Saint-Maurice', 1));
  });
  test('ligature saisie en deux lettres', () => assert.ok(codes('oeuilly').length > 0));
  test('saisie sans résultat ou sans lettre', () => {
    assert.deepEqual(codes('zzzz'), []);
    assert.deepEqual(codes(' - '), []);
  });
});

// ---------- escapeHtml ----------

describe('escapeHtml', () => {
  test('chevrons', () => assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;'));
  test('apostrophes', () => assert.equal(escapeHtml("a'b"), 'a&#39;b'));
  test('guillemets', () => assert.equal(escapeHtml('a"b'), 'a&quot;b'));
  test('esperluette', () => assert.equal(escapeHtml('a & b'), 'a &amp; b'));
  test('nombre converti en chaîne', () => assert.equal(escapeHtml(42), '42'));
  test('null converti en chaîne', () => assert.equal(escapeHtml(null), 'null'));
});

// ---------- summarizeComparables (fixtures) ----------

describe('summarizeComparables', () => {
  const target = {
    code: 'TARGET', name: 'Cible', dept: '13',
    population: 51811, stock: 5069, density: 97.8,
    growth10y: 0.426, creations: 950,
    sectorShares: [0.05, 0.11, 0.27, 0.04, 0.04, 0.08, 0.17, 0.14, 0.10],
    sectorialCoverage: 1
  };
  const comparables = [
    { commune: { code: 'A', stock: 3533, density: 80,  growth10y: 0.40, creations: 600, population: 48000, sectorShares: [0.05, 0.10, 0.27, 0.04, 0.04, 0.08, 0.17, 0.18, 0.07] } },
    { commune: { code: 'B', stock: 4038, density: 90,  growth10y: 0.42, creations: 750, population: 50000, sectorShares: [0.05, 0.11, 0.26, 0.04, 0.04, 0.08, 0.18, 0.17, 0.07] } },
    { commune: { code: 'C', stock: 4227, density: 100, growth10y: 0.45, creations: 900, population: 52000, sectorShares: [0.05, 0.12, 0.25, 0.04, 0.04, 0.08, 0.19, 0.16, 0.07] } }
  ];

  test('n = nombre de comparables', () => {
    const r = summarizeComparables(target, comparables);
    assert.equal(r.summary.n, 3);
  });
  test('médiane stock', () => {
    const r = summarizeComparables(target, comparables);
    assert.equal(r.summary.stock.median, 4038);
  });
  test('Q1 ≤ médiane ≤ Q3', () => {
    const { summary } = summarizeComparables(target, comparables);
    for (const key of ['stock', 'density', 'growth10y', 'creations']) {
      const s = summary[key];
      assert.ok(s.q1 <= s.median, `Q1 > médiane sur ${key}`);
      assert.ok(s.median <= s.q3, `médiane > Q3 sur ${key}`);
    }
  });
  test('delta.stock = (cible − médiane) / médiane', () => {
    const r = summarizeComparables(target, comparables);
    const expected = (5069 - 4038) / 4038;
    assert.ok(Math.abs(r.delta.stock - expected) < 1e-9);
  });
  test('delta.growth10y exprimé en points (différence brute)', () => {
    const r = summarizeComparables(target, comparables);
    const expected = 0.426 - 0.42;  // médiane = 0.42
    assert.ok(Math.abs(r.delta.growth10y - expected) < 1e-9);
  });
  test('sectorMedianShares vecteur de longueur 9', () => {
    const r = summarizeComparables(target, comparables);
    assert.equal(r.summary.sectorMedianShares.length, 9);
  });
});

// ---------- findComparables (fixtures) ----------

describe('findComparables', () => {
  const baseShares = [0.05, 0.10, 0.30, 0.05, 0.05, 0.05, 0.20, 0.15, 0.05];
  const all = [
    { code: 'A', dept: '13', codeRegion: '93', population: 50000, stock: 4000, density: 80,  growth10y: 0.4, creations: 500, sectorShares: baseShares,                                            sectorialCoverage: 1, lat: 43.5, lon: 5.0 },
    { code: 'B', dept: '13', codeRegion: '93', population: 60000, stock: 5000, density: 83,  growth10y: 0.4, creations: 600, sectorShares: [0.05, 0.10, 0.28, 0.05, 0.05, 0.05, 0.22, 0.15, 0.05], sectorialCoverage: 1, lat: 43.6, lon: 5.5 },
    { code: 'C', dept: '75', codeRegion: '11', population: 100,   stock: 10,   density: 100, growth10y: 0.1, creations: 5,   sectorShares: [0.10, 0.10, 0.30, 0,    0,    0,    0.20, 0.20, 0.10], sectorialCoverage: 1, lat: 48.8, lon: 2.3 },
    { code: 'D', dept: '13', codeRegion: '93', population: 55000, stock: 4500, density: 81,  growth10y: 0.4, creations: 550, sectorShares: baseShares,                                            sectorialCoverage: 0.5, lat: 43.4, lon: 4.9 }
  ];
  const target = {
    code: 'TARGET', dept: '13', codeRegion: '93',
    population: 55000, stock: 4500, density: 81, growth10y: 0.4, creations: 550,
    sectorShares: baseShares, sectorialCoverage: 1, lat: 43.4, lon: 4.9
  };

  test('scope national : retient A et B (C trop petite, D de couverture insuffisante)', () => {
    const r = findComparables(target, all, { scope: { kind: 'national' } });
    assert.equal(r.reason, 'ok');
    assert.equal(r.candidates.length, 2);
    const codes = r.candidates.map(c => c.commune.code).sort();
    assert.deepEqual(codes, ['A', 'B']);
  });
  test('scope département 13 : 2 comparables (A et B)', () => {
    const r = findComparables(target, all, { scope: { kind: 'departement', value: '13' } });
    assert.equal(r.reason, 'ok');
    assert.equal(r.candidates.length, 2);
  });
  test('scope département 75 : aucun comparable (C est trop petite)', () => {
    const r = findComparables(target, all, { scope: { kind: 'departement', value: '75' } });
    assert.equal(r.reason, 'no_data');
  });
  test('cible < 2 000 hab → reason = pop_floor', () => {
    const r = findComparables({ ...target, population: 1500 }, all, { scope: { kind: 'national' } });
    assert.equal(r.reason, 'pop_floor');
    assert.equal(r.candidates.length, 0);
  });
  test('couverture sectorielle < 0,95 : commune écartée', () => {
    const noisy = all.map(c => ({ ...c, sectorialCoverage: 0.5 }));
    const r = findComparables(target, noisy, { scope: { kind: 'national' } });
    assert.equal(r.reason, 'no_data');
  });
  test('scope distance 50 km : C (Paris à 700 km) exclue', () => {
    const r = findComparables(target, all, { scope: { kind: 'distance', value: 50 } });
    assert.equal(r.reason, 'ok');
    const codes = r.candidates.map(c => c.commune.code).sort();
    assert.ok(!codes.includes('C'));
  });
});

describe('arrondissements municipaux', () => {
  const base = { population: 50000, sectorShares: [1, 0], sectorialCoverage: 1, dept: '13', lat: 43.3, lon: 5.4 };
  const commune = { ...base, code: 'A' }, autre = { ...base, code: 'B' };
  const arm = { ...base, code: 'C', isArm: true }, autreArm = { ...base, code: 'D', isArm: true };
  const all = [commune, autre, arm, autreArm];
  const codes = target => findComparables(target, all).candidates.map(c => c.commune.code);

  test('commune analysée : aucun arrondissement parmi les comparables', () => assert.deepEqual(codes(commune), ['B']));
  test('arrondissement analysé : communes et arrondissements', () => assert.deepEqual(codes(arm), ['A', 'B', 'D']));
  test('dénombrement dans un rayon : même règle', () => {
    assert.equal(countInRadius(commune, all, 50), 1);
    assert.equal(countInRadius(arm, all, 50), 3);
  });
});

// ---------- countInRadius ----------

describe('countInRadius', () => {
  const target = {
    code: 'TARGET', dept: '13', codeRegion: '93',
    population: 55000, stock: 4500, sectorShares: [], sectorialCoverage: 1,
    lat: 43.4, lon: 4.9
  };
  const all = [
    { code: 'NEAR',    population: 50000, sectorShares: [], sectorialCoverage: 1, lat: 43.5, lon: 5.0 },
    { code: 'FAR',     population: 50000, sectorShares: [], sectorialCoverage: 1, lat: 48.8, lon: 2.3 },
    { code: 'NOCOORD', population: 50000, sectorShares: [], sectorialCoverage: 1, lat: null, lon: null }
  ];

  test('rayon 50 km : compte 1 (NEAR)', () => {
    assert.equal(countInRadius(target, all, 50), 1);
  });
  test('rayon 1000 km : compte 2 (NEAR et FAR, pas NOCOORD)', () => {
    assert.equal(countInRadius(target, all, 1000), 2);
  });
  test('cible < 2 000 hab → 0', () => {
    assert.equal(countInRadius({ ...target, population: 1500 }, all, 1000), 0);
  });
  test('monotone : rayon plus large ≥ rayon plus étroit', () => {
    assert.ok(countInRadius(target, all, 1000) >= countInRadius(target, all, 50));
  });
});

// ---------- export CSV ----------

describe('export CSV', () => {
  const artefact = JSON.parse(readFileSync(new URL(`../${api.ARTEFACT_PATH}`, import.meta.url), 'utf8'));
  const byCode = new Map(artefact.records.map(r => [r.code, r]));
  const romans = byCode.get('26281');
  const valence = byCode.get('26362');
  const today = '01/01/2026';

  test('« Une commune » : contenu identique à l\'export de référence', () => {
    const { candidates } = findComparables(romans, artefact.records, { scope: { kind: 'national' } });
    const summary = summarizeComparables(romans, candidates);
    const lines = csv.buildComparablesCsv(romans, candidates, summary, { kind: 'national' }, { today })
      .split('\r\n').filter(l => !l.startsWith('# Export :'));
    // Fins de ligne indifférentes : Git peut extraire la référence en CRLF.
    const expected = readFileSync(new URL('./fixtures/export-26281-national.csv', import.meta.url), 'utf8')
      .replace(/\r?\n$/, '').split(/\r?\n/);
    assert.deepEqual(lines, expected);
  });

  test('« Plusieurs communes » : une ligne par commune, dans l\'ordre choisi', () => {
    const lines = csv.buildMultiCsv([valence, romans], { today }).split('\r\n');
    const rows = lines.filter(l => l.startsWith('Commune;'));
    assert.deepEqual(rows.map(r => r.split(';')[2]), ['26362', '26281']);
  });

  test('« Plusieurs communes » : même en-tête de colonnes que « Une commune »', () => {
    const header = l => l.find(x => x.startsWith('Type;'));
    const multi = csv.buildMultiCsv([valence, romans], { today }).split('\r\n');
    const single = readFileSync(new URL('./fixtures/export-26281-national.csv', import.meta.url), 'utf8').split(/\r?\n/);
    assert.equal(header(multi), header(single));
  });

  test('« Plusieurs communes » : métadonnées de source et de date, pas de quartiles', () => {
    const content = csv.buildMultiCsv([valence, romans], { today });
    assert.match(content, /^# Sources : Insee Side/m);
    assert.match(content, /^# Export : 01\/01\/2026$/m);
    assert.match(content, /^# Communes : 2$/m);
    assert.doesNotMatch(content, /Quart|Médiane/);
  });

  test('nom de commune contenant un séparateur : champ entre guillemets', () => {
    const content = csv.buildMultiCsv([{ ...romans, name: 'A;B' }, valence], { today });
    assert.match(content, /^Commune;"A;B";26281;/m);
  });

  test('nom du fichier « Plusieurs communes »', () => {
    assert.equal(csv.multiCsvFilename([valence, romans]), 'comparateur-selection-26362-26281.csv');
  });
});

// ---------- écarts à la médiane (libellés des indicateurs) ----------

describe('écarts à la médiane', () => {
  test('écart relatif : un seul signe %', () => {
    assert.match(fmt.fmtDeltaVsMedian(-0.134), /^[-−]13,4\s%\spar rapport à la médiane des comparables$/);
    assert.doesNotMatch(fmt.fmtDeltaVsMedian(0.05), /%\s*%/);
  });
  test('écart relatif positif signé', () => assert.match(fmt.fmtDeltaVsMedian(0.05), /^\+5\s%/));
  test('croissance : écart en points, sans %', () => {
    assert.match(fmt.fmtPointsVsMedian(-0.019), /^[-−]1,9 point d'écart avec la médiane$/);
    assert.doesNotMatch(fmt.fmtPointsVsMedian(-0.019), /%/);
  });
  test('croissance : « points » au pluriel à partir de 2', () => {
    assert.match(fmt.fmtPointsVsMedian(0.025), /^\+2,5 points d'écart/);
    assert.match(fmt.fmtPointsVsMedian(0.0196), /^\+2 points d'écart/);
  });
  test('croissance : écart nul', () => assert.equal(fmt.fmtPointsVsMedian(0), '0 point d\'écart avec la médiane'));
  test('valeur absente → chaîne vide', () => {
    assert.equal(fmt.fmtDeltaVsMedian(null), '');
    assert.equal(fmt.fmtPointsVsMedian(undefined), '');
  });
});

// ---------- libellés : zone de comparaison, nombre de comparables ----------

describe('libellés', () => {
  const regions = new Map([['84', { code: '84', nom: 'Auvergne-Rhône-Alpes' }]]);
  const depts = new Map([['26', { code: '26', nom: 'Drôme' }]]);

  test('zone nationale', () => assert.equal(fmt.scopeLabel({ kind: 'national' }, regions, depts), 'Toute la France'));
  test('zone absente → nationale', () => assert.equal(fmt.scopeLabel(null), 'Toute la France'));
  test('région nommée', () => assert.equal(fmt.scopeLabel({ kind: 'region', value: '84' }, regions, depts), 'Région Auvergne-Rhône-Alpes'));
  test('département nommé', () => assert.equal(fmt.scopeLabel({ kind: 'departement', value: '26' }, regions, depts), 'Département Drôme (26)'));
  test('référentiels absents : repli sur le code', () => {
    assert.equal(fmt.scopeLabel({ kind: 'region', value: '84' }), 'Région 84');
    assert.equal(fmt.scopeLabel({ kind: 'departement', value: '26' }), 'Département 26');
  });
  test('rayon', () => assert.equal(fmt.scopeLabel({ kind: 'distance', value: 50 }), 'Rayon 50 km'));

  test('une commune comparable : singulier', () => assert.equal(fmt.fmtCommunesComparables(1), '1 commune comparable'));
  test('dix communes comparables : pluriel', () => assert.equal(fmt.fmtCommunesComparables(10), '10 communes comparables'));

  test('export CSV : zone désignée comme à l\'écran', () => {
    const artefact = JSON.parse(readFileSync(new URL(`../${api.ARTEFACT_PATH}`, import.meta.url), 'utf8'));
    const romans = artefact.records.find(r => r.code === '26281');
    const scope = { kind: 'departement', value: '26' };
    const { candidates } = findComparables(romans, artefact.records, { scope });
    const content = csv.buildComparablesCsv(romans, candidates, summarizeComparables(romans, candidates), scope,
      { today: '01/01/2026', regionsByCode: regions, deptsByCode: depts });
    assert.match(content, /^# Zone de comparaison : Département Drôme \(26\)$/m);
  });
});

// ---------- artefact préconstruit ----------

describe('artefact préconstruit', () => {
  const read = () => JSON.parse(readFileSync(new URL(`../${api.ARTEFACT_PATH}`, import.meta.url), 'utf8'));

  test('l\'artefact du dépôt porte la version de données du code', () => {
    assert.equal(api.checkArtefact(read()), null);
  });
  test('version différente de celle du code : refusé', () => {
    const problem = api.checkArtefact({ ...read(), dataVersion: 'autre-version' });
    assert.match(problem, /autre-version/);
    assert.match(problem, new RegExp(api.DATA_VERSION));
  });
  test('sans communes : refusé', () => {
    assert.ok(api.checkArtefact({ dataVersion: api.DATA_VERSION, records: [] }));
  });
  test('contenu illisible : refusé', () => {
    assert.ok(api.checkArtefact(null));
    assert.ok(api.checkArtefact({ dataVersion: api.DATA_VERSION }));
  });
});

describe('artefact : comparaison de contenu (build annuel)', () => {
  const a = { builtAt: '2026-09-06T17:23:12.701Z', dataVersion: 'v', records: [{ code: '1', stock: 3 }] };

  test('seule la date de build diffère : contenu identique', () => {
    assert.equal(api.sameArtefactContent(a, { ...a, builtAt: '2026-11-15T04:00:00.000Z' }), true);
  });
  test('une valeur diffère : contenu différent', () => {
    assert.equal(api.sameArtefactContent(a, { ...a, records: [{ code: '1', stock: 4 }] }), false);
  });
  test('version différente : contenu différent', () => {
    assert.equal(api.sameArtefactContent(a, { ...a, dataVersion: 'w' }), false);
  });
  test('pas d\'artefact précédent : contenu différent', () => {
    assert.equal(api.sameArtefactContent(null, a), false);
  });
});

// ---------- cohérence des textes avec les millésimes du code ----------

describe('textes : millésimes conformes aux constantes', () => {
  const { STOCK_BASELINE_YEAR, STOCK_YEAR, OBSERVATION_YEARS } = api;
  const files = ['index.html', 'README.md', 'js/ui.js', 'js/export.js'];
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

  for (const f of files) {
    test(`${f} : croissance ${STOCK_BASELINE_YEAR}→${STOCK_YEAR}`, () => {
      const found = [...read(f).matchAll(/[Cc]roissance (\d{4}) ?→ ?(\d{4})/g)].map(m => `${m[1]}→${m[2]}`);
      assert.deepEqual(found.filter(x => x !== `${STOCK_BASELINE_YEAR}→${STOCK_YEAR}`), []);
    });
    test(`${f} : créations ${OBSERVATION_YEARS.creations}`, () => {
      const found = [...read(f).matchAll(/[Cc]réations (?:d'entreprises )?(\d{4})/g)].map(m => m[1]);
      assert.deepEqual(found.filter(y => y !== OBSERVATION_YEARS.creations), []);
    });
  }

  for (const f of ['index.html', 'README.md']) {
    test(`${f} : dates de mise à jour des fichiers de l'Insee`, () => {
      const { stocks, creations, populations } = api.SOURCE_UPDATES;
      assert.ok(read(f).includes(`entreprises ${stocks}, créations ${creations}, populations ${populations}`));
    });
  }
  test('index.html : années des colonnes', () => {
    const found = [...read('index.html').matchAll(/>(Population|Entreprises actives) (\d{4})</g)].map(m => `${m[1]} ${m[2]}`);
    assert.deepEqual([...new Set(found)].sort(), [`Entreprises actives ${STOCK_YEAR}`, `Population ${OBSERVATION_YEARS.populations}`]);
  });

  test('index.html : millésimes du pied de page', () => {
    const { populations, stocks, creations } = OBSERVATION_YEARS;
    assert.match(read('index.html'), new RegExp(`population ${populations}, entreprises ${stocks}, créations ${creations}`));
  });
});

describe('textes : terminologie Insee', () => {
  const files = ['index.html', 'README.md', 'js/app.js', 'js/ui.js', 'js/export.js'];
  for (const f of files) {
    test(`${f} : pas de « populations légales »`, () => {
      const content = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      const found = [...content.matchAll(/populations?\s+légales?|millésime\s+légal/gi)].map(m => m[0]);
      assert.deepEqual(found, []);
    });
  }
});

// ---------- contrôles de la régénération ----------

describe('contrôles de la régénération', () => {
  const data = JSON.parse(readFileSync(new URL(`../${api.ARTEFACT_PATH}`, import.meta.url), 'utf8'));
  const withRecords = change => ({ ...data, records: data.records.map(r => ({ ...r, ...change })) });

  test('colonnes attendues présentes : accepté', () => {
    api.requireColumns(headerIndex(['GEO', 'OBS_VALUE']), ['GEO', 'OBS_VALUE'], 'stocks');
  });
  test('colonne renommée : refusé, avec le nom de la colonne', () => {
    assert.throws(() => api.requireColumns(headerIndex(['GEO', 'VALEUR']), ['GEO', 'OBS_VALUE'], 'stocks'), /stocks.*OBS_VALUE/);
  });
  test('données du dépôt : acceptées', () => api.checkPull(data));
  test('territoires manquants : refusé', () => {
    assert.throws(() => api.checkPull({ ...data, records: data.records.slice(0, 1000) }), /1000 territoires/);
  });
  for (const [champ, vide, message] of [
    ['stock', 0, /entreprises actives 2024/],
    ['stockBaseline', 0, /entreprises actives 2014/],
    ['creations', 0, /créations 2024/],
    ['sectorialCoverage', 0, /répartition par secteur/]
  ]) {
    test(`${champ} vide partout : refusé`, () => {
      assert.throws(() => api.checkPull(withRecords({ [champ]: vide })), message);
    });
  }
  test('régions absentes : refusé', () => {
    assert.throws(() => api.checkPull({ ...data, regions: [] }), /régions/);
  });
});

describe('secteurs', () => {
  // Side ne diffuse aucune donnée pour les sections O, T et U.
  test('les libellés ne citent que les sections du champ de Side', () => {
    const sections = Object.values(api.SECTOR_DETAILS).join(' · ').match(/(?<=^|· )[A-U](?= )/g);
    assert.equal(sections.sort().join(''), 'BCDEFGHIJKLMNPQRS');
    assert.doesNotMatch(Object.values(api.SECTOR_LABELS).join(), /administration/i);
  });
});
