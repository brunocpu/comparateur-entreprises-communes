// Fonctions utilitaires communes à l'interface et aux tests. Sans accès au DOM,
// au réseau ni à IndexedDB : importables directement dans Node.

// Normalise une chaîne pour la recherche de communes : minuscules, sans accent,
// ligatures développées, chaque suite de ponctuations et d'espaces remplacée par
// une seule espace.
export function normalize(s) {
  return String(s).toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Index de recherche : nom normalisé de chaque commune, calculé une seule fois.
export const buildSearchIndex = communes =>
  communes.map(commune => ({ commune, norm: normalize(commune.name) }));

// Recherche par début de code Insee (« 13004 », « 2A0 ») ou par nom. Pour un nom,
// les communes portant exactement le nom saisi précèdent celles dont le nom
// commence par la saisie, puis celles qui la contiennent ; dans chaque groupe,
// les plus peuplées viennent en premier.
export function searchCommunes(index, query, limit = 10) {
  const code = String(query).trim().toUpperCase();
  if (/^(\d{2,5}|2[AB]\d{0,3})$/.test(code)) {
    return index.filter(e => e.commune.code.startsWith(code)).slice(0, limit).map(e => e.commune);
  }
  const nq = normalize(query)
    .replace(/\bst\b(?= )/g, 'saint').replace(/\bste\b(?= )/g, 'sainte');
  if (!nq) return [];
  const found = [];
  for (const { commune, norm } of index) {
    if (norm === nq) found.push({ commune, rank: 0 });
    else if (norm.startsWith(nq)) found.push({ commune, rank: 1 });
    else if (norm.includes(nq)) found.push({ commune, rank: 2 });
  }
  found.sort((a, b) => a.rank - b.rank || b.commune.population - a.commune.population);
  return found.slice(0, limit).map(e => e.commune);
}

// Échappement HTML des valeurs insérées par innerHTML.
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
}
