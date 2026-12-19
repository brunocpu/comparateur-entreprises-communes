# Comparateur de communes — démographie d'entreprises

Application web qui situe une commune française parmi des communes comparables, sur des indicateurs de démographie d'entreprises établis à partir des données ouvertes de l'Insee.

[![Tests](https://github.com/brunocpu/comparateur-entreprises-communes/actions/workflows/tests.yml/badge.svg)](https://github.com/brunocpu/comparateur-entreprises-communes/actions/workflows/tests.yml)

**Site : <https://brunocpu.github.io/comparateur-entreprises-communes/>**

![Analyse d'Angers : entreprises actives, nombre pour 1 000 habitants, croissance et créations, situés par rapport à la médiane de dix communes comparables](assets/capture-analyse.png)

Initiative personnelle : ce site n'est ni édité ni validé par l'Insee ou par une administration.

Deux modes d'utilisation :

- **Une commune** : l'application sélectionne jusqu'à dix communes comparables par leur population et leur profil sectoriel, puis situe la commune analysée par rapport à leur médiane et à leurs quartiles.
- **Plusieurs communes** : comparaison de 2 à 10 communes librement choisies, sans condition de taille ni de profil.

## Objet

Les données de l'Insee sur la démographie d'entreprises sont réparties entre plusieurs fichiers volumineux, qu'il faut rapprocher avant de pouvoir comparer des communes. L'application effectue ce rapprochement et restitue quatre indicateurs : entreprises actives, nombre d'entreprises pour 1 000 habitants, croissance 2014→2024 et créations annuelles, complétés par la répartition par secteur d'activité.

---

## Fonctionnalités

### Onglet « Une commune »

- Recherche par nom ou par code Insee, sans distinction d'accents.
- Quatre indicateurs, chacun accompagné d'un graphique situant la commune par rapport au premier quartile, à la médiane et au troisième quartile des communes comparables.
- Répartition des entreprises actives par secteur d'activité (nomenclature agrégée A10 hors agriculture, soit neuf secteurs), comparée à la médiane des communes comparables.
- Tableau des communes comparables, avec quartiles et médiane en pied de tableau.
- Choix de la zone de comparaison : même département (par défaut), même région, France entière, ou rayon de 5 à 500 km autour de la commune. Une autre région ou un autre département que ceux de la commune peuvent être choisis.
- Avertissement lorsque moins de cinq communes comparables sont trouvées.
- Export CSV et impression.

### Onglet « Plusieurs communes »

- Comparaison de 2 à 10 communes sur les mêmes indicateurs.
- Export CSV et impression dès que deux communes sont choisies.

### Utilisation par un assistant (MCP)

Un serveur [Model Context Protocol](https://modelcontextprotocol.io) permet à un assistant tel que Claude de rechercher, d'analyser et de comparer des communes à partir d'une question en langage courant. Les valeurs sont calculées par le même code que celui du site et accompagnées de leur source, de leur millésime et des précautions de lecture. Installation et fonctionnement : [mcp/README.md](./mcp/README.md).

---

## Méthodologie

### Territoires couverts

33 986 territoires : les communes d'au moins 50 habitants et les 45 arrondissements municipaux de Paris, Lyon et Marseille. Ces trois villes figurent donc à la fois en entier et par arrondissement. Un arrondissement ne figure parmi les territoires comparables que si le territoire analysé en est lui-même un. Mayotte et les collectivités d'outre-mer ne sont pas couvertes, faute de figurer dans le fichier des populations de référence utilisé.

### Sélection des communes comparables

Une commune est retenue si elle remplit les conditions suivantes :

- elle se situe dans la zone choisie ;
- sa population est comprise entre **80 % et 125 %** de celle de la commune analysée (bande [cible / 1,25 ; cible × 1,25]) ;
- la somme des secteurs publiés représente au moins 95 % de ses entreprises actives. Au millésime 2024, cette condition n'écarte que les 59 communes sans unité légale active, dont le profil sectoriel n'est pas défini.

Les communes retenues sont classées par un score, et les dix plus proches sont affichées :

| Composante | Mode « Autour » | Autres modes | Mesure |
|---|---|---|---|
| Écart de population | 30 % | 33 % | `\|cible − candidate\| / cible` |
| Écart de profil sectoriel | 60 % | 67 % | `1 − cosinus(profil A10 cible, profil A10 candidate)` |
| Distance géographique | 10 % | — | distance à vol d'oiseau, rapportée au rayon |

L'analyse n'est pas proposée pour les communes de moins de **2 000 habitants** : le nombre d'entreprises y est trop faible pour comparer de façon fiable leur répartition par secteur. Ces communes restent accessibles dans l'onglet « Plusieurs communes ».

### Indicateurs et sources

| Indicateur | Calcul | Source Insee |
|---|---|---|
| Entreprises actives | Unités légales économiquement actives, 2024 | `DS_SIDE_STOCKS_COM` (ACTIVITY=`_T`, SIDE_MEASURE=`LEGAL_UNIT`) |
| Entreprises pour 1 000 habitants | Entreprises actives × 1 000 / population municipale | + `DS_POPULATIONS_REFERENCE` (POPREF_MEASURE=`PMUN`) |
| Croissance 2014→2024 | (stock 2024 − stock 2014) / stock 2014 | `DS_SIDE_STOCKS_COM` |
| Créations d'entreprises | Nouvelles unités légales immatriculées, 2025 | `DS_SIDE_CREA_COM` (ACTIVITY=`_T`, LEGAL_FORM=`_T`, SIDE_MEASURE=`BURE`) |
| Répartition par secteur | Part de chacun des neuf secteurs A10 dans leur somme, 2024 | `DS_SIDE_STOCKS_COM` (ACTIVITY ∈ {BE, FZ, GI, JZ, KZ, LZ, MN, OQ, RU}) |
| Écart à la médiane | (cible − médiane) / médiane ; en points pour la croissance | calculé par l'application |
| Quartiles et médiane | quantiles par interpolation linéaire | calculé par l'application |

### Précautions de lecture

- **Définition des entreprises actives.** L'Insee dénombre les unités légales marchandes, hors agriculture, ayant eu une activité économique effective au cours de l'année, constatée notamment par un chiffre d'affaires positif ou l'emploi de salariés. Ces effectifs sont inférieurs au nombre d'unités inscrites au répertoire Sirene.
- **Rattachement au siège.** Chaque unité légale est comptée dans la commune de son siège, même si ses établissements sont situés ailleurs.
- **Créations et stocks.** Les créations dénombrent les nouvelles immatriculations, que l'activité ait démarré ou non. Selon l'Insee, elles ne peuvent pas être rapportées au nombre d'entreprises actives.
- **Croissance.** Elle inclut les micro-entrepreneurs. Elle n'est pas calculée lorsque la commune comptait moins de 20 unités légales en 2014, soit 16 581 territoires sur 33 986.
- **Population.** La population de référence au 1<sup>er</sup> janvier 2025 entre en vigueur le 1<sup>er</sup> janvier 2027. À partir de ce millésime, l'Insee a [adapté sa méthode de calcul](https://www.insee.fr/fr/statistiques/fichier/9180920/fiche_avancement.pdf) afin d'avancer d'un an la date de référence ; il n'a pas publié de population de référence 2024. Le nombre d'entreprises pour 1 000 habitants rapporte les entreprises actives de 2024 à la population au 1<sup>er</sup> janvier 2025.
- **Secteurs.** À l'échelle communale, l'Insee diffuse les stocks dans la nomenclature agrégée A10. La nomenclature A21, plus détaillée, est diffusée aux niveaux départemental, régional et national.
- **Effectifs salariés.** Ils ne sont pas pris en compte. L'Insee les publie à l'échelle communale dans un autre dispositif (Flores).
- **Échelle.** Une commune est un territoire administratif ; elle ne correspond ni à un bassin de vie ni à une aire d'attraction.

---

## Données

Le site lit un fichier unique préparé à l'avance, `data/communes-2024.json` (environ 13 Mo, 2,5 Mo une fois compressé), appelé « artefact » dans la documentation. Le navigateur le télécharge à la première visite, puis le conserve pour permettre une consultation hors ligne. Il n'interroge pas l'API de l'Insee.

| Workflow | Fréquence | Rôle |
|---|---|---|
| `build-data.yml` | 15 novembre, ou manuel | Régénère l'artefact à partir des fichiers de l'Insee |
| `datasets-watch.yml` | chaque lundi | Vérifie que les sources sont disponibles et signale la parution d'un nouveau millésime |

Si une source change de nom ou de structure, la régénération échoue et une issue est ouverte dans le dépôt ; le site continue de fonctionner avec le dernier artefact publié.

Fichiers téléchargés lors de la régénération :

| Jeu de données | Taille du ZIP |
|---|---|
| `DS_POPULATIONS_REFERENCE` | ~1 Mo |
| `DS_SIDE_STOCKS_COM` | ~35 Mo |
| `DS_SIDE_CREA_COM` | ~198 Mo |

Commandes utiles :

```bash
npm run build:data         # régénère l'artefact
npm run check:datasets     # vérifie la disponibilité des sources
npm run check:millesimes   # compare l'artefact aux valeurs publiées par l'Insee
```

---

## Installation locale

Le site ne nécessite ni compilation ni serveur applicatif. Le service worker exige toutefois `localhost` ou HTTPS : ouvrir directement `index.html` ne suffit pas.

```bash
python -m http.server 8000
# ou
npx serve .
```

Puis ouvrir <http://localhost:8000>.

---

## Tests

```bash
npm test               # tests unitaires et résultats de référence, hors ligne
npm run test:browser   # parcours dans Chrome, sur un serveur local
npm run test:e2e       # extraction complète depuis l'API Insee (~234 Mo)
```

- `test/units.mjs` : calculs statistiques, lecture des CSV, mise en forme, exports, contrôle de l'artefact, concordance des textes avec les millésimes du code.
- `test/golden.mjs` : compare la sélection des comparables à des résultats enregistrés, pour 12 communes et 5 zones. Après un changement voulu, `npm run test:golden:update` enregistre une nouvelle référence.
- `test/browser.mjs` : chargement, analyse, exports, impression, mise à jour des données et fonctionnement hors ligne. `CHROME_PATH` permet de désigner l'emplacement de Chrome.
- `mcp/test.mjs` : serveur MCP interrogé par un client réel, et concordance de ses résultats avec ceux du site (`npm ci`, puis `npm test` dans `mcp/`).
- `test-pull.mjs` : extraction réelle et sélection des comparables pour Romans-sur-Isère (26281).

Node ≥ 18 est requis, Node ≥ 20 pour le serveur MCP et Node ≥ 22 pour les parcours dans le navigateur.

Les tests unitaires, les parcours et les tests du serveur MCP sont exécutés par GitHub Actions à chaque push sur `main` et sur chaque pull request (`.github/workflows/tests.yml`).

---

## Structure

```
index.html                  page unique
css/styles.css              feuille de style
js/
  app.js                    état de l'application, recherche, onglets
  ui.js                     affichage
  matching.js               sélection des comparables, quartiles
  insee-api.js              sources, millésimes, extraction des données
  zip-csv.js                lecture des ZIP et des CSV
  cache.js                  stockage local (IndexedDB)
  export.js                 export CSV
  format.js, util.js        mise en forme, fonctions utilitaires
sw.js                       service worker (consultation hors ligne)
manifest.json               description de l'application installable
data/communes-2024.json     artefact lu par le site
mcp/                        serveur MCP
assets/                     icône, polices, image d'aperçu et capture
scripts/                    génération et contrôle des données, image d'aperçu
test/, test-pull.mjs        tests
.github/workflows/          tests, déploiement, mise à jour et contrôle des données
```

Le site n'a aucune dépendance à l'exécution. Les paquets npm de la racine ne servent qu'à produire l'image d'aperçu ; ceux du serveur MCP sont isolés dans `mcp/`.

Le déploiement sur GitHub Pages est automatique à chaque push sur `main` (`.github/workflows/pages.yml`). Le dépôt doit être configuré avec **Settings → Pages → Source : « GitHub Actions »**.

---

## Compatibilité

Le site est destiné aux versions récentes de Chrome, Edge, Firefox et Safari, sur ordinateur et sur mobile. Les tests automatisés portent sur Chrome.

---

## Accessibilité

L'objectif est le niveau AA des WCAG 2.1 et du RGAA 4.1. Aucun audit de conformité RGAA n'a été réalisé.

Dispositions prises :

- lien d'évitement et indicateur de focus visible ;
- navigation au clavier dans les onglets et le choix de la zone ;
- annonce de la fin de l'analyse et des erreurs aux lecteurs d'écran ;
- graphiques accompagnés d'un équivalent textuel avec leurs valeurs ;
- infobulles accessibles au clavier et refermables par Échap ;
- prise en compte de la préférence « réduire les animations ».

---

## Données personnelles

Le site ne dépose pas de cookie et n'utilise aucun outil de mesure d'audience. Les communes recherchées et les résultats restent dans le navigateur, qui conserve aussi les données de l'Insee (environ 13 Mo, IndexedDB) pour une consultation hors ligne.

L'affichage du site entraîne des requêtes vers des services tiers, qui reçoivent à cette occasion l'adresse IP du visiteur :

- GitHub Pages, hébergeur du site ;
- `geo.api.gouv.fr`, uniquement si la liste des régions ou des départements manque dans les données conservées par le navigateur.

---

## Sources et licences

- **Données** : Insee, [Système d'information sur la démographie d'entreprises (Side)](https://www.insee.fr/fr/metadonnees/source/serie/s2120) et populations de référence du Recensement de la population. Licence Ouverte 2.0. Mise à jour des fichiers par l'Insee : entreprises 23/07/2026, créations 05/08/2026, populations 17/12/2026.
- **Référentiel géographique** : [API Découpage administratif](https://geo.api.gouv.fr/decoupage-administratif), geo.api.gouv.fr. Licence Ouverte 2.0.
- **Code source** : licence MIT.
- **Polices** : Fraunces, Geist et Geist Mono, hébergées avec le site, licence SIL Open Font 1.1 (textes dans `assets/fonts/`).
