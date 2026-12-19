// Génère l'image d'aperçu affichée lors du partage d'un lien vers le site
// (assets/og-image.png, 1200×630, et sa source SVG).
//
// Les valeurs affichées sont celles d'Angers au millésime 2024, zone « Toute la
// France ». Elles sont à mettre à jour à chaque nouveau millésime.
//
// Usage : npm install, puis node scripts/build-og-image.mjs

import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import wawoff2 from 'wawoff2';

const W = 1200;
const H = 630;

// Couleurs reprises de :root (css/styles.css)
const PAPER       = '#f5f1ea';
const PAPER_DEEP  = '#ebe6da';
const SURFACE     = '#fffefb';
const INK         = '#1c1a16';
const INK_MUTED   = '#6b6660';
const INK_SUBTLE  = '#6e6962';
const RULE        = '#d9d3c4';
const ACCENT      = '#1c3d5a';
const MEDIAN      = '#c2570e';

// Polices fournies par les paquets @fontsource/* au format woff2. resvg-js
// n'acceptant que le TTF, elles sont converties dans assets/fonts-cache/, dossier
// exclu du dépôt.
const WOFF2_FILES = [
  'node_modules/@fontsource/fraunces/files/fraunces-latin-500-normal.woff2',
  'node_modules/@fontsource/fraunces/files/fraunces-latin-400-italic.woff2',
  'node_modules/@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2',
  'node_modules/@fontsource/geist-sans/files/geist-sans-latin-500-normal.woff2',
  'node_modules/@fontsource/geist-mono/files/geist-mono-latin-400-normal.woff2'
];
const FONTS_CACHE = 'assets/fonts-cache';

async function woff2ToTtf(woff2Path) {
  const ttfPath = `${FONTS_CACHE}/${woff2Path.split('/').pop().replace(/\.woff2$/, '.ttf')}`;
  if (existsSync(ttfPath)) return ttfPath;
  const woff2Buf = readFileSync(woff2Path);
  const ttfBuf = await wawoff2.decompress(woff2Buf);
  writeFileSync(ttfPath, Buffer.from(ttfBuf));
  return ttfPath;
}

