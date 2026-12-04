// Map layer sources, offline tile cache and area downloads.
import { db, uid } from './db.js';

const USGS = 'basemap.nationalmap.gov/arcgis/rest/services';
export const LAYERS = {
  topo:   { id: 'topo',   name: 'Topo',        url: `${USGS}/USGSTopo/MapServer/tile/{z}/{y}/{x}`,        maxzoom: 16, avgKB: 18, attribution: 'USGS The National Map' },
  sat:    { id: 'sat',    name: 'Satellite',   url: `${USGS}/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, avgKB: 28, attribution: 'USGS The National Map: NAIP / orthoimagery' },
  hybrid: { id: 'hybrid', name: 'Hybrid',      url: `${USGS}/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, avgKB: 32, attribution: 'USGS The National Map' },
  blm:    { id: 'blm',    name: 'Public land', url: 'gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/{z}/{y}/{x}', maxzoom: 14, avgKB: 6, attribution: 'BLM Surface Management Agency' },
};

const OFFLINE_CACHE = 'tiles-offline-v1';
const BROWSE_CACHE = 'tiles-browse-v1';
const BROWSE_MAX = 4000;
const PROTO = 'elk';

export const tileTemplate = layer => `${PROTO}://${LAYERS[layer].url}`;

// 1x1 transparent PNG, returned when a tile is unavailable offline.
const EMPTY_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmNgYGBgAAAABQABGWkDzwAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)).buffer;

let browseWrites = 0;
async function trimBrowseCache() {
  try {
    const c = await caches.open(BROWSE_CACHE);
    const keys = await c.keys();
    if (keys.length <= BROWSE_MAX) return;
    const drop = keys.slice(0, keys.length - BROWSE_MAX);
    await Promise.all(drop.map(k => c.delete(k)));
  } catch { /* ignore */ }
}

export function registerProtocol(maplibregl, onNetworkState) {
  maplibregl.addProtocol(PROTO, async (params, abortController) => {
    const url = 'https://' + params.url.slice(PROTO.length + 3);
    try {
      const hit = (await caches.match(url, { cacheName: OFFLINE_CACHE })) || (await caches.match(url, { cacheName: BROWSE_CACHE }));
      if (hit) return { data: await hit.arrayBuffer() };
    } catch { /* Cache API unavailable */ }
    try {
      const res = await fetch(url, { signal: abortController.signal, mode: 'cors' });
      if (!res.ok) return { data: EMPTY_PNG };
      onNetworkState && onNetworkState(true);
      const copy = res.clone();
      caches.open(BROWSE_CACHE).then(c => c.put(url, copy)).then(() => {
        if (++browseWrites % 200 === 0) trimBrowseCache();
      }).catch(() => {});
      return { data: await res.arrayBuffer() };
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      onNetworkState && onNetworkState(false);
      return { data: EMPTY_PNG };
    }
  });
}

// ---------- tile math ----------
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z);
};

export const MIN_DL_ZOOM = 9;

export function tilesForBBox(bbox, layer, maxZ) {
  const [w, s, e, n] = bbox;
  const zMax = Math.min(maxZ, LAYERS[layer].maxzoom);
  const out = [];
  for (let z = MIN_DL_ZOOM; z <= zMax; z++) {
    const x0 = lon2x(w, z), x1 = lon2x(e, z), y0 = lat2y(n, z), y1 = lat2y(s, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}

export function tileUrl(layer, t) {
  return 'https://' + LAYERS[layer].url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
}

export function estimate(bbox, layers, maxZ) {
  let tiles = 0, kb = 0;
  for (const l of layers) {
    const n = tilesForBBox(bbox, l, maxZ).length;
    tiles += n; kb += n * LAYERS[l].avgKB;
  }
  return { tiles, mb: kb / 1024 };
}

// ---------- downloads ----------
export async function downloadArea({ name, bbox, layers, maxZ }, onProgress, signal) {
  const jobs = [];
  for (const l of layers) for (const t of tilesForBBox(bbox, l, maxZ)) jobs.push(tileUrl(l, t));
  const cache = await caches.open(OFFLINE_CACHE);
  let done = 0, failed = 0, bytes = 0, i = 0;
  const total = jobs.length;
  const worker = async () => {
    while (i < jobs.length) {
      if (signal && signal.aborted) return;
      const url = jobs[i++];
      let ok = false;
      if (await cache.match(url)) { ok = true; }
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          const res = await fetch(url, { mode: 'cors', signal });
          if (res.ok) {
            const buf = await res.clone().arrayBuffer();
            bytes += buf.byteLength;
            await cache.put(url, res);
            ok = true;
          } else if (res.status === 404) { ok = true; } // no tile here (outside coverage)
        } catch (e) {
          if (signal && signal.aborted) return;
          await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
        }
      }
      if (!ok) failed++;
      done++;
      if (done % 10 === 0 || done === total) onProgress && onProgress({ done, total, failed, bytes });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const area = { id: uid(), name: name || 'Area', bbox, layers, maxZ, tiles: total, failed, bytes, created: Date.now() };
  await db.put('areas', area);
  return area;
}

export async function deleteArea(area) {
  const others = (await db.all('areas')).filter(a => a.id !== area.id);
  const keep = new Set();
  for (const o of others) for (const l of o.layers) for (const t of tilesForBBox(o.bbox, l, o.maxZ)) keep.add(tileUrl(l, t));
  const cache = await caches.open(OFFLINE_CACHE);
  for (const l of area.layers) {
    if (!LAYERS[l]) continue;
    for (const t of tilesForBBox(area.bbox, l, area.maxZ)) {
      const u = tileUrl(l, t);
      if (!keep.has(u)) await cache.delete(u);
    }
  }
  await db.del('areas', area.id);
  await db.del('parcels', area.id);
}

export async function storageInfo() {
  if (!navigator.storage || !navigator.storage.estimate) return null;
  const est = await navigator.storage.estimate();
  let persisted = false;
  try { persisted = await navigator.storage.persisted(); } catch { }
  return { usedMB: (est.usage || 0) / 1048576, quotaMB: (est.quota || 0) / 1048576, persisted };
}

export async function requestPersist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { }
  return false;
}
