// Scene = intersection with its approaches (geometry in local metres) + traffic demand.
import { bearingToAngle, compass } from './geometry.js';

// Typical peak-hour flows per lane and direction when nothing is measured [veh/h]
export const CLASS_INFO = {
  motorway: { rank: 6, vol: 1200, speed: 100, label: 'motorway' },
  trunk: { rank: 5, vol: 800, speed: 80, label: 'trunk' },
  primary: { rank: 4, vol: 600, speed: 60, label: 'primary' },
  secondary: { rank: 3, vol: 420, speed: 50, label: 'secondary' },
  tertiary: { rank: 2, vol: 280, speed: 50, label: 'tertiary' },
  unclassified: { rank: 1, vol: 150, speed: 50, label: 'unclassified' },
  residential: { rank: 1, vol: 110, speed: 40, label: 'residential street' },
  living_street: { rank: 0, vol: 40, speed: 20, label: 'living street' },
  service: { rank: 0, vol: 50, speed: 30, label: 'service road' },
};
export const classInfo = (hw = '') => CLASS_INFO[hw.replace('_link', '')] || CLASS_INFO.unclassified;

export const TIME_FACTORS = {
  peak: { label: 'Peak hour (AM/PM)', f: 1.0 },
  day: { label: 'Daytime off-peak', f: 0.65 },
  night: { label: 'Night', f: 0.15 },
};

export function straightPath(bearing, len = 400) {
  const a = bearingToAngle(bearing);
  return [[0, 0], [Math.cos(a) * len, Math.sin(a) * len]];
}

export function finalizeApproach(a, i) {
  return {
    id: a.id ?? `a${i}`,
    name: a.name || `Approach ${compass(a.bearing)}`,
    dirName: compass(a.bearing),
    bearing: a.bearing,
    lanesIn: a.lanesIn ?? 1,
    lanesOut: a.lanesOut ?? 1,
    speed: a.speed ?? 50,
    volume: a.volume ?? 300,
    split: a.split || { L: 15, T: 70, R: 15 },
    heavy: a.heavy ?? 0.06,
    highway: a.highway || 'secondary',
    classRank: classInfo(a.highway).rank,
    path: a.path || straightPath(a.bearing),
    source: a.source || 'estimate',
    traffic: a.traffic || null,
    turns: a.turns || null,
    crosswalk: a.crosswalk || null,
    rightArrow: !!a.rightArrow,
    bays: a.bays || null,
    isNew: !!a.isNew,
  };
}

// Demo: a typical urban intersection (works offline)
export function demoScene() {
  const center = { lat: 44.8125, lng: 20.4612 };
  const aps = [
    { bearing: 2, name: 'Boulevard (north)', lanesIn: 2, lanesOut: 2, speed: 50, volume: 820, highway: 'primary', split: { L: 18, T: 67, R: 15 } },
    { bearing: 92, name: 'Street (east)', lanesIn: 1, lanesOut: 1, speed: 40, volume: 360, highway: 'tertiary', split: { L: 25, T: 50, R: 25 } },
    { bearing: 182, name: 'Boulevard (south)', lanesIn: 2, lanesOut: 2, speed: 50, volume: 760, highway: 'primary', split: { L: 15, T: 70, R: 15 } },
    { bearing: 272, name: 'Street (west)', lanesIn: 1, lanesOut: 1, speed: 40, volume: 300, highway: 'tertiary', split: { L: 30, T: 45, R: 25 } },
  ].map(finalizeApproach);
  return {
    center, approaches: aps, source: 'demo',
    existing: { type: 'priority', params: { stop: true } },
    title: 'Demo intersection',
  };
}

export function cloneScene(s) { return JSON.parse(JSON.stringify(s)); }

// Applies the proposal's edits to the scene: lane counts, arrows, speed, pedestrian crossings,
// supplementary green arrow, new streets (legs) and removed legs.
export function deriveScene(scene, design = {}) {
  const edits = { ...(design.edits || {}) };
  for (const [id, n] of Object.entries(design.lanes || {})) edits[id] = { lanesIn: n, ...(edits[id] || {}) };
  const newLegs = design.newLegs || [];
  if (!Object.keys(edits).length && !newLegs.length) return scene;
  const out = { ...scene, approaches: scene.approaches.map((a) => {
    const e = edits[a.id];
    if (!e) return a;
    const b = { ...a, ...e };
    if (e.removed) { b.lanesIn = 0; b.lanesOut = 0; }
    if (e.lanesIn != null && e.turns == null && e.lanesIn !== a.lanesIn) delete b.turns;
    return b;
  }).filter((a) => a.lanesIn + a.lanesOut > 0) };
  for (const n of newLegs) out.approaches.push(finalizeApproach({ ...n, ...(edits[n.id] || {}) }, out.approaches.length));
  return out;
}

// ---------------------------------------------------------------- daily profile
// Typical urban weekday: share of hourly traffic relative to the morning peak hour (= 1.0).
// Shape source: typical urban count profiles (two peaks, 7–9 and 15–18).
export const DEFAULT_PROFILE = [0.12, 0.07, 0.05, 0.05, 0.08, 0.22, 0.55, 0.92, 1.0, 0.82, 0.72, 0.74,
  0.78, 0.80, 0.86, 0.95, 0.99, 0.94, 0.80, 0.62, 0.46, 0.36, 0.27, 0.18];

export const hourLabel = (h) => `${String(h).padStart(2, '0')}–${String((h + 1) % 24).padStart(2, '0')} h`;

// Scene for a given hour. Source order (most accurate first):
//  1) a count for that hour and approach,
//  2) the nearest counted hour of that approach, scaled by the daily profile,
//  3) the base flow (estimate or manual entry for the base hour), scaled by the daily profile.
export function sceneForHour(scene, h) {
  const out = cloneScene(scene);
  const prof = scene.profile || DEFAULT_PROFILE;
  const baseH = scene.baseHour ?? 8;
  const hours = scene.counts ? Object.keys(scene.counts).map(Number) : [];
  for (const a of out.approaches) {
    let c = scene.counts?.[h]?.[a.id], f = 1, src = 'count';
    if (!c && hours.length) {
      const near = hours.filter((x) => scene.counts[x][a.id]).sort((x, y) => Math.abs(x - h) - Math.abs(y - h))[0];
      if (near != null) { c = scene.counts[near][a.id]; f = prof[h] / (prof[near] || 1); src = `count ${hourLabel(near)} × profile`; }
    }
    if (c && c.manual && src === 'count') src = 'manual entry';
    if (c) {
      const tot = ((c.L || 0) + (c.T || 0) + (c.R || 0)) * f;
      a.volume = Math.round(tot);
      if (tot > 0) a.split = { L: Math.round(100 * (c.L || 0) * f / tot), T: Math.round(100 * (c.T || 0) * f / tot), R: Math.round(100 * (c.R || 0) * f / tot) };
      if (c.heavy != null) a.heavy = c.heavy;
      if (c.peds != null && a.crosswalk?.on) a.crosswalk = { ...a.crosswalk, peds: Math.round(c.peds * f) };
      a.source = src;
    } else {
      const k = prof[h] / (prof[baseH] || 1);
      a.volume = Math.round(a.volume * k);
      if (a.crosswalk) a.crosswalk = { ...a.crosswalk, peds: Math.round((a.crosswalk.peds || 0) * k) };
      if (h !== baseH) a.source = `${a.source} × profile`;
    }
  }
  out.hour = h;
  return out;
}
