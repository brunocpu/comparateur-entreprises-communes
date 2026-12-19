import { A10_SECTORS, SECTOR_LABELS, SECTOR_DETAILS, STOCK_BASELINE_YEAR, STOCK_YEAR } from './insee-api.js';
import { fmtInt, fmtDec1, fmtPct, fmtDeltaVsMedian, fmtPointsVsMedian, fmtCommunesComparables, scopeLabel } from './format.js';
import { escapeHtml } from './util.js';
import { N_RECOMMENDED, COVERAGE_FLOOR } from './matching.js';

// Respect du paramètre système « réduire les animations » (WCAG 2.3.3).
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- infobulle partagée (WCAG 1.4.13) ----------
// Un seul élément sert à tous les libellés. Il s'affiche au focus clavier et au
// survol, et se ferme par Échap ou quand le pointeur quitte à la fois le
// libellé et l'infobulle.
let tooltipEl = null;
let tooltipHideTimer = 0;
function ensureTooltipEl() {
  if (tooltipEl) return tooltipEl;
  tooltipEl = document.createElement('div');
  tooltipEl.className = 'tooltip';
  tooltipEl.setAttribute('role', 'tooltip');
  tooltipEl.hidden = true;
  // Le survol de l'infobulle annule sa fermeture, pour que son contenu puisse
  // être lu.
  tooltipEl.addEventListener('mouseenter', () => clearTimeout(tooltipHideTimer));
  tooltipEl.addEventListener('mouseleave', () => {
    tooltipHideTimer = setTimeout(hideTooltip, 80);
  });
  document.body.appendChild(tooltipEl);
  return tooltipEl;
}
function showTooltip(targetEl, text) {
  if (!text) return;
  clearTimeout(tooltipHideTimer);
  const tip = ensureTooltipEl();
  tip.textContent = text;
  tip.hidden = false;
  // Position : sous le libellé, recadrée pour rester dans la fenêtre.
  const rect = targetEl.getBoundingClientRect();
  const tipW = tip.offsetWidth;
  const margin = 8;
  let left = rect.left + window.scrollX;
  if (left + tipW > window.scrollX + window.innerWidth - margin) {
    left = window.scrollX + window.innerWidth - tipW - margin;
  }
  if (left < window.scrollX + margin) left = window.scrollX + margin;
  tip.style.left = `${left}px`;
  tip.style.top = `${rect.bottom + window.scrollY + 6}px`;
}
function hideTooltip() {
  if (tooltipEl) tooltipEl.hidden = true;
}
function attachTooltip(el) {
  const text = el.dataset.tooltip;
  if (!text) return;
  el.addEventListener('mouseenter', () => showTooltip(el, text));
  el.addEventListener('mouseleave', () => {
    tooltipHideTimer = setTimeout(hideTooltip, 80);
  });
  el.addEventListener('focus',  () => showTooltip(el, text));
  el.addEventListener('blur',   hideTooltip);
  el.addEventListener('keydown', (e) => {
    // Échap ferme l'infobulle sans déplacer le focus (WCAG 1.4.13).
    if (e.key === 'Escape' && tooltipEl && !tooltipEl.hidden) {
      e.preventDefault();
      hideTooltip();
    }
  });
}

// ---------- suggestions de communes ----------

export function setupAutocomplete(input, listEl, getItems, onPick) {
  let items = [];
  let active = -1;
  let closeTimer = null;

  const close = () => {
    items = [];
    listEl.innerHTML = '';
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const render = () => {
    listEl.innerHTML = '';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.id = `${listEl.id}-opt-${i}`;
      li.setAttribute('role', 'option');
      if (i === active) {
        li.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', li.id);
      }
      li.innerHTML = `<span>${escapeHtml(it.name)}</span>` +
        `<span class="ac-code">${escapeHtml(it.code)}</span>`;
      li.addEventListener('mousedown', e => {
        e.preventDefault();
        pick(it);
      });
      listEl.appendChild(li);
    });
    input.setAttribute('aria-expanded', items.length ? 'true' : 'false');
  };

  const pick = (it) => {
    input.value = it.name;
    close();
    onPick(it);
  };

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) { close(); return; }
    items = getItems(q).slice(0, 10);
    active = -1;
    render();
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      // Entrée valide la suggestion active (parcourue avec ↑/↓) ou, à défaut,
      // la première de la liste.
      if (active >= 0 && items[active]) { e.preventDefault(); pick(items[active]); return; }
      if (items.length >= 1)            { e.preventDefault(); pick(items[0]);      return; }
    }
    if (!items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; render(); }
    else if (e.key === 'Escape') { close(); }
  });

  // Fermeture différée à la perte du focus, annulée si le champ le reprend.
  input.addEventListener('blur', () => { closeTimer = setTimeout(close, 120); });
  input.addEventListener('focus', () => clearTimeout(closeTimer));
}

