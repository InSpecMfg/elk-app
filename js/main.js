import { db, uid } from './db.js';
import * as G from './geo.js';
import { LAYERS, DL_GROUPS, GLYPHS, tileTemplate, registerProtocol, estimate, downloadArea, deleteArea, storageInfo, requestPersist, sourceMaxzoom, sourceTileSize, tileStats, clearBrowseCache } from './tiles.js';
import { fetchWater, saveAreaWater, loadAllStoredWater, waterLabels } from './water.js';
import { fetchParcels, saveAreaParcels, loadAllStoredParcels, statesFor, stateById, isBusiness } from './parcels.js';
import { TYPES, typeById, parseFile, dedupe, toGPX } from './importers.js';
import { loadUnits, unitAt, labelPoints, labelPoint } from './units.js';
import * as T from './tracks.js';
import { badgeSVG, addIconsToMap, ensureIcon, imageId, COLORS } from './icons.js';
import { sensors, startGPS, startCompass, compassNeedsPermission, trueHeading } from './sensors.js';
import { buildMessage, providers, logPanic, setupSlider, panicCoords } from './panic.js';

const $ = id => document.getElementById(id);
const maplibregl = window.maplibregl;

// ---------------- settings ----------------
const DEFAULTS = {
  contacts: '', name: '', decl: 8, units: 'imperial', wake: true, coordFmt: 'dd',
  defaultIcon: 'pin', defaultColor: null, base: 'hybrid', ovBlm: true, ovParcels: false, ovWpts: true, ovOpacity: 45, ovRoads: true, ovMvum: false, ovStates: true, ovUnits: true, ovWater: true, hand: 'right', cacheVer: 0, searchWidthYd: 30, rec: null,
  view: { center: [-107.4, 39.9], zoom: 9 }, nav: null,
};
const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('settings') || '{}'));
const save = () => localStorage.setItem('settings', JSON.stringify(S));

// ---------------- state ----------------
let waypoints = [];
let mode = 'north';          // north | heading | course
let follow = true;
let online = navigator.onLine;
let storedParcels = new Map();
let viewParcels = new Map();
let lastMarkId = null;
let wptOpenId = null;
let dlAbort = null;
let dlBBox = null;
let unitsFC = null, unitLabels = [], unitMarkers = [], unitsLoading = false;

function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

// ---------------- map ----------------
// When a layer's tiles fail while online, reload that layer a little later so
// blank squares fill in on their own (no app restart needed).
const reloadTimers = {}, lastReload = {};
function reloadLayer(id, delay = 12000) {
  if (reloadTimers[id]) return;
  const wait = Math.max(delay, 40000 - (Date.now() - (lastReload[id] || 0)));
  reloadTimers[id] = setTimeout(() => {
    reloadTimers[id] = null;
    if (!navigator.onLine) return;
    lastReload[id] = Date.now();
    const src = map.getSource(id);
    if (src && src.setTiles) src.setTiles([tileTemplate(id)]);
  }, wait);
}
registerProtocol(maplibregl, {
  onNetworkState: ok => { if (ok !== online) { online = ok; updateStatus(); } },
  onLayerFailed: id => reloadLayer(id),
});
if (S.cacheVer !== 3) { clearBrowseCache(); S.cacheVer = 3; save(); }

const rasterSource = id => ({
  type: 'raster', tiles: [tileTemplate(id)], tileSize: sourceTileSize(id), maxzoom: sourceMaxzoom(id),
  attribution: LAYERS[id].attribution,
});
const emptyFC = () => ({ type: 'FeatureCollection', features: [] });

// Contour lines (vector): index lines heavier with elevation labels. Filters follow
// the data's own Index fields, which pick the right interval for each zoom.
const CT_BANDS = [
  { min: 11, max: 12, main: ['all', ['==', 'Index3', 1], ['==', 'Index5', 1]], minor: ['all', ['==', 'Index3', 1], ['==', 'Index5', 0]] },
  { min: 12, max: 14, main: ['all', ['==', 'Index2', 1], ['==', 'Index4', 1]], minor: ['all', ['==', 'Index2', 1], ['==', 'Index4', 0]] },
  { min: 14, max: 16, main: ['all', ['==', 'Index1', 1], ['==', 'Index3', 1]], minor: ['all', ['==', 'Index1', 1], ['==', 'Index3', 0]] },
  { min: 16, max: 24, main: ['==', 'Index2', 1], minor: ['==', 'Index2', 0] },
];
const CONTOUR_LAYERS = CT_BANDS.flatMap((b, i) => [
  { id: `ct-minor-${i}`, type: 'line', source: 'contour2', 'source-layer': 'Contour', filter: b.minor, minzoom: b.min, maxzoom: b.max,
    layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': '#9C6B3C', 'line-opacity': 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 16, 1, 18, 1.4] } },
  { id: `ct-main-${i}`, type: 'line', source: 'contour2', 'source-layer': 'Contour', filter: b.main, minzoom: b.min, maxzoom: b.max,
    layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': '#7A4B1E', 'line-opacity': 0.95, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 1.8, 18, 2.4] } },
  { id: `ct-label-${i}`, type: 'symbol', source: 'contour2', 'source-layer': 'Contour', filter: b.main, minzoom: Math.max(b.min, 12), maxzoom: b.max,
    layout: { visibility: 'none', 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'Contour']], ' ', ['coalesce', ['get', 'Unit'], '']],
      'text-font': ['Arial Italic'], 'text-size': 12.5, 'symbol-spacing': 350, 'text-max-angle': 30 },
    paint: { 'text-color': '#6B3F14', 'text-halo-color': '#FFFFFF', 'text-halo-width': 2 } },
]);

const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      topo: rasterSource('topo'), sat: rasterSource('sat'), naip2: rasterSource('naip2'),
      contour2: { type: 'vector', tiles: [tileTemplate('contour2')], maxzoom: sourceMaxzoom('contour2'), attribution: LAYERS.contour2.attribution },
      roads: rasterSource('roads'), mvum: rasterSource('mvum'), blm: rasterSource('blm'),
      states: { type: 'geojson', data: 'data/states.geojson' },
      units: { type: 'geojson', data: emptyFC() },
      water: { type: 'geojson', data: emptyFC(), attribution: 'USGS NHD' },
      tracks: { type: 'geojson', data: emptyFC() },
      searchdots: { type: 'geojson', data: emptyFC() },
      parcels: { type: 'geojson', data: emptyFC() },
      acc: { type: 'geojson', data: emptyFC() },
      navline: { type: 'geojson', data: emptyFC() },
      dlbox: { type: 'geojson', data: emptyFC() },
      wpts: { type: 'geojson', data: emptyFC() },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#2B3229' } },
      { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: 'none' } },
      { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } },
      { id: 'naip', type: 'raster', source: 'naip2', minzoom: 14, layout: { visibility: 'none' } },
      ...CONTOUR_LAYERS,
      { id: 'water-fill', type: 'fill', source: 'water', filter: ['!=', ['get', 'kind'], 'stream'], paint: { 'fill-color': '#2E8EE6', 'fill-opacity': 0.6, 'fill-outline-color': '#9ED4FF' } },
      { id: 'water-line', type: 'line', source: 'water', filter: ['all', ['==', ['get', 'kind'], 'stream'], ['==', ['get', 'seasonal'], 0]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#45AEFF', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 14, 2.4, 17, 4] } },
      { id: 'water-line-seasonal', type: 'line', source: 'water', filter: ['all', ['==', ['get', 'kind'], 'stream'], ['==', ['get', 'seasonal'], 1]],
        paint: { 'line-color': '#45AEFF', 'line-opacity': 0.85, 'line-dasharray': [3, 2], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 14, 1.6, 17, 2.6] } },
      { id: 'blm', type: 'raster', source: 'blm', paint: { 'raster-opacity': 0.45 } },
      { id: 'roads', type: 'raster', source: 'roads', minzoom: 8, layout: { visibility: 'none' } },
      { id: 'mvum', type: 'raster', source: 'mvum', minzoom: 10, layout: { visibility: 'none' } },
      { id: 'units-casing', type: 'line', source: 'units', minzoom: 6, paint: { 'line-color': '#000', 'line-opacity': 0.5, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 13, 5.5] } },
      { id: 'units-line', type: 'line', source: 'units', minzoom: 6, paint: { 'line-color': '#FF4FD8', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 13, 3] } },
      { id: 'search-swath', type: 'heatmap', source: 'searchdots',
        paint: {
          'heatmap-radius': ['interpolate', ['exponential', 2], ['zoom'], 0, ['get', 'r0'], 24, ['get', 'r24']],
          'heatmap-weight': 1, 'heatmap-intensity': 1, 'heatmap-opacity': 0.45,
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(61,220,132,0)', 0.04, 'rgba(61,220,132,1)', 1, 'rgba(61,220,132,1)'] } },
      { id: 'search-center', type: 'line', source: 'tracks', filter: ['==', ['get', 'kind'], 'search'],
        paint: { 'line-color': '#FFFFFF', 'line-opacity': 0.7, 'line-width': 1, 'line-dasharray': [2, 2] } },
      { id: 'track-casing', type: 'line', source: 'tracks', filter: ['==', ['get', 'kind'], 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#000', 'line-opacity': 0.5, 'line-width': 6 } },
      { id: 'track-line', type: 'line', source: 'tracks', filter: ['==', ['get', 'kind'], 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 } },
      { id: 'states-casing', type: 'line', source: 'states', paint: { 'line-color': '#000', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2.5, 12, 6] } },
      { id: 'states', type: 'line', source: 'states', paint: { 'line-color': '#FFFFFF', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1, 12, 2.5], 'line-dasharray': [4, 2] } },
      { id: 'parcel-fill', type: 'fill', source: 'parcels', minzoom: 11, paint: { 'fill-color': '#FFFFFF', 'fill-opacity': 0.04 } },
      { id: 'parcel-line', type: 'line', source: 'parcels', minzoom: 11, paint: { 'line-color': '#FFE066', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 16, 2], 'line-opacity': 0.85 } },
      { id: 'dlbox', type: 'line', source: 'dlbox', paint: { 'line-color': '#FF6B1A', 'line-width': 3, 'line-dasharray': [2, 1] } },
      { id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#2B8CFF', 'fill-opacity': 0.12 } },
      { id: 'navline', type: 'line', source: 'navline', paint: { 'line-color': '#FF6B1A', 'line-width': 3, 'line-dasharray': [1.5, 1.5] } },
      { id: 'wpts', type: 'symbol', source: 'wpts', layout: {
        'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 10, 0.85] } },
    ],
  },
  center: S.view.center, zoom: S.view.zoom, maxZoom: 19, minZoom: 4,
  attributionControl: false,
  dragRotate: false, pitchWithRotate: false, touchPitch: false,
});
map.touchZoomRotate.disableRotation();
// Scale bar (top right). Map credits are listed in Menu instead of on the map.
function niceStep(v) {
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n >= 5 ? 5 : n >= 2 ? 2 : 1) * p;
}
function updateScale() {
  const c = map.getCenter();
  const mPerPx = 78271.517 * Math.cos(c.lat * Math.PI / 180) / 2 ** map.getZoom();
  const maxPx = 110;
  let label, px;
  if (S.units === 'metric') {
    const m = niceStep(mPerPx * maxPx);
    px = m / mPerPx; label = m >= 1000 ? `${m / 1000} km` : `${m} m`;
  } else {
    const ft = mPerPx * maxPx * 3.28084;
    if (ft >= 2640) { const mi = niceStep(ft / 5280); px = mi * 1609.344 / mPerPx; label = `${mi} mi`; }
    else { const f = niceStep(ft); px = f / 3.28084 / mPerPx; label = `${f.toLocaleString()} ft`; }
  }
  $('scaleBar').style.width = `${Math.round(px)}px`;
  $('scaleText').textContent = label;
}
function placeControls() {}
function applyHand() {
  document.body.classList.toggle('left-hand', S.hand === 'left');
  document.querySelectorAll('#handSeg button').forEach(b => b.classList.toggle('on', b.dataset.hand === S.hand));
  placeControls();
}
applyHand();

