# Proposition d'évolution — séries longues et fenêtre d'observation

État : proposée le 6 septembre 2026, non mise en œuvre.

Les volumes et dénombrements cités ont été mesurés à cette date, sur l'artefact
alors en vigueur (34 002 territoires, population 2023).

## Objet

Rendre visible l'évolution récente du nombre d'entreprises, que l'indicateur
actuel, calculé sur dix ans, ne permet pas d'apprécier.

Exemple : à Romans-sur-Isère, le nombre d'unités légales actives progresse de
33,8 % entre 2014 et 2024, et de 0,2 % entre 2021 et 2024 (2 944 en 2022,
2 932 en 2023, 2 883 en 2024). La lecture dépend de la période retenue.

La proposition comporte deux volets : une **période d'observation réglable**,
appliquée à l'indicateur de croissance et à l'écart aux communes comparables, et
une **courbe affichée d'emblée**, qui restitue l'ensemble de la série.

## Choix proposés

| Décision | Retenu |
|---|---|
| Portée de la fenêtre | Appliquée à la comparaison elle-même |
| Valeur par défaut | 10 ans, comme aujourd'hui |
| Fenêtres proposées | 10, 5 et 3 ans |
| Séries embarquées | Stocks **et** créations |
| Emplacement des séries | Dans l'artefact préconstruit |
| Courbe | Visible sans clic, sous le chiffre |
| Détail | Panneau dépliant sous la fiche |

Le choix d'embarquer les séries plutôt que de les demander à l'Insee au clic
tient à la fenêtre réglable : recalculer la médiane du groupe sur une autre
période suppose de disposer des séries **des comparables**, pas seulement de
la cible. Une requête par commune représenterait onze appels par analyse et
empêcherait le fonctionnement hors ligne.

## Données

### Schéma de l'artefact

Deux tableaux d'entiers remplacent quatre champs devenus dérivables.

| Champ | Avant | Après |
|---|---|---|
| `stock` | entier (2024) | supprimé — dérivé de `stockSeries` |
| `stockBaseline` | entier (2014) | supprimé — dérivé de `stockSeries` |
| `growth10y` | réel ou `null` | supprimé — dérivé de `stockSeries` |
| `creations` | entier (2025) | supprimé — dérivé de `creationsSeries` |
| `stockSeries` | — | 11 entiers, 2014 → 2024 |
| `creationsSeries` | — | 14 entiers, 2012 → 2025 |

Les deux séries portent sur des plages différentes parce que les jeux Insee ne
couvrent pas les mêmes années : `DS_SIDE_STOCKS_COM` va de 2014 à 2024,
`DS_SIDE_CREA_COM` de 2012 à 2025. Chaque indicateur utilise la donnée la
plus récente dont il dispose, comme c'est déjà le cas.

Une valeur manquante est représentée par `null` — 189 communes n'ont pas de
stock 2014, pour l'essentiel des communes nouvelles.

### Taille de l'artefact

| | JSON | compressé (gzip) |
|---|---|---|
| Artefact actuel | 13,32 Mo | 2,45 Mo |
| Avec les deux séries | 14,98 Mo | 3,53 Mo |
| Après suppression des quatre champs dérivés | — | **3,13 Mo** |

Soit **0,68 Mo supplémentaire** par téléchargement, l'artefact n'étant repris
par un navigateur qu'à chaque changement de millésime.

### Version des données

`DATA_VERSION` comporte aujourd'hui quatre années. Elle devrait décrire les
périodes couvertes par les séries, pour que toute modification de celles-ci
déclenche la mise à jour des données locales :

```
DATA_VERSION = `${POP_YEAR}-s${STOCK_START}_${STOCK_END}-c${CREA_START}_${CREA_END}`
             = "2025-s2014_2024-c2012_2025"
```

Le passage à cette forme déclenche la reprise de l'artefact par tous les
navigateurs, selon le mécanisme existant.

## Calculs

### Croissance

```
croissance(n) = (stockSeries[fin] − stockSeries[fin − n]) / stockSeries[fin − n]
```

pour n ∈ {10, 5, 3}, la borne haute étant toujours la dernière année de la
série. La médiane du groupe de comparables est recalculée sur la même fenêtre.

`null` si l'une des deux bornes est absente, ou si la base est inférieure au
plancher.

### Effectif minimal

**Le plancher reste à 20 unités légales, identique pour les trois fenêtres.**

Un plancher plus élevé pour les périodes courtes n'apporterait rien à la
comparaison avec les communes comparables, dont les effectifs sont déjà
largement supérieurs :

| | n | base médiane | sous 20 UL | sous 50 | sous 100 |
|---|---|---|---|---|---|
| Comparables possibles (pop ≥ 1 600) | 6 722 | 266 | 3 | 13 | 348 |
| Mode « plusieurs communes » (toutes) | 34 002 | — | 12 031 | 21 223 | — |

