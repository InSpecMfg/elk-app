// Small IndexedDB wrapper. Stores: waypoints, areas, parcels (per area), kv.
const DB_NAME = 'elkmap';
const DB_VERSION = 2;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('waypoints')) db.createObjectStore('waypoints', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('areas')) db.createObjectStore('areas', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('parcels')) db.createObjectStore('parcels', { keyPath: 'areaId' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

function reqP(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

export const db = {
  all(store) { return tx(store, 'readonly', s => reqP(s.getAll())); },
  get(store, key) { return tx(store, 'readonly', s => reqP(s.get(key))); },
  put(store, value, key) { return tx(store, 'readwrite', s => { key === undefined ? s.put(value) : s.put(value, key); }); },
  putMany(store, values) { return tx(store, 'readwrite', s => { for (const v of values) s.put(v); }); },
  del(store, key) { return tx(store, 'readwrite', s => { s.delete(key); }); },
  clear(store) { return tx(store, 'readwrite', s => { s.clear(); }); },
};

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
