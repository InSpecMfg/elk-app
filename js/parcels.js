// Private land parcels and owners from free statewide government layers.
// Only states that publish owner names statewide are here. Owner names and
// mailing addresses come from county assessor tax rolls (public record).
import { db } from './db.js';

const s = v => (v == null ? '' : String(v).trim());
const join = (...p) => p.map(s).filter(Boolean).join(', ');

export const STATES = [
  {
    id: 'CO', name: 'Colorado', bbox: [-109.06, 36.99, -102.04, 41.01],
    url: 'https://gis.colorado.gov/Public/rest/services/Address_and_Parcel/Colorado_Public_Parcels/MapServer/0/query',
    note: 'Only counties that share parcels publicly',
    map: p => ({ owner: s(p.owner), owner2: s(p.owner2), addr: join(p.ownerAdd, p.ownAddCty, p.ownAddStt, p.ownAddZip),
      acres: p.landAcres, pid: s(p.parcel_id), county: s(p.countyName), use: s(p.landUseDsc) }),
    sos: 'https://www.coloradosos.gov/biz/BusinessEntityCriteriaExt.do',
  },
  {
    id: 'MT', name: 'Montana', bbox: [-116.06, 44.35, -104.03, 49.01],
    url: 'https://gisservice.mt.gov/ArcGIS/rest/services/msdi_cadastral_map_v1/MapServer/1/query',
    map: p => ({ owner: s(p.OwnerName), owner2: '', addr: join(p.OwnerAddress1, p.OwnerCity, p.OwnerState, p.OwnerZipCode),
      acres: p.TotalAcres || p.GISAcres, pid: s(p.PARCELID), county: s(p.CountyName), use: '' }),
    sos: 'https://biz.sosmt.gov/search/business',
  },
  {
    id: 'WI', name: 'Wisconsin', bbox: [-92.89, 42.49, -86.25, 47.31],
    url: 'https://services3.arcgis.com/n6uYoouQZW75n5WI/ArcGIS/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0/query',
    note: 'A few counties withhold owner names',
    map: p => ({ owner: s(p.OWNERNME1), owner2: s(p.OWNERNME2), addr: s(p.PSTLADRESS),
      acres: p.GISACRES || p.ASSDACRES || p.DEEDACRES, pid: s(p.PARCELID || p.STATEID), county: s(p.CONAME), use: s(p.PROPCLASS) }),
    sos: 'https://apps.dfi.wi.gov/apps/corpsearch/search.aspx',
  },
  {
    id: 'NC', name: 'North Carolina', bbox: [-84.33, 33.84, -75.46, 36.59],
    url: 'https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/MapServer/1/query',
    map: p => ({ owner: s(p.ownname), owner2: '', addr: join(p.mailadd, p.mcity, p.mstate, p.mzip),
      acres: p.gisacres, pid: s(p.parno), county: s(p.cntyname), use: s(p.parusedesc) }),
    sos: 'https://www.sosnc.gov/online_services/search/by_title/_Business_Registration',
  },
  {
    id: 'AR', name: 'Arkansas', bbox: [-94.62, 33.0, -89.64, 36.5],
    url: 'https://gis.arkansas.gov/arcgis/rest/services/FEATURESERVICES/Planning_Cadastre/FeatureServer/6/query',
    note: 'Coverage varies by county; no owner mailing address',
    map: p => ({ owner: s(p.ownername), owner2: '', addr: '', acres: p.gisacres || p.acres,
      pid: s(p.parcelid), county: s(p.county), use: s(p.parceltype) }),
    sos: 'https://www.sos.arkansas.gov/corps/search_all.php',
  },
];
export const stateById = id => STATES.find(x => x.id === id);
const hit = ([w, so, e, n], [cw, cs, ce, cn]) => !(e < cw || w > ce || n < cs || so > cn);
export const statesFor = bbox => STATES.filter(st => hit(bbox, st.bbox));
export const coveredNames = () => STATES.map(x => x.id).join(', ');

const PAGE = 1000;
async function fetchState(st, bbox, { max, signal, onProgress, have = 0 }) {
  const out = [];
  let offset = 0;
  while (have + out.length < max) {
    const q = new URLSearchParams({
      where: '1=1', geometry: bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects', outFields: '*', returnGeometry: 'true', outSR: '4326',
      maxAllowableOffset: '0.00003', geometryPrecision: '6', f: 'geojson',
      resultOffset: String(offset), resultRecordCount: String(PAGE),
    });
    const res = await fetch(`${st.url}?${q}`, { signal, mode: 'cors' });
    if (!res.ok) throw new Error(`${st.name} parcels: HTTP ${res.status}`);
    const gj = await res.json();
    if (gj.error) throw new Error(`${st.name}: ${gj.error.message || 'query failed'}`);
    const feats = (gj.features || []).filter(f => f.geometry);
    for (const f of feats) {
      const p = f.properties || {};
      const oid = f.id ?? p.OBJECTID ?? p.objectid ?? p.FID;
      out.push({ type: 'Feature', id: `${st.id}:${oid}`, geometry: f.geometry, properties: { st: st.id, ...st.map(p) } });
    }
    onProgress && onProgress(have + out.length);
    const more = gj.exceededTransferLimit || (gj.properties && gj.properties.exceededTransferLimit);
    if (!more || !feats.length) break;
    offset += feats.length;
  }
  return out;
}

export async function fetchParcels(bbox, { max = 20000, signal, onProgress } = {}) {
  const out = [];
  for (const st of statesFor(bbox)) {
    try { out.push(...await fetchState(st, bbox, { max, signal, onProgress, have: out.length })); }
    catch (e) { if (e.name === 'AbortError') throw e; if (!out.length && statesFor(bbox).length === 1) throw e; }
  }
  return out;
}

export async function saveAreaParcels(areaId, features) { await db.put('parcels', { areaId, features }); }
export async function loadAllStoredParcels() {
  const rows = await db.all('parcels');
  const map = new Map();
  for (const r of rows) for (const f of r.features) {
    if (!f.properties.st) f.properties.st = 'CO'; // saved before multi-state support
    map.set(String(f.id).includes(':') ? f.id : `CO:${f.id}`, f);
  }
  return map;
}

// Business owners (LLCs, ranch companies) can be looked up in the state's public
// business registry. Individuals are not.
export const isBusiness = name => /\b(LLC|L\.L\.C|INC|CORP|CORPORATION|COMPANY|CO\.?$|LTD|LLP|LP|PARTNERSHIP|RANCH(ES)? (CO|INC|LLC)|HOLDINGS|PROPERTIES|ENTERPRISES|ASSOCIATION|FARMS? (INC|LLC))\b/i.test(name || '');