// ---------- fiche de la commune cible ----------

export function renderTarget(target, summary) {
  const nameEl = document.getElementById('target-name');
  const armPrefix = target.isArm ? 'Arrondissement municipal — ' : '';
  nameEl.textContent = `${armPrefix}${target.name} (${target.code})`;
  // La ligne `target-meta` est rédigée par renderScopeBadge, qui connaît la zone.

  setIndicator('stock',   fmtInt(target.stock),         summary.delta.stock,     fmtDeltaVsMedian);
  setIndicator('density', fmtDec1(target.density),      summary.delta.density,   fmtDeltaVsMedian);
  setIndicator('growth',  fmtPct(target.growth10y),     summary.delta.growth10y, fmtPointsVsMedian);
  setIndicator('crea',    fmtInt(target.creations),     summary.delta.creations, fmtDeltaVsMedian);

  // Sous chaque indicateur : intervalle Q1–Q3, médiane et position de la cible
  renderBullet('stock',   target.stock,      summary.summary.stock);
  renderBullet('density', target.density,    summary.summary.density);
  renderBullet('growth',  target.growth10y,  summary.summary.growth10y);
  renderBullet('crea',    target.creations,  summary.summary.creations);
}

function setIndicator(key, value, delta, fmtDelta) {
  document.getElementById(`ind-${key}`).textContent = value;
  const d = document.getElementById(`ind-${key}-delta`);
  if (delta == null) { d.textContent = ''; d.className = 'indicator-delta'; return; }
  d.textContent = fmtDelta(delta);
  d.className = 'indicator-delta ' + (delta >= 0 ? 'delta-pos' : 'delta-neg');
}

// Graphique de position (SVG) : bande Q1–Q3, trait pour la médiane, point pour
// la cible. L'échelle couvre ces quatre valeurs, avec une marge de 12 % de
// chaque côté ; elle ne part donc pas de zéro.
const BULLET_LABELS = {
  stock:   { noun: 'entreprises actives',         fmt: fmtInt },
  density: { noun: 'entreprises pour 1 000 hab.', fmt: fmtDec1 },
  growth:  { noun: `croissance ${STOCK_BASELINE_YEAR}→${STOCK_YEAR}`, fmt: fmtPct },
  crea:    { noun: 'créations par an',            fmt: fmtInt }
};
function renderBullet(key, target, stat) {
  const el = document.getElementById(`ind-${key}-bullet`);
  if (!el) return;
  const { q1, median, q3 } = stat || {};
  if (![target, q1, median, q3].every(v => v != null && Number.isFinite(v))) {
    el.innerHTML = '';
    return;
  }
  const vals = [q1, median, q3, target];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const range = Math.max(hi - lo, Math.abs(hi) * 0.05, 0.001);
  const pad = range * 0.12;
  lo -= pad; hi += pad;
  const span = hi - lo;
  const pos = v => ((v - lo) / span * 100).toFixed(2);
  const cls = target >= median ? 'above' : 'below';

  // Texte de remplacement pour les lecteurs d'écran : valeurs et position de la
  // cible dans la distribution des comparables.
  const f = BULLET_LABELS[key] || { noun: '', fmt: v => String(v) };
  const position = target >= q3     ? 'au-dessus du quart supérieur'
                 : target >= median ? 'au-dessus de la médiane'
                 : target >= q1     ? 'sous la médiane'
                 :                    'sous le quart inférieur';
  const ariaLabel =
    `${f.noun} — cible ${f.fmt(target)}, ${position} des comparables ` +
    `(quart inférieur ${f.fmt(q1)}, médiane ${f.fmt(median)}, quart supérieur ${f.fmt(q3)}).`;

  // Positions horizontales en pourcentage : la largeur s'adapte sans déformer le point.
  el.innerHTML = `
    <svg role="img" aria-label="${escapeHtml(ariaLabel)}">
      <line x1="0" y1="8" x2="100%" y2="8" class="bullet-track"/>
      <rect x="${pos(q1)}%" y="5" width="${(pos(q3) - pos(q1)).toFixed(2)}%" height="6" class="bullet-iqr"/>
      <line x1="${pos(median)}%" y1="3" x2="${pos(median)}%" y2="13" class="bullet-median"/>
      <circle cx="${pos(target)}%" cy="8" r="3.5" class="bullet-target ${cls}"/>
    </svg>`;
}

