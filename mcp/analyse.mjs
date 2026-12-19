// Opérations proposées par le serveur MCP, sans dépendance au protocole.
//
// Les calculs sont ceux du site (js/matching.js) : ce module se limite à
// l'accès aux données, au contrôle des paramètres et à la mise en forme.

import { readFileSync } from 'node:fs';
import {
  findComparables, summarizeComparables,
  N_RECOMMENDED, POP_FLOOR_FOR_MATCHING
} from '../js/matching.js';
import {
  A10_SECTORS, ARTEFACT_PATH, OBSERVATION_YEARS, SECTOR_LABELS,
  STOCK_BASELINE_YEAR, STOCK_YEAR, checkArtefact
} from '../js/insee-api.js';
import { scopeLabel } from '../js/format.js';
import { buildSearchIndex, normalize, searchCommunes } from '../js/util.js';

// Erreur due aux paramètres reçus : son message est renvoyé au modèle, qui peut
// corriger sa demande.
export class ErreurDemande extends Error {}

const CROISSANCE = `croissance_${STOCK_BASELINE_YEAR}_${STOCK_YEAR}_pct`;

export const SOURCE = {
  donnees: 'Insee, Side (démographie d\'entreprises) et populations municipales du Recensement. Licence Ouverte 2.0.',
  calculs: 'Comparateur de communes : sélection des comparables, médianes, quartiles et écarts. Résultats ni édités ni validés par l\'Insee.',
  millesimes: {
    population: OBSERVATION_YEARS.populations,
    entreprises_actives: OBSERVATION_YEARS.stocks,
    creations: OBSERVATION_YEARS.creations
  }
};

const PRECAUTIONS = [
  'Entreprises actives : unités légales marchandes hors agriculture ayant eu une activité dans l\'année, comptées dans la commune de leur siège.',
  'Ne pas calculer de taux créations / entreprises actives : selon l\'Insee, les créations ne peuvent pas être rapportées aux stocks, car elles dénombrent des immatriculations, que l\'activité ait démarré ou non.'
];

export const LIMITE_MAX = 50;

const SANS_RESULTAT = 'Aucun résultat pour cette saisie, ce qui ne signifie pas que la commune est absente des données. ' +
  'Vérifier l\'orthographe et essayer le nom seul, sans département ni numéro d\'arrondissement ; ' +
  'le code postal n\'est pas reconnu, seul le code Insee l\'est. ' +
  'Ne sont pas couvertes : les communes de moins de 50 habitants, Mayotte et les collectivités d\'outre-mer.';

const arrondi = (v, decimales = 1) =>
  v == null || !Number.isFinite(v) ? null : Number(v.toFixed(decimales));
const pct = v => (v == null ? null : arrondi(v * 100));