function buildSvg() {
  // À gauche, le titre ; à droite, un extrait de la fiche d'une commune.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <!-- Fond et filet inférieur -->
  <rect width="${W}" height="${H}" fill="${PAPER}"/>
  <line x1="0" y1="${H - 1}" x2="${W}" y2="${H - 1}" stroke="${RULE}" stroke-width="2"/>

  <!-- Colonne gauche : titre -->
  <text x="80" y="100" font-family="GeistMono" font-size="20" fill="${INK_SUBTLE}" letter-spacing="3.5">
    D'APRÈS LES DONNÉES DE L'INSEE
  </text>

  <text x="80" y="220" font-family="Fraunces" font-weight="500" font-size="48" fill="${INK}" letter-spacing="-0.8">
    Comparateur de communes —
  </text>
  <text x="80" y="290" font-family="Fraunces" font-style="italic" font-weight="400" font-size="48" fill="${MEDIAN}" letter-spacing="-0.8">
    démographie des entreprises
  </text>

  <line x1="80" y1="345" x2="200" y2="345" stroke="${INK}" stroke-width="2"/>

  <text x="80" y="398" font-family="Geist" font-weight="400" font-size="22" fill="${INK_MUTED}">
    Situer une commune française parmi des communes
  </text>
  <text x="80" y="430" font-family="Geist" font-weight="400" font-size="22" fill="${INK_MUTED}">
    comparables, à partir des données Insee : entreprises
  </text>
  <text x="80" y="462" font-family="Geist" font-weight="400" font-size="22" fill="${INK_MUTED}">
    actives, créations, croissance, secteurs d'activité.
  </text>

  <!-- Colonne droite : extrait de la fiche d'Angers, comparée à dix communes
       de France -->
  <g transform="translate(770, 80)">
    <rect x="0" y="0" width="360" height="470" fill="${SURFACE}" stroke="${RULE}" stroke-width="1" rx="6"/>

    <text x="24" y="44" font-family="GeistMono" font-size="11" fill="${INK_SUBTLE}" letter-spacing="2.2">
      COMMUNE · MAINE-ET-LOIRE
    </text>
    <text x="24" y="80" font-family="Fraunces" font-weight="500" font-size="28" fill="${INK}" letter-spacing="-0.6">
      Angers
    </text>
    <line x1="24" y1="100" x2="336" y2="100" stroke="${RULE}"/>

    <text x="24" y="130" font-family="GeistMono" font-size="11" fill="${INK_SUBTLE}" letter-spacing="2.2">
      ENTREPRISES ACTIVES 2024
    </text>
    <text x="24" y="180" font-family="Fraunces" font-weight="400" font-size="56" fill="${INK}" letter-spacing="-1.4">
      12 910
    </text>

    <!-- Échelle [12 714 ; 14 739], soit une marge de 12 % autour des extrêmes :
         Angers = 12 910 → x = 30 ; Q1 = 13 489 → x = 119 ; médiane = 13 810 → x = 169 ;
         Q3 = 14 543 → x = 282 -->
    <g transform="translate(24, 210)">
      <line x1="0" y1="14" x2="312" y2="14" stroke="${RULE}" stroke-width="1"/>
      <rect x="119" y="6" width="163" height="16" fill="${PAPER_DEEP}"/>
      <line x1="169" y1="2" x2="169" y2="26" stroke="${INK_SUBTLE}" stroke-width="1.5"/>
      <circle cx="30" cy="14" r="9" fill="${ACCENT}" stroke="${SURFACE}" stroke-width="3"/>
    </g>
    <text x="24" y="262" font-family="GeistMono" font-size="11" fill="${INK_SUBTLE}" letter-spacing="0.5">
      Q1 13 489 · médiane 13 810 · Q3 14 543
    </text>

    <line x1="24" y1="284" x2="336" y2="284" stroke="${RULE}"/>

    <!-- Trois des principaux secteurs, échelle de 0 à 60 % -->
    <text x="24" y="312" font-family="GeistMono" font-size="11" fill="${INK_SUBTLE}" letter-spacing="2.2">
      RÉPARTITION SECTORIELLE
    </text>

    <!-- Commerce, transports, hébergement : 20,4 % ; médiane 22,5 % -->
    <text x="24" y="342" font-family="Geist" font-size="14" fill="${INK}">Commerce, transports</text>
    <text x="336" y="342" font-family="GeistMono" font-size="12" fill="${INK_SUBTLE}" text-anchor="end">20,4 %</text>
    <rect x="24" y="350" width="312" height="6" fill="${PAPER_DEEP}"/>
    <rect x="24" y="350" width="106" height="6" fill="${ACCENT}"/>
    <line x1="141" y1="346" x2="141" y2="360" stroke="${MEDIAN}" stroke-width="2"/>

    <!-- Services scientifiques, soutien : 21,0 % ; médiane 19,8 % -->
    <text x="24" y="385" font-family="Geist" font-size="14" fill="${INK}">Services scientifiques</text>
    <text x="336" y="385" font-family="GeistMono" font-size="12" fill="${INK_SUBTLE}" text-anchor="end">21,0 %</text>
    <rect x="24" y="393" width="312" height="6" fill="${PAPER_DEEP}"/>
    <rect x="24" y="393" width="109" height="6" fill="${ACCENT}"/>
    <line x1="127" y1="389" x2="127" y2="403" stroke="${MEDIAN}" stroke-width="2"/>

    <!-- Enseignement, santé, action sociale : 21,2 % ; médiane 18,2 % -->
    <text x="24" y="428" font-family="Geist" font-size="14" fill="${INK}">Enseignement, santé</text>
    <text x="336" y="428" font-family="GeistMono" font-size="12" fill="${INK_SUBTLE}" text-anchor="end">21,2 %</text>
    <rect x="24" y="436" width="312" height="6" fill="${PAPER_DEEP}"/>
    <rect x="24" y="436" width="110" height="6" fill="${ACCENT}"/>
    <line x1="118" y1="432" x2="118" y2="446" stroke="${MEDIAN}" stroke-width="2"/>
  </g>
</svg>`;
}

async function main() {
  // Conversion des polices
  mkdirSync(FONTS_CACHE, { recursive: true });
  const ttfFiles = [];
  for (const woff2Path of WOFF2_FILES) {
    if (!existsSync(woff2Path)) {
      throw new Error(`Police introuvable : ${woff2Path}. Lancer « npm install » pour récupérer @fontsource/*.`);
    }
    ttfFiles.push(await woff2ToTtf(woff2Path));
  }

  const svg = buildSvg();
  mkdirSync('assets', { recursive: true });
  writeFileSync('assets/og-image.svg', svg);

  // Conversion du SVG en PNG, sans recours aux polices du système
  const resvg = new Resvg(svg, {
    background: PAPER,
    fitTo: { mode: 'width', value: W },
    font: {
      fontFiles: ttfFiles,
      loadSystemFonts: false,
      defaultFontFamily: 'Geist'
    }
  });
  const png = resvg.render().asPng();
  writeFileSync('assets/og-image.png', png);
  process.stderr.write(`✓ Écrit assets/og-image.png (${(png.length / 1024).toFixed(1)} Ko) et assets/og-image.svg\n`);
}

main().catch(err => {
  process.stderr.write('✗ Échec : ' + err.message + '\n');
  process.exit(1);
});
