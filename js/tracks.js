// Recorded tracks and grid searches: storage, statistics, map features, GPX.
import { db, uid } from './db.js';
import { distanceM } from './geo.js';

// A point is [lon, lat, altMeters|null, timeMs, accuracyMeters]
export const YD = 0.9144;
export const TRACK_COLORS = ['#FF6B1A', '#2B7FE0', '#E83E8C', '#8E5BD9', '#FFD23F', '#1FA7B8', '#E03A3A'];
export const SEARCH_COLOR = '#3DDC84';

export async function allTracks() {
  return (await db.all('tracks')).sort((a, b) => b.created - a.created);
}
export const saveTrack = t => db.put('tracks', t);
export const deleteTrack = id => db.del('tracks', id);

export function newTrack(kind, { name, widthYd = 30, color } = {}) {
  const now = Date.now();
  const label = new Date(now).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return {
    id: uid(), kind, // 'track' | 'search'
    name: name || `${kind === 'search' ? 'Grid search' : 'Track'} ${label}`,
    widthYd: kind === 'search' ? widthYd : null,
    color: color || (kind === 'search' ? SEARCH_COLOR : TRACK_COLORS[Math.floor(Math.random() * TRACK_COLORS.length)]),
    created: now, ended: null, hidden: false,
    segments: [[]], // a new segment starts after each pause
  };
}

// Decide whether a GPS fix is worth adding to the track.
export function acceptFix(track, fix, lastPt) {
  const maxAcc = track.kind === 'search' ? 25 : 40;
  if (fix.acc > maxAcc) return false;
  if (!lastPt) return true;
  const d = distanceM(lastPt[1], lastPt[0], fix.lat, fix.lon);
  const dt = (fix.time - lastPt[3]) / 1000;
  // Ignore jitter while standing still; always log at least every 60 s.
  return d >= Math.max(4, fix.acc * 0.5) || dt >= 60;
}

// ---------- statistics ----------
const GAIN_THRESHOLD = 5; // meters; GPS altitude is noisy, so small wiggles don't count as climbing

export function trackStats(t) {
  let dist = 0, gain = 0, loss = 0, moving = 0, minAlt = Infinity, maxAlt = -Infinity, points = 0;
  let first = null, last = null;
  for (const seg of t.segments) {
    let ref = null; // altitude reference for gain/loss with hysteresis
    for (let i = 0; i < seg.length; i++) {
      const p = seg[i];
      points++;
      if (!first) first = p;
      last = p;
      if (p[2] != null) {
        minAlt = Math.min(minAlt, p[2]); maxAlt = Math.max(maxAlt, p[2]);
        if (ref == null) ref = p[2];
        else if (p[2] - ref >= GAIN_THRESHOLD) { gain += p[2] - ref; ref = p[2]; }
        else if (ref - p[2] >= GAIN_THRESHOLD) { loss += ref - p[2]; ref = p[2]; }
      }
      if (i > 0) {
        const q = seg[i - 1];
        const d = distanceM(q[1], q[0], p[1], p[0]);
        const dt = (p[3] - q[3]) / 1000;
        dist += d;
        if (dt > 0 && d / dt > 0.3 && d / dt < 8) moving += dt;
      }
    }
  }
  const elapsed = first && last ? (last[3] - first[3]) / 1000 : 0;
  return {
    dist, gain, loss, points, elapsed, moving,
    minAlt: isFinite(minAlt) ? minAlt : null, maxAlt: isFinite(maxAlt) ? maxAlt : null,
    avgSpeed: moving > 0 ? dist / moving : null,
    area: t.kind === 'search' ? coveredArea(t) : null,
  };
}

// Area painted by a grid search, in square meters: mark 3 m cells within half the width of the path.
export function coveredArea(t) {
  const half = (t.widthYd || 30) * YD / 2;
  const cell = 3;
  const pts = t.segments.flat();
  if (!pts.length) return 0;
  const lat0 = pts[0][1], lon0 = pts[0][0];
  const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 110540;
  const toXY = p => [(p[0] - lon0) * mx, (p[1] - lat0) * my];
  const cells = new Set();
  const stamp = (x, y) => {
    const r = Math.ceil(half / cell);
    const cx = Math.round(x / cell), cy = Math.round(y / cell);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if ((i * i + j * j) * cell * cell <= half * half) cells.add(`${cx + i},${cy + j}`);
    }
  };
  for (const seg of t.segments) {
    for (let i = 0; i < seg.length; i++) {
      const [x, y] = toXY(seg[i]);
      if (i === 0) { stamp(x, y); continue; }
      const [px, py] = toXY(seg[i - 1]);
      const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / (cell * 2)));
      for (let k = 1; k <= steps; k++) stamp(px + (x - px) * k / steps, py + (y - py) * k / steps);
    }
    if (cells.size > 400000) break; // safety for very long searches
  }
  return cells.size * cell * cell;
}

// ---------- map features ----------
// Tracks are lines. Grid-search swaths are painted with a heatmap layer: the map
// draws all the dots first and then shades the result evenly, so overlapping passes
// don't stack into darker streaks. Each dot's radius is half the search width,
// converted to screen pixels for every zoom level.
const M_PER_PX0 = 78271.517; // meters per CSS pixel at zoom 0 on the equator (MapLibre uses 512 px tiles)
export function trackFeatures(tracks) {
  const lines = [], dots = [];
  for (const t of tracks) {
    if (t.hidden) continue;
    const segs = t.segments.filter(s => s.length > 0);
    if (!segs.length) continue;
    for (const s of segs) {
      const c = s.map(p => [p[0], p[1]]);
      lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c.length > 1 ? c : [c[0], c[0]] }, properties: { id: t.id, kind: t.kind, color: t.color } });
    }
    if (t.kind !== 'search') continue;
    const half = (t.widthYd || 30) * YD / 2;
    const lat = segs[0][0][1];
    const r0 = half / (M_PER_PX0 * Math.cos(lat * Math.PI / 180));
    const props = { id: t.id, r0, r24: r0 * 2 ** 24 };
    const step = half / 3;
    for (const s of segs) {
      for (let i = 0; i < s.length; i++) {
        const p = s[i];
        if (i === 0) { dots.push(pt(p[0], p[1], props)); continue; }
        const q = s[i - 1];
        const d = distanceM(q[1], q[0], p[1], p[0]);
        const n = Math.max(1, Math.ceil(d / step));
        for (let k = 1; k <= n; k++) dots.push(pt(q[0] + (p[0] - q[0]) * k / n, q[1] + (p[1] - q[1]) * k / n, props));
      }
    }
  }
  return { lines: { type: 'FeatureCollection', features: lines }, dots: { type: 'FeatureCollection', features: dots } };
}
const pt = (lon, lat, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });

// ---------- GPX ----------
const esc = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
export function trackGPX(t) {
  const segs = t.segments.filter(s => s.length).map(s => '    <trkseg>\n' + s.map(p =>
    `      <trkpt lat="${p[1].toFixed(7)}" lon="${p[0].toFixed(7)}">${p[2] != null ? `<ele>${p[2].toFixed(1)}</ele>` : ''}<time>${new Date(p[3]).toISOString()}</time></trkpt>`
  ).join('\n') + '\n    </trkseg>').join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Elk Map" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${esc(t.name)}</name>
${t.kind === 'search' ? `    <desc>Grid search, ${t.widthYd} yd wide</desc>\n` : ''}${segs}
  </trk>
</gpx>
`;
}
