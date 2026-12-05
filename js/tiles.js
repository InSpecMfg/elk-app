// Map layer sources, offline tile cache and area downloads.
import { db, uid } from './db.js';

const USGS = 'basemap.nationalmap.gov/arcgis/rest/services';
const CARTO = 'carto.nationalmap.gov/arcgis/rest/services';

// kind 'xyz': cached 256 px tiles from the server.
// kind 'export': ArcGIS dynamic export. These use 512 CSS-px tiles rendered at
// 1024 px (2x) so lines, text and imagery are sharp on phone screens.
// maxzoom/dlMin/dlMax are DISPLAY zoom levels. legacyParams = how V2 built URLs
// (256 px, 1x), kept so old downloads still delete cleanly.
export const LAYERS = {
  topo:     { name: 'Topo', kind: 'xyz', url: `${USGS}/USGSTopo/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, dlMax: 16, avgKB: 18, attribution: 'USGS The National Map' },
  sat:      { name: 'Satellite (overview)', kind: 'xyz', url: `${USGS}/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, dlMax: 13, avgKB: 24, attribution: 'USGS The National Map' },
  naip:     { name: 'Satellite HD (NAIP)', kind: 'export', url: 'imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage',
              params: 'format=jpg&compressionQuality=85&bandIds=0,1,2&interpolation=RSP_BilinearInterpolation&f=image',
              legacyParams: 'format=jpg&compressionQuality=82&bandIds=0,1,2&interpolation=RSP_BilinearInterpolation&f=image',
              maxzoom: 18, dlMin: 14, dlMax: 18, avgKB: 230, attribution: 'USGS/USDA NAIP orthoimagery' },
  contours: { name: 'Contours', kind: 'export', url: `${CARTO}/contours/MapServer/export`,
              params: 'format=png32&transparent=true&dpi=192&f=image', legacyParams: 'format=png32&transparent=true&dpi=96&f=image',
              maxzoom: 17, dlMin: 11, dlMax: 17, avgKB: 70, attribution: 'USGS contours' },
  roads:    { name: 'Roads', kind: 'export', url: `${CARTO}/transportation/MapServer/export`,
              params: 'format=png32&transparent=true&dpi=192&layers=show:8,9,29,30,31,32,33,35&f=image',
              legacyParams: 'format=png32&transparent=true&dpi=96&layers=show:8,9,29,30,31,32,33,35&f=image',
              maxzoom: 17, dlMax: 17, avgKB: 30, attribution: 'USGS transportation' },
  mvum:     { name: 'Forest Service roads', kind: 'export', url: 'apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MVUM_01/MapServer/export',
              params: 'format=png32&transparent=true&dpi=192&layers=show:1,2&f=image', legacyParams: 'format=png32&transparent=true&dpi=96&layers=show:1,2&f=image',
              maxzoom: 17, dlMin: 10, dlMax: 17, avgKB: 15, attribution: 'USFS Motor Vehicle Use Map' },
  // Fast cached services (V4). NAIP via Esri's public tile cache of the USDA imagery;
  // 128 px tile size means each screen pixel gets a full-resolution image pixel.
  naip2:    { name: 'Satellite HD (NAIP)', kind: 'xyz', url: 'naip.maptiles.arcgis.com/arcgis/rest/services/NAIP/MapServer/tile/{z}/{y}/{x}',
              tileSize: 128, maxTileZ: 18, maxzoom: 18, dlMin: 14, dlMax: 18, avgKB: 19, attribution: 'USDA NAIP imagery via Esri' },
  // Contour lines as vector data: razor sharp at every zoom, with elevation labels.
  contour2: { name: 'Contours', kind: 'vector', url: 'basemaps.arcgis.com/arcgis/rest/services/World_Contours_v2/VectorTileServer/tile/{z}/{y}/{x}.pbf',
              tileSize: 512, maxTileZ: 16, maxzoom: 17, dlMin: 11, dlMax: 17, avgKB: 25, attribution: 'Esri, USGS contours' },
  blm:      { name: 'Public land', kind: 'xyz', url: 'gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/{z}/{y}/{x}', maxzoom: 14, dlMax: 14, avgKB: 6, attribution: 'BLM Surface Management Agency' },
  // Legacy (V1 downloads); kept so old areas can still be deleted cleanly.
  hybrid:   { name: 'Hybrid (old)', kind: 'xyz', url: `${USGS}/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}`, maxzoom: 16, dlMax: 16, avgKB: 32, legacy: true },
};
const tileSizeOf = L => L.tileSize || (L.kind === 'export' ? 512 : 256);
// Tile level = display zoom + shift (512 px tiles: -1, 128 px tiles: +1).
const shiftOf = L => Math.round(Math.log2(256 / tileSizeOf(L)));
export const sourceMaxzoom = id => LAYERS[id].maxTileZ ?? (LAYERS[id].maxzoom + shiftOf(LAYERS[id]));
export const sourceTileSize = id => tileSizeOf(LAYERS[id]);
export const GLYPHS = `elk://glyphs/{fontstack}/{range}`;
const GLYPH_BASE = 'https://basemaps.arcgis.com/arcgis/rest/services/World_Contours_v2/VectorTileServer/resources/fonts';

