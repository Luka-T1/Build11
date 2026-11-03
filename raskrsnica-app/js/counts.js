// Imports traffic counts from an Excel/CSV table and builds the template.
//
// Accepts a "long" table: one row = one interval (hour or 15 min) on one approach.
//   Hour | Approach | Left | Through | Right | Heavy % | Pedestrians
// Column names are flexible (English, Serbian Latin/Cyrillic). An approach is matched by
// street name, direction code (N, NE, E, … or north/east/…), ID or ordinal number.
// 15-minute intervals are summed into an hour; if an hour lacks some of the 4 intervals, the sum is
// scaled up proportionally and a warning is given.
import { compass } from './geometry.js';
import { sceneForHour } from './scene.js';

const COLS = {
  hour: ['hour', 'time', 'interval', 'period', 'sat', 'vreme', 'čas', 'cas', 'период', 'сат', 'време'],
  ap: ['approach', 'leg', 'direction', 'street', 'prilaz', 'krak', 'smer', 'ulica', 'прилаз', 'крак', 'смер'],
  L: ['left', 'l', 'levo', 'lijevo', 'лево'],
  T: ['through', 'straight', 't', 'thru', 'pravo', 'p', 'право'],
  R: ['right', 'r', 'desno', 'd', 'десно'],
  total: ['total', 'sum', 'veh/h', 'vehicles', 'ukupno', 'zbir', 'voz/h', 'vozila', 'укупно'],
  heavy: ['heavy', 'heavy %', 'hv', 'trucks', 'teška', 'teska', 'teretna', 'teška %', 'kamioni', 'тешка'],
  peds: ['pedestrians', 'peds', 'pešaci', 'pesaci', 'pešaka', 'пешаци'],
};
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[%()[\]]/g, '').trim();

function findCol(header, keys) {
  const h = header.map(norm);
  let i = h.findIndex((x) => keys.includes(x));
  if (i < 0) i = h.findIndex((x) => keys.some((k) => k.length > 2 && x.startsWith(k)));
  return i;
}

const DIR_ALIASES = {
  N: ['n', 'north', 'northbound', 'from north', 'sever', 'север', 'severni', 'sa severa'], S: ['s', 'south', 'from south', 'j', 'jug', 'југ', 'južni', 'juzni', 'sa juga'],
  E: ['e', 'east', 'from east', 'i', 'istok', 'исток', 'istočni', 'istocni', 'sa istoka'], W: ['w', 'west', 'from west', 'z', 'zapad', 'запад', 'zapadni', 'sa zapada'],
  NE: ['ne', 'northeast', 'north-east', 'si', 'severoistok'], NW: ['nw', 'northwest', 'north-west', 'sz', 'severozapad'], SE: ['se', 'southeast', 'south-east', 'ji', 'jugoistok'], SW: ['sw', 'southwest', 'south-west', 'jz', 'jugozapad'],
};

export function matchApproach(value, approaches) {
  const v = norm(value);
  if (!v) return null;
  let a = approaches.find((x) => norm(x.id) === v);
  if (a) return a;
  for (const [dir, al] of Object.entries(DIR_ALIASES)) {
    if (al.includes(v) || norm(dir) === v) {
      const m = approaches.filter((x) => compass(x.bearing) === dir);
      if (m.length === 1) return m[0];
    }
  }
  a = approaches.find((x) => x.name && norm(x.name) === v) || approaches.find((x) => x.name && (norm(x.name).includes(v) || v.includes(norm(x.name))));
  if (a) return a;
  const n = parseInt(v, 10);
  if (String(n) === v && n >= 1 && n <= approaches.length) return approaches[n - 1];
  return null;
}