// User location marker
const meEl = document.createElement('div');
meEl.className = 'me-marker';
meEl.innerHTML = `<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="20" fill="#FF6B1A" fill-opacity=".2"/><path id="meArrow" d="M22 6 L32 32 L22 26 L12 32 Z" fill="#FF6B1A" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
let meAdded = false;

function applyLayers() {
  if (!['topo', 'sat', 'hybrid'].includes(S.base)) S.base = 'hybrid';
  const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  const imagery = S.base !== 'topo';
  vis('topo', !imagery); vis('sat', imagery); vis('naip', imagery);
  // Hybrid always gets contours. Topo gets the sharp contour overlay once zoomed in,
  // where the topo map's own lines start to blur.
  const showCt = S.base !== 'sat';
  const onImagery = S.base !== 'topo';
  for (const l of CONTOUR_LAYERS) {
    vis(l.id, showCt);
    if (l.type === 'line') map.setPaintProperty(l.id, 'line-color', onImagery ? (l.id.includes('main') ? '#FFF1CC' : '#F2E3BD') : (l.id.includes('main') ? '#7A4B1E' : '#9C6B3C'));
    else { map.setPaintProperty(l.id, 'text-color', onImagery ? '#FFF1CC' : '#6B3F14'); map.setPaintProperty(l.id, 'text-halo-color', onImagery ? '#1F1A12' : '#FFFFFF'); }
  }
  for (const id of ['water-fill', 'water-line', 'water-line-seasonal']) vis(id, S.ovWater);
  vis('roads', S.ovRoads || S.base === 'hybrid');
  vis('mvum', S.ovMvum);
  vis('states', S.ovStates); vis('states-casing', S.ovStates);
  vis('units-line', S.ovUnits); vis('units-casing', S.ovUnits);
  map.setLayoutProperty('blm', 'visibility', S.ovBlm ? 'visible' : 'none');
  map.setPaintProperty('blm', 'raster-opacity', S.ovOpacity / 100);
  for (const id of ['parcel-fill', 'parcel-line']) map.setLayoutProperty(id, 'visibility', S.ovParcels ? 'visible' : 'none');
  map.setLayoutProperty('wpts', 'visibility', S.ovWpts ? 'visible' : 'none');
  document.querySelectorAll('#baseSeg button').forEach(b => b.classList.toggle('on', b.dataset.base === S.base));
  $('ovRoads').checked = S.ovRoads || S.base === 'hybrid'; $('ovRoads').disabled = S.base === 'hybrid';
  $('ovMvum').checked = S.ovMvum; $('ovStates').checked = S.ovStates; $('ovUnits').checked = S.ovUnits; $('ovWater').checked = S.ovWater;
  $('ovBlm').checked = S.ovBlm; $('ovParcels').checked = S.ovParcels; $('ovWpts').checked = S.ovWpts; $('ovOpacity').value = S.ovOpacity;
  updateLabels();
}

// ---------------- waypoints on map ----------------
function wptFC() {
  return { type: 'FeatureCollection', features: waypoints.map(p => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    properties: { id: p.id, icon: imageId(p.type, p.color) },
  })) };
}
let labelMarkers = [];
function updateUnitLabels() {
  for (const m of unitMarkers) m.remove();
  unitMarkers = [];
  const z = map.getZoom();
  if (!S.ovUnits || !unitLabels.length || z < 7) return;
  const b = map.getBounds();
  let n = 0;
  for (const u of unitLabels) {
    if (n >= 60) break;
    if (!b.contains([u.lon, u.lat])) continue;
    if (z < 8.5 && u.size < 0.02) continue; // skip tiny units when zoomed out
    const el = document.createElement('div');
    el.className = 'unit-label';
    el.textContent = `${u.props.label} ${u.props.unit}`;
    unitMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([u.lon, u.lat]).addTo(map));
    n++;
  }
}
async function initUnits(force = false) {
  if (unitsLoading) return;
  unitsLoading = true;
  try {
    const r = await loadUnits({ force });
    unitsFC = r.fc;
    unitLabels = labelPoints(unitsFC);
    map.getSource('units').setData(unitsFC);
    updateUnitLabels(); updateCoordBar();
    if (force) toast(`Hunt units updated (${unitsFC.features.length})`);
  } catch (e) {
    if (S.ovUnits) toast('Hunt units need a connection the first time');
  } finally { unitsLoading = false; }
}

function updateLabels() {
  updateUnitLabels();
  for (const m of labelMarkers) m.remove();
  labelMarkers = [];
  if (!S.ovWpts || map.getZoom() < 12.5) return;
  const b = map.getBounds();
  let n = 0;
  for (const p of waypoints) {
    if (n >= 40) break;
    if (!b.contains([p.lon, p.lat])) continue;
    const el = document.createElement('div');
    el.textContent = p.name;
    el.style.cssText = 'color:#fff;font:600 12px system-ui;text-shadow:0 0 3px #000,0 0 3px #000;transform:translate(19px,0);white-space:nowrap;pointer-events:none';
    labelMarkers.push(new maplibregl.Marker({ element: el, anchor: 'left' }).setLngLat([p.lon, p.lat]).addTo(map));
    n++;
  }
}
async function refreshWaypoints() {
  const combos = new Map();
  for (const p of waypoints) combos.set(imageId(p.type, p.color), p);
  await Promise.all([...combos.values()].map(p => ensureIcon(map, p.type, p.color)));
  const src = map.getSource('wpts');
  if (src) src.setData(wptFC());
  updateLabels();
  if (!$('sheetPoints').classList.contains('hidden')) renderList();
}
async function loadWaypoints() {
  waypoints = await db.all('waypoints');
  waypoints.sort((a, b) => b.created - a.created);
  refreshWaypoints();
}
async function putWaypoint(p) {
  const i = waypoints.findIndex(w => w.id === p.id);
  if (i >= 0) waypoints[i] = p; else waypoints.unshift(p);
  await db.put('waypoints', p);
  refreshWaypoints();
}
async function removeWaypoint(id) {
  waypoints = waypoints.filter(w => w.id !== id);
  await db.del('waypoints', id);
  if (S.nav === id) stopNav();
  refreshWaypoints();
}

// ---------------- parcels ----------------
function refreshParcels() {
  const feats = new Map(storedParcels);
  for (const [k, v] of viewParcels) feats.set(k, v);
  const src = map.getSource('parcels');
  if (src) src.setData({ type: 'FeatureCollection', features: [...feats.values()] });
}
let parcelFetchAbort = null;
async function loadViewParcels() {
  if (!S.ovParcels || !online || map.getZoom() < 13) return;
  const b = map.getBounds();
  const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  if (!statesFor(bbox).length) return;
  if (parcelFetchAbort) parcelFetchAbort.abort();
  parcelFetchAbort = new AbortController();
  try {
    const feats = await fetchParcels(bbox, { max: 3000, signal: parcelFetchAbort.signal });
    if (viewParcels.size > 12000) viewParcels.clear();
    for (const f of feats) viewParcels.set(f.id, f);
    refreshParcels();
  } catch (e) {
    if (e.name !== 'AbortError') toast('Parcel data unavailable right now');
  }
}

// Hunting-permission letter from the public tax-roll record (owner + mailing address).
function permissionLetter(p) {
  const st = stateById(p.st);
  const me = S.name || '[Your name]';
  const parts = [
    p.owner, p.owner2, p.addr, '',
    `Dear ${p.owner ? p.owner.split(/[&,]/)[0].trim() : 'Landowner'},`, '',
    `My name is ${me}. I'm writing to ask permission to hunt elk on your land in ${p.county ? p.county + ' County' : ''}${st ? ', ' + st.name : ''}` +
      `${p.pid ? ` (parcel ${p.pid}${p.acres ? `, about ${Math.round(p.acres)} acres` : ''})` : ''}.`, '',
    `I'm a careful, ethical hunter. I'll follow every rule you set, close gates, stay off roads and areas you name, pack out everything, and I'm glad to sign a liability waiver. ` +
      `If you'd like, I'm happy to help with fence work or anything else on the place.`, '',
    `You can reach me at [your phone] or [your email]. Thank you for considering it.`, '',
    'Sincerely,', me,
  ];
  return parts.filter((l, i) => !(l === '' && parts[i - 1] === '')).join('\n');
}
function parcelPopup(f, lngLat) {
  const p = f.properties;
  const st = stateById(p.st);
  const esc = v => String(v).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const el = document.createElement('div');
  el.style.cssText = 'color:#141713;font:14px system-ui;max-width:250px';
  const line = (label, v) => v ? `<div><span style="color:#555">${label}</span> ${esc(v)}</div>` : '';
  const btn = 'display:inline-block;margin:6px 6px 0 0;padding:6px 9px;border-radius:8px;border:0;background:#1B1F1A;color:#fff;font:600 13px system-ui;text-decoration:none';
  el.innerHTML = `<b style="font-size:16px">${esc(p.owner || 'Owner not listed')}</b>
    ${line('', p.owner2)}${line('Mail:', p.addr)}${line('Acres:', p.acres ? Number(p.acres).toFixed(1) : '')}
    ${line('County:', p.county)}${line('Parcel:', p.pid)}${line('Use:', p.use)}
    <div>${p.addr ? `<button data-a="copy" style="${btn}">Copy address</button>` : ''}<button data-a="letter" style="${btn}">Permission letter</button>
    ${isBusiness(p.owner) && st && st.sos ? `<a href="${st.sos}" target="_blank" rel="noopener" style="${btn}">Business registry</a>` : ''}</div>
    <div style="color:#777;font-size:12px;margin-top:6px">County tax-roll data${st ? ` (${esc(st.name)})` : ''}. May be out of date.</div>`;
  el.querySelector('[data-a=letter]').addEventListener('click', async () => {
    const text = permissionLetter(p);
    try { if (navigator.share) { await navigator.share({ title: 'Hunting permission request', text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Letter copied. Paste it into a note or email.'); } catch { toast('Could not copy'); }
  });
  const cp = el.querySelector('[data-a=copy]');
  if (cp) cp.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText([p.owner, p.owner2, p.addr].filter(Boolean).join('\n')); toast('Mailing address copied'); } catch { toast('Could not copy'); }
  });
  new maplibregl.Popup({ closeButton: true, maxWidth: '270px' }).setLngLat(lngLat).setDOMContent(el).addTo(map);
}

// ---------------- position / heading ----------------
function heading() {
  if (mode === 'course' && sensors.fix && sensors.fix.course != null && !isNaN(sensors.fix.course) && (sensors.fix.speed || 0) > 0.7) return sensors.fix.course;
  return trueHeading(S.decl);
}

function updateStatus() {
  const f = sensors.fix;
  const dot = $('gpsDot');
  // Dot color = GPS quality. Text only appears when something needs attention.
  const notes = [];
  if (!f) { dot.className = 'dot warn'; notes.push(sensors.gpsError ? 'GPS off' : 'No GPS yet'); }
  else {
    const age = (Date.now() - f.time) / 1000;
    dot.className = 'dot ' + (age > 30 ? 'bad' : f.acc > 30 ? 'warn' : 'ok');
    if (age > 30) notes.push('GPS stale');
  }
  if (!online) notes.push('Offline');
  $('statusText').textContent = notes.join(' · ');
}

// Today's high and low altitude, kept per calendar day. Readings with poor
// vertical accuracy are skipped so one bad fix can't set a fake record.
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
let dayAlt = (() => { try { const v = JSON.parse(localStorage.getItem('dayAlt') || 'null'); return v && v.day === todayKey() ? v : null; } catch { return null; } })();
function noteAltitude(f) {
  if (!f || f.alt == null || !isFinite(f.alt)) return;
  if (f.altAcc != null && f.altAcc > 25) return;
  if (f.acc > 50) return;
  if (!dayAlt || dayAlt.day !== todayKey()) dayAlt = { day: todayKey(), min: f.alt, max: f.alt };
  else { dayAlt.min = Math.min(dayAlt.min, f.alt); dayAlt.max = Math.max(dayAlt.max, f.alt); }
  try { localStorage.setItem('dayAlt', JSON.stringify(dayAlt)); } catch { }
}
function updateCoordBar() {
  const f = sensors.fix;
  noteAltitude(f);
  $('altText').textContent = f && f.alt != null ? G.fmtElev(f.alt, S.units) : (f ? 'No altitude' : 'No GPS');
  const d = dayAlt && dayAlt.day === todayKey() ? dayAlt : null;
  $('dayAlt').textContent = d ? `Low ${G.fmtElev(d.min, S.units)} · High ${G.fmtElev(d.max, S.units)}` : '';
  const u = f && unitsFC ? unitAt(unitsFC, f.lon, f.lat) : null;
  $('unitText').textContent = u ? `${u.label} ${u.unit}` : '';
}

let lastBearingSet = 0;
function followCamera(animate = true) {
  const f = sensors.fix;
  if (!f || !follow) return;
  let bearing = 0;
  if (mode !== 'north') { const h = heading(); bearing = h == null ? map.getBearing() : h; }
  map.easeTo({ center: [f.lon, f.lat], bearing, duration: animate ? 350 : 0 });
}

sensors.on(kind => {
  if (kind === 'fix') {
    recordFix(sensors.fix);
    const f = sensors.fix;
    meMarker.setLngLat([f.lon, f.lat]);
    if (!meAdded) { meMarker.addTo(map); meAdded = true; }
    map.getSource('acc') && map.getSource('acc').setData({ type: 'Feature', geometry: G.circlePolygon(f.lat, f.lon, Math.max(3, f.acc)), properties: {} });
    followCamera();
    updateNav();
  }
  if (kind === 'heading' || kind === 'fix') {
    const h = heading();
    if (h != null) meMarker.setRotation(h);
    if (kind === 'heading') {
      const now = performance.now();
      if (follow && mode !== 'north' && now - lastBearingSet > 120 && h != null && Math.abs(G.norm180(map.getBearing() - h)) > 2) {
        lastBearingSet = now;
        map.easeTo({ bearing: h, duration: 120 });
      }
      updateNavArrow();
    }
  }
  updateStatus(); updateCoordBar();
  if (!$('panicView').classList.contains('hidden')) renderPanic();
});

// ---------------- mode button ----------------
const MODE_LABEL = { north: 'North', heading: 'Heading', course: 'Course' };
function setMode(m) {
  mode = m;
  $('modeLabel').textContent = MODE_LABEL[m];
  $('modeBtn').classList.toggle('active', m !== 'north');
  follow = true;
  if (m === 'north') map.easeTo({ bearing: 0, duration: 300 });
  followCamera();
}
$('modeBtn').addEventListener('click', async () => {
  const next = mode === 'north' ? 'heading' : mode === 'heading' ? 'course' : 'north';
  if (next === 'heading') {
    const ok = await startCompass();
    if (!ok) toast('Compass permission denied');
    else if (sensors.magHeading == null) setTimeout(() => { if (sensors.magHeading == null) toast('No compass reading on this device'); }, 2500);
  }
  if (next === 'course') toast('Course up: map turns to your direction of travel while walking');
  setMode(next);
});
$('centerBtn').addEventListener('click', () => {
  follow = true;
  if (!sensors.fix) { toast('Waiting for GPS…'); return; }
  map.easeTo({ zoom: Math.max(map.getZoom(), 14), duration: 0 });
  followCamera();
});
$('zoomInBtn').addEventListener('click', () => map.easeTo({ zoom: Math.min(map.getMaxZoom(), map.getZoom() + 1), duration: 250 }));
$('zoomOutBtn').addEventListener('click', () => map.easeTo({ zoom: map.getZoom() - 1, duration: 250 }));
map.on('dragstart', () => { follow = false; });
map.on('moveend', () => {
  const c = map.getCenter();
  S.view = { center: [c.lng, c.lat], zoom: map.getZoom() }; save();
  updateLabels();
  loadViewParcels();
  loadViewWater();
  if (!$('sheetDownload').classList.contains('hidden')) updateDlBox();
});

// ---------------- rivers & lakes ----------------
let storedWater = new Map(), viewWater = new Map(), waterAbort = null, waterTimer = null, waterMarkers = [];
function allWater() {
  const all = new Map(storedWater);
  for (const [k, v] of viewWater) all.set(k, v);
  return [...all.values()];
}
function refreshWater() {
  const src = map.getSource('water');
  if (src) src.setData({ type: 'FeatureCollection', features: allWater() });
  updateWaterLabels();
}
function updateWaterLabels() {
  for (const m of waterMarkers) m.remove();
  waterMarkers = [];
  if (!S.ovWater || map.getZoom() < 12) return;
  const b = map.getBounds();
  const labels = waterLabels(allWater(), c => b.contains(c), labelPoint).slice(0, map.getZoom() >= 14 ? 30 : 15);
  for (const l of labels) {
    const el = document.createElement('div');
    el.className = 'water-label';
    el.textContent = l.name;
    waterMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([l.lon, l.lat]).addTo(map));
  }
}
function loadViewWater() {
  clearTimeout(waterTimer);
  updateWaterLabels();
  if (!S.ovWater || !online || map.getZoom() < 11) return;
  waterTimer = setTimeout(async () => {
    const b = map.getBounds();
    const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    if (waterAbort) waterAbort.abort();
    waterAbort = new AbortController();
    const st = (tileStats.water ||= { ok: 0, cached: 0, fail: 0, lastErr: '', lastErrTime: 0 });
    try {
      const feats = await fetchWater(bbox, { max: 6000, signal: waterAbort.signal });
      if (viewWater.size > 20000) viewWater.clear();
      for (const f of feats) viewWater.set(f.id, f);
      st.ok++;
      refreshWater();
    } catch (e) {
      if (e.name !== 'AbortError') { st.fail++; st.lastErr = e.message; st.lastErrTime = Date.now(); }
    }
  }, 350);
}