// What each download checkbox saves.
export const DL_GROUPS = { topo: ['topo'], sat: ['sat', 'naip2'], contours: ['contour2'], roads: ['roads', 'mvum'], blm: ['blm'] };

const OFFLINE_CACHE = 'tiles-offline-v1';
const BROWSE_CACHE = 'tiles-browse-v1';
const BROWSE_MAX = 3000;
const PROTO = 'elk';

export const tileTemplate = layer => `${PROTO}://${layer}/{z}/{x}/{y}`;

// 1x1 transparent PNG, returned when a tile is unavailable.
const EMPTY_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmNgYGBgAAAABQABGWkDzwAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)).buffer;

// Per-layer counters for the diagnostics screen.
export const tileStats = {};
const stat = id => (tileStats[id] ||= { ok: 0, cached: 0, fail: 0, lastErr: '', lastErrTime: 0 });

let browseWrites = 0;
async function trimBrowseCache() {
  try {
    const c = await caches.open(BROWSE_CACHE);
    const keys = await c.keys();
    if (keys.length <= BROWSE_MAX) return;
    await Promise.all(keys.slice(0, keys.length - BROWSE_MAX).map(k => c.delete(k)));
  } catch { /* ignore */ }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal && signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

// Fetch one tile image with retries. Only real images count as success.
// A per-try timeout keeps one slow server from tying up every download slot
// (that is what stopped Topo from loading while slow layers were waiting).
async function fetchTile(url, signal, tries = 2, timeoutMs = 10000) {
  let lastErr = '';
  for (let attempt = 0; attempt < tries; attempt++) {
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    signal && signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ac.signal, mode: 'cors' });
      const type = res.headers.get('content-type') || '';
      const good = type.startsWith('image/') || type.includes('octet-stream') || type.includes('protobuf') || url.endsWith('.pbf');
      if (res.ok && good) { const buf = await res.arrayBuffer(); return { res: new Response(buf, { headers: { 'content-type': type } }), buf }; }
      if (res.status === 404) return { missing: true };
      lastErr = `HTTP ${res.status} ${type.split(';')[0]}`;
      if (res.ok && type.includes('json')) {
        try { const j = await res.json(); if (j.error) lastErr = `Server: ${j.error.message || j.error.code}`; } catch { }
      }
    } catch (e) {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = e && e.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : ((e && e.message) || 'network error');
    } finally {
      clearTimeout(timer);
      signal && signal.removeEventListener('abort', onAbort);
    }
    if (!navigator.onLine) break;
    if (attempt < tries - 1) await sleep(600 * (attempt + 1) + Math.random() * 300, signal);
  }
  return { error: lastErr || 'failed' };
}

export function registerProtocol(maplibregl, { onNetworkState, onLayerFailed } = {}) {
  maplibregl.addProtocol(PROTO, async (params, abortController) => {
    const path = params.url.slice(PROTO.length + 3);
    if (path.startsWith('glyphs/')) return loadGlyphs(path, abortController.signal);
    const [layer, z, x, y] = path.split('/');
    const url = tileUrl(layer, { z: +z, x: +x, y: +y });
    const s = stat(layer);
    try {
      const hit = (await caches.match(url, { cacheName: OFFLINE_CACHE })) || (await caches.match(url, { cacheName: BROWSE_CACHE }));
      if (hit) { s.cached++; return { data: await hit.arrayBuffer() }; }
    } catch { /* Cache API unavailable */ }
    const r = await fetchTile(url, abortController.signal);
    if (r.res) {
      s.ok++;
      onNetworkState && onNetworkState(true);
      const copy = r.res.clone();
      caches.open(BROWSE_CACHE).then(c => c.put(url, copy)).then(() => {
        if (++browseWrites % 200 === 0) trimBrowseCache();
      }).catch(() => {});
      return { data: r.buf.slice(0) };
    }
    if (!r.missing) {
      s.fail++; s.lastErr = r.error; s.lastErrTime = Date.now();
      if (!navigator.onLine) onNetworkState && onNetworkState(false);
      else onLayerFailed && onLayerFailed(layer);
    }
    return { data: LAYERS[layer] && LAYERS[layer].kind === 'vector' ? new ArrayBuffer(0) : EMPTY_PNG.slice(0) };
  });
}