// Barres de fond du tableau : largeur proportionnelle à la valeur, rapportée au
// maximum de la colonne. Les colonnes sont repérées par leur position réelle, en
// tenant compte des cellules fusionnées (libellé des lignes de quartiles).
function cellAtColumn(row, column) {
  let position = 0;
  for (const cell of row.children) {
    if (position === column) return cell;
    position += cell.colSpan;
  }
  return null;
}
function applyBarInCell(table, columnIndices) {
  const allRows = [...table.querySelectorAll('tbody tr'), ...table.querySelectorAll('tfoot tr')];
  for (const colIdx of columnIndices) {
    const cells = allRows.map(r => cellAtColumn(r, colIdx)).filter(Boolean);
    const values = cells.map(td => parseLocaleNumber(td.textContent));
    const finiteVals = values.filter(v => Number.isFinite(v));
    if (!finiteVals.length) continue;
    const min = Math.min(...finiteVals);
    const max = Math.max(...finiteVals);
    const hasNeg = min < 0;
    const absMax = Math.max(Math.abs(min), Math.abs(max));
    cells.forEach((td, i) => {
      const v = values[i];
      td.classList.add('has-bar');
      if (!Number.isFinite(v) || absMax === 0) {
        td.style.setProperty('--bar-width', '0%');
        return;
      }
      // Colonne comportant des valeurs négatives (croissance) : |v| / max(|v|).
      // Autres colonnes : v / max.
      const ratio = hasNeg ? Math.abs(v) / absMax : v / max;
      td.style.setProperty('--bar-width', `${(ratio * 100).toFixed(1)}%`);
      if (hasNeg && v < 0) td.classList.add('bar-neg');
      else td.classList.remove('bar-neg');
    });
  }
}