map.on('move', updateScale);
map.on('load', updateScale);

// ---------------- sheets ----------------
const SHEETS = ['sheetLayers', 'sheetMark', 'sheetPoints', 'sheetWpt', 'sheetDownload', 'sheetMenu', 'sheetRec', 'sheetTrack'];
function openSheet(id, { backdrop = true } = {}) {
  for (const s of SHEETS) $(s).classList.toggle('hidden', s !== id);
  $('backdrop').classList.toggle('hidden', !backdrop);
}
function closeSheets() {
  for (const s of SHEETS) $(s).classList.add('hidden');
  $('backdrop').classList.add('hidden');
  if (dlBBox) { dlBBox = null; map.getSource('dlbox').setData(emptyFC()); }
}
$('backdrop').addEventListener('click', closeSheets);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeSheets));
// swipe down closes (unless you're scrolling a list inside the sheet)
for (const s of SHEETS) {
  let y0 = null;
  const el = $(s), body = el.querySelector('.sheet-body');
  el.addEventListener('touchstart', e => { if (!body || !body.contains(e.target) || body.scrollTop <= 0) y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 90) closeSheets(); y0 = null; }, { passive: true });
}

// Layers
$('layersBtn').addEventListener('click', () => openSheet('sheetLayers'));
document.querySelectorAll('#baseSeg button').forEach(b => b.addEventListener('click', () => { S.base = b.dataset.base; save(); applyLayers(); }));
$('ovBlm').addEventListener('change', e => { S.ovBlm = e.target.checked; save(); applyLayers(); });
$('ovParcels').addEventListener('change', e => {
  S.ovParcels = e.target.checked; save(); applyLayers();
  if (S.ovParcels) { if (map.getZoom() < 13) toast('Zoom in closer to see parcels'); loadViewParcels(); }
});
$('ovRoads').addEventListener('change', e => { S.ovRoads = e.target.checked; save(); applyLayers(); });
$('ovMvum').addEventListener('change', e => { S.ovMvum = e.target.checked; save(); applyLayers(); if (S.ovMvum && map.getZoom() < 10) toast('Zoom in to see Forest Service roads'); });
$('ovUnits').addEventListener('change', e => { S.ovUnits = e.target.checked; save(); applyLayers(); if (S.ovUnits && !unitsFC) initUnits(); });
$('unitsRefresh').addEventListener('click', () => initUnits(true));
$('ovWater').addEventListener('change', e => { S.ovWater = e.target.checked; save(); applyLayers(); if (S.ovWater) { if (map.getZoom() < 11) toast('Zoom in to see rivers and lakes'); loadViewWater(); } else updateWaterLabels(); });
$('ovStates').addEventListener('change', e => { S.ovStates = e.target.checked; save(); applyLayers(); });
$('ovWpts').addEventListener('change', e => { S.ovWpts = e.target.checked; save(); applyLayers(); });
$('ovOpacity').addEventListener('input', e => { S.ovOpacity = +e.target.value; save(); applyLayers(); });
$('openDownloadBtn').addEventListener('click', openDownload);

