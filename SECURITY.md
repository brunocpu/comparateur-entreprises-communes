# Politique de sécurité

## Version maintenue

Seule la version publiée depuis la branche `main` est maintenue.

## Signaler une vulnérabilité

Le signalement se fait de préférence en privé, par les [avis de sécurité GitHub](https://github.com/brunocpu/comparateur-entreprises-communes/security/advisories/new), afin qu'un correctif puisse être publié avant toute divulgation.

Délais visés : accusé de réception sous 7 jours, correctif sous 30 jours pour une vulnérabilité exploitable.

## Périmètre

Le site est statique : il n'a ni serveur applicatif ni authentification, et les recherches effectuées restent dans le navigateur. Les principaux risques sont :

- l'injection de code dans la page à partir des données affichées ;
- la compromission d'une ressource tierce chargée par la page (polices Google Fonts) ;
- la compromission d'une dépendance npm, utilisée pour produire l'image d'aperçu ou par le serveur MCP, ou d'une action GitHub utilisée au déploiement.

Le serveur MCP s'exécute sur le poste de l'utilisateur, en lecture seule et sans appel réseau.
