// Geodesy and formatting helpers.
const R = 6371008.8; // mean earth radius, m
const toRad = d => d * Math.PI / 180;
const toDeg = r => r * 180 / Math.PI;

export function distanceM(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Initial true bearing from point 1 to point 2, 0..360
export function bearingDeg(lat1, lon1, lat2, lon2) {
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export const norm360 = d => ((d % 360) + 360) % 360;
export const norm180 = d => { const n = norm360(d); return n > 180 ? n - 360 : n; };

export function cardinal(deg) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(norm360(deg) / 22.5) % 16];
}

// Circle polygon (for accuracy ring)
export function circlePolygon(lat, lon, radiusM, steps = 48) {
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const b = toRad((i / steps) * 360);
    const d = radiusM / R;
    const la1 = toRad(lat), lo1 = toRad(lon);
    const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
    const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
    coords.push([toDeg(lo2), toDeg(la2)]);
  }
  return { type: 'Polygon', coordinates: [coords] };
}

// ---------- formatting ----------
export function fmtDistance(m, units) {
  if (m == null || !isFinite(m)) return '—';
  if (units === 'metric') return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
  const ft = m * 3.28084;
  if (ft < 1000) return `${Math.round(ft / 10) * 10} ft`;
  const mi = m / 1609.344;
  return `${mi.toFixed(mi < 10 ? 2 : 1)} mi`;
}

export function fmtElev(m, units) {
  if (m == null || !isFinite(m)) return '—';
  return units === 'metric' ? `${Math.round(m).toLocaleString()} m` : `${Math.round(m * 3.28084).toLocaleString()} ft`;
}

export function fmtElevDelta(m, units) {
  if (m == null || !isFinite(m)) return '—';
  const v = units === 'metric' ? Math.round(m) : Math.round(m * 3.28084);
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toLocaleString()} ${units === 'metric' ? 'm' : 'ft'}`;
}

export function fmtDD(lat, lon) {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

function dms(v, pos, neg) {
  const h = v >= 0 ? pos : neg;
  v = Math.abs(v);
  const d = Math.floor(v);
  const mFloat = (v - d) * 60;
  const m = Math.floor(mFloat);
  const s = ((mFloat - m) * 60).toFixed(1);
  return `${d}°${String(m).padStart(2, '0')}'${String(s).padStart(4, '0')}"${h}`;
}
export function fmtDMS(lat, lon) { return `${dms(lat, 'N', 'S')} ${dms(lon, 'E', 'W')}`; }

function ddm(v, pos, neg) {
  const h = v >= 0 ? pos : neg;
  v = Math.abs(v);
  const d = Math.floor(v);
  return `${h}${d}° ${((v - d) * 60).toFixed(3)}'`;
}
export function fmtDDM(lat, lon) { return `${ddm(lat, 'N', 'S')} ${ddm(lon, 'E', 'W')}`; }

// WGS84 -> UTM
export function toUTM(lat, lon) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  let zone = Math.floor((lon + 180) / 6) + 1;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
  const lon0 = toRad((zone - 1) * 6 - 180 + 3);
  const phi = toRad(lat), lam = toRad(lon);
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (lam - lon0);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi
    - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi)
    - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const easting = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
  let northing = k0 * (M + N * Math.tan(phi) * (A ** 2 / 2 + (5 - T + 9 * C + 4 * C ** 2) * A ** 4 / 24 + (61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6 / 720));
  if (lat < 0) northing += 10000000;
  const bands = 'CDEFGHJKLMNPQRSTUVWXX';
  const band = bands[Math.max(0, Math.min(20, Math.floor((lat + 80) / 8)))];
  return { zone, band, easting, northing };
}
export function fmtUTM(lat, lon) {
  const u = toUTM(lat, lon);
  return `${u.zone}${u.band} ${Math.round(u.easting)}E ${Math.round(u.northing)}N`;
}

export const COORD_FORMATS = ['dd', 'ddm', 'dms', 'utm'];
export function fmtCoord(lat, lon, format) {
  if (lat == null) return '—';
  switch (format) {
    case 'dms': return fmtDMS(lat, lon);
    case 'ddm': return fmtDDM(lat, lon);
    case 'utm': return fmtUTM(lat, lon);
    default: return fmtDD(lat, lon);
  }
}

// Rough hiking time: 2 mph plus 30 min per 1,000 ft of climb.
export function etaMinutes(distM, climbM) {
  const flat = (distM / 1609.344) / 2 * 60;
  const climb = Math.max(0, climbM || 0) * 3.28084 / 1000 * 30;
  return Math.round(flat + climb);
}
export function fmtMinutes(min) {
  if (min == null || !isFinite(min)) return '—';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}
