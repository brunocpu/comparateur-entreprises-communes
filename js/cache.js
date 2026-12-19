const DB_NAME = 'cec-cache';
const DB_VERSION = 1;

const STORES = ['communes', 'meta'];

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('communes')) {
        db.createObjectStore('communes', { keyPath: 'code' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, store, mode = 'readonly') {
  return db.transaction(store, mode).objectStore(store);
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getMeta(key) {
  const db = await openDB();
  const r = await reqToPromise(tx(db, 'meta').get(key));
  return r ? r.value : null;
}

export async function setMeta(key, value) {
  const db = await openDB();
  await reqToPromise(tx(db, 'meta', 'readwrite').put({ key, value }));
}

// Remplace l'ensemble des données locales en une seule transaction : si
// l'opération est interrompue (onglet fermé, espace insuffisant), IndexedDB
// l'annule en entier et les données précédentes sont conservées.
// `oncomplete` n'est émis qu'une fois toutes les écritures effectuées.
export async function replaceAll(records, meta) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORES, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onerror    = () => reject(transaction.error);
    transaction.onabort    = () => reject(transaction.error);
    const communes = transaction.objectStore('communes');
    const metaStore = transaction.objectStore('meta');
    try {
      communes.clear();
      metaStore.clear();
      for (const r of records) communes.put(r);
      for (const [key, value] of Object.entries(meta)) metaStore.put({ key, value });
    } catch (err) {
      transaction.abort();
      reject(err);
    }
  });
}

export async function getAllCommunes() {
  const db = await openDB();
  return reqToPromise(tx(db, 'communes').getAll());
}

export async function countCommunes() {
  const db = await openDB();
  return reqToPromise(tx(db, 'communes').count());
}

export async function isReady() {
  const ts = await getMeta('lastPullAt');
  const n = await countCommunes();
  return Boolean(ts) && n > 1000;
}
