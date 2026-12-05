// Waypoint icons: original line glyphs on a colored round badge.
// Same badge is used on the map (as an image) and in lists/pickers (inline SVG).

const G = {
  pin: '<circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>',
  elk: '<path d="M12 18C9.5 14 7.5 10 6.5 4M12 18c2.5-4 4.5-8 5.5-14M7.6 9 4 7M8.7 12.3 5 11.8M16.4 9 20 7M15.3 12.3l3.7-.5"/><ellipse cx="12" cy="19" rx="2" ry="2.3" fill="currentColor" stroke="none"/>',
  bugle: '<path d="M4 10h3l5-4v12l-5-4H4z"/><path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11"/>',
  bed: '<ellipse cx="12" cy="13" rx="8" ry="5"/><path d="M7.5 13.5c2.5-2 6.5-2 9 0"/>',
  wallow: '<path d="M3.5 15c1.5-2 4-1 6-2s4-2 6.5-1 4.5 1.5 4.5 3.5-3.5 3.5-8.5 3.5S3 18 3.5 15z"/><path d="M8 9c1-1.3 2.5-1.3 3.5 0M13 7.5c1-1.3 2.5-1.3 3.5 0"/>',
  sign: '<path d="M12 21V3M12 6.5 9 4.5M12 8.5l3-2"/><path d="M9 11.5l6 1.5M9 14.5l6 1.5" stroke-width="2.6"/>',
  tracks: '<g fill="currentColor" stroke="none"><ellipse cx="7.3" cy="7" rx="1.4" ry="2.6" transform="rotate(-8 7.3 7)"/><ellipse cx="10.7" cy="7" rx="1.4" ry="2.6" transform="rotate(8 10.7 7)"/><ellipse cx="13.3" cy="16" rx="1.4" ry="2.6" transform="rotate(-8 13.3 16)"/><ellipse cx="16.7" cy="16" rx="1.4" ry="2.6" transform="rotate(8 16.7 16)"/></g>',
  scat: '<g fill="currentColor" stroke="none"><circle cx="8" cy="14" r="2.2"/><circle cx="13" cy="15.5" r="2.2"/><circle cx="11" cy="10" r="2.2"/><circle cx="16" cy="11" r="2"/></g>',
  trail: '<path d="M5 20c4-4 0-8 4-12s8-1 10-4" stroke-dasharray="2.5 3"/>',
  glass: '<circle cx="7" cy="15" r="3.2"/><circle cx="17" cy="15" r="3.2"/><path d="M10.2 15h3.6M4.5 12.5 6.5 6h3l1 6.5M19.5 12.5 17.5 6h-3l-1 6.5"/>',
  stand: '<path d="M8 21V10M14 21V10M8 14h6M8 18h6M5.5 10h11M12 10V5h4.5"/>',
  blind: '<path d="M3.5 19 12 6l8.5 13z"/><path d="M9.5 14.5h5"/>',
  cam: '<rect x="6" y="5" width="12" height="15" rx="2.5"/><circle cx="12" cy="13" r="3"/><path d="M9 8.3h1.5"/>',
  water: '<path d="M12 3.5c3 4.5 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-6.5 6-11z"/>',
  food: '<path d="M6 20c0-5 1-8 3-11M12 20V6M18 20c0-5-1-8-3-11M9 20c0-3-1-5-3-7M15 20c0-3 1-5 3-7"/>',
  camp: '<path d="M3 20 12 5l9 15z"/><path d="M12 20l-3-6h6z" fill="currentColor"/>',
  truck: '<path d="M2.5 16V8.5h11V16M13.5 10.5h4l3 3.5v2h-7"/><circle cx="6.5" cy="17" r="1.8"/><circle cx="17" cy="17" r="1.8"/>',
  parking: '<path d="M9 19V5h4.5a4 4 0 0 1 0 8H9"/>',
  gate: '<path d="M3.5 6v14M20.5 6v14M3.5 10h17M3.5 15h17M8 10v5M12 10v5M16 10v5"/>',
  kill: '<circle cx="12" cy="12" r="7"/><path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/>',
  blood: '<path d="M12 3.5c3 4.5 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-6.5 6-11z" fill="currentColor"/>',
  shed: '<path d="M6 20c2-6 6-10.5 12.5-14.5M9.5 14.8 5.5 12M12.8 11.2 11 6M16 8.2l1-4.2"/>',
  hazard: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17" r=".9" fill="currentColor"/>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" fill="currentColor"/>',
};

