// Test de bout en bout : extraction complète depuis l'API Insee, puis sélection
// des comparables. Durée : quelques minutes selon le débit (~234 Mo).
//
// Usage : node test-pull.mjs

import { pullAll, A10_SECTORS } from './js/insee-api.js';

const t0 = Date.now();

let lastLog = 0;
function onProgress({ ratio, label }) {
  const now = Date.now();
  if (now - lastLog < 500 && ratio < 1) return; // au plus deux affichages par seconde
  lastLog = now;
  const pct = (ratio * 100).toFixed(1).padStart(5, ' ');
  const elapsed = ((now - t0) / 1000).toFixed(1) + 's';
  process.stdout.write(`\r[${pct}%] ${elapsed.padStart(7)} — ${label.slice(0, 80).padEnd(80)}`);
}

try {
  const { records, warnings } = await pullAll(onProgress);
  process.stdout.write('\n\n');

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`✓ Extraction terminée en ${elapsed} s`);
  console.log(`  ${records.length.toLocaleString('fr-FR')} communes (avec population ≥ 50)`);
  if (warnings.length) {
    console.log(`  ${warnings.length} avertissement(s):`);
    warnings.forEach(w => console.log('    - ' + w));
  }

  // ---- contrôles ----
  let failed = 0;
  function check(name, ok, info) {
    if (ok) {
      console.log(`  ✓ ${name}` + (info ? ` (${info})` : ''));
    } else {
      console.log(`  ✗ ${name}` + (info ? ` (${info})` : ''));
      failed++;
    }
  }

  console.log('\nValidation :');

  check('nombre de communes plausible', records.length >= 28000 && records.length <= 36000,
        `${records.length} communes`);

  const byCode = new Map(records.map(r => [r.code, r]));

  const romans = byCode.get('26281');
  check('Romans-sur-Isère (26281) présente', !!romans);
  if (romans) {
    console.log(`     pop=${romans.population}, stock=${romans.stock}, density=${romans.density?.toFixed(1)}, growth10y=${(romans.growth10y * 100)?.toFixed(1)}%, créations=${romans.creations}, coverage=${(romans.sectorialCoverage * 100).toFixed(1)}%`);
    console.log(`     parts sectorielles: ${romans.sectorShares.map((s, i) => A10_SECTORS[i] + '=' + (s * 100).toFixed(1) + '%').join(' ')}`);
    check('  Romans-sur-Isère pop > 20 000', romans.population > 20000, `pop=${romans.population}`);
    check('  Romans-sur-Isère stock > 1 000', romans.stock > 1000, `stock=${romans.stock}`);
    check('  Romans-sur-Isère : somme des parts sectorielles ≈ 1',
      Math.abs(romans.sectorShares.reduce((a, b) => a + b, 0) - 1) < 0.01);
    check('  Romans-sur-Isère sectorialCoverage > 0.9', romans.sectorialCoverage > 0.9,
          `coverage=${(romans.sectorialCoverage * 100).toFixed(1)}%`);
  }

  // Couverture sectorielle
  const lowCov = records.filter(r => r.sectorialCoverage < 0.85).length;
  console.log(`     ${lowCov.toLocaleString('fr-FR')}/${records.length.toLocaleString('fr-FR')} communes de couverture sectorielle < 85 % (communes sans entreprise active)`);

  // Sélection des comparables et synthèse
  const { findComparables, summarizeComparables, countInRadius } = await import('./js/matching.js');
  if (romans) {
    const result = findComparables(romans, records, { scope: { kind: 'national' } });
    check('  matching.reason = ok (national)', result.reason === 'ok', `reason=${result.reason}`);
    check('  ≥ 5 comparables trouvés', result.candidates.length >= 5, `${result.candidates.length} trouvés`);
    if (result.candidates.length) {
      const summary = summarizeComparables(romans, result.candidates);
      check('  summary.density.median fini',
        Number.isFinite(summary.summary.density.median),
        `med=${summary.summary.density.median?.toFixed(1)}`);
      check('  Q1 ≤ médiane ≤ Q3',
        summary.summary.density.q1 <= summary.summary.density.median &&
        summary.summary.density.median <= summary.summary.density.q3);
      check('  delta.density fini', Number.isFinite(summary.delta.density));
      console.log(`     densité Romans=${romans.density.toFixed(1)} | comparables Q1/med/Q3 = ${summary.summary.density.q1?.toFixed(1)} / ${summary.summary.density.median?.toFixed(1)} / ${summary.summary.density.q3?.toFixed(1)}`);
      console.log(`     écart densité vs médiane : ${(summary.delta.density * 100).toFixed(1)} %`);
      // Toutes les communes retenues doivent satisfaire les critères
      const popMin = romans.population / 1.25;
      const popMax = romans.population * 1.25;
      const allInBand = result.candidates.every(({ commune: c }) =>
        c.population >= popMin && c.population <= popMax && c.sectorialCoverage >= 0.95);
      check('  comparables : population dans la bande et couverture ≥ 95 %', allInBand);
    }

    // Cible de moins de 2 000 habitants → reason = pop_floor
    const small = records.find(r => r.population > 100 && r.population < 1000);
    if (small) {
      const r = findComparables(small, records, { scope: { kind: 'national' } });
      check(`  plancher de 2 000 habitants (${small.name}, ${small.population} habitants → reason=${r.reason})`,
        r.reason === 'pop_floor');
    }

    // Zone : région
    if (romans.codeRegion) {
      const rRegion = findComparables(romans, records, { scope: { kind: 'region', value: romans.codeRegion } });
      check(`  zone région (${romans.codeRegion})`, rRegion.reason === 'ok',
            `reason=${rRegion.reason}, n=${rRegion.candidates.length}`);
      const allInRegion = rRegion.candidates.every(({ commune: c }) => c.codeRegion === romans.codeRegion);
      check('  comparables tous situés dans la région', allInRegion);
      console.log(`     zone région : ${rRegion.candidates.length} comparables en Auvergne-Rhône-Alpes`);
    }

    // Zone : département différent de celui de la cible
    const rOtherDept = findComparables(romans, records, { scope: { kind: 'departement', value: '69' } });
    if (rOtherDept.reason === 'ok') {
      const allInDept69 = rOtherDept.candidates.every(({ commune: c }) => c.dept === '69');
      check('  autre département (69, Rhône) : comparables tous situés dans le 69', allInDept69);
    }

    // Zone : rayon
    const rDist = findComparables(romans, records, { scope: { kind: 'distance', value: 100 } });
    if (rDist.reason === 'ok') {
      check('  zone rayon 100 km', true, `${rDist.candidates.length} comparables`);
    }

    // countInRadius : le nombre de communes ne peut que croître avec le rayon.
    const n50  = countInRadius(romans, records, 50);
    const n200 = countInRadius(romans, records, 200);
    console.log(`     countInRadius : 50km → ${n50} commune(s), 200km → ${n200} commune(s)`);
    check('  countInRadius monotone (200km ≥ 50km)', n200 >= n50);
  }

  // Communes écartées au seuil de 95 %
  const lowCov95 = records.filter(r => r.sectorialCoverage < 0.95).length;
  console.log(`     ${lowCov95.toLocaleString('fr-FR')}/${records.length.toLocaleString('fr-FR')} communes écartées (couverture sectorielle < 95 %)`);

  const paris1 = byCode.get('75101');
  const paris20 = byCode.get('75120');
  check('Paris 1er (75101) présent', !!paris1, paris1 ? `pop=${paris1.population}` : '');
  check('Paris 20e (75120) présent', !!paris20, paris20 ? `pop=${paris20.population}` : '');

  const lyon1 = byCode.get('69381');
  check('Lyon 1er (69381) présent', !!lyon1, lyon1 ? `pop=${lyon1.population}` : '');

  const marseille1 = byCode.get('13201');
  check('Marseille 1er (13201) présent', !!marseille1, marseille1 ? `pop=${marseille1.population}` : '');

  // Départements représentés
  const depts = new Set(records.map(r => r.dept));
  check('couverture départements', depts.size >= 96, `${depts.size} départements distincts`);

  // Indicateurs renseignés
  const withGrowth = records.filter(r => r.growth10y != null).length;
  // La croissance n'est calculée qu'à partir de 20 unités légales l'année de
  // référence, soit pour environ la moitié des communes.
  check('croissance sur dix ans calculée (stockBaseline ≥ 20)', withGrowth > records.length * 0.4,
        `${withGrowth}/${records.length} communes`);

  const withCrea = records.filter(r => r.creations > 0).length;
  check('créations renseignées', withCrea > records.length * 0.5,
        `${withCrea}/${records.length} communes`);

  const withCoords = records.filter(r => r.lat != null && r.lon != null).length;
  check('coordonnées géographiques', withCoords > records.length * 0.95,
        `${withCoords}/${records.length} communes`);

  // Taille du JSON
  const json = JSON.stringify(records);
  const mb = (json.length / 1024 / 1024).toFixed(2);
  console.log(`\n  Taille du JSON : ${mb} Mo`);

  console.log(failed === 0 ? '\nTous les contrôles sont conformes' : `\n${failed} contrôle(s) en échec`);
  process.exit(failed === 0 ? 0 : 1);

} catch (err) {
  process.stdout.write('\n\n');
  console.error('✗ Échec de l\'extraction :', err.message);
  console.error(err.stack);
  process.exit(2);
}