// ---------------- type grids ----------------
function buildTypeGrid(container, selected, color, onPick) {
  container.innerHTML = '';
  for (const t of TYPES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `${badgeSVG(t.id, 34, color)}<span>${t.name}</span>`;
    b.classList.toggle('on', t.id === selected);
    b.addEventListener('click', () => {
      container.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on'); onPick(t.id);
    });
    container.appendChild(b);
  }
}

function buildColorRow(container, selected, onPick) {
  container.innerHTML = '';
  const opts = [{ hex: null, name: "Icon's own color" }, ...COLORS];
  for (const c of opts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (c.hex ? '' : ' auto');
    b.setAttribute('aria-label', c.name);
    if (c.hex) b.style.background = c.hex; else b.textContent = 'Auto';
    b.classList.toggle('on', (selected || null) === c.hex);
    b.addEventListener('click', () => {
      container.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on'); onPick(c.hex);
    });
    container.appendChild(b);
  }
}

// Icon + color picker bound to one waypoint.
function buildPicker(colorEl, gridEl, getWpt, afterChange) {
  const w0 = getWpt(); if (!w0) return;
  const grid = () => buildTypeGrid(gridEl, w0.type, w0.color, async id => {
    const w = getWpt(); if (!w) return;
    w.type = id; afterChange && afterChange(w, 'type');
    await putWaypoint(w);
  });
  buildColorRow(colorEl, w0.color, async hex => {
    const w = getWpt(); if (!w) return;
    w.color = hex; grid();
    await putWaypoint(w);
  });
  grid();
}

// ---------------- mark ----------------
async function markAt(lat, lon, ele, note) {
  const n = waypoints.length + 1;
  const type = typeById(S.defaultIcon).id;
  const p = { id: uid(), name: type === 'pin' ? `WP ${n}` : `${typeById(type).name} ${n}`, type, color: S.defaultColor || null, lat, lon, ele: ele ?? null, notes: note || '', created: Date.now(), source: 'mark' };
  await putWaypoint(p);
  lastMarkId = p.id;
  if (navigator.vibrate) navigator.vibrate(40);
  $('markName').textContent = p.name;
  $('markNameInput').value = '';
  const time = new Date(p.created).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('markMeta').textContent = `${G.fmtElev(p.ele, S.units)} · ${G.fmtDD(lat, lon)} · ${time}${note ? ' · ' + note : ''}`;
  buildPicker($('markColors'), $('typeGrid'), () => waypoints.find(x => x.id === lastMarkId), (w, what) => {
    if (what !== 'type') return;
    const auto = /^WP \d+$/.test(w.name) || TYPES.some(t => w.name === `${t.name} ${n}`);
    if (auto) { w.name = w.type === 'pin' ? `WP ${n}` : `${typeById(w.type).name} ${n}`; $('markName').textContent = w.name; }
  });
  openSheet('sheetMark', { backdrop: false });
}
$('markBtn').addEventListener('click', () => {
  const f = sensors.fix;
  if (f && (Date.now() - f.time) < 60000) markAt(f.lat, f.lon, f.alt, f.acc > 50 ? `GPS ±${Math.round(f.acc)} m` : '');
  else {
    const c = map.getCenter();
    markAt(c.lat, c.lng, null, 'map center, no GPS');
  }
});
map.on('contextmenu', e => markAt(e.lngLat.lat, e.lngLat.lng, null, 'placed on map'));
$('markNameInput').addEventListener('change', async e => {
  const w = waypoints.find(x => x.id === lastMarkId);
  if (w && e.target.value.trim()) { w.name = e.target.value.trim(); $('markName').textContent = w.name; await putWaypoint(w); }
});
$('markDone').addEventListener('click', async () => {
  $('markNameInput').dispatchEvent(new Event('change'));
  closeSheets();
});
$('markUndo').addEventListener('click', async () => { if (lastMarkId) await removeWaypoint(lastMarkId); lastMarkId = null; closeSheets(); toast('Waypoint deleted'); });

