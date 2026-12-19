import * as cache from './cache.js';
import { DATA_VERSION, ARTEFACT_PATH, checkArtefact } from './insee-api.js';
import { findComparables, summarizeComparables, countInRadius, POP_FLOOR_FOR_MATCHING } from './matching.js';
import * as ui from './ui.js';
import { exportCsv, exportMultiCsv } from './export.js';
import { fmtDate } from './format.js';
import { buildSearchIndex, searchCommunes } from './util.js';

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  communes: [],
  byCode: new Map(),
  searchIndex: [],
  regions: [],
  regionsByCode: new Map(),
  departements: [],
  departementsByCode: new Map(),
  selected: null,
  comparables: null,
  summary: null,
  pulling: false,
  hasAnalyzed: false,
  customCommunes: []
};

let scopeApi;     // renvoyé par ui.setupScopeRadio
let rayonDebounce = 0;
let uiInitialized = false;

// ---------- démarrage ----------

(async function init() {
  registerSW();
  wireBootstrapButtons();
  wireAnalyze();
  wireExport();

  const ready = await cache.isReady();
  const cachedVersion = await cache.getMeta('dataVersion');

  if (ready && cachedVersion === DATA_VERSION) {
    await loadFromCache();
    showSearch();
    return;
  }

  // Premier chargement, ou données d'un millésime antérieur : (re)prend
  // l'artefact préconstruit (~2,5 Mo compressés). S'il est inaccessible, le
  // bouton « Réessayer » relance la même opération.
  const loaded = await loadArtefact(false);

  // Artefact inaccessible mais cache exploitable (hors ligne, par exemple) :
  // les données locales restent consultables, même d'un millésime antérieur.
  if (!loaded && ready) {
    await loadFromCache();
    showSearch();
  }
})();

