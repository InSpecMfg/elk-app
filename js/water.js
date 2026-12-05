// Rivers, streams and lakes from the USGS National Hydrography Dataset (NHD),
// drawn as vector lines and fills so they stay sharp at every zoom, with names.
import { db } from './db.js';

const BASE = 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer';
// Named streams, plus every perennial stream. Skips artificial paths through lakes.
const QUERIES = [
  { layer: 6, kind: 'stream', where: "(gnis_name IS NOT NULL OR fcode = 46006) AND ftype <> 558", fields: 'OBJECTID,gnis_name,fcode,ftype' },
  { layer: 12, kind: 'lake', where: 'FTYPE IN (390,436,466,493) AND AREASQKM > 0.001', fields: 'OBJECTID,GNIS_NAME,FCODE,FTYPE' },
  { layer: 9, kind: 'river', where: 'FTYPE IN (460,336)', fields: 'OBJECTID,GNIS_NAME,FCODE,FTYPE' },
];
const PAGE = 2000;

const pick = (p, k) => p[k] ?? p[k.toLowerCase()] ?? p[k.toUpperCase()];

function slim(f, q) {
  const p = f.properties || {};
  const fcode = pick(p, 'fcode');
  return {
    type: 'Feature', id: `${q.layer}:${pick(p, 'OBJECTID')}`, geometry: f.geometry,
    properties: {
      kind: q.kind, name: pick(p, 'gnis_name') || '',
      // 46003 intermittent, 46007 ephemeral
      seasonal: fcode === 46003 || fcode === 46007 || fcode === 39001 || fcode === 46602 ? 1 : 0,
    },
  };
}

export async function fetchWater(bbox, { signal, max = 6000, onProgress } = {}) {
  const out = [];
  for (const q of QUERIES) {
    let offset = 0;
    while (out.length < max) {
      const params = new URLSearchParams({
        where: q.where, geometry: bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects', outFields: q.fields, returnGeometry: 'true', outSR: '4326',
        maxAllowableOffset: '0.00004', geometryPrecision: '6', f: 'geojson',
        resultOffset: String(offset), resultRecordCount: String(PAGE),
      });
      const res = await fetch(`${BASE}/${q.layer}/query?${params}`, { signal, mode: 'cors' });
      if (!res.ok) throw new Error(`Water data: HTTP ${res.status}`);
      const gj = await res.json();
      if (gj.error) throw new Error(gj.error.message || 'water query failed');
      const feats = (gj.features || []).filter(f => f.geometry).map(f => slim(f, q));
      out.push(...feats);
      onProgress && onProgress(out.length);
      const more = gj.exceededTransferLimit || (gj.properties && gj.properties.exceededTransferLimit);
      if (!more || !feats.length) break;
      offset += PAGE;
    }
  }
  return out;
}

export async function saveAreaWater(areaId, features) { await db.put('kv', features, `water:${areaId}`); }

export async function loadAllStoredWater() {
  const map = new Map();
  for (const a of await db.all('areas')) {
    try { const feats = await db.get('kv', `water:${a.id}`); if (feats) for (const f of feats) map.set(f.id, f); } catch { }
  }
  return map;
}

// Label positions: one per name for streams (middle of the longest piece in view), lakes at an inside point.
function lineLength(c) { let d = 0; for (let i = 1; i < c.length; i++) d += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); return d; }
function lines(g) { return g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []; }

export function waterLabels(features, inView, polyLabel) {
  const best = new Map();
  for (const f of features) {
    const name = f.properties.name;
    if (!name) continue;
    if (f.properties.kind === 'stream') {
      for (const c of lines(f.geometry)) {
        const vis = c.filter(inView);
        if (vis.length < 2) continue;
        const len = lineLength(vis);
        const cur = best.get(name);
        if (!cur || (cur.kind === 'stream' && len > cur.len)) {
          const mid = vis[Math.floor(vis.length / 2)];
          best.set(name, { kind: 'stream', len, lon: mid[0], lat: mid[1], name });
        }
      }
    } else {
      const pt = polyLabel(f);
      if (pt && inView([pt.lon, pt.lat])) {
        const cur = best.get(name);
        if (!cur || cur.kind === 'stream' || pt.size > cur.len) best.set(name, { kind: 'lake', len: pt.size, lon: pt.lon, lat: pt.lat, name });
      }
    }
  }
  return [...best.values()].sort((a, b) => (b.kind === 'lake') - (a.kind === 'lake') || b.len - a.len);
}