// ---------------- list ----------------
let listFilter = 'all';
function refPoint() {
  const f = sensors.fix;
  if (f) return [f.lat, f.lon];
  const c = map.getCenter(); return [c.lat, c.lng];
}
function renderList() {
  const q = $('wptSearch').value.trim().toLowerCase();
  const [rlat, rlon] = refPoint();
  const present = new Set(waypoints.map(p => p.type));
  const chips = $('wptFilter');
  chips.innerHTML = '';
  for (const t of [{ id: 'all', name: 'All' }, ...TYPES.filter(t => present.has(t.id))]) {
    const b = document.createElement('button');
    b.textContent = t.name; b.classList.toggle('on', listFilter === t.id);
    b.addEventListener('click', () => { listFilter = t.id; renderList(); });
    chips.appendChild(b);
  }
  const rows = waypoints
    .filter(p => (listFilter === 'all' || p.type === listFilter) && (!q || p.name.toLowerCase().includes(q) || (p.notes || '').toLowerCase().includes(q)))
    .map(p => ({ p, d: G.distanceM(rlat, rlon, p.lat, p.lon) }))
    .sort((a, b) => a.d - b.d);
  $('wptCount').textContent = `${waypoints.length} waypoint${waypoints.length === 1 ? '' : 's'}`;
  const ul = $('wptList');
  ul.innerHTML = '';
  if (!rows.length) { ul.innerHTML = `<li><span class="muted">${waypoints.length ? 'No matches' : 'No waypoints yet. Tap Mark, or import from onX.'}</span></li>`; return; }
  if (rows.length > 300) ul.insertAdjacentHTML('beforeend', `<li class="muted small">${rows.length - 300} farther ones hidden. Search to narrow.</li>`);
  // Nearest at the bottom, closest to your thumb.
  for (const { p, d } of rows.slice(0, 300).reverse()) {
    const li = document.createElement('li');
    const brg = G.bearingDeg(rlat, rlon, p.lat, p.lon);
    li.innerHTML = `${badgeSVG(p.type, 30, p.color)}<span class="grow"><b></b><small>${typeById(p.type).name}</small></span><span class="dist">${G.fmtDistance(d, S.units)} ${G.cardinal(brg)}</span>`;
    li.querySelector('b').textContent = p.name;
    li.addEventListener('click', () => openWpt(p.id));
    ul.appendChild(li);
  }
  const body = ul.closest('.sheet-body');
  requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
}
$('pointsBtn').addEventListener('click', () => {
  if (navTarget()) { showNavArrow(); return; } // while navigating, Go to jumps back to the arrow
  $('wptSearch').value = ''; renderList(); openSheet('sheetPoints');
});
$('wptSearch').addEventListener('input', renderList);
$('shareAllBtn').addEventListener('click', () => {
  const list = listFilter === 'all' ? waypoints : waypoints.filter(p => p.type === listFilter);
  shareGPX(list, listFilter === 'all' ? 'elk-waypoints' : `elk-${listFilter}`);
});

// ---------------- detail ----------------
function openWpt(id) {
  const p = waypoints.find(w => w.id === id); if (!p) return;
  wptOpenId = id;
  $('wptName').value = p.name;
  $('wptNotes').value = p.notes || '';
  const [rlat, rlon] = refPoint();
  const d = G.distanceM(rlat, rlon, p.lat, p.lon);
  $('wptDist').textContent = `${G.fmtDistance(d, S.units)} · ${Math.round(G.bearingDeg(rlat, rlon, p.lat, p.lon))}° ${G.cardinal(G.bearingDeg(rlat, rlon, p.lat, p.lon))}`;
  $('wptMeta').textContent = `${G.fmtCoord(p.lat, p.lon, S.coordFmt)} · ${G.fmtElev(p.ele, S.units)} · ${new Date(p.created).toLocaleDateString()}`;
  buildPicker($('wptColors'), $('wptTypeGrid'), () => waypoints.find(w => w.id === id));
  $('wptDelete').textContent = 'Delete';
  openSheet('sheetWpt');
}
$('wptName').addEventListener('change', async e => { const p = waypoints.find(w => w.id === wptOpenId); if (p && e.target.value.trim()) { p.name = e.target.value.trim(); await putWaypoint(p); } });
$('wptNotes').addEventListener('change', async e => { const p = waypoints.find(w => w.id === wptOpenId); if (p) { p.notes = e.target.value; await putWaypoint(p); } });
$('wptGo').addEventListener('click', () => startNav(wptOpenId));
$('wptShow').addEventListener('click', () => {
  const p = waypoints.find(w => w.id === wptOpenId); if (!p) return;
  follow = false; closeSheets();
  map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 15) });
});
$('wptShare').addEventListener('click', () => { const p = waypoints.find(w => w.id === wptOpenId); if (p) shareWaypoint(p); });
$('wptDelete').addEventListener('click', async e => {
  if (e.target.textContent === 'Delete') { e.target.textContent = 'Tap to confirm'; return; }
  await removeWaypoint(wptOpenId); closeSheets(); toast('Waypoint deleted');
});
map.on('click', 'wpts', e => { const f = e.features && e.features[0]; if (f) openWpt(f.properties.id); });
map.on('click', e => {
  const hitW = map.queryRenderedFeatures(e.point, { layers: ['wpts'] });
  if (hitW.length) return;
  if (S.ovParcels) {
    const hit = map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] });
    if (hit.length) { parcelPopup(hit[0], e.lngLat); return; }
  }
  if (S.ovUnits && unitsFC) {
    const u = unitAt(unitsFC, e.lngLat.lng, e.lngLat.lat);
    if (u) toast(`${u.label} ${u.unit}${u.elkDau ? ` · Elk DAU ${u.elkDau}` : ''}${u.county ? ` · ${u.county}` : ''}`);
  }
});