// id, label, badge color, glyph color, group
export const TYPES = [
  { id: 'pin',     name: 'Pin',         color: '#FF6B1A', ink: '#FFFFFF', group: 'General' },
  { id: 'star',    name: 'Favorite',    color: '#FFD23F', ink: '#3A2E00', group: 'General' },
  { id: 'hazard',  name: 'Hazard',      color: '#FF3B30', ink: '#FFFFFF', group: 'General' },
  { id: 'elk',     name: 'Elk seen',    color: '#C8102E', ink: '#FFFFFF', group: 'Elk' },
  { id: 'bugle',   name: 'Bugle',       color: '#C8102E', ink: '#FFFFFF', group: 'Elk' },
  { id: 'bed',     name: 'Bedding',     color: '#8E5BD9', ink: '#FFFFFF', group: 'Elk' },
  { id: 'wallow',  name: 'Wallow',      color: '#2B7FE0', ink: '#FFFFFF', group: 'Elk' },
  { id: 'sign',    name: 'Rub',         color: '#9A5B26', ink: '#FFFFFF', group: 'Sign' },
  { id: 'tracks',  name: 'Tracks',      color: '#9A5B26', ink: '#FFFFFF', group: 'Sign' },
  { id: 'scat',    name: 'Scat',        color: '#9A5B26', ink: '#FFFFFF', group: 'Sign' },
  { id: 'trail',   name: 'Game trail',  color: '#9A5B26', ink: '#FFFFFF', group: 'Sign' },
  { id: 'shed',    name: 'Shed',        color: '#C9A227', ink: '#2E2400', group: 'Sign' },
  { id: 'glass',   name: 'Glassing',    color: '#E0B000', ink: '#2E2400', group: 'Hunt' },
  { id: 'stand',   name: 'Stand',       color: '#E0B000', ink: '#2E2400', group: 'Hunt' },
  { id: 'blind',   name: 'Blind',       color: '#E0B000', ink: '#2E2400', group: 'Hunt' },
  { id: 'cam',     name: 'Trail cam',   color: '#56656D', ink: '#FFFFFF', group: 'Hunt' },
  { id: 'kill',    name: 'Kill / shot', color: '#1B1B1B', ink: '#FFFFFF', group: 'Hunt' },
  { id: 'blood',   name: 'Blood',       color: '#FFFFFF', ink: '#B00020', group: 'Hunt' },
  { id: 'water',   name: 'Water',       color: '#1FA7B8', ink: '#FFFFFF', group: 'Terrain' },
  { id: 'food',    name: 'Feed',        color: '#4C9A2A', ink: '#FFFFFF', group: 'Terrain' },
  { id: 'camp',    name: 'Camp',        color: '#2F7D32', ink: '#FFFFFF', group: 'Access' },
  { id: 'truck',   name: 'Truck',       color: '#F2F1EA', ink: '#1B1F1A', group: 'Access' },
  { id: 'parking', name: 'Parking',     color: '#2B5FB8', ink: '#FFFFFF', group: 'Access' },
  { id: 'gate',    name: 'Gate',        color: '#F2F1EA', ink: '#1B1F1A', group: 'Access' },
];
export const typeById = id => TYPES.find(t => t.id === id) || TYPES[0];

// Colors a waypoint can be set to. null = the icon's own color.
export const COLORS = [
  { hex: '#FF6B1A', name: 'Orange' }, { hex: '#C8102E', name: 'Red' }, { hex: '#E83E8C', name: 'Pink' },
  { hex: '#8E5BD9', name: 'Purple' }, { hex: '#2B7FE0', name: 'Blue' }, { hex: '#1FA7B8', name: 'Teal' },
  { hex: '#2F9E44', name: 'Green' }, { hex: '#9BC53D', name: 'Lime' }, { hex: '#FFD23F', name: 'Yellow' },
  { hex: '#9A5B26', name: 'Brown' }, { hex: '#1B1B1B', name: 'Black' }, { hex: '#F2F1EA', name: 'White' },
];
const isLight = hex => {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
};
const validColor = c => typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c) ? c.toUpperCase() : null;
export const imageId = (type, color) => { const c = validColor(color); return `wp-${typeById(type).id}${c ? '-' + c.slice(1) : ''}`; };

// Badge SVG: round disc, rim, glyph inside. color overrides the icon's own color.
export function badgeSVG(id, size = 28, color = null) {
  const base = typeById(id);
  const c = validColor(color);
  const t = c ? { ...base, color: c, ink: isLight(c) ? '#1B1F1A' : '#FFFFFF' } : base;
  const rim = isLight(t.color) ? '#1B1F1A' : '#FFFFFF';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">` +
    `<circle cx="16" cy="16" r="14.5" fill="${t.color}" stroke="${rim}" stroke-width="2.5"/>` +
    `<g transform="translate(4 4)" color="${t.ink}" fill="none" stroke="${t.ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${G[t.id] || G.pin}</g></svg>`;
}

// Add one badge (icon + color) to the map as an image, 2x for sharpness.
export async function ensureIcon(map, type, color) {
  const id = imageId(type, color);
  if (map.hasImage(id)) return id;
  const img = new Image(64, 64);
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(badgeSVG(type, 64, color));
  try { await img.decode(); } catch { return id; }
  if (!map.hasImage(id)) map.addImage(id, img, { pixelRatio: 2 });
  return id;
}
export async function addIconsToMap(map) {
  await Promise.all(TYPES.map(t => ensureIcon(map, t.id, null)));
}
