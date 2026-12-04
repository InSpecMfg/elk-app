// Waypoint import (GPX, KML, KMZ, GeoJSON - what onX exports) and GPX export.
import { uid } from './db.js';

export const TYPES = [
  { id: 'pin',    name: 'Pin',      color: '#FF6B1A' },
  { id: 'elk',    name: 'Elk seen', color: '#E03A3A' },
  { id: 'wallow', name: 'Wallow',   color: '#2B8CFF' },
  { id: 'sign',   name: 'Sign/rub', color: '#A0612B' },
  { id: 'glass',  name: 'Glass pt', color: '#E8C547' },
  { id: 'bed',    name: 'Bedding',  color: '#B36BFF' },
  { id: 'water',  name: 'Water',    color: '#3FD0D4' },
  { id: 'camp',   name: 'Camp',     color: '#4CBF4C' },
  { id: 'truck',  name: 'Truck',    color: '#F2F1EA' },
];
export const typeById = id => TYPES.find(t => t.id === id) || TYPES[0];

const KEYWORDS = [
  ['truck', /truck|parking|park(ed)?\b|trailhead|\bth\b|vehicle|rig\b/i],
  ['camp', /camp|tent|wall tent/i],
  ['wallow', /wallow/i],
  ['water', /water|spring|seep|pond|tank|creek/i],
  ['bed', /bed/i],
  ['glass', /glass|overlook|vantage|knob|view/i],
  ['sign', /rub|sign|scrape|track|scat|poop/i],
  ['elk', /elk|bull|cow|herd|kill|shot|blood/i],
];
export function guessType(name) {
  for (const [id, re] of KEYWORDS) if (re.test(name || '')) return id;
  return 'pin';
}

function text(el, tag) {
  const n = el.getElementsByTagName(tag)[0];
  return n ? n.textContent.trim() : '';
}

function mk(name, lat, lon, ele, notes, created, source) {
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  name = (name || '').trim() || 'Waypoint';
  return {
    id: uid(), name, type: guessType(name), lat, lon,
    ele: isFinite(ele) ? ele : null, notes: (notes || '').trim(),
    created: created || Date.now(), source: source || 'import',
  };
}

export function parseGPX(xmlText, source = 'gpx') {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Not a valid GPX file');
  const out = [];
  let skipped = doc.getElementsByTagName('trk').length + doc.getElementsByTagName('rte').length;
  for (const w of doc.getElementsByTagName('wpt')) {
    const t = text(w, 'time');
    const p = mk(text(w, 'name'), parseFloat(w.getAttribute('lat')), parseFloat(w.getAttribute('lon')),
      parseFloat(text(w, 'ele')), text(w, 'desc') || text(w, 'cmt'), t ? Date.parse(t) || null : null, source);
    if (p) out.push(p);
  }
  return { points: out, skipped };
}

export function parseKML(xmlText, source = 'kml') {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Not a valid KML file');
  const out = [];
  let skipped = 0;
  for (const pm of doc.getElementsByTagName('Placemark')) {
    const pt = pm.getElementsByTagName('Point')[0];
    if (!pt) { skipped++; continue; }
    const c = text(pt, 'coordinates').split(/[\s,]+/).filter(Boolean).map(parseFloat);
    let desc = text(pm, 'description').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const p = mk(text(pm, 'name'), c[1], c[0], c[2], desc, null, source);
    if (p) out.push(p);
  }
  return { points: out, skipped };
}

export function parseGeoJSON(jsonText, source = 'geojson') {
  const gj = JSON.parse(jsonText);
  const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [];
  const out = []; let skipped = 0;
  for (const f of feats) {
    if (!f.geometry || f.geometry.type !== 'Point') { skipped++; continue; }
    const [lon, lat, ele] = f.geometry.coordinates;
    const pr = f.properties || {};
    const p = mk(pr.name || pr.title, lat, lon, ele, pr.notes || pr.description, null, source);
    if (p) out.push(p);
  }
  return { points: out, skipped };
}

export async function parseFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.kmz')) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const files = window.fflate.unzipSync(buf);
    const kmlName = Object.keys(files).find(k => k.toLowerCase().endsWith('.kml'));
    if (!kmlName) throw new Error('No KML inside the KMZ');
    return parseKML(window.fflate.strFromU8(files[kmlName]), 'onx-kmz');
  }
  const txt = await file.text();
  if (name.endsWith('.gpx') || /<gpx[\s>]/i.test(txt.slice(0, 500))) return parseGPX(txt, 'gpx');
  if (name.endsWith('.kml') || /<kml[\s>]/i.test(txt.slice(0, 500))) return parseKML(txt, 'kml');
  if (name.endsWith('.json') || name.endsWith('.geojson')) return parseGeoJSON(txt);
  throw new Error(`Don't know how to read ${file.name}`);
}

// Skip points that already exist (same name within ~5 m).
export function dedupe(existing, incoming) {
  const key = p => `${p.name.toLowerCase()}|${p.lat.toFixed(4)}|${p.lon.toFixed(4)}`;
  const seen = new Set(existing.map(key));
  const fresh = [];
  for (const p of incoming) { const k = key(p); if (!seen.has(k)) { seen.add(k); fresh.push(p); } }
  return fresh;
}

const esc = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

export function toGPX(points) {
  const wpts = points.map(p => `  <wpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">
${p.ele != null ? `    <ele>${p.ele.toFixed(1)}</ele>\n` : ''}    <time>${new Date(p.created).toISOString()}</time>
    <name>${esc(p.name)}</name>
${p.notes ? `    <desc>${esc(p.notes)}</desc>\n` : ''}    <type>${esc(typeById(p.type).name)}</type>
  </wpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Elk Map" xmlns="http://www.topografix.com/GPX/1/1">
${wpts}
</gpx>
`;
}