// ---------------- sharing ----------------
async function shareWaypoint(p) {
  const text = `${p.name}\n${G.fmtDD(p.lat, p.lon)}\n${p.ele != null ? G.fmtElev(p.ele, S.units) + '\n' : ''}https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const file = new File([toGPX([p])], `${p.name.replace(/[^\w\- ]+/g, '').trim() || 'waypoint'}.gpx`, { type: 'application/gpx+xml' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text, title: p.name }); return; }
    if (navigator.share) { await navigator.share({ title: p.name, text }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } catch { toast(text, 6000); }
}
async function shareGPX(list, base) {
  if (!list.length) { toast('No waypoints to share'); return; }
  const file = new File([toGPX(list)], `${base}.gpx`, { type: 'application/gpx+xml' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: `${list.length} waypoints` }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------- import ----------------
$('menuImport').addEventListener('click', () => $('importFile').click());
$('importBtn2').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async e => {
  let added = [], skipped = 0, errors = [];
  for (const file of e.target.files) {
    try { const r = await parseFile(file); added.push(...r.points); skipped += r.skipped; }
    catch (err) { errors.push(`${file.name}: ${err.message}`); }
  }
  e.target.value = '';
  const fresh = dedupe(waypoints, added);
  if (fresh.length) {
    await db.putMany('waypoints', fresh);
    await loadWaypoints();
    const lons = fresh.map(p => p.lon), lats = fresh.map(p => p.lat);
    follow = false; closeSheets();
    if (fresh.length === 1) map.flyTo({ center: [lons[0], lats[0]], zoom: 14 });
    else map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 60, maxZoom: 15 });
  }
  const dup = added.length - fresh.length;
  let msg = `Imported ${fresh.length} waypoint${fresh.length === 1 ? '' : 's'}`;
  if (dup) msg += `, ${dup} already here`;
  if (skipped) msg += `, ${skipped} lines/areas skipped`;
  if (errors.length) msg += `. ${errors.join('; ')}`;
  toast(msg, 5000);
});

// ---------------- navigation ----------------
function navTarget() { return S.nav ? waypoints.find(w => w.id === S.nav) : null; }
function startNav(id) {
  S.nav = id; save();
  closeSheets();
  if (compassNeedsPermission()) startCompass();
  $('navView').classList.remove('hidden');
  updateNav();
}
function stopNav() {
  S.nav = null; save();
  $('pointsBtn').classList.remove('navigating');
  $('navView').classList.add('hidden');
  $('navCard').classList.add('hidden');
  map.getSource('navline') && map.getSource('navline').setData(emptyFC());
}
let navBearing = null;
function updateNav() {
  const t = navTarget();
  if (!t) { $('navCard').classList.add('hidden'); return; }
  $('navName').textContent = t.name;
  $('navCardName').textContent = `To ${t.name}`;
  $('navCard').classList.remove('hidden');
  $('pointsBtn').classList.add('navigating');
  const f = sensors.fix;
  if (!f) { $('navDist').textContent = '—'; $('navCardDist').textContent = 'Waiting for GPS'; return; }
  const d = G.distanceM(f.lat, f.lon, t.lat, t.lon);
  navBearing = G.bearingDeg(f.lat, f.lon, t.lat, t.lon);
  const climb = (t.ele != null && f.alt != null) ? t.ele - f.alt : null;
  $('navDist').textContent = G.fmtDistance(d, S.units);
  $('navCardDist').textContent = `${G.fmtDistance(d, S.units)} · ${Math.round(navBearing)}° ${G.cardinal(navBearing)}`;
  $('navBearing').textContent = `${Math.round(navBearing)}° ${G.cardinal(navBearing)}`;
  $('navClimb').textContent = climb == null ? '—' : G.fmtElevDelta(climb, S.units);
  $('navEta').textContent = G.fmtMinutes(G.etaMinutes(d, climb));
  map.getSource('navline') && map.getSource('navline').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[f.lon, f.lat], [t.lon, t.lat]] } });
  if (d < 15) $('navTurn').textContent = 'You are there';
  updateNavArrow(d);
}
function updateNavArrow(dist) {
  if (navBearing == null) return;
  const h = trueHeading(S.decl);
  // Mini arrow on the map card points the same way as the big one.
  const relMini = h == null ? navBearing : G.norm180(navBearing - h);
  $('navMiniArrow').setAttribute('transform', `rotate(${relMini.toFixed(1)} 20 20)`);
  if ($('navView').classList.contains('hidden')) return;
  $('navNoCompass').classList.toggle('hidden', h != null);
  const rel = h == null ? navBearing : G.norm180(navBearing - h);
  $('navArrow').setAttribute('transform', `translate(150 150) rotate(${rel.toFixed(1)})`);
  if (dist != null && dist < 15) return;
  if (h == null) { $('navTurn').textContent = `Head ${Math.round(navBearing)}° ${G.cardinal(navBearing)}`; return; }
  const a = Math.abs(rel);
  $('navTurn').textContent = a < 10 ? 'Straight ahead' : a > 160 ? 'Turn around' : `Turn ${rel > 0 ? 'right' : 'left'} ${Math.round(a)}°`;
}
function navToType(type) {
  const [rlat, rlon] = refPoint();
  const types = type === 'truck' ? ['truck', 'parking'] : [type];
  const c = waypoints.filter(w => types.includes(w.type)).sort((a, b) => G.distanceM(rlat, rlon, a.lat, a.lon) - G.distanceM(rlat, rlon, b.lat, b.lon))[0];
  if (!c) { toast(`No ${typeById(type).name} waypoint saved yet`); return; }
  startNav(c.id);
}
$('navStop').addEventListener('click', stopNav);
$('navCardStop').addEventListener('click', stopNav);
$('navCardOpen').addEventListener('click', () => showNavArrow());
// Map <-> arrow: "Show map" on the arrow screen, the card or the Go to button on the map.
function showNavArrow() { if (!navTarget()) return; closeSheets(); $('navView').classList.remove('hidden'); updateNav(); }
$('navMap').addEventListener('click', () => { $('navView').classList.add('hidden'); follow = true; followCamera(); });
$('navList').addEventListener('click', () => { $('navView').classList.add('hidden'); $('wptSearch').value = ''; renderList(); openSheet('sheetPoints'); });
$('navTruck').addEventListener('click', () => navToType('truck'));
$('navCamp').addEventListener('click', () => navToType('camp'));

// ---------------- downloads ----------------
function visibleBBox() {
  const c = map.getCanvas();
  const w = c.clientWidth;
  const sheetTop = $('sheetDownload').getBoundingClientRect().top;
  const top = 120, bottom = Math.max(top + 80, sheetTop - 10);
  const pts = [[10, top], [w - 10, top], [10, bottom], [w - 10, bottom]].map(p => map.unproject(p));
  const lons = pts.map(p => p.lng), lats = pts.map(p => p.lat);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}
function dlLayers() {
  return [['dlTopo', 'topo'], ['dlSat', 'sat'], ['dlContours', 'contours'], ['dlRoads', 'roads'], ['dlBlm', 'blm']]
    .filter(([el]) => $(el).checked).flatMap(([, g]) => DL_GROUPS[g]);
}
function updateDlBox() {
  dlBBox = visibleBBox();
  const [w, s, e, n] = dlBBox;
  map.getSource('dlbox').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] } });
  const est = estimate(dlBBox, dlLayers(), +$('dlMaxZ').value);
  const wMi = G.distanceM(s, w, s, e) / 1609.344, hMi = G.distanceM(s, w, n, w) / 1609.344;
  const extras = [$('dlWater').checked ? 'water' : '', $('dlParcels').checked && statesFor(dlBBox).length ? 'parcels' : ''].filter(Boolean);
  const parcels = extras.length ? ` + ${extras.join(' + ')}` : '';
  const tooBig = est.tiles > 40000 || est.mb > 3000;
  $('dlEstimate').textContent = `${wMi.toFixed(1)} × ${hMi.toFixed(1)} mi · ${est.tiles.toLocaleString()} tiles · about ${Math.round(est.mb)} MB${parcels}` + (tooBig ? ' — too big, zoom in or lower detail' : '');
  $('dlStart').disabled = tooBig || !dlLayers().length || !!dlAbort;
}
async function renderAreas() {
  const areas = (await db.all('areas')).sort((a, b) => b.created - a.created);
  const ul = $('areaList'); ul.innerHTML = '';
  if (!areas.length) ul.innerHTML = '<li class="muted small">Nothing saved yet.</li>';
  for (const a of areas) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow"><b></b><small>${[...new Set(a.layers.map(l => LAYERS[l] ? LAYERS[l].name.replace(/ \(.*\)/, '') : l))].join(', ')} · ${Math.round(a.bytes / 1048576)} MB${a.failed ? ` · ${a.failed} tiles missing` : ''}</small></span><button class="btn small">View</button><button class="btn small danger-text">Delete</button>`;
    li.querySelector('b').textContent = a.name;
    const [view, del] = li.querySelectorAll('button');
    view.addEventListener('click', () => { follow = false; map.fitBounds([[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]], { padding: 30 }); });
    del.addEventListener('click', async () => {
      if (del.textContent === 'Delete') { del.textContent = 'Confirm'; return; }
      del.disabled = true; del.textContent = '…';
      await deleteArea(a);
      storedParcels = await loadAllStoredParcels(); refreshParcels();
      renderAreas();
    });
    ul.appendChild(li);
  }
  const si = await storageInfo();
  $('storageText').textContent = si ? `Using ${Math.round(si.usedMB)} MB of ${Math.round(si.quotaMB).toLocaleString()} MB available${si.persisted ? '' : ' · storage not locked in yet (install to home screen)'}` : '';
}
function openDownload() {
  openSheet('sheetDownload', { backdrop: false });
  $('dlProgressWrap').classList.toggle('hidden', !dlAbort);
  requestAnimationFrame(updateDlBox);
  renderAreas();
}
$('menuDownload').addEventListener('click', openDownload);
['dlTopo', 'dlSat', 'dlContours', 'dlRoads', 'dlWater', 'dlBlm', 'dlParcels', 'dlMaxZ'].forEach(id => $(id).addEventListener('change', updateDlBox));
$('dlCancel').addEventListener('click', () => { if (dlAbort) { dlAbort.abort(); } else closeSheets(); });
$('dlStart').addEventListener('click', async () => {
  if (!online && !navigator.onLine) { toast('You need a connection to download'); return; }
  const bbox = dlBBox || visibleBBox();
  const layers = dlLayers();
  const maxZ = +$('dlMaxZ').value;
  const name = $('dlName').value.trim() || `Area ${new Date().toLocaleDateString()}`;
  await requestPersist();
  dlAbort = new AbortController();
  $('dlStart').disabled = true; $('dlCancel').textContent = 'Cancel';
  $('dlProgressWrap').classList.remove('hidden');
  const setP = (pct, text) => { $('dlBar').style.width = `${pct}%`; $('dlProgressText').textContent = text; };
  try {
    const area = await downloadArea({ name, bbox, layers, maxZ }, p => {
      setP(p.done / p.total * 100, `${p.done.toLocaleString()} / ${p.total.toLocaleString()} tiles · ${Math.round(p.bytes / 1048576)} MB${p.failed ? ` · ${p.failed} failed` : ''}`);
    }, dlAbort.signal);
    if ($('dlWater').checked) {
      setP(100, 'Downloading rivers and lakes…');
      try {
        const feats = await fetchWater(bbox, { max: 40000, signal: dlAbort.signal, onProgress: n => setP(100, `Rivers and lakes: ${n.toLocaleString()}`) });
        await saveAreaWater(area.id, feats);
        storedWater = await loadAllStoredWater(); refreshWater();
      } catch (e) { if (e.name === 'AbortError') throw e; toast('Maps saved, but rivers and lakes failed: ' + e.message, 5000); }
    }
    if ($('dlParcels').checked && statesFor(bbox).length) {
      setP(100, 'Downloading parcel owners…');
      try {
        const feats = await fetchParcels(bbox, { max: 25000, signal: dlAbort.signal, onProgress: n => setP(100, `Parcels: ${n.toLocaleString()}`) });
        await saveAreaParcels(area.id, feats);
        storedParcels = await loadAllStoredParcels(); refreshParcels();
      } catch (e) { if (e.name === 'AbortError') throw e; toast('Maps saved, but parcels failed: ' + e.message, 5000); }
    }
    toast(`Saved "${name}" for offline use${area.failed ? ` (${area.failed} tiles failed, try again to fill gaps)` : ''}`, 4000);
    $('dlName').value = '';
  } catch (e) {
    toast(e.name === 'AbortError' ? 'Download cancelled' : `Download failed: ${e.message}`);
  } finally {
    dlAbort = null;
    $('dlCancel').textContent = 'Close';
    $('dlProgressWrap').classList.add('hidden');
    updateDlBox(); renderAreas();
  }
});