function parseLocaleNumber(s) {
  if (!s) return NaN;
  // Retire les séparateurs de milliers français et convertit la virgule décimale.
  const cleaned = s.replace(/[  \s]/g, '').replace(',', '.').replace('%', '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

// ---------- répartition par secteur ----------

// `medianShares` : part médiane de chaque secteur chez les comparables, figurée
// par un trait vertical.
export function renderSectorChart(target, medianShares, opts = {}) {
  const { coverage = 1 } = opts;
  const container = document.getElementById('sector-chart');
  container.innerHTML = '';

  // Échelle de 0 à 60 %, commune à tous les secteurs, pour que les écarts restent
  // lisibles. Au-delà, la barre est pleine et seule la valeur affichée fait foi.
  const maxScale = 0.6;

  A10_SECTORS.forEach((code, i) => {
    const t = target.sectorShares[i] || 0;
    const m = medianShares ? (medianShares[i] || 0) : null;
    const row = document.createElement('div');
    row.className = 'sector-row';
    const tWidth = Math.min(100, t / maxScale * 100);
    const mWidth = m != null ? Math.min(100, m / maxScale * 100) : null;
    const detail = SECTOR_DETAILS[code] || '';
    const tooltipText = `${SECTOR_LABELS[code]} — détail des sections A21 :\n${detail}`;
    row.innerHTML = `
      <div class="sector-info">
        <span class="sector-label has-tooltip" tabindex="0"
              data-tooltip="${escapeHtml(tooltipText)}"
              aria-label="${escapeHtml(SECTOR_LABELS[code])} — sections incluses : ${escapeHtml(detail)}">
          ${escapeHtml(SECTOR_LABELS[code])}
        </span>
        <span class="sector-values">
          <strong>cible ${fmtPct(t)}</strong>
          ${m != null ? `<span class="muted">médiane ${fmtPct(m)}</span>` : ''}
        </span>
      </div>
      <div class="sector-bars" role="img" aria-label="part sectorielle ${SECTOR_LABELS[code]} : cible ${fmtPct(t)}, médiane ${m != null ? fmtPct(m) : 'non disponible'}">
        <div class="sector-bar-target" style="width:${tWidth.toFixed(1)}%"></div>
        ${mWidth != null ? `<div class="sector-bar-median" style="left:${mWidth.toFixed(1)}%"></div>` : ''}
      </div>
    `;
    container.appendChild(row);
  });

  // Infobulle détaillant les sections A21. L'attribut HTML `title` ne convient
  // pas : il n'est pas accessible au clavier.
  container.querySelectorAll('.sector-label.has-tooltip').forEach(attachTooltip);

  // Avertissement si la somme des secteurs publiés est inférieure au total. Le
  // cas ne se présente pas au millésime 2024, où les neuf secteurs sont
  // diffusés pour toutes les communes ; le contrôle vaut pour les suivants.
  const note = document.getElementById('sector-note');
  if (note) {
    if (coverage != null && coverage < COVERAGE_FLOOR) {
      note.hidden = false;
      note.textContent =
        `Répartition sectorielle partielle : les données publiées ne ventilent par secteur que ` +
        `${(coverage * 100).toFixed(0)} % des entreprises actives. La comparaison est donnée à titre indicatif.`;
    } else {
      note.hidden = true;
    }
  }
}

// ---------- tableau des comparables ----------

function renderCommuneRow(commune, { isTarget = false } = {}) {
  const tr = document.createElement('tr');
  if (isTarget) tr.className = 'target-row';
  const deptAttr = commune.dept ? ` data-dept="${escapeHtml(commune.dept)}"` : '';
  tr.innerHTML = `
    <td${deptAttr}>${escapeHtml(commune.name)} <span class="ac-code">${commune.code}</span></td>
    <td>${escapeHtml(commune.dept || '')}</td>
    <td class="num">${fmtInt(commune.population)}</td>
    <td class="num">${fmtInt(commune.stock)}</td>
    <td class="num">${fmtDec1(commune.density)}</td>
    <td class="num">${fmtPct(commune.growth10y)}</td>
    <td class="num">${fmtInt(commune.creations)}</td>
  `;
  return tr;
}

export function renderComparables(comparables, summary, target) {
  const tbody = document.querySelector('#comparables-table tbody');
  tbody.innerHTML = '';

  // La cible figure en tête du tableau, pour une lecture directe.
  if (target) tbody.appendChild(renderCommuneRow(target, { isTarget: true }));

  for (const { commune } of comparables) {
    tbody.appendChild(renderCommuneRow(commune));
  }

  const s = summary.summary;
  // Pied de tableau : quart inférieur, médiane, quart supérieur.
  const tfoot = document.querySelector('#comparables-table tfoot');
  tfoot.innerHTML = '';
  const quantileRow = (label, q) => `
    <tr class="median-row">
      <td colspan="2"><strong>${label}</strong> <span class="muted small">(n = ${s.n})</span></td>
      <td class="num">${fmtInt(s.population[q])}</td>
      <td class="num">${fmtInt(s.stock[q])}</td>
      <td class="num">${fmtDec1(s.density[q])}</td>
      <td class="num">${fmtPct(s.growth10y[q])}</td>
      <td class="num">${fmtInt(s.creations[q])}</td>
    </tr>`;
  tfoot.innerHTML =
    quantileRow('Quart inférieur (25 % des comparables sous ce seuil)', 'q1') +
    quantileRow('Médiane des comparables (50 %)', 'median') +
    quantileRow('Quart supérieur (25 % des comparables au-dessus de ce seuil)', 'q3');

  // Barres de fond : population, entreprises, densité, croissance, créations.
  applyBarInCell(document.getElementById('comparables-table'), [2, 3, 4, 5, 6]);
}

// ---------- progression ----------

let progressStart = 0;
let lastEtaUpdate = 0;
let lastEtaLabel = '';

function fmtDuration(s) {
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return `${m} min`;
}

export function setProgress(ratio, label) {
  const wrap = document.getElementById('progress');
  wrap.hidden = false;
  const bar = document.getElementById('progress-bar');
  bar.style.width = `${(ratio * 100).toFixed(1)}%`;
  bar.parentElement.setAttribute('aria-valuenow', Math.round(ratio * 100));

  // Durée restante estimée, actualisée au plus une fois par seconde.
  const now = Date.now();
  if (!progressStart || ratio < 0.01) {
    progressStart = now;
    lastEtaLabel = '';
  }
  let eta = '';
  if (ratio > 0.05 && ratio < 0.99) {
    const elapsed = (now - progressStart) / 1000;
    const total = elapsed / ratio;
    const remaining = total - elapsed;
    if (now - lastEtaUpdate > 1000) {
      lastEtaUpdate = now;
      lastEtaLabel = ` — encore ~${fmtDuration(remaining)}`;
    }
    eta = lastEtaLabel;
  }
  document.getElementById('progress-label').textContent = label + eta;
}

export function showError(msg, title = 'Comparaison indisponible') {
  const sec = document.getElementById('errors');
  sec.hidden = false;
  const titleEl = document.getElementById('error-title');
  if (titleEl) titleEl.textContent = title;
  document.getElementById('error-message').textContent = msg;
  // Le message s'affiche en haut de page : il est ramené dans la partie visible.
  sec.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  // Focus sur le titre de l'erreur (tabindex=-1) : il est annoncé par les
  // lecteurs d'écran, et le focus ne reste pas sur un bouton masqué.
  if (titleEl) titleEl.focus({ preventScroll: true });
}

export function hideError() {
  document.getElementById('errors').hidden = true;
}

// ---------- aide à la saisie ----------

export function setSearchHint(msg, kind = 'muted') {
  const el = document.getElementById('search-hint');
  if (!el) return;
  if (!msg) { el.textContent = ''; el.hidden = true; return; }
  el.textContent = msg;
  el.className = `search-hint ${kind}`;
  el.hidden = false;
}

// ---------- zone de comparaison ----------

const SCOPE_LABELS = {
  national:    { same: 'Toute la France',         override: 'Toute la France' },
  region:      { same: 'Même région',             override: 'Région choisie' },
  departement: { same: 'Même département',        override: 'Département choisi' },
  distance:    { same: 'Autour de la commune',    override: 'Autour de la commune' }
};

export function setupScopeRadio(opts) {
  const { onChange } = opts;
  const segments = Array.from(document.querySelectorAll('.scope-segment'));
  const subBlocks = {
    region:      document.getElementById('scope-sub-region'),
    departement: document.getElementById('scope-sub-departement'),
    distance:    document.getElementById('scope-sub-distance')
  };
  const selectRegion = document.getElementById('scope-region');
  const selectDept   = document.getElementById('scope-departement');
  const radius       = document.getElementById('radius');

  function setActive(kind) {
    segments.forEach(s => {
      const isActive = s.dataset.scope === kind;
      s.setAttribute('aria-checked', isActive ? 'true' : 'false');
      // Motif WAI-ARIA « radiogroup » : seul le choix actif est atteint par Tab.
      s.setAttribute('tabindex', isActive ? '0' : '-1');
    });
    Object.entries(subBlocks).forEach(([k, el]) => {
      if (el) el.hidden = (k !== kind);
    });
    document.getElementById('scope-context').hidden = (kind === 'national');
  }

  segments.forEach(s => {
    s.addEventListener('click', () => {
      const kind = s.dataset.scope;
      setActive(kind);
      onChange();
    });
    s.addEventListener('keydown', (e) => {
      // Navigation par les flèches
      const idx = segments.indexOf(s);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = segments[(idx + 1) % segments.length];
        next.focus(); next.click();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = segments[(idx - 1 + segments.length) % segments.length];
        prev.focus(); prev.click();
      }
    });
  });

  selectRegion?.addEventListener('change', onChange);
  selectDept?.addEventListener('change', onChange);
  radius?.addEventListener('input', onChange);

  return {
    setActive,
    getKind: () => segments.find(s => s.getAttribute('aria-checked') === 'true')?.dataset.scope || 'national'
  };
}

export function populateScopeOptions(regions, departements) {
  const selR = document.getElementById('scope-region');
  if (selR && regions?.length) {
    selR.innerHTML = '';
    regions
      .slice()
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
      .forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.code;
        opt.textContent = `${r.nom} (${r.code})`;
        selR.appendChild(opt);
      });
  }
  const selD = document.getElementById('scope-departement');
  if (selD && departements?.length) {
    selD.innerHTML = '';
    departements
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code))
      .forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.code;
        opt.textContent = `${d.code} — ${d.nom}`;
        selD.appendChild(opt);
      });
  }
}

