// Emergency SOS. Slide-and-hold to trigger; then hand off to providers.
// V1 provider: a pre-filled text to emergency contacts through Messages.
// Later providers (Garmin inReach, satellite messaging) plug in here.
import { fmtDD, fmtDDM, fmtUTM, fmtElev } from './geo.js';

const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function buildMessage(fix, name, units) {
  const who = name ? `${name} needs help` : 'I need help';
  if (!fix) return `SOS: ${who}. My phone has no GPS fix yet.`;
  const t = new Date(fix.time || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `SOS: ${who}. Location ${fmtDD(fix.lat, fix.lon)} (±${Math.round(fix.acc)} m), ` +
    `UTM ${fmtUTM(fix.lat, fix.lon)}, elev ${fmtElev(fix.alt, units)}, at ${t}. ` +
    `Map: https://maps.google.com/?q=${fix.lat.toFixed(6)},${fix.lon.toFixed(6)}`;
}

export const providers = [
  {
    id: 'sms',
    name: 'Text emergency contacts',
    available: settings => (settings.contacts || '').replace(/[^0-9+,]/g, '').length > 0,
    send(message, settings) {
      const nums = settings.contacts.split(',').map(s => s.replace(/[^0-9+]/g, '')).filter(Boolean);
      const body = encodeURIComponent(message);
      const href = isIOS ? `sms:/open?addresses=${nums.join(',')}&body=${body}` : `sms:${nums.join(',')}?body=${body}`;
      window.location.href = href;
      return true;
    },
  },
  // { id: 'garmin', ... }  — V2
];

export function logPanic(entry) {
  try {
    const log = JSON.parse(localStorage.getItem('panicLog') || '[]');
    log.push(entry);
    localStorage.setItem('panicLog', JSON.stringify(log.slice(-20)));
  } catch { }
}

// Slide-to-arm, hold-to-fire control.
export function setupSlider({ track, knob, fill, label, holdMs = 3000, onFire }) {
  let dragging = false, startX = 0, maxX = 0, x = 0, holdTimer = null, countdown = null, armed = false;
  const reset = () => {
    dragging = false; armed = false; x = 0;
    clearTimeout(holdTimer); clearInterval(countdown);
    knob.style.transform = 'translateX(0)'; fill.style.width = '0';
    label.textContent = 'Slide to send SOS →';
    knob.setAttribute('aria-valuenow', '0');
  };
  const setX = v => {
    x = Math.max(0, Math.min(maxX, v));
    knob.style.transform = `translateX(${x}px)`;
    fill.style.width = `${x + knob.offsetWidth}px`;
    knob.setAttribute('aria-valuenow', String(Math.round(x / maxX * 100)));
  };
  const arm = () => {
    if (armed) return;
    armed = true;
    let left = Math.ceil(holdMs / 1000);
    label.textContent = `Keep holding… ${left}`;
    if (navigator.vibrate) navigator.vibrate(60);
    countdown = setInterval(() => { left--; if (left > 0) label.textContent = `Keep holding… ${left}`; }, 1000);
    holdTimer = setTimeout(() => {
      clearInterval(countdown);
      label.textContent = 'Sending…';
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      dragging = false;
      onFire();
      setTimeout(reset, 1500);
    }, holdMs);
  };
  const disarm = () => { armed = false; clearTimeout(holdTimer); clearInterval(countdown); label.textContent = 'Slide to send SOS →'; };

  knob.addEventListener('pointerdown', e => {
    dragging = true; startX = e.clientX - x;
    maxX = track.clientWidth - knob.offsetWidth - 8;
    knob.setPointerCapture(e.pointerId);
  });
  knob.addEventListener('pointermove', e => {
    if (!dragging) return;
    setX(e.clientX - startX);
    if (x >= maxX * 0.97) arm(); else if (armed) disarm();
  });
  const end = () => { if (dragging) reset(); };
  knob.addEventListener('pointerup', end);
  knob.addEventListener('pointercancel', end);
  return { reset };
}

export function panicCoords(fix, units) {
  if (!fix) return { main: 'No GPS fix yet', sub: 'Move to open sky and wait', alt: '' };
  return {
    main: fmtDD(fix.lat, fix.lon),
    sub: `${fmtDDM(fix.lat, fix.lon)} · UTM ${fmtUTM(fix.lat, fix.lon)}`,
    alt: `Elevation ${fmtElev(fix.alt, units)} · ±${Math.round(fix.acc)} m`,
  };
}
