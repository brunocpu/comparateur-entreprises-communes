# Serveur MCP

Ce serveur permet à un assistant compatible avec le [Model Context Protocol](https://modelcontextprotocol.io) (Claude, par exemple) d'interroger le comparateur en langage courant :

> Situe Arles parmi les communes comparables de sa région.
>
> Compare la répartition sectorielle de Valence et de Romans-sur-Isère.

L'assistant choisit l'outil et rédige la réponse ; les valeurs sont calculées par le même code que celui du site. Les tests vérifient que les deux donnent les mêmes résultats.

## Outils

| Outil | Rôle |
|---|---|
| `rechercher_commune` | Retrouve une commune par son nom ou son code Insee, et distingue les homonymes |
| `analyser_commune` | Sélectionne jusqu'à dix communes comparables et situe la commune par rapport à leur médiane et à leurs quartiles |
| `comparer_communes` | Compare de 2 à 10 communes librement choisies |

Chaque analyse ou comparaison indique la source, les millésimes et les précautions de lecture. Une demande hors du champ des données (Mayotte, code inconnu, commune de moins de 2 000 habitants pour l'analyse) reçoit une explication plutôt qu'une valeur.

## Installation

Node ≥ 20 est requis.

```bash
git clone https://github.com/brunocpu/comparateur-entreprises-communes.git
cd comparateur-entreprises-communes/mcp
npm ci
```

Claude Code :

```bash
claude mcp add comparateur-communes -- node /chemin/vers/comparateur-entreprises-communes/mcp/serveur.mjs
```

Claude Desktop, dans `claude_desktop_config.json` :

```json
{
  "mcpServers": {
    "comparateur-communes": {
      "command": "node",
      "args": ["/chemin/vers/comparateur-entreprises-communes/mcp/serveur.mjs"]
    }
  }
}
```

## Fonctionnement

- Le serveur s'exécute sur le poste de l'utilisateur et lit le fichier de données du dépôt. Il n'effectue aucun appel réseau et n'écrit aucun fichier.
- Les questions posées et les réponses du serveur sont traitées par l'assistant utilisé, selon ses propres conditions.
- La rédaction revient à l'assistant : les valeurs citées sont à vérifier sur le [site](https://brunocpu.github.io/comparateur-entreprises-communes/) avant réutilisation.

| Fichier | Contenu |
|---|---|
| `serveur.mjs` | Déclaration des outils et protocole |
| `analyse.mjs` | Accès aux données, contrôle des paramètres, mise en forme |
| `test.mjs` | Tests par un client MCP réel (`npm test`) |