// Positionne les listes sur la région et le département de la cible, et met à
// jour les libellés : « Même région » si la valeur est celle de la cible,
// « Région choisie » sinon (de même pour le département).
export function syncScopeWithTarget(target, regionsByCode, deptsByCode) {
  if (!target) return;
  const selR = document.getElementById('scope-region');
  const selD = document.getElementById('scope-departement');

  if (selR && target.codeRegion) {
    if ([...selR.options].some(o => o.value === target.codeRegion)) {
      selR.value = target.codeRegion;
    }
  }
  if (selD && target.dept) {
    if ([...selD.options].some(o => o.value === target.dept)) {
      selD.value = target.dept;
    }
  }
  refreshScopeLabels(target);
  refreshScopeContextLine(target, regionsByCode, deptsByCode);
}

export function refreshScopeLabels(target) {
  const selR = document.getElementById('scope-region');
  const selD = document.getElementById('scope-departement');
  const segR = document.querySelector('.scope-segment[data-scope="region"]');
  const segD = document.querySelector('.scope-segment[data-scope="departement"]');

  if (segR && target) {
    const cur = selR?.value;
    const same = !cur || cur === target.codeRegion;
    segR.textContent = same ? SCOPE_LABELS.region.same : SCOPE_LABELS.region.override;
  }
  if (segD && target) {
    const cur = selD?.value;
    const same = !cur || cur === target.dept;
    segD.textContent = same ? SCOPE_LABELS.departement.same : SCOPE_LABELS.departement.override;
  }
}

