// Colorado public parcel composite (Colorado OIT). Free; only counties that
// share their parcels publicly appear. Owner names come from county assessors.
import { db } from './db.js';

const BASE = 'https://gis.colorado.gov/Public/rest/services/Address_and_Parcel/Colorado_Public_Parcels/MapServer/0/query';
const FIELDS = 'OBJECTID,owner,owner2,ownerAdd,ownAddCty,ownAddStt,ownAddZip,landAcres,parcel_id,countyName,legalDesc,landUseDsc,situsAdd';
const PAGE = 1000;

// Colorado bounding box, roughly. Parcels only make sense here.
export const CO_BBOX = [-109.06, 36.99, -102.04, 41.01];
export function intersectsCO([w, s, e, n]) {
  const [cw, cs, ce, cn] = CO_BBOX;
  return !(e < cw || w > ce || n < cs || s > cn);
}

function slim(f) {
  const p = f.properties || {};
  return {
    type: 'Feature',
    id: p.OBJECTID,
    geometry: f.geometry,
    properties: {
      oid: p.OBJECTID,
      owner: p.owner || '', owner2: p.owner2 || '',
      addr: [p.ownerAdd, p.ownAddCty, p.ownAddStt, p.ownAddZip].filter(Boolean).join(', '),
      acres: p.landAcres || null, pid: p.parcel_id || '', county: p.countyName || '',
      legal: p.legalDesc || '', use: p.landUseDsc || '', situs: p.situsAdd || '',
    },
  };
}

export async function fetchParcels(bbox, { max = 20000, signal, onProgress } = {}) {
  const out = [];
  let offset = 0;
  while (out.length < max) {
    const q = new URLSearchParams({
      where: '1=1', geometry: bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects', outFields: FIELDS, returnGeometry: 'true', outSR: '4326',
      maxAllowableOffset: '0.00003', geometryPrecision: '6', f: 'geojson',
      resultOffset: String(offset), resultRecordCount: String(PAGE), orderByFields: 'OBJECTID',
    });
    const res = await fetch(`${BASE}?${q}`, { signal, mode: 'cors' });
    if (!res.ok) throw new Error(`Parcel server returned ${res.status}`);
    const gj = await res.json();
    if (gj.error) throw new Error(gj.error.message || 'Parcel query failed');
    const feats = (gj.features || []).filter(f => f.geometry).map(slim);
    out.push(...feats);
    onProgress && onProgress(out.length);
    const more = gj.exceededTransferLimit || (gj.properties && gj.properties.exceededTransferLimit) || feats.length === PAGE;
    if (!more || feats.length === 0) break;
    offset += PAGE;
  }
  return out;
}

export async function saveAreaParcels(areaId, features) {
  await db.put('parcels', { areaId, features });
}

export async function loadAllStoredParcels() {
  const rows = await db.all('parcels');
  const map = new Map();
  for (const r of rows) for (const f of r.features) map.set(f.id, f);
  return map;
}
