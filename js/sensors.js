// GPS and compass.
import { norm360 } from './geo.js';

export const sensors = {
  fix: null,            // {lat, lon, alt, acc, altAcc, speed, course, time}
  magHeading: null,     // degrees from magnetic north
  compassSource: null,  // 'ios' | 'absolute' | null
  listeners: new Set(),
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit(kind) { for (const fn of this.listeners) fn(kind); },
};

let watchId = null;
export function startGPS() {
  if (!('geolocation' in navigator)) { sensors.emit('gps-unavailable'); return; }
  if (watchId != null) return;
  watchId = navigator.geolocation.watchPosition(pos => {
    const c = pos.coords;
    sensors.fix = {
      lat: c.latitude, lon: c.longitude, acc: c.accuracy,
      alt: c.altitude, altAcc: c.altitudeAccuracy,
      speed: c.speed, course: c.heading, time: pos.timestamp,
    };
    sensors.emit('fix');
  }, err => {
    sensors.gpsError = err;
    sensors.emit('gps-error');
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}

// Smooth heading changes so the arrow doesn't jitter.
let smoothed = null;
function pushHeading(h) {
  if (h == null || isNaN(h)) return;
  if (smoothed == null) smoothed = h;
  else {
    let d = h - smoothed;
    if (d > 180) d -= 360; if (d < -180) d += 360;
    smoothed = norm360(smoothed + d * 0.25);
  }
  sensors.magHeading = smoothed;
  sensors.emit('heading');
}

function screenAngle() {
  return (screen.orientation && screen.orientation.angle) || window.orientation || 0;
}

function onIOS(e) {
  if (e.webkitCompassHeading != null) {
    sensors.compassSource = 'ios';
    pushHeading(norm360(e.webkitCompassHeading + screenAngle()));
  }
}
function onAbsolute(e) {
  if (e.alpha == null) return;
  sensors.compassSource = sensors.compassSource || 'absolute';
  if (sensors.compassSource !== 'absolute') return;
  pushHeading(norm360(360 - e.alpha + screenAngle()));
}

let compassStarted = false;
export function compassNeedsPermission() {
  return typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
}

// Must be called from a tap on iOS.
export async function startCompass() {
  if (compassStarted) return true;
  try {
    if (compassNeedsPermission()) {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') return false;
    }
  } catch { return false; }
  compassStarted = true;
  if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onAbsolute);
  window.addEventListener('deviceorientation', onIOS);
  return true;
}

// True heading = magnetic + declination (east positive).
export function trueHeading(declination) {
  if (sensors.magHeading == null) return null;
  return norm360(sensors.magHeading + (declination || 0));
}