export function refreshScopeContextLine(target, regionsByCode, deptsByCode) {
  const el = document.getElementById('scope-context-cible');
  if (!el || !target) { if (el) el.textContent = ''; return; }
  const dept = deptsByCode?.get?.(target.dept);
  const region = regionsByCode?.get?.(target.codeRegion);
  const deptLabel = dept ? `${dept.nom} (${dept.code})` : target.dept;
  const regionLabel = region ? region.nom : (target.codeRegion ?? '');
  el.innerHTML =
    `<strong>${escapeHtml(target.name)}</strong> est en ` +
    `<strong>${escapeHtml(deptLabel)}</strong>` +
    (regionLabel ? ` · <strong>${escapeHtml(regionLabel)}</strong>` : '');
}

export function readScopeFromUI() {
  const seg = document.querySelector('.scope-segment[aria-checked="true"]');
  const kind = seg?.dataset.scope || 'national';
  if (kind === 'region')      return { kind, value: document.getElementById('scope-region').value };
  if (kind === 'departement') return { kind, value: document.getElementById('scope-departement').value };
  if (kind === 'distance')    return { kind, value: Number(document.getElementById('radius').value) || 50 };
  return { kind: 'national' };
}

export function setRayonCount(n) {
  const el = document.getElementById('rayon-count');
  if (!el) return;
  if (n == null) { el.textContent = ''; return; }
  el.textContent = n > 1
    ? `${n.toLocaleString('fr-FR')} communes de taille comparable dans ce rayon`
    : `${n} commune de taille comparable dans ce rayon`;
}

// Avertissement « sélection limitée » en dessous de N_RECOMMENDED comparables :
// les résultats restent affichés, avec une suggestion pour élargir la zone.
export function renderLimitedPanelWarning(n, scope, regionsByCode, deptsByCode) {
  const el = document.getElementById('comparables-warning');
  if (!el) return;
  if (n >= N_RECOMMENDED) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  // Suggestion adaptée à la zone active
  let suggestion;
  if (scope.kind === 'national') {
    suggestion = `Peu de communes françaises ont une taille comparable. L'onglet « Plusieurs communes » permet de composer une sélection libre.`;
  } else if (scope.kind === 'departement') {
    const dept = deptsByCode?.get?.(scope.value);
    suggestion = `Le département ${dept?.nom || scope.value} compte peu de communes de taille comparable : élargissez à « Même région » ou à « Toute la France ».`;
  } else if (scope.kind === 'region') {
    const region = regionsByCode?.get?.(scope.value);
    suggestion = `La région ${region?.nom || scope.value} compte peu de communes de taille comparable : élargissez à « Toute la France ».`;
  } else if (scope.kind === 'distance') {
    suggestion = `Augmentez le rayon ou choisissez une zone administrative (département, région, France entière).`;
  }

  el.hidden = false;
  el.innerHTML =
    `<strong>Sélection limitée — ${fmtCommunesComparables(n)}.</strong> ` +
    `En dessous de ${N_RECOMMENDED} communes comparables, une seule commune atypique peut influencer ` +
    `les écarts à la médiane : les résultats sont à interpréter avec prudence. ${suggestion}`;
}