// Les données viennent exclusivement de l'artefact préconstruit, régénéré en CI
// par `scripts/build-data.mjs`. Le navigateur n'interroge jamais l'API Insee :
// un jeu de données renommé ou restructuré côté Insee ne peut faire échouer que
// la régénération, les visiteurs gardant des données valides entre-temps.
async function loadArtefact(refresh) {
  if (state.pulling) return false;
  state.pulling = true;
  ui.hideError();

  const btnRetry = document.getElementById('btn-pull');
  const btnRefresh = document.getElementById('btn-refresh');
  const labelEl = document.getElementById('progress-label');
  // Le bloc de chargement est affiché le temps de l'opération, puis masqué par
  // loadFromCache().
  document.getElementById('bootstrap').hidden = false;
  if (refresh) resetAnalysis();
  btnRetry.hidden = true;
  btnRefresh.disabled = true;
  ui.setProgress(0.02, 'Préparation des données…');

  try {
    ui.setProgress(0.3, 'Téléchargement des données…');
    // `no-cache` : revalidation auprès du serveur (ETag), pour qu'un
    // rafraîchissement récupère un artefact régénéré depuis la dernière visite.
    const res = await fetch(`./${ARTEFACT_PATH}`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    // res.json() évite de conserver en mémoire le texte intégral en plus de
    // l'objet décodé. En contrepartie, la progression du téléchargement n'est
    // pas détaillée, ce que la taille du fichier (~2,5 Mo) rend acceptable.
    ui.setProgress(0.6, 'Lecture des données…');
    const data = await res.json();
    const problem = checkArtefact(data);
    if (problem) throw new Error(problem);

    ui.setProgress(0.95, 'Enregistrement dans le navigateur…');
    // Purge avant écriture : `bulkPut` fusionne sur la clé `code` sans supprimer
    // les communes absentes du nouveau référentiel. Elle n'intervient qu'une
    // fois l'artefact téléchargé et validé.
    await cache.clearAll();
    await cache.bulkPut(data.records);
    await cache.setMeta('dataVersion', DATA_VERSION);
    await cache.setMeta('lastPullAt', data.builtAt ? Date.parse(data.builtAt) : Date.now());
    await cache.setMeta('regions', data.regions || []);
    await cache.setMeta('departements', data.departements || []);
    ui.setProgress(1, `Terminé — ${data.records.length.toLocaleString('fr-FR')} communes chargées`);

    await loadFromCache();
    showSearch();
    return true;
  } catch (err) {
    console.warn('Artefact préconstruit indisponible :', err);
    document.getElementById('progress').hidden = true;
    if (refresh) {
      // La purge n'a lieu qu'après validation de l'artefact : les données en
      // cache sont intactes, la vue est rétablie avant l'affichage de l'erreur.
      if (await cache.isReady()) {
        await loadFromCache();
        showSearch();
      }
      ui.showError(`Le chargement a échoué : ${err.message}. Veuillez réessayer plus tard.`);
    } else {
      btnRetry.hidden = false;
      labelEl.textContent = 'Données momentanément indisponibles. Vérifiez votre connexion, puis réessayez.';
    }
    return false;
  } finally {
    btnRefresh.disabled = false;
    state.pulling = false;
  }
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// ---------- chargement et rafraîchissement ----------

function wireBootstrapButtons() {
  document.getElementById('btn-pull').addEventListener('click', () => loadArtefact(false));
  document.getElementById('btn-refresh').addEventListener('click', () => loadArtefact(true));
}

// Réinitialise l'état de l'application : les communes étant rechargées,
// l'analyse en cours n'est plus valable.
function resetAnalysis() {
  state.selected = null;
  state.comparables = null;
  state.summary = null;
  state.hasAnalyzed = false;
  state.customCommunes = [];
  const input = document.getElementById('commune-input');
  if (input) input.value = '';
  const multiInput = document.getElementById('multi-input');
  if (multiInput) multiInput.value = '';
  document.getElementById('search-summary').hidden = true;
  document.getElementById('results').hidden = true;
  document.getElementById('tabs').hidden = true;
  ui.renderMultiCompare(state.customCommunes, removeMultiCommune);
}

async function loadFromCache() {
  state.communes = await cache.getAllCommunes();
  state.byCode = new Map(state.communes.map(c => [c.code, c]));
  state.searchIndex = buildSearchIndex(state.communes);
  state.regions = (await cache.getMeta('regions')) || [];
  state.departements = (await cache.getMeta('departements')) || [];

  // Repli : si les listes de régions ou de départements manquent dans le cache
  // local, elles sont demandées à geo.api.gouv.fr. C'est le seul cas où le
  // navigateur interroge cette API.
  if (!state.regions.length || !state.departements.length) {
    try {
      const [regions, departements] = await Promise.all([
        fetch('https://geo.api.gouv.fr/regions').then(r => r.ok ? r.json() : []),
        fetch('https://geo.api.gouv.fr/departements?fields=code,nom,codeRegion').then(r => r.ok ? r.json() : [])
      ]);
      if (regions.length)      { state.regions = regions;          await cache.setMeta('regions', regions); }
      if (departements.length) { state.departements = departements; await cache.setMeta('departements', departements); }
    } catch (err) {
      console.warn('Référentiels régions/départements indisponibles :', err);
    }
  }

  // Repli : un `codeRegion` absent est déduit du département.
  const deptToRegion = new Map(state.departements.map(d => [d.code, d.codeRegion]));
  for (const c of state.communes) {
    if (!c.codeRegion && c.dept) {
      c.codeRegion = deptToRegion.get(c.dept) || null;
    }
  }

  state.regionsByCode = new Map(state.regions.map(r => [r.code, r]));
  state.departementsByCode = new Map(state.departements.map(d => [d.code, d]));

  const ts = await cache.getMeta('lastPullAt');
  const nArm = state.communes.filter(c => c.isArm).length;
  document.getElementById('cache-status').textContent =
    `${(state.communes.length - nArm).toLocaleString('fr-FR')} communes et ${nArm} arrondissements municipaux · fichier généré le ${fmtDate(ts)}`;
  document.getElementById('header-meta').hidden = false;
  document.getElementById('bootstrap').hidden = true;
}

function showSearch() {
  document.getElementById('tabs').hidden = false;
  document.getElementById('panel-single').hidden = false;
  document.getElementById('panel-multi').hidden = true;
  document.getElementById('search').hidden = false;
  document.getElementById('search-multi').hidden = true;
  document.getElementById('search-summary').hidden = true;

  // Les listes déroulantes sont reconstruites à chaque appel : les régions et
  // départements peuvent avoir changé après un rafraîchissement.
  ui.populateScopeOptions(state.regions, state.departements);

  if (uiInitialized) return;

  // Initialisation unique : répétée à chaque rafraîchissement, elle cumulerait
  // les écouteurs et déclencherait plusieurs fois chaque analyse.
  setupSearchUI();
  scopeApi = ui.setupScopeRadio({ onChange: onScopeChange });
  ui.setupStickyBanner({ onChange: () => ui.expandSearch() });
  setupMultiCompare();
  setupTabs();

  document.getElementById('btn-modify').addEventListener('click', () => {
    ui.expandSearch();
    // ui.expandSearch déplace le focus avec `preventScroll`, pour ne pas
    // interférer avec ce défilement.
    document.getElementById('search').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  });

  uiInitialized = true;
}

// ---------- onglets : Une commune | Plusieurs communes ----------

function setupTabs() {
  const tabs = Array.from(document.querySelectorAll('.search-tab'));
  tabs.forEach(t => {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
    t.addEventListener('keydown', (e) => {
      const idx = tabs.indexOf(t);
      if (e.key === 'ArrowRight') { e.preventDefault(); tabs[(idx + 1) % tabs.length].focus(); tabs[(idx + 1) % tabs.length].click(); }
      if (e.key === 'ArrowLeft')  { e.preventDefault(); tabs[(idx - 1 + tabs.length) % tabs.length].focus(); tabs[(idx - 1 + tabs.length) % tabs.length].click(); }
    });
  });
}

function switchTab(tab) {
  const tabs = document.querySelectorAll('.search-tab');
  tabs.forEach(t => {
    const isActive = t.dataset.tab === tab;
    t.setAttribute('aria-selected', isActive ? 'true' : 'false');
    // Motif WAI-ARIA « tablist » : seul l'onglet actif est atteint par Tab.
    t.setAttribute('tabindex', isActive ? '0' : '-1');
  });

  // Panneaux associés aux onglets (motif WAI-ARIA « tabs »).
  document.getElementById('panel-single').hidden = (tab !== 'single');
  document.getElementById('panel-multi').hidden  = (tab !== 'multi');

  const search        = document.getElementById('search');
  const searchMulti   = document.getElementById('search-multi');
  const searchSummary = document.getElementById('search-summary');
  const results       = document.getElementById('results');

  if (tab === 'multi') {
    search.hidden = true;
    searchMulti.hidden = false;
    searchSummary.hidden = true;
    results.hidden = true;
    return;
  }

  // Onglet « Une commune » : après une analyse réussie, la barre récapitulative
  // remplace le bloc de recherche.
  searchMulti.hidden = true;
  if (state.hasAnalyzed && state.selected && state.comparables) {
    search.hidden = true;
    searchSummary.hidden = false;
    results.hidden = false;
  } else {
    search.hidden = false;
    searchSummary.hidden = true;
    results.hidden = true;
  }
}

// ---------- onglet « Plusieurs communes » ----------

function setupMultiCompare() {
  const input = document.getElementById('multi-input');
  const list = document.getElementById('multi-autocomplete');
  if (!input || !list) return;

  ui.setupAutocomplete(input, list, suggestCommunes, item => {
    addMultiCommune(item._commune);
    input.value = '';
    input.focus();
  });
  ui.renderMultiCompare(state.customCommunes, removeMultiCommune);
}

function addMultiCommune(commune) {
  if (!commune || !commune.code) return;
  if (state.customCommunes.some(c => c.code === commune.code)) return;
  if (state.customCommunes.length >= 10) return;
  state.customCommunes.push(commune);
  ui.renderMultiCompare(state.customCommunes, removeMultiCommune);
}

function removeMultiCommune(code) {
  state.customCommunes = state.customCommunes.filter(c => c.code !== code);
  ui.renderMultiCompare(state.customCommunes, removeMultiCommune);
}

// ---------- recherche et suggestions ----------

const suggestCommunes = q => searchCommunes(state.searchIndex, q)
  .map(c => ({ name: `${c.name} (${c.dept})`, code: c.code, _commune: c }));

function setupSearchUI() {
  const input = document.getElementById('commune-input');
  const list = document.getElementById('autocomplete');
  const btn = document.getElementById('btn-analyze');

  ui.setupAutocomplete(input, list, suggestCommunes, item => {
    const newCode = item._commune.code;
    const targetChanged = !state.selected || state.selected.code !== newCode;
    state.selected = item._commune;
    btn.disabled = false;
    // Changement de cible : l'analyse précédente est invalidée, afin qu'une
    // erreur sur la nouvelle commune ne réaffiche pas les anciens résultats.
    if (targetChanged) {
      state.hasAnalyzed = false;
      state.comparables = null;
      state.summary = null;
      document.getElementById('search-summary').hidden = true;
      document.getElementById('results').hidden = true;
    }
    ui.syncScopeWithTarget(state.selected, state.regionsByCode, state.departementsByCode);
    updateRayonCount();
    ui.setSearchHint(null);
    runAnalysis(state.selected);
  });

  input.addEventListener('input', () => {
    state.selected = null;
    btn.disabled = true;
    // L'aide à la saisie n'apparaît qu'à partir de deux caractères, seuil
    // d'affichage des suggestions.
    if (input.value.trim().length >= 2) {
      ui.setSearchHint('Sélectionnez une commune dans la liste pour lancer l’analyse.');
    } else {
      ui.setSearchHint(null);
    }
  });
}

// ---------- changement de zone ----------

function onScopeChange() {
  if (!state.selected) return;
  // Libellés des boutons : « Même région » ou « Région choisie », etc.
  ui.refreshScopeLabels(state.selected);
  // Nombre de communes dans le rayon
  updateRayonCount();
  // Tout changement de zone relance l'analyse, y compris lorsque la précédente
  // n'avait donné aucun résultat : élargir la zone peut en fournir.
  clearTimeout(rayonDebounce);
  rayonDebounce = setTimeout(() => runAnalysis(state.selected), 200);
}

function updateRayonCount() {
  const kind = scopeApi?.getKind?.();
  if (kind !== 'distance' || !state.selected) {
    ui.setRayonCount(null);
    return;
  }
  const radius = Number(document.getElementById('radius').value) || 50;
  const n = countInRadius(state.selected, state.communes, radius);
  ui.setRayonCount(n);
}

// ---------- analyse ----------

function wireAnalyze() {
  document.getElementById('btn-analyze').addEventListener('click', () => {
    if (!state.selected) return;
    runAnalysis(state.selected);
  });
}

function runAnalysis(target) {
  // Invalide l'analyse précédente : en cas d'échec, switchTab et onScopeChange
  // ne doivent pas réafficher des résultats obsolètes.
  state.hasAnalyzed = false;
  state.comparables = null;
  state.summary = null;
  document.getElementById('search-summary').hidden = true;
  document.getElementById('results').hidden = true;

  const scope = ui.readScopeFromUI();
  const result = findComparables(target, state.communes, { scope });

  if (result.reason === 'pop_floor') {
    ui.showError(
      `${target.name} compte ${target.population.toLocaleString('fr-FR')} habitants. ` +
      `En dessous de ${POP_FLOOR_FOR_MATCHING.toLocaleString('fr-FR')} habitants, le nombre d'entreprises ` +
      `est trop faible pour comparer de façon fiable leur répartition par secteur.`,
      'Comparaison indisponible — commune trop petite'
    );
    document.getElementById('results').hidden = true;
    ui.expandSearch();
    return;
  }
  if (result.reason === 'no_data') {
    ui.showError(
      `Aucune commune de taille comparable à ${target.name} dans la zone choisie. ` +
      (scope.kind === 'national'
        ? `L'onglet « Plusieurs communes » permet une comparaison libre.`
        : `Élargissez la zone (« Toute la France ») ou augmentez le rayon en mode « Autour ».`),
      'Comparaison indisponible — aucune commune comparable'
    );
    document.getElementById('results').hidden = true;
    ui.expandSearch();
    return;
  }
  ui.hideError();

  const comparables = result.candidates;
  const summary = summarizeComparables(target, comparables);
  state.comparables = comparables;
  state.summary = summary;
  state.hasAnalyzed = true;

  ui.renderTarget(target, summary);
  ui.renderSectorChart(target, summary.summary.sectorMedianShares, { coverage: target.sectorialCoverage });
  ui.renderComparables(comparables, summary, target);
  ui.applyComparablesCollapse();
  ui.renderLimitedPanelWarning(comparables.length, result.scope, state.regionsByCode, state.departementsByCode);
  ui.renderScopeBadge(result.scope, target, comparables.length, state.regionsByCode, state.departementsByCode);
  ui.updateStickyBanner(target, result.scope, state.regionsByCode, state.departementsByCode);
  ui.showSearchSummary(target, result.scope, state.regionsByCode, state.departementsByCode);

  const resultsEl = document.getElementById('results');
  const wasHidden = resultsEl.hidden;
  resultsEl.hidden = false;
  if (wasHidden) {
    document.getElementById('search-summary').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }
  // Le focus est porté sur le titre de la commune cible (tabindex=-1) pour que
  // les lecteurs d'écran annoncent la fin de l'analyse.
  document.getElementById('target-name').focus({ preventScroll: true });
}

// ---------- export ----------

function wireExport() {
  document.getElementById('btn-export').addEventListener('click', () => {
    if (!state.selected || !state.comparables) return;
    const scope = ui.readScopeFromUI();
    exportCsv(state.selected, state.comparables, state.summary, scope,
      { regionsByCode: state.regionsByCode, deptsByCode: state.departementsByCode });
  });
  document.getElementById('btn-multi-export').addEventListener('click', () => {
    if (state.customCommunes.length < 2) return;
    exportMultiCsv(state.customCommunes);
  });
}
