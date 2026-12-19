// Parcours dans un navigateur réel : service worker, IndexedDB, affichage, exports
// et impression.
//
// Chrome est piloté sans interface par le protocole CDP (WebSocket natif de
// Node ≥ 22), sur un serveur HTTP intégré et avec un profil temporaire.
//
//   npm run test:browser
//   CHROME_PATH=/chemin/vers/chrome npm run test:browser
//   UPDATE_FIXTURES=1 npm run test:browser     enregistre l'export CSV de référence

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DATA_VERSION, ARTEFACT_PATH } from '../js/insee-api.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ARTEFACT_URL_PATH = `/${ARTEFACT_PATH}`;
const CSV_FIXTURE = new URL('./fixtures/export-26281-national.csv', import.meta.url);
const UPDATE = process.env.UPDATE_FIXTURES === '1';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find(p => existsSync(p));

const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------- serveur statique ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (p === ARTEFACT_URL_PATH && server.artefactOverride) {
      res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
      res.end(server.artefactOverride);
      return;
    }
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    readFileAsync(file).then(buf => {
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(buf);
    }, () => { res.writeHead(404); res.end(); });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}
const readFileAsync = f => new Promise((ok, ko) => { try { ok(readFileSync(f)); } catch (e) { ko(e); } });

// ---------- Chrome + CDP ----------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Set();
    ws.onmessage = m => {
      const d = JSON.parse(m.data);
      if (d.id && this.pending.has(d.id)) {
        const { resolve, reject } = this.pending.get(d.id);
        this.pending.delete(d.id);
        if (d.error) reject(new Error(`CDP ${d.error.message}`)); else resolve(d.result);
      } else if (d.method) {
        for (const l of this.listeners) l(d);
      }
    };
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  waitEvent(pred, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const off = this.on(e => { if (pred(e)) { clearTimeout(t); off(); resolve(e); } });
      const t = setTimeout(() => { off(); reject(new Error('Événement CDP attendu non reçu')); }, timeout);
    });
  }
}

async function launchChrome(profileDir) {
  const proc = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
    '--window-size=1280,1400', 'about:blank'
  ], { stdio: 'ignore' });
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
  return { proc, cdp: new Cdp(ws), ws };
}

// ---------- contexte partagé par les parcours ----------

let server, chrome, cdp, base, profileDir;
const requests = [];
const errors = [];

