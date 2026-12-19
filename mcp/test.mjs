// Tests du serveur MCP par un client réel, sur le transport stdio.
//
// Les résultats sont confrontés à la référence du site
// (test/fixtures/golden-matching.json) : le serveur et le site doivent donner
// les mêmes valeurs.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const reference = JSON.parse(readFileSync(new URL('../test/fixtures/golden-matching.json', import.meta.url), 'utf8'));
const ZONES = { national: 'france', region: 'region', departement: 'departement', distance: 'rayon' };
const arrondi = v => (v == null ? null : Number(v.toFixed(1)) + 0);
const pct = v => (v == null ? null : arrondi(v * 100));

describe('serveur MCP', () => {
  let client;

  const appeler = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    const texte = r.content[0].text;
    return r.isError ? { erreur: texte } : JSON.parse(texte);
  };

  before(async () => {
    client = new Client({ name: 'tests', version: '1.0.0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./serveur.mjs', import.meta.url))]
    }));
  });
  after(() => client?.close());

  test('outils déclarés, en lecture seule, et instructions transmises', async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ['analyser_commune', 'comparer_communes', 'rechercher_commune']);
    for (const t of tools) assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.match(client.getInstructions(), /citant la source/);
    assert.match(client.getInstructions(), /Ne jamais calculer ni estimer un taux rapportant les créations/);
  });

  test('rechercher_commune : homonymes distingués par leur département', async () => {
    const { resultats } = await appeler('rechercher_commune', { recherche: 'Saint-Denis', limite: 2 });
    assert.deepEqual(resultats.map(r => [r.code_insee, r.departement]),
      [['97411', 'La Réunion (974)'], ['93066', 'Seine-Saint-Denis (93)']]);
  });

  test('rechercher_commune : champ des données rappelé en l\'absence de résultat', async () => {
    const r = await appeler('rechercher_commune', { recherche: 'Mamoudzou' });
    assert.deepEqual(r.resultats, []);
    assert.match(r.note, /Mayotte/);
  });

  test('rechercher_commune : reformulation proposée avant le champ des données', async () => {
    for (const recherche of ['Dijno', 'Lyon 3ème', '49000', 'Angers (49)']) {
      const { note } = await appeler('rechercher_commune', { recherche });
      assert.match(note, /orthographe.*nom seul.*code postal.*50 habitants/, recherche);
    }
  });

  test('rechercher_commune : liste incomplète signalée', async () => {
    for (const [recherche, total] of [['Paris 1', 11], ['Sainte-Colombe', 26]]) {
      const r = await appeler('rechercher_commune', { recherche });
      assert.equal(r.resultats.length, 10, recherche);
      assert.equal(r.nombre_total, total, recherche);
      assert.match(r.note, new RegExp(`10 sur ${total}.*limite`), recherche);
    }
    const complet = await appeler('rechercher_commune', { recherche: 'Sainte-Colombe', limite: 50 });
    assert.equal(complet.resultats.length, 26);
    assert.equal(complet.nombre_total, 26);
    assert.equal(complet.note, undefined);
  });

  test('rechercher_commune : nom d\'une seule lettre', async () => {
    const { resultats } = await appeler('rechercher_commune', { recherche: 'Y' });
    assert.equal(resultats[0].code_insee, '80829');
  });

  test('analyser_commune : mêmes résultats que le site, sur tous les cas de référence', async () => {
    for (const cas of reference.cases) {
      const { kind, value } = cas.scope;
      const r = await appeler('analyser_commune', {
        code_insee: cas.code,
        zone: ZONES[kind],
        ...(kind === 'distance' ? { rayon_km: value } : {}),
        ...(kind === 'region' || kind === 'departement' ? { code_zone: value } : {})
      });
      const cle = `${cas.code} ${kind} ${value ?? ''}`;
      assert.equal(r.nombre_de_comparables, cas.candidates.length, cle);
      if (cas.reason !== 'ok') {
        assert.match(r.motif, cas.reason === 'pop_floor' ? /2000 habitants/ : /Aucune commune/, cle);
        continue;
      }
      assert.deepEqual(r.communes_comparables.map(c => c.code_insee), cas.candidates.map(c => c.code), cle);
      assert.deepEqual(r.distribution_des_comparables.entreprises_actives, {
        quartile_1: arrondi(cas.summary.stock.q1),
        mediane: arrondi(cas.summary.stock.median),
        quartile_3: arrondi(cas.summary.stock.q3)
      }, cle);
      assert.deepEqual(r.ecart_a_la_mediane, {
        entreprises_actives_pct: pct(cas.delta.stock),
        entreprises_pour_1000_habitants_pct: pct(cas.delta.density),
        croissance_points: pct(cas.delta.growth10y),
        creations_annuelles_pct: pct(cas.delta.creations)
      }, cle);
      assert.deepEqual(Object.values(r.repartition_par_secteur_pct.mediane_des_comparables),
        cas.summary.sectorMedianShares.map(pct), cle);
    }
  });

  test('analyser_commune : département de la commune par défaut, sélection réduite signalée', async () => {
    const r = await appeler('analyser_commune', { code_insee: '26281' });
    assert.equal(r.zone, 'Département Drôme (26)');
    assert.match(r.precautions[0], /Moins de 5 communes comparables/);
    assert.match(r.source.donnees, /Insee/);
  });

  test('analyser_commune : zone désignée par son code ou par son nom', async () => {
    for (const [zone, code_zone, attendu] of [
      ['region', '53', 'Région Bretagne'],
      ['region', 'Bretagne', 'Région Bretagne'],
      ['region', 'provence alpes cote d\'azur', 'Région Provence-Alpes-Côte d\'Azur'],
      ['departement', 'Drôme', 'Département Drôme (26)'],
      ['departement', '2a', 'Département Corse-du-Sud (2A)']
    ]) {
      const r = await appeler('analyser_commune', { code_insee: '49007', zone, code_zone });
      assert.equal(r.zone, attendu, code_zone);
    }
  });

  test('analyser_commune : régions valides énumérées si la région est inconnue', async () => {
    const { erreur } = await appeler('analyser_commune', { code_insee: '49007', zone: 'region', code_zone: '99' });
    assert.match(erreur, /inconnu : 99/);
    assert.match(erreur, /Bretagne \(53\)/);
    assert.match(erreur, /Corse \(94\)/);
    assert.doesNotMatch(erreur, /Mayotte/);
  });

  test('analyser_commune : zone plus large proposée en l\'absence de comparable', async () => {
    const departement = await appeler('analyser_commune', { code_insee: '49007' });
    assert.equal(departement.nombre_de_comparables, 0);
    assert.match(departement.motif, /zone = "france"/);
    const france = await appeler('analyser_commune', { code_insee: '75056', zone: 'france' });
    assert.equal(france.nombre_de_comparables, 0);
    assert.doesNotMatch(france.motif, /zone = "france"/);
  });

  test('analyser_commune : zone sans données refusée, par code ou par nom', async () => {
    for (const options of [
      { zone: 'region', code_zone: 'Mayotte' }, { zone: 'region', code_zone: '06' },
      { code_zone: '976' }, { code_zone: 'mayotte' }
    ]) {
      const { erreur } = await appeler('analyser_commune', { code_insee: '49007', ...options });
      assert.match(erreur ?? '', /^Mayotte : territoire non couvert/, JSON.stringify(options));
    }
  });

  test('comparer_communes : valeurs, doublons retirés, croissance non calculée signalée', async () => {
    const r = await appeler('comparer_communes', { codes_insee: ['13004', '97357', '13004'] });
    assert.deepEqual(r.communes.map(c => c.code_insee), ['13004', '97357']);
    assert.equal(r.communes[0].entreprises_actives, 5316);
    assert.equal(r.communes[1].croissance_2014_2024_pct, null);
    assert.ok(r.precautions.some(p => p.startsWith('Croissance non calculée')));
  });

  for (const [cas, outil, args, message] of [
    ['code postal', 'analyser_commune', { code_insee: '13200' }, /diffère du code postal/],
    ['Mayotte', 'analyser_commune', { code_insee: '97611' }, /Mayotte/],
    ['département inconnu', 'analyser_commune', { code_insee: '13004', code_zone: '99' }, /inconnu : 99/],
    ['rayon sans mode rayon', 'analyser_commune', { code_insee: '13004', rayon_km: 50 }, /zone = "rayon"/],
    ['commune unique', 'comparer_communes', { codes_insee: ['13004', '13004'] }, /deux communes différentes/]
  ]) {
    test(`demande refusée avec une explication : ${cas}`, async () => {
      const { erreur } = await appeler(outil, args);
      assert.match(erreur ?? '', message);
    });
  }

  const refus = (name, args) => client.callTool({ name, arguments: args })
    .catch(err => ({ isError: true, content: [{ text: err.message }] }));

  test('paramètre hors limites refusé', async () => {
    const r = await refus('analyser_commune', { code_insee: '13004', zone: 'rayon', rayon_km: 5000 });
    assert.equal(r.isError, true);
  });

  test('paramètre inconnu refusé et nommé, pour chaque outil', async () => {
    for (const [outil, args] of [
      ['rechercher_commune', { recherche: 'Angers' }],
      ['analyser_commune', { code_insee: '49007', zone: 'region' }],
      ['comparer_communes', { codes_insee: ['49007', '21231'] }]
    ]) {
      const r = await refus(outil, { ...args, region: 'Bretagne' });
      assert.equal(r.isError, true, outil);
      assert.match(r.content[0].text, /region/, outil);
    }
  });
});