// ---------------- diagnostics ----------------
function renderDiag() {
  const names = { ...Object.fromEntries(Object.entries(LAYERS).map(([k, v]) => [k, v.name])), water: 'Rivers & lakes' };
  const rows = Object.entries(tileStats);
  $('diagList').innerHTML = rows.length ? '' : '<p class="muted small">No map tiles loaded yet.</p>';
  for (const [id, s] of rows) {
    const d = document.createElement('div');
    const ago = s.lastErrTime ? `${Math.round((Date.now() - s.lastErrTime) / 60000)} min ago` : '';
    d.innerHTML = `<span><b></b>${s.lastErr ? '<span class="err"></span>' : ''}</span><span>${s.ok} new · ${s.cached} saved · ${s.fail} failed</span>`;
    d.querySelector('b').textContent = names[id] || id;
    if (s.lastErr) d.querySelector('.err').textContent = `${s.lastErr} ${ago}`;
    $('diagList').appendChild(d);
  }
}
function reloadAllLayers() {
  for (const id of ['topo', 'sat', 'naip2', 'contour2', 'roads', 'mvum', 'blm']) { const s = map.getSource(id); if (s && s.setTiles) s.setTiles([tileTemplate(id)]); }
  viewWater.clear(); loadViewWater(); loadViewParcels();
}
$('reloadLayersBtn').addEventListener('click', () => { reloadAllLayers(); toast('Reloading map layers'); });
$('clearCacheBtn').addEventListener('click', async () => {
  await clearBrowseCache();
  reloadAllLayers();
  toast('Browsing cache cleared');
});
document.querySelectorAll('#handSeg button').forEach(b => b.addEventListener('click', () => { S.hand = b.dataset.hand; save(); applyHand(); }));

// ---------------- menu / settings ----------------
$('menuBtn').addEventListener('click', () => {
  $('setContacts').value = S.contacts; $('setName').value = S.name; $('setDecl').value = S.decl;
  $('setUnits').value = S.units; $('setWake').checked = S.wake;
  renderDiag(); applyHand();
  $('setIcon').innerHTML = TYPES.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
  $('setIcon').value = typeById(S.defaultIcon).id;
  $('setColor').innerHTML = `<option value="">Icon's own color</option>` + COLORS.map(c => `<option value="${c.hex}">${c.name}</option>`).join('');
  $('setColor').value = S.defaultColor || '';
  $('compassPermBtn').textContent = sensors.magHeading != null ? 'Compass working ✓' : 'Enable compass';
  openSheet('sheetMenu');
});
$('setContacts').addEventListener('change', e => { S.contacts = e.target.value; save(); });
$('setName').addEventListener('change', e => { S.name = e.target.value.trim(); save(); });
$('setDecl').addEventListener('change', e => { const v = parseFloat(e.target.value); S.decl = isFinite(v) ? v : 0; save(); updateCoordBar(); });
$('setUnits').addEventListener('change', e => { S.units = e.target.value; save(); toast('Units change fully after reopening the app'); updateCoordBar(); updateNav(); });
$('setColor').addEventListener('change', e => { S.defaultColor = e.target.value || null; save(); });
$('setIcon').addEventListener('change', e => { S.defaultIcon = e.target.value; save(); toast(`New waypoints start as ${typeById(S.defaultIcon).name}`); });
$('setWake').addEventListener('change', e => { S.wake = e.target.checked; save(); keepAwake(); });
$('compassPermBtn').addEventListener('click', async () => {
  const ok = await startCompass();
  setTimeout(() => { $('compassPermBtn').textContent = sensors.magHeading != null ? 'Compass working ✓' : ok ? 'No compass reading yet' : 'Compass blocked'; }, 1200);
});