// returns [hour, minute] or null; accepts 7, "07", "7:15", "07:15-07:30", "7h", an Excel day fraction, Date
export function parseTime(x) {
  if (x == null || x === '') return null;
  if (x instanceof Date) return [x.getHours(), x.getMinutes()];
  if (typeof x === 'number') {
    if (x >= 0 && x < 1) { const m = Math.round(x * 1440); return [Math.floor(m / 60) % 24, m % 60]; }
    if (Number.isInteger(x) && x >= 0 && x <= 24) return [x % 24, 0];
    if (x > 1 && x < 2) return parseTime(x - 1);
    return null;
  }
  const m = String(x).trim().match(/(\d{1,2})(?:[:.h](\d{2}))?/);
  if (!m) return null;
  const h = +m[1], mi = m[2] ? +m[2] : 0;
  return h <= 24 && mi < 60 ? [h % 24, mi] : null;
}

const num = (x) => {
  if (x == null || x === '') return 0;
  if (typeof x === 'number') return x;
  const v = parseFloat(String(x).replace(/\s/g, '').replace(',', '.'));
  return isFinite(v) ? v : 0;
};

// rows: array of arrays (the header row may be further down – it is found automatically)
export function parseCounts(rows, approaches) {
  const warnings = [];
  let hi = rows.findIndex((r) => Array.isArray(r) && findCol(r, COLS.hour) >= 0 && findCol(r, COLS.ap) >= 0);
  if (hi < 0) throw new Error('Columns "Hour" and "Approach" were not found in the table. Download the template and fill it in.');
  const H = rows[hi];
  const c = Object.fromEntries(Object.entries(COLS).map(([k, keys]) => [k, findCol(H, keys)]));
  if (c.L < 0 && c.T < 0 && c.R < 0 && c.total < 0) throw new Error('No vehicle count columns (Left / Through / Right or Total).');

  const acc = {}; // acc[h][apId] = {L,T,R,heavyVeh,peds,quarters:Set}
  const unknown = new Set();
  let rowsUsed = 0;
  for (const r of rows.slice(hi + 1)) {
    if (!Array.isArray(r) || r.every((x) => x == null || x === '')) continue;
    const tm = parseTime(r[c.hour]);
    const a = matchApproach(r[c.ap], approaches);
    if (!tm) continue;
    if (!a) { if (r[c.ap] != null && r[c.ap] !== '') unknown.add(String(r[c.ap])); continue; }
    let L = c.L >= 0 ? num(r[c.L]) : 0, T = c.T >= 0 ? num(r[c.T]) : 0, R = c.R >= 0 ? num(r[c.R]) : 0;
    if (L + T + R === 0 && c.total >= 0) {
      const tot = num(r[c.total]);
      const sp = a.split || { L: 15, T: 70, R: 15 };
      const s = sp.L + sp.T + sp.R || 100;
      L = tot * sp.L / s; T = tot * sp.T / s; R = tot * sp.R / s;
    }
    const blank = (i) => i < 0 || r[i] == null || String(r[i]).trim() === '';
    let hv = blank(c.heavy) ? null : num(r[c.heavy]);
    if (hv != null && hv > 1) hv /= 100;
    const peds = blank(c.peds) ? null : num(r[c.peds]);
    const [h, mi] = tm;
    const slot = ((acc[h] ||= {})[a.id] ||= { L: 0, T: 0, R: 0, hvVeh: 0, hvN: 0, peds: 0, pedsN: 0, q: new Set() });
    slot.L += L; slot.T += T; slot.R += R;
    if (hv != null) { slot.hvVeh += hv * (L + T + R); slot.hvN += L + T + R; }
    if (peds != null) { slot.peds += peds; slot.pedsN++; }
    slot.q.add(Math.floor(mi / 15));
    rowsUsed++;
  }
  if (!rowsUsed) throw new Error('No row was recognised. Check the "Approach" column (e.g. N, E, S, W or a street name).');
  if (unknown.size) warnings.push(`Unknown approaches (skipped): ${[...unknown].slice(0, 5).join(', ')}.`);

  // is the data in 15-min intervals? (more than one interval in at least one hour)
  const quarterly = Object.values(acc).some((byAp) => Object.values(byAp).some((s) => s.q.size > 1));
  const counts = {};
  for (const [h, byAp] of Object.entries(acc)) {
    counts[h] = {};
    for (const [id, s] of Object.entries(byAp)) {
      const f = quarterly && s.q.size < 4 ? 4 / s.q.size : 1;
      if (f !== 1) warnings.push(`Hour ${h}, approach ${id}: only ${s.q.size} of 4 intervals – value scaled ×${f.toFixed(2)}.`);
      const out = { L: Math.round(s.L * f), T: Math.round(s.T * f), R: Math.round(s.R * f) };
      if (s.hvN > 0) out.heavy = +(s.hvVeh / s.hvN).toFixed(3);
      if (s.pedsN > 0) out.peds = Math.round(s.peds * f);
      counts[h][id] = out;
    }
  }
  const hours = Object.keys(counts).map(Number).sort((a, b) => a - b);
  const missing = approaches.filter((a) => a.lanesIn > 0 && !hours.some((h) => counts[h][a.id])).map((a) => compass(a.bearing));
  if (missing.length) warnings.push(`No counts for approaches: ${missing.join(', ')} – they keep the estimate.`);
  // peak hour = the hour with the highest total vehicle count
  let peak = hours[0], best = -1;
  for (const h of hours) {
    const tot = Object.values(counts[h]).reduce((x, s) => x + s.L + s.T + s.R, 0);
    if (tot > best) { best = tot; peak = h; }
  }
  return { counts, hours, peak, quarterly, warnings, rows: rowsUsed };
}

