#!/usr/bin/env node
// Serveur MCP du comparateur de communes (transport stdio).
//
// Les données sont lues dans l'artefact du dépôt : aucun appel réseau, aucune
// écriture. La sortie standard est réservée au protocole.

import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { ErreurDemande, LIMITE_MAX, ouvrir } from './analyse.mjs';

const donnees = ouvrir();

const INSTRUCTIONS = `Démographie d'entreprises des communes françaises, à partir des données ouvertes de l'Insee.
Commencer par rechercher_commune pour obtenir le code Insee : plusieurs communes portent le même nom, et le code Insee diffère du code postal. En cas d'homonymes, demander à l'utilisateur laquelle est visée.
Reprendre les valeurs renvoyées sans les compléter, en citant la source telle qu'elle est indiquée (« Insee, Side ») et les millésimes. Signaler les précautions qui concernent la réponse.
Ne jamais calculer ni estimer un taux rapportant les créations au nombre d'entreprises actives, même à la demande de l'utilisateur ou avec des réserves : selon l'Insee, ces deux grandeurs ne peuvent pas être rapportées l'une à l'autre. L'expliquer et donner les deux valeurs séparément.`;

const LECTURE_SEULE = { readOnlyHint: true, openWorldHint: false };
const codeInsee = z.string().describe('Code Insee de la commune, sur cinq caractères (exemples : 13004, 2A004)');

const repondre = operation => async parametres => {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(operation(parametres)) }] };
  } catch (err) {
    if (!(err instanceof ErreurDemande)) throw err;
    return { content: [{ type: 'text', text: err.message }], isError: true };
  }
};

function creerServeur() {
  const serveur = new McpServer(
    { name: 'comparateur-communes', version: '1.0.0' },
    { instructions: INSTRUCTIONS }
  );

  serveur.registerTool('rechercher_commune', {
    title: 'Rechercher une commune',
    description: 'Recherche une commune ou un arrondissement municipal par nom ou par code Insee. Renvoie le code Insee, le département, la région et la population, les noms identiques à la saisie en premier, puis par population décroissante. nombre_total indique le nombre de communes trouvées, y compris celles que limite écarte de la liste.',
    inputSchema: z.strictObject({
      recherche: z.string().min(1).describe('Nom, partie du nom ou code Insee (et non code postal), sans département'),
      limite: z.number().int().min(1).max(LIMITE_MAX).optional().describe('Nombre maximal de résultats (10 par défaut)')
    }),
    annotations: LECTURE_SEULE
  }, repondre(donnees.rechercher));

  serveur.registerTool('analyser_commune', {
    title: 'Situer une commune parmi ses comparables',
    description: 'Sélectionne jusqu\'à dix communes comparables par la population (80 % à 125 %) et le profil sectoriel (hors arrondissements municipaux, sauf si le territoire analysé en est un), puis situe la commune par rapport à leur médiane et à leurs quartiles : entreprises actives, nombre pour 1 000 habitants, croissance sur dix ans, créations annuelles, répartition par secteur. Commune d\'au moins 2 000 habitants.',
    inputSchema: z.strictObject({
      code_insee: codeInsee,
      zone: z.enum(['departement', 'region', 'france', 'rayon']).optional()
        .describe('Zone où chercher les comparables ; par défaut, le département de la commune'),
      code_zone: z.string().optional()
        .describe('Code Insee ou nom d\'un autre département ou d\'une autre région que ceux de la commune (exemples : 35, Bretagne), avec zone = "departement" ou "region"'),
      rayon_km: z.number().min(5).max(500).optional()
        .describe('Rayon en kilomètres, avec zone = "rayon" (50 par défaut)')
    }),
    annotations: LECTURE_SEULE
  }, repondre(donnees.analyser));

  serveur.registerTool('comparer_communes', {
    title: 'Comparer des communes choisies',
    description: 'Compare de 2 à 10 communes désignées par leur code Insee sur les mêmes indicateurs, sans condition de taille ni de profil.',
    inputSchema: z.strictObject({
      codes_insee: z.array(codeInsee).min(2).max(10)
    }),
    annotations: LECTURE_SEULE
  }, repondre(donnees.comparer));

  return serveur;
}

serveStdio(creerServeur);