async function evaluate(expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`Évaluation : ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}

async function waitUntil(expression, timeout = 15000, what = expression) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evaluate(expression)) return;
    await sleep(100);
  }
  throw new Error(`Délai dépassé : ${what}`);
}

// Clic réel (mousePressed + mouseReleased) : les suggestions écoutent
// `mousedown`, qu'un element.click() ne déclenche pas. Le clic n'est envoyé
// qu'une fois l'élément immobile et situé sous le pointeur, car un défilement ou
// une transition peut être en cours.
async function clickElement(elementExpr, what) {
  const r = await evaluate(`(async () => {
    const e = ${elementExpr};
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    const limite = performance.now() + 3000;
    let precedent = '', stable = 0;
    while (performance.now() < limite) {
      await new Promise(requestAnimationFrame);
      const b = e.getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const position = x + ',' + y;
      stable = position === precedent ? stable + 1 : 0;
      precedent = position;
      if (stable >= 3 && b.width && e.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;
  })()`);
  if (!r) throw new Error(`Élément non cliquable : ${what || elementExpr}`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  }
}
const click = sel => clickElement(`document.querySelector(${JSON.stringify(sel)})`, sel);

async function typeInto(sel, text) {
  await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ''; e.focus(); })()`);
  await cdp.send('Input.insertText', { text });
}

async function pickCommune(inputSel, listSel, text, code) {
  await typeInto(inputSel, text);
  const li = `[...document.querySelectorAll(${JSON.stringify(listSel + ' li')})].find(li => li.querySelector('.ac-code')?.textContent === ${JSON.stringify(code)})`;
  await waitUntil(`!!(${li})`, 5000, `suggestion ${code}`);
  await clickElement(li, `suggestion ${code}`);
}

const text = sel => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
const isHidden = sel => evaluate(`document.querySelector(${JSON.stringify(sel)}).hidden`);

const idb = body => `new Promise((res, rej) => {
  const rq = indexedDB.open('cec-cache');
  rq.onerror = () => rej(rq.error);
  rq.onsuccess = () => { const db = rq.result; ${body} };
})`;
const getMeta = key => evaluate(idb(`const r = db.transaction('meta').objectStore('meta').get(${JSON.stringify(key)});
  r.onsuccess = () => { db.close(); res(r.result ? r.result.value : null); };`));
const setMeta = (key, value) => evaluate(idb(`const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key: ${JSON.stringify(key)}, value: ${JSON.stringify(value)} });
  tx.oncomplete = () => { db.close(); res(true); };`));
const countCommunes = () => evaluate(idb(`const r = db.transaction('communes').objectStore('communes').count();
  r.onsuccess = () => { db.close(); res(r.result); };`));

// Rechargement ordinaire, qui passe par le service worker (un rechargement forcé
// le contournerait).
async function reload() {
  const loaded = cdp.waitEvent(e => e.method === 'Page.loadEventFired', 20000);
  await cdp.send('Page.reload');
  await loaded;
}

// Déclenche une action et renvoie le fichier téléchargé, dans un dossier neuf.
async function download(action, timeout = 5000) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cec-dl-'));
  try {
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true });
    const done = cdp.waitEvent(e => e.method === 'Browser.downloadProgress' && e.params.state === 'completed', timeout);
    await action();
    await done;
    const [name] = readdirSync(dir);
    return { name, content: readFileSync(path.join(dir, name), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- parcours ----------

describe('parcours navigateur', { skip: !CHROME && 'Chrome introuvable — définir CHROME_PATH' }, () => {
  before(async () => {
    server = await startServer();
    base = `http://127.0.0.1:${server.address().port}/`;
    profileDir = mkdtempSync(path.join(tmpdir(), 'cec-chrome-'));
    chrome = await launchChrome(profileDir);
    cdp = chrome.cdp;
    cdp.on(e => {
      if (e.method === 'Network.requestWillBeSent') requests.push(e.params.request.url);
      if (e.method === 'Runtime.exceptionThrown') errors.push(e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
      if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') errors.push(e.params.args.map(a => a.value ?? a.description).join(' '));
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
  });

  after(async () => {
    if (chrome) {
      // Fermeture par CDP, pour que Chrome arrête aussi ses processus secondaires :
      // sous Windows, ils gardent sinon des fichiers du profil ouverts.
      const exited = new Promise(r => chrome.proc.once('exit', r));
      chrome.cdp.send('Browser.close').catch(() => {});
      if (await Promise.race([exited.then(() => true), sleep(10000)]) !== true) chrome.proc.kill();
    }
    server?.close();
    // Version asynchrone : selon la version de Node, rmSync échoue sans appliquer
    // `maxRetries` si un fichier est encore verrouillé.
    if (profileDir) await rm(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  test('S1 premier chargement : artefact indexé, aucun appel à l\'API Insee', async () => {
    const loaded = cdp.waitEvent(e => e.method === 'Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: base });
    await loaded;
    await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée');
    assert.match(norm(await text('#cache-status')), /^33 950 communes et 45 arrondissements municipaux · fichier généré le \d{2}\/\d{2}\/\d{4}$/);
    assert.equal(requests.filter(u => u.includes('api.insee.fr')).length, 0);
    assert.equal(await getMeta('dataVersion'), DATA_VERSION);
    assert.equal(await countCommunes(), 33995);
  });

  test('S21 aucune requête vers un site tiers ; polices servies par le site', async () => {
    await evaluate('document.fonts.ready.then(() => true)');
    const tiers = requests.filter(u => /^https?:/.test(u) && !u.startsWith(new URL(base).origin));
    assert.deepEqual(tiers, []);
    const polices = await evaluate(`[...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '')).sort()`);
    assert.ok(polices.includes('Fraunces') && polices.includes('Geist'), polices.join(', '));
  });

  test('S2 analyse de Romans-sur-Isère, zone « Même département »', async () => {
    await pickCommune('#commune-input', '#autocomplete', 'Romans-sur', '26281');
    await waitUntil(`!document.getElementById('results').hidden`, 10000, 'résultats affichés');
    assert.equal(norm(await text('#ind-stock')), '2 883');
    assert.equal(norm(await text('#ind-density')), '87');
    assert.equal(norm(await text('#ind-growth')), '33,8 %');
    assert.equal(norm(await text('#ind-crea')), '550');
    assert.match(norm(await text('#comparables-h2')), /Drôme \(26\) · n = 1$/);
    assert.equal(await isHidden('#comparables-warning'), false);
    assert.match(norm(await text('#comparables-warning')), /^Sélection limitée — 1 commune comparable\./);
    assert.equal(await evaluate(`document.querySelectorAll('#comparables-table tbody tr').length`), 2);
  });

  test('S2b libellés : zone désignée partout de la même façon, accords, virgule décimale', async () => {
    const zone = 'Département Drôme (26)';
    assert.equal(norm(await text('#summary-scope')), zone);
    assert.equal(norm(await text('#sticky-scope')), zone);
    assert.equal(norm(await text('#comparables-h2')), `Communes comparables — ${zone} · n = 1`);
    assert.match(norm(await text('#target-meta')), /n = 1 commune comparable$/);
  });

  test('S17 focus sur le titre de la commune sans cadre ; un élément atteint au clavier garde le sien', async () => {
    const focus = () => evaluate(`(() => {
      const e = document.activeElement;
      return { id: e.id, cls: e.className, outline: getComputedStyle(e).outlineStyle };
    })()`);
    assert.deepEqual(await focus(), { id: 'target-name', cls: '', outline: 'none' });
    // Maj+Tab remonte au bouton « Modifier ↑ », qui doit garder le cadre global.
    for (const type of ['keyDown', 'keyUp']) {
      await cdp.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
    }
    const prev = await focus();
    assert.equal(prev.id, 'btn-modify');
    assert.notEqual(prev.outline, 'none', 'bouton « Modifier ↑ » sans cadre de focus');
  });

  test('S16 accessibilité : barres sectorielles exposées comme images nommées', async () => {
    const bars = await evaluate(`[...document.querySelectorAll('#sector-chart .sector-bars')]
      .map(b => ({ role: b.getAttribute('role'), label: b.getAttribute('aria-label') }))`);
    assert.equal(bars.length, 9);
    for (const b of bars) {
      assert.equal(b.role, 'img');
      assert.match(b.label, /^part sectorielle .+ : cible .+, médiane .+/);
    }
  });

  test('S20 graphiques de position : point circulaire quelle que soit la largeur', async () => {
    const formes = await evaluate(`[...document.querySelectorAll('.bullet-target')].map(c => {
      const b = c.getBoundingClientRect();
      return Math.abs(b.width - b.height) < 0.5 && b.width > 0;
    })`);
    assert.deepEqual(formes, [true, true, true, true]);
  });

  test('S9 écarts à la médiane sans « % % » ni pourcentage pour la croissance', async () => {
    for (const id of ['stock', 'density', 'crea']) {
      assert.doesNotMatch(norm(await text(`#ind-${id}-delta`)), /%\s*%/, `#ind-${id}-delta`);
    }
    assert.doesNotMatch(norm(await text('#ind-growth-delta')), /%/);
  });

  test('S10 bandeau fixe masqué en haut de page, affiché après défilement', async () => {
    await evaluate('window.scrollTo(0, 0)');
    await sleep(400);
    assert.equal(await evaluate(`document.getElementById('sticky-banner').classList.contains('is-visible')`), false, 'visible en haut de page');
    await evaluate('window.scrollTo(0, document.body.scrollHeight)');
    await waitUntil(`document.getElementById('sticky-banner').classList.contains('is-visible')`, 3000, 'bandeau affiché après défilement');
    // « Changer ↑ » déplie le bloc de recherche et y remonte : le bandeau s'efface.
    await click('#sticky-change');
    await waitUntil(`!document.getElementById('sticky-banner').classList.contains('is-visible')`, 3000, 'bandeau effacé après « Changer ↑ »');
    assert.equal(await isHidden('#search'), false);
  });

  test('S3 passage à « Toute la France » : recalcul à 10 comparables', async () => {
    if (!(await isHidden('#search-summary'))) await click('#btn-modify');
    await click('.scope-segment[data-scope="national"]');
    await waitUntil(`/Toute la France · n = 10$/.test(document.getElementById('comparables-h2').textContent)`, 5000, 'titre national');
    assert.equal(await evaluate(`document.querySelectorAll('#comparables-table tbody tr').length`), 11);
    assert.equal(await isHidden('#comparables-warning'), true);
  });

  test('S18 barres de fond : proportionnelles à la valeur de leur colonne, quartiles compris', async () => {
    const ecarts = await evaluate(`(() => {
      const num = td => Number(td.textContent.replace(/[\\s%]/g, '').replace(',', '.'));
      const rows = [...document.querySelectorAll('#comparables-table tbody tr, #comparables-table tfoot tr')];
      // Les cinq dernières cellules de chaque ligne sont les colonnes numériques.
      const grid = rows.map(r => [...r.children].slice(-5));
      const out = [];
      for (let c = 0; c < 5; c++) {
        const max = Math.max(...grid.map(g => Math.abs(num(g[c]))));
        grid.forEach((g, i) => {
          const attendu = Math.abs(num(g[c])) / max * 100;
          const obtenu = parseFloat(g[c].style.getPropertyValue('--bar-width'));
          if (!(Math.abs(attendu - obtenu) < 0.1)) out.push({ ligne: i, colonne: c, attendu, obtenu });
        });
      }
      return out;
    })()`);
    assert.deepEqual(ecarts, []);
  });

  test('S4 export CSV « Une commune » identique à la référence (hors date)', async () => {
    const { name, content } = await download(() => click('#btn-export'));
    assert.equal(name, 'comparateur-26281-Romans-sur-Isere.csv');
    assert.equal(content.charCodeAt(0), 0xfeff, 'BOM UTF-8');
    const lines = content.slice(1).split('\r\n').filter(l => !l.startsWith('# Export :'));
    if (UPDATE) writeFileSync(CSV_FIXTURE, lines.join('\n') + '\n');
    // Fins de ligne indifférentes : Git peut extraire la référence en CRLF.
    const expected = readFileSync(CSV_FIXTURE, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/);
    assert.deepEqual(lines, expected);
  });

  test('S13 impression : la fiche tient sur une page A4', async () => {
    const { data } = await cdp.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
    const pdf = Buffer.from(data, 'base64').toString('latin1');
    assert.equal((pdf.match(/\/Type\s*\/Page(?![s\w])/g) || []).length, 1);
  });

  test('S13b impression : source, licence et millésimes mentionnés, note méthodologique omise', async () => {
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    try {
      const r = await evaluate(`(() => {
        const f = document.querySelector('.app-footer');
        return {
          footer: getComputedStyle(f).display,
          methodo: getComputedStyle(f.querySelector('.methodo')).display,
          text: f.innerText
        };
      })()`);
      assert.notEqual(r.footer, 'none');
      assert.equal(r.methodo, 'none');
      assert.match(norm(r.text), /Insee/);
      assert.match(norm(r.text), /Licence Ouverte/);
      assert.match(norm(r.text), /population \d{4}, entreprises \d{4}, créations \d{4}/);
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { media: '' });
    }
  });

  test('S15 commune sous le plancher de 2 000 habitants : message explicite', async () => {
    if (!(await isHidden('#search-summary'))) await click('#btn-modify');
    await pickCommune('#commune-input', '#autocomplete', 'Arthémonay', '26014');
    await waitUntil(`!document.getElementById('errors').hidden`, 5000, 'message d\'erreur');
    assert.equal(norm(await text('#error-title')), 'Comparaison indisponible — commune trop petite');
    const message = norm(await text('#error-message'));
    assert.match(message, /^Arthémonay compte 610 habitants\. En dessous de 2 000 habitants, le nombre d'entreprises est trop faible/);
    assert.equal(await isHidden('#results'), true);
  });

  test('S5 « Plusieurs communes » : ajout, retrait, tableau', async () => {
    await click('#tab-multi');
    await pickCommune('#multi-input', '#multi-autocomplete', 'Romans-sur', '26281');
    await pickCommune('#multi-input', '#multi-autocomplete', 'Valence', '26362');
    assert.equal(await evaluate(`document.querySelectorAll('#multi-chips .commune-chip').length`), 2);
    assert.equal(await evaluate(`document.querySelectorAll('#multi-table tbody tr').length`), 2);
    await click('#multi-chips .chip-remove[data-code="26281"]');
    assert.equal(await evaluate(`document.querySelectorAll('#multi-table tbody tr').length`), 1);
    assert.equal(await isHidden('#btn-multi-export'), true);
    await pickCommune('#multi-input', '#multi-autocomplete', 'Romans-sur', '26281');
    assert.equal(await isHidden('#btn-multi-export'), false);
  });

  test('S5b suggestions : identifiants propres à chaque liste', async () => {
    await typeInto('#multi-input', 'Lyon');
    try {
      await waitUntil(`document.querySelectorAll('#multi-autocomplete li').length > 0`, 5000, 'suggestions');
      const ids = await evaluate(`[...document.querySelectorAll('#multi-autocomplete li')].map(li => li.id)`);
      assert.ok(ids.every(id => id.startsWith('multi-autocomplete-opt-')), ids.join(', '));
      assert.equal(await evaluate(`new Set([...document.querySelectorAll('[role="option"]')].map(o => o.id)).size
        === document.querySelectorAll('[role="option"]').length`), true);
    } finally {
      await evaluate(`(() => { const i = document.getElementById('multi-input'); i.value = ''; i.dispatchEvent(new Event('input')); })()`);
    }
  });

  test('S8 export CSV « Plusieurs communes »', async () => {
    const { name, content } = await download(() => click('#btn-multi-export'), 3000);
    assert.equal(name, 'comparateur-selection-26362-26281.csv');
    assert.equal(content.charCodeAt(0), 0xfeff, 'BOM UTF-8');
    const rows = content.split('\r\n').filter(l => /^Commune;/.test(l));
    assert.deepEqual(rows.map(r => r.split(';')[2]), ['26362', '26281']);
  });

  test('S19 suggestions : conservées lors d\'un retour rapide dans le champ', async () => {
    const n = await evaluate(`(async () => {
      const champ = document.querySelector('#multi-input');
      champ.focus(); champ.blur(); champ.focus();
      champ.value = 'Arles';
      champ.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 300));
      return document.querySelectorAll('#multi-autocomplete li').length;
    })()`);
    assert.ok(n > 0, 'liste effacée pendant la saisie');
  });

  test('S19b suggestions : Entrée sans effet une fois la liste fermée', async () => {
    const r = await evaluate(`(() => {
      const champ = document.querySelector('#multi-input');
      const chips = () => document.querySelectorAll('#multi-chips .commune-chip').length;
      const saisir = v => { champ.value = v; champ.dispatchEvent(new Event('input', { bubbles: true })); };
      const touche = key => champ.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      const avant = chips();
      saisir('Arles'); saisir(''); touche('Enter');
      const apresEffacement = chips();
      saisir('Martigues'); touche('Escape'); touche('Enter');
      return { avant, apresEffacement, apresEchap: chips() };
    })()`);
    assert.deepEqual(r, { avant: 2, apresEffacement: 2, apresEchap: 2 });
  });

  test('aucune erreur JavaScript pendant les parcours nominaux', () => {
    assert.deepEqual(errors, []);
  });

  test('S6 cache d\'un millésime antérieur : artefact repris', async () => {
    await setMeta('dataVersion', 'millesime-anterieur');
    const before = requests.filter(u => u.endsWith(ARTEFACT_URL_PATH)).length;
    await reload();
    await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée');
    assert.equal(requests.filter(u => u.endsWith(ARTEFACT_URL_PATH)).length, before + 1);
    assert.equal(await getMeta('dataVersion'), DATA_VERSION);
    assert.equal(await countCommunes(), 33995);
  });

  test('S12 le service worker ne met pas l\'artefact en cache', async () => {
    await waitUntil('!!navigator.serviceWorker.controller', 10000, 'page contrôlée par le service worker');
    await evaluate(`fetch('.${ARTEFACT_URL_PATH}').then(r => r.arrayBuffer()).then(() => true)`);
    await sleep(500);
    const cached = await evaluate(`(async () => {
      const urls = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(r.url);
      return urls;
    })()`);
    assert.deepEqual(cached.filter(u => u.includes('/data/')), []);
  });

  const jours = n => n * 24 * 3600 * 1000;
  const artefactRequests = () => requests.filter(u => u.endsWith(ARTEFACT_URL_PATH)).length;

  test('S7 copie locale : conservée si elle est récente, reprise au-delà de trente jours', async () => {
    await setMeta('downloadedAt', Date.now() - jours(29));
    let before = artefactRequests();
    await reload();
    await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée');
    assert.equal(artefactRequests(), before);

    await setMeta('downloadedAt', Date.now() - jours(31));
    before = artefactRequests();
    await reload();
    await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée');
    assert.equal(artefactRequests(), before + 1);
    assert.equal(requests.filter(u => u.includes('api.insee.fr')).length, 0);
    assert.equal(await countCommunes(), 33995);
  });

  test('S7b artefact refusé lors de la reprise : données locales conservées, sans message d\'erreur', async () => {
    const artefact = JSON.parse(readFileSync(path.join(ROOT, ARTEFACT_URL_PATH), 'utf8'));
    server.artefactOverride = JSON.stringify({ ...artefact, dataVersion: 'autre-version' });
    try {
      await setMeta('downloadedAt', Date.now() - jours(31));
      const before = artefactRequests();
      await reload();
      await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée');
      assert.equal(artefactRequests(), before + 1);
      assert.equal(await isHidden('#errors'), true);
      assert.equal(await isHidden('#bootstrap'), true);
      assert.equal(await countCommunes(), 33995);
      assert.match(norm(await text('#cache-status')), /^33 950 communes/);
    } finally {
      server.artefactOverride = null;
    }
  });

  test('S7c remplacement des données : interrompu, il laisse les données précédentes intactes', async () => {
    const r = await evaluate(`(async () => {
      const cache = await import('./js/cache.js');
      const avant = await cache.getMeta('dataVersion');
      // Le second enregistrement n'a pas de clé : l'écriture échoue en cours de route.
      const erreur = await cache.replaceAll([{ code: 'X' }, {}], { dataVersion: 'x' }).then(() => null, e => e.name);
      return { erreur, total: await cache.countCommunes(), conservee: await cache.getMeta('dataVersion') === avant };
    })()`);
    assert.deepEqual(r, { erreur: 'DataError', total: 33995, conservee: true });
  });

  test('S11 artefact d\'une autre version que le code : refusé', async () => {
    const artefact = JSON.parse(readFileSync(path.join(ROOT, ARTEFACT_URL_PATH), 'utf8'));
    server.artefactOverride = JSON.stringify({ ...artefact, dataVersion: 'autre-version' });
    await cdp.send('Network.setBypassServiceWorker', { bypass: true });
    await cdp.send('Storage.clearDataForOrigin', { origin: base.replace(/\/$/, ''), storageTypes: 'indexeddb' });
    try {
      await reload();
      await waitUntil(`!document.getElementById('btn-pull').hidden || !document.getElementById('search').hidden`, 30000, 'fin du démarrage');
      assert.equal(await isHidden('#btn-pull'), false, 'bouton « Réessayer » attendu');
      assert.equal(await isHidden('#search'), true);
      // Artefact rétabli : « Réessayer » suffit, sans recharger la page.
      server.artefactOverride = null;
      await click('#btn-pull');
      await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée après nouvel essai');
      assert.equal(await countCommunes(), 33995);
    } finally {
      server.artefactOverride = null;
      await cdp.send('Network.setBypassServiceWorker', { bypass: false });
    }
  });

  test('S14 hors ligne : l\'app et les données locales restent disponibles', async () => {
    // Rétablit un cache complet (S11 l'a vidé), puis coupe le serveur : la
    // coupure réseau de CDP ne s'applique pas au service worker, qui a sa
    // propre cible — seule l'absence réelle du serveur le prive du réseau.
    await reload();
    await waitUntil(`!document.getElementById('search').hidden`, 60000, 'recherche affichée');
    // Millésime local antérieur : l'application tente de reprendre l'artefact,
    // échoue faute de réseau, et doit afficher les données locales.
    await setMeta('dataVersion', 'millesime-anterieur');
    const port = server.address().port;
    await new Promise(r => { server.close(r); server.closeAllConnections(); });
    try {
      await reload();
      assert.equal(await evaluate(`fetch('./manifest.json?sonde=' + Date.now()).then(() => 'en ligne', () => 'hors ligne')`),
        'hors ligne', 'la coupure réseau doit être effective');
      await waitUntil(`!document.getElementById('search').hidden`, 20000, 'recherche affichée hors ligne');
      assert.match(norm(await text('#cache-status')), /^33 950 communes/);
      await pickCommune('#commune-input', '#autocomplete', 'Romans-sur', '26281');
      await waitUntil(`!document.getElementById('results').hidden`, 10000, 'résultats hors ligne');
      assert.equal(norm(await text('#ind-stock')), '2 883');
    } finally {
      await new Promise(r => server.listen(port, '127.0.0.1', r));
    }
  });
});
