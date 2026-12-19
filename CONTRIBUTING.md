# Contribuer

Les contributions sont bienvenues : correction d'anomalies, amélioration de la méthode, de l'accessibilité ou de la rédaction. Elles doivent rester dans l'objet du projet, la comparaison de communes françaises à partir des données Insee de démographie d'entreprises.

## Prérequis

- **Node ≥ 18** pour les scripts et les tests, **Node ≥ 22** et Chrome pour les parcours dans le navigateur.
- Un serveur HTTP local pour afficher le site (voir [README](./README.md#installation-locale)).

## Tests

| Commande | Quand la lancer |
|---|---|
| `npm test` | avant chaque push |
| `npm run test:browser` | après une modification de la page, des styles, des modules `js/` ou du service worker |
| `npm run test:e2e` | après une modification de l'extraction des données (`insee-api.js`, `zip-csv.js`) |

Si `test/golden.mjs` échoue, un résultat de la sélection a changé. Lorsque ce changement est voulu, enregistrer la nouvelle référence avec `npm run test:golden:update`, dans le même commit que la modification.

Les modifications du serveur MCP se vérifient par `npm test` dans le dossier `mcp/`. À l'exception de l'extraction complète (`npm run test:e2e`), ces tests sont également exécutés par GitHub Actions à chaque push sur `main` et sur chaque pull request.

## Conventions

- Messages de commit en français, au format `type(portée): objet`, avec pour type `feat`, `fix`, `perf`, `refactor`, `docs`, `test` ou `chore`.
- Corps du message : ce qui change et pour quelle raison.
- Commentaires réservés aux choix que le code n'explique pas de lui-même.
- Textes et commentaires en français, dans un registre neutre. Toute affirmation sur les données doit pouvoir être rattachée à une source.

## Périmètre

Acceptées :

- corrections d'anomalies, avec les étapes permettant de les reproduire ;
- améliorations d'accessibilité ;
- optimisations appuyées sur une mesure ;
- évolutions de la méthode statistique, avec une justification chiffrée.

Non retenues :

- changement de technologie (framework, TypeScript, outil de compilation) : l'absence de dépendance à l'exécution facilite la maintenance ;
- mesure d'audience, cookies ou nouveaux services tiers ;
- ajout de jeux de données sans rapport avec la démographie d'entreprises.

## Échanges

Les anomalies et les propositions sont traitées dans les issues du dépôt. Pour une vulnérabilité, voir [SECURITY.md](./SECURITY.md).