// Rappel de la zone dans la fiche de la cible et dans le titre du tableau.
export function renderScopeBadge(scope, target, n, regionsByCode, deptsByCode) {
  const dept = deptsByCode?.get?.(target.dept);
  const region = regionsByCode?.get?.(target.codeRegion);

  // 1. Fiche de la cible
  const meta = document.getElementById('target-meta');
  if (meta) {
    const parts = [`Département ${dept?.nom || target.dept} (${target.dept})`];
    if (region) parts.push(`Région ${region.nom}`);
    parts.push(`${target.population.toLocaleString('fr-FR')} habitants`);
    parts.push(`n = ${fmtCommunesComparables(n)}`);
    meta.textContent = parts.join(' · ');
  }

  // 2. Titre du tableau des comparables
  const h2 = document.getElementById('comparables-h2');
  if (h2) {
    h2.textContent = `Communes comparables — ${scopeLabel(scope, regionsByCode, deptsByCode)} · n = ${n}`;
  }
}

// Bandeau fixe : rappelle la cible et la zone lorsque le bloc de recherche ou la
// barre récapitulative sort de l'écran, si des résultats sont affichés. Les deux
// éléments sont observés, car l'un des deux est masqué (`hidden`) et un élément
// masqué n'est jamais considéré comme visible.
let stickyObserver = null;
export function setupStickyBanner({ onChange } = {}) {
  const banner = document.getElementById('sticky-banner');
  const search = document.getElementById('search');
  const summary = document.getElementById('search-summary');
  if (!banner || !search || !summary) return;

  const inView = new Map();
  if (stickyObserver) stickyObserver.disconnect();
  stickyObserver = new IntersectionObserver(entries => {
    for (const entry of entries) inView.set(entry.target, entry.isIntersecting);
    const resultsVisible = !document.getElementById('results').hidden;
    const visible = resultsVisible && !inView.get(search) && !inView.get(summary);
    banner.hidden = false;
    banner.classList.toggle('is-visible', visible);
    banner.setAttribute('aria-hidden', visible ? 'false' : 'true');
    // `inert` retire le bandeau masqué de l'ordre de tabulation et de l'arbre
    // d'accessibilité (WCAG 4.1.2).
    if (visible) banner.removeAttribute('inert');
    else         banner.setAttribute('inert', '');
  }, { threshold: 0, rootMargin: '-60px 0px 0px 0px' });
  stickyObserver.observe(search);
  stickyObserver.observe(summary);

  document.getElementById('sticky-change').onclick = () => {
    if (onChange) onChange();
    search.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };
}

// Remplace le bloc de recherche par une barre récapitulative : cible, zone et
// bouton « Modifier ↑ », qui rouvre le bloc.
export function showSearchSummary(target, scope, regionsByCode, deptsByCode) {
  const search = document.getElementById('search');
  const summary = document.getElementById('search-summary');
  if (!search || !summary || !target) return;

  const armPrefix = target.isArm ? 'Arr. mun. ' : '';
  document.getElementById('summary-target-name').textContent =
    `${armPrefix}${target.name} (${target.code})`;
  document.getElementById('summary-scope').textContent = scopeLabel(scope, regionsByCode, deptsByCode);

  search.hidden = true;
  summary.hidden = false;
}

export function expandSearch() {
  const search = document.getElementById('search');
  const summary = document.getElementById('search-summary');
  if (search) search.hidden = false;
  if (summary) summary.hidden = true;
  // Le bouton « Modifier ↑ » ou « Changer ↑ » vient d'être masqué : le focus est
  // reporté sur le champ de recherche, pour conserver un ordre de tabulation
  // cohérent (RGAA 12.8).
  const input = document.getElementById('commune-input');
  if (input) input.focus({ preventScroll: true });
}

