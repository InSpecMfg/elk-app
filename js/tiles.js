// Map layer sources, offline tile cache and area downloads.
import { db, uid } from './db.js';

const USGS = 'basemap.nationalmap.gov/arcgis/rest/services';
const CARTO = 'carto.nationalmap.gov/arcgis/rest/services';
// kind 'xyz': cached tiles. kind 'export': ArcGIS dynamic export, one 256 px image per tile.
// dlMin/dlMax: zooms saved by an offline download.
export const LAYERS = {
  topo:     { name: 'Topo', kind: 'xyz', url: `${USGS}/USGSTopo/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, dlMax: 16, avgKB: 18, attribution: 'USGS The National Map' },
  sat:      { name: 'Satellite (overview)', kind: 'xyz', url: `${USGS}/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, dlMax: 13, avgKB: 24, attribution: 'USGS The National Map' },
  naip:     { name: 'Satellite (NAIP HD)', kind: 'export', url: 'imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage',
              params: 'format=jpg&compressionQuality=82&bandIds=0,1,2&interpolation=RSP_BilinearInterpolation&f=image', maxzoom: 18, dlMin: 14, dlMax: 18, avgKB: 30,
              attribution: 'USGS/USDA NAIP orthoimagery' },
  contours: { name: 'Contours', kind: 'export', url: `${CARTO}/contours/MapServer/export`, params: 'format=png32&transparent=true&dpi=96&f=image', maxzoom: 17, dlMin: 11, dlMax: 16, avgKB: 8, attribution: 'USGS contours' },
  roads:    { name: 'Roads', kind: 'export', url: `${CARTO}/transportation/MapServer/export`, params: 'format=png32&transparent=true&dpi=96&layers=show:8,9,29,30,31,32,33,35&f=image', maxzoom: 17, dlMax: 16, avgKB: 5, attribution: 'USGS transportation' },
  mvum:     { name: 'Forest Service roads', kind: 'export', url: 'apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer/export', params: 'format=png32&transparent=true&dpi=96&layers=show:1,2&f=image', maxzoom: 17, dlMin: 10, dlMax: 16, avgKB: 4, attribution: 'USFS Motor Vehicle Use Map' },
  blm:      { name: 'Public land', kind: 'xyz', url: 'gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/{z}/{y}/{x}', maxzoom: 14, dlMax: 14, avgKB: 6, attribution: 'BLM Surface Management Agency' },
  // Legacy (V1 downloads); kept so old areas can still be deleted cleanly.
  hybrid:   { name: 'Hybrid (old)', kind: 'xyz', url: `${USGS}/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, dlMax: 16, avgKB: 32, legacy: true },
};
// What each download checkbox saves.
export const DL_GROUPS = { topo: ['topo'], sat: ['sat', 'naip'], contours: ['contours'], roads: ['roads', 'mvum'], blm: ['blm'] };

const OFFLINE_CACHE = 'tiles-offline-v1';
const BROWSE_CACHE = 'tiles-browse-v1';
const BROWSE_MAX = 4000;
const PROTO = 'elk';

export const tileTemplate = layer => `${PROTO}://${layer}/{z}/{x}/{y}`;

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
    const [layer, z, x, y] = params.url.slice(PROTO.length + 3).split('/');
    const url = tileUrl(layer, { z: +z, x: +x, y: +y });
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

export function tilesForBBox(bbox, layer, maxZ, legacy = false) {
  const [w, s, e, n] = bbox;
  const L = LAYERS[layer];
  const zMax = Math.min(maxZ, legacy ? L.maxzoom : (L.dlMax ?? L.maxzoom));
  const out = [];
  for (let z = Math.max(MIN_DL_ZOOM, legacy ? 0 : (L.dlMin ?? 0)); z <= zMax; z++) {
    const x0 = lon2x(w, z), x1 = lon2x(e, z), y0 = lat2y(n, z), y1 = lat2y(s, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}

const HALF = 20037508.342789244;
export function tileUrl(layer, t) {
  const L = LAYERS[layer];
  if (L.kind === 'export') {
    const size = 2 * HALF / 2 ** t.z;
    const xmin = -HALF + t.x * size, ymax = HALF - t.y * size;
    const bbox = [xmin, ymax - size, xmin + size, ymax].map(v => v.toFixed(2)).join(',');
    return `https://${L.url}?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=256,256&${L.params}`;
  }
  return 'https://' + L.url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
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
  const area = { v: 2, id: uid(), name: name || 'Area', bbox, layers, maxZ, tiles: total, failed, bytes, created: Date.now() };
  await db.put('areas', area);
  return area;
}

export async function deleteArea(area) {
  const others = (await db.all('areas')).filter(a => a.id !== area.id);
  const keep = new Set();
  for (const o of others) for (const l of o.layers) if (LAYERS[l]) for (const t of tilesForBBox(o.bbox, l, o.maxZ, o.v !== 2)) keep.add(tileUrl(l, t));
  const cache = await caches.open(OFFLINE_CACHE);
  for (const l of area.layers) {
    if (!LAYERS[l]) continue;
    for (const t of tilesForBBox(area.bbox, l, area.maxZ, area.v !== 2)) {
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