// Applies counts to the scene: the peak hour becomes the base hour, other hours come from the counts
export function applyCounts(scene, parsed) {
  scene.counts = parsed.counts;
  scene.baseHour = parsed.peak;
  const sh = sceneForHour(scene, parsed.peak);
  scene.approaches.forEach((a, i) => {
    const b = sh.approaches[i];
    if (!b.source.startsWith('count')) return;
    Object.assign(a, { volume: b.volume, split: b.split, heavy: b.heavy, source: b.source });
    const peds = Math.max(0, ...parsed.hours.map((h) => parsed.counts[h][a.id]?.peds || 0));
    if (peds > 0) a.crosswalk = { ...(a.crosswalk || {}), on: true, peds: parsed.counts[parsed.peak][a.id]?.peds ?? peds };
  });
  scene.hour = parsed.peak;
}

// Template: one row per approach and hour (06–20) – filled in with counted vehicles
export function templateRows(scene, hours = Array.from({ length: 15 }, (_, i) => i + 6)) {
  const rows = [['Hour', 'Approach', 'Street name', 'Left', 'Through', 'Right', 'Heavy %', 'Pedestrians']];
  for (const h of hours) for (const a of scene.approaches) {
    if (a.lanesIn <= 0) continue;
    rows.push([`${String(h).padStart(2, '0')}:00`, compass(a.bearing), a.name || '', '', '', '', '', '']);
  }
  return rows;
}

export const TEMPLATE_HELP = [
  ['How to fill in'],
  [''],
  ['Hour', 'start of the interval: 07:00 for a whole hour, or 07:00, 07:15, 07:30, 07:45 for 15-minute intervals (summed automatically)'],
  ['Approach', 'direction vehicles ARRIVE from: N, NE, E, SE, S, SW, W, NW (or the street name)'],
  ['Left / Through / Right', 'number of vehicles (cars + heavy) in the interval, per movement'],
  ['Heavy %', 'share of trucks and buses in percent (may be left empty)'],
  ['Pedestrians', 'number of pedestrians crossing that leg in the interval (may be left empty)'],
  [''],
  ['If you only have the total vehicles per approach, add a "Total" column – the left/through/right split is then taken from the app.'],
];

// CSV with ; , or tab (European Excel usually uses ;)
export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const delim = [';', '\t', ','].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