Le plancher démographique de 2 000 habitants pour la cible et la bande de
population (80 % à 125 %) font que toute commune effectivement comparée a une base de
plusieurs centaines d'unités légales. À une base de 266, une unité légale vaut
0,4 point de pourcentage ; à la base du premier décile, 117, elle en vaut 0,9.
Relever le plancher réduirait en revanche la couverture du mode « Plusieurs
communes » : à 50, la croissance ne serait plus calculée pour 21 223 communes
sur 34 002.

Pour mémoire, la couverture par fenêtre au plancher actuel : 17 405 communes
à 10 ans, 18 989 à 5 ans, 20 308 à 3 ans — la fenêtre courte en retient
davantage, la base 2021 étant plus élevée que la base 2014.

### Créations

L'indicateur passe de la dernière année à la **moyenne sur la fenêtre**, prise
sur les n dernières années de `creationsSeries`. Les créations varient en effet
sensiblement d'une année à l'autre (entre 457 et 581 sur quatre ans à
Romans-sur-Isère) : une moyenne décrit mieux leur niveau.

### Densité

Inchangée. La population n'a qu'un millésime, aucune série n'est possible.

## Interface

**Choix de la période.** Boutons 10, 5 et 3 ans à côté du choix de la zone, sur
le même modèle (`ui.setupScopeRadio`). Changer la
fenêtre relance le calcul sans nouvelle analyse.

**Libellés dynamiques.** « Croissance 2021→2024 » dans la tuile, l'en-tête de
tableau et la colonne d'export. « Créations / an (moyenne 2023-2025) » pour
l'indicateur de créations.

Les deux libellés relèvent de la même fenêtre de trois ans sans couvrir les
mêmes années civiles, les séries ne s'arrêtant pas à la même date. Les libellés
indiquent donc les années réelles plutôt qu'une durée. Les deux grandeurs sont
de nature différente : une variation pour l'une, un niveau moyen pour l'autre.

**Courbe.** Sous les chiffres de croissance et de créations, une courbe de la
série complète — onze points, quatorze pour les créations — avec la fenêtre
active mise en évidence. La série entière reste visible quel que soit le
réglage.

**Panneau détaillé.** Un clic sur l'une des deux tuiles déplie sous la fiche un
tableau année par année et la courbe de la commune superposée à la médiane du
groupe de comparables.

## Ce qui ne change pas

La sélection des comparables : population (80 % à 125 %), profil sectoriel A10 2024,
géographie en mode « Autour ». La croissance n'entre pas dans le score et la
fenêtre ne modifie donc pas la composition du groupe — seulement la valeur
comparée, pour la cible et pour les communes comparables.

L'avertissement en dessous de cinq comparables.

Le périmètre par défaut, « Même département ».

## Impacts sur le code

| Fichier | Nature |
|---|---|
| `js/insee-api.js` | Conserver toutes les années au lieu de deux bornes ; produire les deux séries ; `DATA_VERSION` par plages |
| `js/app.js` | Dériver `stock`, `density`, `growth`, `creations` à la fenêtre active, au chargement et à chaque changement |
| `js/matching.js` | Renommer `growth10y` en `growth` ; aucune modification de la sélection |
| `js/ui.js` | Sélecteur de fenêtre, libellés dynamiques, courbe, panneau dépliant |
| `js/export.js` | En-têtes de colonnes suivant la fenêtre |
| `index.html`, `css/styles.css` | Choix de la période, courbe, panneau |
| `scripts/build-data.mjs` | Écrit les séries |
| `scripts/check-millesimes.mjs` | Vérifie chaque borne de fenêtre contre la source |

## Vérification

Unitaires, hors ligne : croissance sur séries synthétiques aux trois fenêtres,
bornes manquantes, plancher, moyennes de créations, médianes de groupe
recalculées.

Bout en bout : `check-millesimes` étendu, confrontant les bornes de chaque
fenêtre aux valeurs publiées par l'Insee.

Navigateur (`test/browser.mjs`) : premier chargement, données locales d'un
millésime antérieur, changement de fenêtre avec recalcul des écarts,
lecture de la courbe et du panneau, mode hors ligne.

## Points d'attention

**Comparabilité dans le temps.** Les stocks 2014-2024 sont produits par l'Insee
selon une même méthode (dispositif Side). Sur une période longue, la croissance
inclut toutefois la progression du nombre de micro-entrepreneurs, à signaler
dans la note méthodologique.

**Charge de la fiche.** Deux courbes et un panneau s'ajoutent à une zone déjà
dense. Si la lisibilité en souffre, la courbe des créations serait retirée en
premier.

**Reprise généralisée de l'artefact.** Le changement de `DATA_VERSION` fait
télécharger de nouveau 3,13 Mo à chaque visiteur déjà venu.