export function ouvrir(url = new URL(`../${ARTEFACT_PATH}`, import.meta.url)) {
  const artefact = JSON.parse(readFileSync(url, 'utf8'));
  const refus = checkArtefact(artefact);
  if (refus) throw new Error(refus);

  const communes = artefact.records;
  const parCode = new Map(communes.map(c => [c.code, c]));
  const index = buildSearchIndex(communes);
  const regions = new Map(artefact.regions.map(r => [r.code, r]));
  const departements = new Map(artefact.departements.map(d => [d.code, d]));
  // Zones comptant au moins une commune : Mayotte figure dans les listes de
  // départements et de régions, mais pas dans les données.
  const zonesCouvertes = new Set(communes.flatMap(c => [departements.get(c.dept), regions.get(c.codeRegion)]));

  function commune(code) {
    const cle = String(code).trim().toUpperCase();
    const trouvee = parCode.get(cle);
    if (trouvee) return trouvee;
    if (/^97[5678]|^98/.test(cle)) {
      throw new ErreurDemande(`${cle} : Mayotte et les collectivités d'outre-mer ne sont pas couvertes par les données.`);
    }
    throw new ErreurDemande(
      `Aucune commune de code Insee ${cle} dans les données. Le code Insee diffère du code postal : ` +
      'utiliser rechercher_commune. Les communes de moins de 50 habitants ne sont pas couvertes.'
    );
  }

  const identite = c => ({
    code_insee: c.code,
    nom: c.name,
    departement: `${departements.get(c.dept)?.nom ?? c.dept} (${c.dept})`,
    region: regions.get(c.codeRegion)?.nom ?? c.codeRegion,
    ...(c.isArm ? { nature: 'arrondissement municipal' } : {}),
    population: c.population
  });

  const indicateurs = c => ({
    entreprises_actives: c.stock,
    entreprises_pour_1000_habitants: arrondi(c.density),
    [CROISSANCE]: pct(c.growth10y),
    creations_annuelles: c.creations
  });

  const repartition = parts => Object.fromEntries(
    A10_SECTORS.map((s, i) => [SECTOR_LABELS[s], pct(parts[i])])
  );

  const sansCroissance = liste => liste.some(c => c.growth10y == null)
    ? ['Croissance non calculée (null) lorsque la commune comptait moins de 20 unités légales en ' + `${STOCK_BASELINE_YEAR}.`]
    : [];

  // Département ou région désigné par son code Insee ou par son nom.
  function codeZone(type, liste, saisie) {
    const nom = normalize(saisie);
    const trouvee = liste.get(saisie.trim().toUpperCase())
      ?? [...liste.values()].find(z => normalize(z.nom) === nom);
    if (trouvee) {
      if (zonesCouvertes.has(trouvee)) return trouvee.code;
      throw new ErreurDemande(`${trouvee.nom} : territoire non couvert par les données.`);
    }
    if (type === 'region') {
      const couvertes = [...liste.values()].filter(r => zonesCouvertes.has(r));
      throw new ErreurDemande(
        `Code ou nom de région inconnu : ${saisie}. Régions : ${couvertes.map(r => `${r.nom} (${r.code})`).join(', ')}.`
      );
    }
    throw new ErreurDemande(
      `Code ou nom de département inconnu : ${saisie}. Indiquer un code (49, 2A, 974) ou un nom (Maine-et-Loire) ; ` +
      'pour une région, préciser zone = "region".'
    );
  }

  function zone({ zone: type = 'departement', code_zone, rayon_km }, cible) {
    if (code_zone != null && type !== 'departement' && type !== 'region') {
      throw new ErreurDemande('code_zone ne s\'utilise qu\'avec zone = "departement" ou "region".');
    }
    if (rayon_km != null && type !== 'rayon') {
      throw new ErreurDemande('rayon_km ne s\'utilise qu\'avec zone = "rayon".');
    }
    if (type === 'france') return { kind: 'national' };
    if (type === 'rayon') return { kind: 'distance', value: rayon_km ?? 50 };
    const [kind, liste, parDefaut] = type === 'region'
      ? ['region', regions, cible.codeRegion]
      : ['departement', departements, cible.dept];
    return { kind, value: code_zone == null ? parDefaut : codeZone(type, liste, code_zone) };
  }

  return {
    rechercher({ recherche, limite = 10 }) {
      const trouvees = searchCommunes(index, recherche, Infinity);
      const resultats = trouvees.slice(0, limite).map(identite);
      const reponse = { nombre_total: trouvees.length, resultats };
      if (!trouvees.length) return { ...reponse, note: SANS_RESULTAT };
      if (trouvees.length === resultats.length) return reponse;
      return {
        ...reponse,
        note: `Liste incomplète (${resultats.length} sur ${trouvees.length}). ` +
          `Préciser le nom ou augmenter limite (${LIMITE_MAX} au plus).`
      };
    },

    analyser({ code_insee, ...options }) {
      const cible = commune(code_insee);
      const scope = zone(options, cible);
      const { reason, candidates } = findComparables(cible, communes, { scope });
      const reponse = {
        commune: { ...identite(cible), ...indicateurs(cible) },
        zone: scopeLabel(scope, regions, departements),
        nombre_de_comparables: candidates.length
      };

      if (reason !== 'ok') {
        const motif = reason === 'pop_floor'
          ? `Analyse non proposée en dessous de ${POP_FLOOR_FOR_MATCHING} habitants : le nombre d'entreprises est trop faible ` +
            'pour comparer de façon fiable leur répartition par secteur. comparer_communes reste utilisable.'
          : 'Aucune commune de taille comparable dans cette zone. ' + (scope.kind === 'national'
            ? 'Utiliser comparer_communes.'
            : 'Élargir la recherche à toute la France (zone = "france") ou utiliser comparer_communes.');
        return { ...reponse, motif, precautions: PRECAUTIONS, source: SOURCE };
      }

      const { summary, delta } = summarizeComparables(cible, candidates);
      const quartiles = (s, f) => ({ quartile_1: f(s.q1), mediane: f(s.median), quartile_3: f(s.q3) });
      return {
        ...reponse,
        distribution_des_comparables: {
          population: quartiles(summary.population, arrondi),
          entreprises_actives: quartiles(summary.stock, arrondi),
          entreprises_pour_1000_habitants: quartiles(summary.density, arrondi),
          [CROISSANCE]: quartiles(summary.growth10y, pct),
          creations_annuelles: quartiles(summary.creations, arrondi)
        },
        ecart_a_la_mediane: {
          entreprises_actives_pct: pct(delta.stock),
          entreprises_pour_1000_habitants_pct: pct(delta.density),
          croissance_points: pct(delta.growth10y),
          creations_annuelles_pct: pct(delta.creations)
        },
        repartition_par_secteur_pct: {
          commune: repartition(cible.sectorShares),
          mediane_des_comparables: repartition(summary.sectorMedianShares)
        },
        communes_comparables: candidates.map(({ commune: c, distanceKm }) => ({
          ...identite(c), ...indicateurs(c), distance_km: arrondi(distanceKm)
        })),
        precautions: [
          ...(candidates.length < N_RECOMMENDED
            ? [`Moins de ${N_RECOMMENDED} communes comparables : une seule commune atypique peut influencer les écarts à la médiane.`]
            : []),
          ...sansCroissance([cible, ...candidates.map(c => c.commune)]),
          ...PRECAUTIONS
        ],
        source: SOURCE
      };
    },

    comparer({ codes_insee }) {
      const liste = [...new Map(codes_insee.map(commune).map(c => [c.code, c])).values()];
      if (liste.length < 2) throw new ErreurDemande('Indiquer au moins deux communes différentes.');
      return {
        communes: liste.map(c => ({
          ...identite(c), ...indicateurs(c),
          repartition_par_secteur_pct: c.stock ? repartition(c.sectorShares) : null
        })),
        precautions: [
          'Communes choisies librement : elles peuvent différer par leur taille et leur profil.',
          ...sansCroissance(liste),
          ...PRECAUTIONS
        ],
        source: SOURCE
      };
    }
  };
}