// Nombre de comparables affichés avant de déplier le tableau.
const COMPARABLES_DEFAULT_VISIBLE = 5;

// ---------- onglet « Plusieurs communes » ----------

export function renderMultiCompare(communes, onRemove) {
  const chipsEl = document.getElementById('multi-chips');
  const tableWrap = document.getElementById('multi-table-wrap');
  const tbody = document.querySelector('#multi-table tbody');
  const emptyMsg = document.getElementById('multi-empty');
  const exportBtn = document.getElementById('btn-multi-export');
  if (!chipsEl || !tableWrap || !tbody) return;

  // Communes retenues, avec bouton de retrait
  chipsEl.innerHTML = '';
  for (const c of communes) {
    const chip = document.createElement('span');
    chip.className = 'commune-chip';
    chip.innerHTML =
      `<span>${escapeHtml(c.name)}</span>` +
      `<span class="ac-code">${escapeHtml(c.code)}</span>` +
      `<button type="button" class="chip-remove" data-code="${escapeHtml(c.code)}" aria-label="Retirer ${escapeHtml(c.name)} du comparatif">×</button>`;
    chipsEl.appendChild(chip);
  }
  chipsEl.onclick = (e) => {
    const btn = e.target.closest('.chip-remove');
    if (btn && onRemove) onRemove(btn.dataset.code);
  };

  // Le tableau s'affiche dès la première commune.
  tbody.innerHTML = '';
  const hasContent = communes.length > 0;
  if (hasContent) {
    for (const c of communes) tbody.appendChild(renderCommuneRow(c));
    applyBarInCell(document.getElementById('multi-table'), [2, 3, 4, 5, 6]);
  }
  tableWrap.hidden = !hasContent;
  // La mention du champ statistique accompagne le tableau.
  const noteEl = document.getElementById('multi-note');
  if (noteEl) noteEl.hidden = !hasContent;
  if (emptyMsg) {
    if (!communes.length) {
      emptyMsg.hidden = false;
      emptyMsg.textContent = 'Saisissez un nom ou un code Insee ci-dessus pour ajouter une première commune.';
    } else if (communes.length === 1) {
      emptyMsg.hidden = false;
      emptyMsg.textContent = 'Ajoutez au moins une seconde commune pour établir la comparaison.';
    } else {
      emptyMsg.hidden = true;
    }
  }
  if (exportBtn) exportBtn.hidden = communes.length < 2;
  const printBtn = document.getElementById('btn-multi-print');
  if (printBtn) printBtn.hidden = communes.length < 2;
}

export function applyComparablesCollapse() {
  const tbody = document.querySelector('#comparables-table tbody');
  if (!tbody) return;
  // La ligne de la cible reste visible ; seuls les comparables sont repliés.
  const compRows = Array.from(tbody.children).filter(r => !r.classList.contains('target-row'));
  const showAllBtn = document.getElementById('btn-show-all');
  if (!showAllBtn) return;

  if (compRows.length <= COMPARABLES_DEFAULT_VISIBLE) {
    showAllBtn.hidden = true;
    compRows.forEach(r => r.classList.remove('is-hidden'));
    return;
  }
  compRows.forEach((r, i) => {
    if (i >= COMPARABLES_DEFAULT_VISIBLE) r.classList.add('is-hidden');
  });
  showAllBtn.hidden = false;
  showAllBtn.textContent = `Voir les ${compRows.length} communes comparables ↓`;
  showAllBtn.dataset.expanded = 'false';
  showAllBtn.onclick = () => {
    const expanded = showAllBtn.dataset.expanded === 'true';
    compRows.forEach((r, i) => {
      if (i >= COMPARABLES_DEFAULT_VISIBLE) r.classList.toggle('is-hidden', expanded);
    });
    showAllBtn.dataset.expanded = expanded ? 'false' : 'true';
    showAllBtn.textContent = expanded
      ? `Voir les ${compRows.length} communes comparables ↓`
      : `Replier ↑`;
  };
}

export function updateStickyBanner(target, scope, regionsByCode, deptsByCode) {
  if (!target) return;
  const armPrefix = target.isArm ? 'Arr. mun. ' : '';
  document.getElementById('sticky-target-name').textContent =
    `${armPrefix}${target.name}`;
  document.getElementById('sticky-scope').textContent = scopeLabel(scope, regionsByCode, deptsByCode);
}