// Label fonts for contour numbers: fetched once, kept with the offline maps.
async function loadGlyphs(path, signal) {
  const [, stack, range] = path.split('/');
  const url = `${GLYPH_BASE}/${encodeURIComponent(decodeURIComponent(stack.split(',')[0]))}/${range}.pbf`;
  try { const hit = await caches.match(url, { cacheName: OFFLINE_CACHE }); if (hit) return { data: await hit.arrayBuffer() }; } catch { }
  const r = await fetchTile(url, signal, 2);
  if (!r.res) throw new Error('glyphs unavailable');
  caches.open(OFFLINE_CACHE).then(c => c.put(url, r.res)).catch(() => {});
  return { data: r.buf.slice(0) };
}

// ---------- tile math ----------
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z);
};

export const MIN_DL_ZOOM = 9;

// ver: 1 = first release, 2 = 256 px exports, 3 = current.
export function tilesForBBox(bbox, layer, maxZ, ver = 3) {
  const [w, s, e, n] = bbox;
  const L = LAYERS[layer];
  const zMaxDisp = Math.min(maxZ, ver === 1 ? L.maxzoom : (L.dlMax ?? L.maxzoom));
  const zMinDisp = Math.max(MIN_DL_ZOOM, ver === 1 ? 0 : (L.dlMin ?? 0));
  const shift = ver >= 3 ? shiftOf(L) : 0;
  const out = [];
  for (let zd = zMinDisp; zd <= zMaxDisp; zd++) {
    const z = zd + shift;
    if (L.maxTileZ != null && z > L.maxTileZ) continue;
    const x0 = lon2x(w, z), x1 = lon2x(e, z), y0 = lat2y(n, z), y1 = lat2y(s, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}

const HALF = 20037508.342789244;
export function tileUrl(layer, t, ver = 3) {
  const L = LAYERS[layer];
  if (L.kind === 'export') {
    const size = 2 * HALF / 2 ** t.z;
    const xmin = -HALF + t.x * size, ymax = HALF - t.y * size;
    const bbox = [xmin, ymax - size, xmin + size, ymax].map(v => v.toFixed(2)).join(',');
    const px = ver >= 3 ? 1024 : 256;
    return `https://${L.url}?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${px},${px}&${ver >= 3 ? L.params : L.legacyParams}`;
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
      let ok = !!(await cache.match(url));
      if (!ok) {
        try {
          const r = await fetchTile(url, signal, 4, 25000);
          if (r.res) {
            bytes += r.buf.byteLength;
            await cache.put(url, r.res);
            ok = true;
          } else if (r.missing) ok = true;
        } catch (e) { if (signal && signal.aborted) return; }
      }
      if (!ok) failed++;
      done++;
      if (done % 5 === 0 || done === total) onProgress && onProgress({ done, total, failed, bytes });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const area = { v: 4, id: uid(), name: name || 'Area', bbox, layers, maxZ, tiles: total, failed, bytes, created: Date.now() };
  await db.put('areas', area);
  return area;
}

const areaVer = a => a.v || 1;
function areaUrls(a) {
  const out = [];
  for (const l of a.layers) {
    if (!LAYERS[l]) continue;
    for (const t of tilesForBBox(a.bbox, l, a.maxZ, areaVer(a))) out.push(tileUrl(l, t, areaVer(a)));
  }
  return out;
}

export async function deleteArea(area) {
  const others = (await db.all('areas')).filter(a => a.id !== area.id);
  const keep = new Set();
  for (const o of others) for (const u of areaUrls(o)) keep.add(u);
  const cache = await caches.open(OFFLINE_CACHE);
  for (const u of areaUrls(area)) if (!keep.has(u)) await cache.delete(u);
  await db.del('areas', area.id);
  await db.del('parcels', area.id);
  try { await db.del('kv', `water:${area.id}`); } catch { }
}

export async function clearBrowseCache() {
  try { await caches.delete(BROWSE_CACHE); } catch { }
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