// ---------------- wake lock ----------------
let wakeLock = null;
async function keepAwake() {
  try {
    if ((S.wake || S.rec) && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    } else if (!S.wake && !S.rec && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { }
}
document.addEventListener('visibilitychange', keepAwake);

// ---------------- panic ----------------
function renderPanic() {
  const c = panicCoords(sensors.fix, S.units);
  $('panicCoords').textContent = c.main; $('panicCoords2').textContent = c.sub; $('panicAlt').textContent = c.alt;
  const hasContacts = providers[0].available(S);
  $('panicHint').textContent = hasContacts
    ? 'Slide all the way right, then keep holding for 3 seconds. Let go to cancel.'
    : 'No emergency contacts set. Add them in Menu → Settings. You can still call 911 below.';
  $('slideTrack').classList.toggle('hidden', !hasContacts);
}
$('sosBtn').addEventListener('click', () => {
  closeSheets();
  $('panicSent').classList.add('hidden');
  renderPanic();
  $('panicView').classList.remove('hidden');
});
$('panicClose').addEventListener('click', () => $('panicView').classList.add('hidden'));
setupSlider({
  track: $('slideTrack'), knob: $('slideKnob'), fill: $('slideFill'), label: $('slideLabel'),
  onFire: () => {
    const msg = buildMessage(sensors.fix, S.name, S.units);
    logPanic({ time: Date.now(), fix: sensors.fix, message: msg });
    for (const p of providers) if (p.available(S)) p.send(msg, S);
    $('panicSent').classList.remove('hidden');
  },
});

// ---------------- tracks & grid search ----------------
let tracks = [];
let recTrack = null, recDirty = 0, recLastSave = 0, trackRedrawTimer = null, trkOpenId = null;
const isMetric = () => S.units === 'metric';
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function fmtArea(m2) {
  if (m2 == null) return '—';
  return isMetric() ? `${(m2 / 10000).toFixed(m2 < 100000 ? 2 : 1)} ha` : `${(m2 / 4046.86).toFixed(m2 < 40468 ? 2 : 1)} ac`;
}
function fmtSpeed(mps) {
  if (mps == null) return '—';
  return isMetric() ? `${(mps * 3.6).toFixed(1)} km/h` : `${(mps * 2.23694).toFixed(1)} mph`;
}
function refreshTracks() {
  const f = T.trackFeatures(tracks);
  const src = map.getSource('tracks'), dots = map.getSource('searchdots');
  if (src) src.setData(f.lines);
  if (dots) dots.setData(f.dots);
}
function scheduleTrackRedraw() {
  if (trackRedrawTimer) return;
  trackRedrawTimer = setTimeout(() => { trackRedrawTimer = null; refreshTracks(); }, 1500);
}
async function persistRec(force = false) {
  if (!recTrack) return;
  if (force || recDirty >= 10 || Date.now() - recLastSave > 15000) {
    recDirty = 0; recLastSave = Date.now();
    await T.saveTrack(recTrack);
  }
}
function recordFix(f) {
  if (!recTrack || !S.rec || S.rec.paused || !f) return;
  const seg = recTrack.segments[recTrack.segments.length - 1];
  if (!T.acceptFix(recTrack, f, seg[seg.length - 1])) return;
  seg.push([+f.lon.toFixed(6), +f.lat.toFixed(6), f.alt != null ? Math.round(f.alt * 10) / 10 : null, f.time, Math.round(f.acc)]);
  recDirty++;
  persistRec();
  scheduleTrackRedraw();
}
function updateRecUI() {
  const on = !!(S.rec && recTrack);
  $('recBtn').classList.toggle('recording', on);
  $('recChip').classList.toggle('hidden', !on);
  $('recIdle').classList.toggle('hidden', on);
  $('recActive').classList.toggle('hidden', !on);
  if (!on) return;
  const st = T.trackStats(recTrack);
  const live = recTrack.kind === 'search';
  $('recChip').classList.toggle('search', live);
  const time = fmtDur((Date.now() - recTrack.created) / 1000);
  $('recChipText').textContent = `${S.rec.paused ? 'PAUSED' : live ? 'SEARCH' : 'REC'} ${G.fmtDistance(st.dist, S.units)} · ${live ? fmtArea(st.area) : time}`;
  $('recLiveName').textContent = recTrack.name;
  $('recLiveStats').textContent = live
    ? `${recTrack.widthYd} yd wide · ${fmtArea(st.area)} covered · ${G.fmtDistance(st.dist, S.units)} walked · ${time}`
    : `${G.fmtDistance(st.dist, S.units)} · ${G.fmtElevDelta(st.gain, S.units)} climb · ${time}`;
  $('recPause').textContent = S.rec.paused ? 'Resume' : 'Pause';
}
setInterval(() => { if (S.rec) updateRecUI(); }, 1000);

async function startRecording(kind) {
  if (S.rec) return;
  const t = T.newTrack(kind, { name: $('recName').value.trim() || undefined, widthYd: S.searchWidthYd });
  tracks.unshift(t);
  recTrack = t;
  S.rec = { id: t.id, paused: false }; save();
  await T.saveTrack(t);
  $('recName').value = '';
  if (sensors.fix && Date.now() - sensors.fix.time < 15000) recordFix(sensors.fix);
  keepAwake(); updateRecUI(); renderTrackList(); refreshTracks();
  closeSheets();
  toast(kind === 'search' ? `Grid search started: ${t.widthYd} yd swath. Keep the app open.` : 'Recording track. Keep the app open.', 3500);
}
async function stopRecording() {
  if (!recTrack) return;
  recTrack.ended = Date.now();
  await persistRec(true);
  const st = T.trackStats(recTrack);
  const msg = recTrack.kind === 'search'
    ? `Saved: ${fmtArea(st.area)} searched, ${G.fmtDistance(st.dist, S.units)} walked`
    : `Saved: ${G.fmtDistance(st.dist, S.units)}, ${G.fmtElevDelta(st.gain, S.units)} climb`;
  recTrack = null; S.rec = null; save();
  keepAwake(); updateRecUI(); renderTrackList(); refreshTracks();
  toast(msg, 4000);
}
function trackSummary(t) {
  const st = T.trackStats(t);
  if (t.kind === 'search') return `${t.widthYd} yd · ${fmtArea(st.area)} · ${G.fmtDistance(st.dist, S.units)}`;
  return `${G.fmtDistance(st.dist, S.units)} · ${G.fmtElevDelta(st.gain, S.units)} · ${fmtDur(st.elapsed)}`;
}
function renderTrackList() {
  const ul = $('trackList');
  ul.innerHTML = '';
  if (!tracks.length) { ul.innerHTML = '<li class="muted small">No tracks yet. Record one below, or start a grid search to paint where you have looked.</li>'; return; }
  // Newest at the bottom, nearest your thumb.
  for (const t of [...tracks].reverse()) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="trk-swatch ${t.kind}" style="background:${t.color}"></span><span class="grow"><b></b><small></small></span><button class="btn small trk-eye"></button>`;
    li.querySelector('b').textContent = (S.rec && S.rec.id === t.id ? '● ' : '') + t.name;
    li.querySelector('small').textContent = `${t.kind === 'search' ? 'Grid search' : 'Track'} · ${new Date(t.created).toLocaleDateString()} · ${trackSummary(t)}`;
    const eye = li.querySelector('.trk-eye');
    eye.textContent = t.hidden ? 'Show' : 'Hide';
    eye.addEventListener('click', async ev => { ev.stopPropagation(); t.hidden = !t.hidden; await T.saveTrack(t); refreshTracks(); renderTrackList(); });
    li.addEventListener('click', () => openTrack(t.id));
    ul.appendChild(li);
  }
  const body = ul.closest('.sheet-body');
  requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
}
function renderWidthChips() {
  const box = $('widthChips');
  box.innerHTML = '';
  for (const w of [15, 20, 30, 50, 75, 100]) {
    const b = document.createElement('button');
    b.textContent = `${w} yd`;
    b.classList.toggle('on', S.searchWidthYd === w);
    b.addEventListener('click', () => { S.searchWidthYd = w; save(); renderWidthChips(); });
    box.appendChild(b);
  }
}
function openTrack(id) {
  const t = tracks.find(x => x.id === id); if (!t) return;
  trkOpenId = id;
  $('trkName').value = t.name;
  const st = T.trackStats(t);
  const cells = [
    ['Distance', G.fmtDistance(st.dist, S.units)],
    ['Climb', G.fmtElevDelta(st.gain, S.units)],
    ['Descent', st.loss ? G.fmtElevDelta(-st.loss, S.units) : '—'],
    ['Total time', fmtDur(st.elapsed)],
    ['Moving time', fmtDur(st.moving)],
    ['Avg moving', fmtSpeed(st.avgSpeed)],
    ['High point', G.fmtElev(st.maxAlt, S.units)],
    ['Low point', G.fmtElev(st.minAlt, S.units)],
    t.kind === 'search' ? ['Area searched', fmtArea(st.area)] : ['GPS points', String(st.points)],
  ];
  $('trkStats').innerHTML = cells.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  const box = $('trkColors');
  box.innerHTML = '';
  for (const c of [...T.TRACK_COLORS, T.SEARCH_COLOR, '#F2F1EA']) {
    const b = document.createElement('button');
    b.className = 'swatch'; b.style.background = c; b.setAttribute('aria-label', 'Track color');
    b.classList.toggle('on', t.color === c);
    b.addEventListener('click', async () => { t.color = c; await T.saveTrack(t); refreshTracks(); openTrack(id); });
    box.appendChild(b);
  }
  $('trkDelete').textContent = 'Delete';
  openSheet('sheetTrack');
}
function trackBounds(t) {
  const pts = t.segments.flat();
  if (!pts.length) return null;
  const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
  return [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
}
$('recBtn').addEventListener('click', () => { renderWidthChips(); renderTrackList(); updateRecUI(); openSheet('sheetRec'); });
$('recChip').addEventListener('click', () => $('recBtn').click());
$('startTrack').addEventListener('click', () => startRecording('track'));
$('startSearch').addEventListener('click', () => startRecording('search'));
$('recPause').addEventListener('click', async () => {
  if (!S.rec) return;
  S.rec.paused = !S.rec.paused; save();
  if (!S.rec.paused) recTrack.segments.push([]); // resume starts a new piece, no straight line across the gap
  await persistRec(true); updateRecUI();
});
$('recStop').addEventListener('click', e => {
  if (e.target.textContent !== 'Tap to confirm') { e.target.textContent = 'Tap to confirm'; setTimeout(() => { e.target.textContent = 'Stop & save'; }, 4000); return; }
  e.target.textContent = 'Stop & save';
  stopRecording();
});
$('trkName').addEventListener('change', async e => { const t = tracks.find(x => x.id === trkOpenId); if (t && e.target.value.trim()) { t.name = e.target.value.trim(); await T.saveTrack(t); } });
$('trkShow').addEventListener('click', async () => {
  const t = tracks.find(x => x.id === trkOpenId); if (!t) return;
  t.hidden = false; await T.saveTrack(t); refreshTracks();
  const b = trackBounds(t); closeSheets();
  if (b) { follow = false; map.fitBounds(b, { padding: 60, maxZoom: 17 }); }
});
$('trkHide').addEventListener('click', async () => { const t = tracks.find(x => x.id === trkOpenId); if (t) { t.hidden = true; await T.saveTrack(t); refreshTracks(); closeSheets(); } });
$('trkShare').addEventListener('click', async () => {
  const t = tracks.find(x => x.id === trkOpenId); if (!t) return;
  const file = new File([T.trackGPX(t)], `${t.name.replace(/[^\w\- ]+/g, '').trim() || 'track'}.gpx`, { type: 'application/gpx+xml' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: t.name }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
});
$('trkDelete').addEventListener('click', async e => {
  if (e.target.textContent === 'Delete') { e.target.textContent = 'Tap to confirm'; return; }
  if (S.rec && S.rec.id === trkOpenId) { toast('Stop recording first'); return; }
  tracks = tracks.filter(x => x.id !== trkOpenId);
  await T.deleteTrack(trkOpenId); refreshTracks(); closeSheets(); toast('Track deleted');
});
async function initTracks() {
  tracks = await T.allTracks();
  if (S.rec) {
    recTrack = tracks.find(t => t.id === S.rec.id) || null;
    if (!recTrack) { S.rec = null; save(); }
    else { recTrack.segments.push([]); toast(`Still recording "${recTrack.name}"`, 3000); keepAwake(); }
  }
  refreshTracks(); updateRecUI();
}

// ---------------- network / startup ----------------
window.addEventListener('online', () => { online = true; updateStatus(); reloadAllLayers(); });
window.addEventListener('offline', () => { online = false; updateStatus(); });

// MapLibre opens the credits box on its own at start-up; close it once the map settles.
map.on('load', async () => {
  applyLayers();
  await addIconsToMap(map);
  await loadWaypoints();
  storedParcels = await loadAllStoredParcels();
  refreshParcels();
  initUnits();
  storedWater = await loadAllStoredWater(); refreshWater();
  await initTracks();
  if (S.nav && navTarget()) updateNav(); else S.nav = null;
  loadViewParcels();
  loadViewWater();
});

startGPS();
if (!compassNeedsPermission()) startCompass();
keepAwake();
updateStatus(); updateCoordBar();
setInterval(updateStatus, 10000);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// First tap anywhere enables the iOS compass prompt once.
if (compassNeedsPermission()) {
  const once = () => { startCompass(); window.removeEventListener('touchend', once); };
  window.addEventListener('touchend', once);
}
