// Hunt unit boundaries. Fetched once from the state agency, then kept on the
// phone (IndexedDB) so they work offline everywhere. Add more states to SOURCES.
import { db } from './db.js';

const SOURCES = [
  {
    state: 'CO',
    label: 'GMU',
    url: 'https://services5.arcgis.com/ttNGmDvKQA7oeDQ3/ArcGIS/rest/services/CPWAdminData/FeatureServer/6/query',
    params: { where: '1=1', outFields: 'GMUID,ELKDAU,DEERDAU,COUNTY', returnGeometry: 'true', outSR: '4326',
      maxAllowableOffset: '0.0003', geometryPrecision: '5', f: 'geojson', resultRecordCount: '2000' },
    map: p => ({ unit: String(p.GMUID), elkDau: p.ELKDAU || '', deerDau: p.DEERDAU || '', county: p.COUNTY || '' }),
  },
];
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

async function fetchSource(src) {
  const res = await fetch(`${src.url}?${new URLSearchParams(src.params)}`, { mode: 'cors' });
  if (!res.ok) throw new Error(`${src.state} units: HTTP ${res.status}`);
  const gj = await res.json();
  if (gj.error) throw new Error(gj.error.message || 'query failed');
  return (gj.features || []).filter(f => f.geometry).map(f => ({
    type: 'Feature', geometry: f.geometry,
    properties: { state: src.state, label: src.label, ...src.map(f.properties || {}) },
  }));
}

// Returns a FeatureCollection. Uses the stored copy; refreshes when old and online.
export async function loadUnits({ force = false } = {}) {
  let stored = null;
  try { stored = await db.get('kv', 'huntUnits'); } catch { }
  const fresh = stored && Date.now() - stored.time < MAX_AGE_MS;
  if (stored && fresh && !force) return { fc: stored.fc, time: stored.time, fromCache: true };
  if (!navigator.onLine && stored) return { fc: stored.fc, time: stored.time, fromCache: true };
  try {
    const features = [];
    for (const src of SOURCES) features.push(...await fetchSource(src));
    if (!features.length) throw new Error('no units returned');
    const fc = { type: 'FeatureCollection', features };
    await db.put('kv', { time: Date.now(), fc }, 'huntUnits');
    return { fc, time: Date.now(), fromCache: false };
  } catch (e) {
    if (stored) return { fc: stored.fc, time: stored.time, fromCache: true, error: e };
    throw e;
  }
}

// ---------- geometry helpers ----------
function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polysOf(g) {
  return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
}
export function unitAt(fc, lon, lat) {
  if (!fc) return null;
  for (const f of fc.features) {
    for (const poly of polysOf(f.geometry)) {
      if (ringContains(poly[0], lon, lat) && !poly.slice(1).some(h => ringContains(h, lon, lat))) return f.properties;
    }
  }
  return null;
}

// A point inside the largest ring: widest inside span along the ring's middle latitude.
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); }
export function labelPoint(f) {
  let best = null, bestA = 0;
  for (const poly of polysOf(f.geometry)) { const a = ringArea(poly[0]); if (a > bestA) { bestA = a; best = poly[0]; } }
  if (!best) return null;
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of best) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  let pt = null, widest = 0;
  for (const frac of [0.5, 0.4, 0.6, 0.3, 0.7]) {
    const y = minY + (maxY - minY) * frac;
    const xs = [];
    for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
      const [xi, yi] = best[i], [xj, yj] = best[j];
      if ((yi > y) !== (yj > y)) xs.push((xj - xi) * (y - yi) / (yj - yi) + xi);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const w = xs[k + 1] - xs[k];
      if (w > widest) { widest = w; pt = [(xs[k] + xs[k + 1]) / 2, y]; }
    }
  }
  return pt ? { lon: pt[0], lat: pt[1], size: bestA } : null;
}
export function labelPoints(fc) {
  const out = [];
  for (const f of fc.features) { const p = labelPoint(f); if (p) out.push({ ...p, props: f.properties }); }
  return out;
}
