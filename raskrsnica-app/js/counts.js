// Uvoz brojanja saobraćaja iz Excel/CSV tabele i izrada šablona.
//
// Prihvata „dugačku“ tabelu: jedan red = jedan interval (sat ili 15 min) na jednom prilazu.
//   Sat | Prilaz | Levo | Pravo | Desno | Teška % | Pešaci
// Nazivi kolona su fleksibilni (srpski latinica/ćirilica, engleski). Prilaz se prepoznaje po
// nazivu ulice, oznaci smera (S, SI, I, … ili sever/istok/…), ID-u ili rednom broju.
// 15-minutni intervali se sabiraju u sat; ako sat nema sva 4 intervala, zbir se proporcionalno
// dopunjava i daje se upozorenje.
import { compass } from './geometry.js';
import { sceneForHour } from './scene.js';

const COLS = {
  hour: ['sat', 'vreme', 'interval', 'čas', 'cas', 'time', 'hour', 'период', 'сат', 'време'],
  ap: ['prilaz', 'krak', 'smer', 'ulica', 'approach', 'leg', 'direction', 'прилаз', 'крак', 'смер'],
  L: ['levo', 'lijevo', 'l', 'left', 'лево'],
  T: ['pravo', 'p', 't', 'through', 'straight', 'право'],
  R: ['desno', 'd', 'r', 'right', 'десно'],
  total: ['ukupno', 'zbir', 'total', 'voz/h', 'vozila', 'укупно'],
  heavy: ['teška', 'teska', 'teretna', 'teška %', 'hv', 'heavy', 'kamioni', 'тешка'],
  peds: ['pešaci', 'pesaci', 'pešaka', 'peds', 'pedestrians', 'пешаци'],
};
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[%()[\]]/g, '').trim();

function findCol(header, keys) {
  const h = header.map(norm);
  let i = h.findIndex((x) => keys.includes(x));
  if (i < 0) i = h.findIndex((x) => keys.some((k) => k.length > 2 && x.startsWith(k)));
  return i;
}

const DIR_ALIASES = {
  S: ['s', 'n', 'sever', 'north', 'север', 'severni', 'sa severa'], J: ['j', 's.', 'jug', 'south', 'југ', 'južni', 'juzni', 'sa juga'],
  I: ['i', 'e', 'istok', 'east', 'исток', 'istočni', 'istocni', 'sa istoka'], Z: ['z', 'w', 'zapad', 'west', 'запад', 'zapadni', 'sa zapada'],
  SI: ['si', 'ne', 'severoistok'], SZ: ['sz', 'nw', 'severozapad'], JI: ['ji', 'se', 'jugoistok'], JZ: ['jz', 'sw', 'jugozapad'],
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

// vraća [sat, minut] ili null; prihvata 7, "07", "7:15", "07:15-07:30", "7h", Excel razlomak dana, Date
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

// rows: niz nizova (prvi red sa nazivima kolona može biti i niže – traži se automatski)
export function parseCounts(rows, approaches) {
  const warnings = [];
  let hi = rows.findIndex((r) => Array.isArray(r) && findCol(r, COLS.hour) >= 0 && findCol(r, COLS.ap) >= 0);
  if (hi < 0) throw new Error('U tabeli nisu pronađene kolone „Sat“ i „Prilaz“. Preuzmite šablon i popunite ga.');
  const H = rows[hi];
  const c = Object.fromEntries(Object.entries(COLS).map(([k, keys]) => [k, findCol(H, keys)]));
  if (c.L < 0 && c.T < 0 && c.R < 0 && c.total < 0) throw new Error('Nema kolona sa brojem vozila (Levo / Pravo / Desno ili Ukupno).');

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
  if (!rowsUsed) throw new Error('Nijedan red nije prepoznat. Proverite kolonu „Prilaz“ (npr. S, I, J, Z ili naziv ulice).');
  if (unknown.size) warnings.push(`Nepoznati prilazi (preskočeni): ${[...unknown].slice(0, 5).join(', ')}.`);

  // da li su podaci u 15-min intervalima? (više od jednog intervala u bar jednom satu)
  const quarterly = Object.values(acc).some((byAp) => Object.values(byAp).some((s) => s.q.size > 1));
  const counts = {};
  for (const [h, byAp] of Object.entries(acc)) {
    counts[h] = {};
    for (const [id, s] of Object.entries(byAp)) {
      const f = quarterly && s.q.size < 4 ? 4 / s.q.size : 1;
      if (f !== 1) warnings.push(`Sat ${h}, prilaz ${id}: samo ${s.q.size} od 4 intervala – vrednost dopunjena ×${f.toFixed(2)}.`);
      const out = { L: Math.round(s.L * f), T: Math.round(s.T * f), R: Math.round(s.R * f) };
      if (s.hvN > 0) out.heavy = +(s.hvVeh / s.hvN).toFixed(3);
      if (s.pedsN > 0) out.peds = Math.round(s.peds * f);
      counts[h][id] = out;
    }
  }
  const hours = Object.keys(counts).map(Number).sort((a, b) => a - b);
  const missing = approaches.filter((a) => a.lanesIn > 0 && !hours.some((h) => counts[h][a.id])).map((a) => compass(a.bearing));
  if (missing.length) warnings.push(`Bez brojanja za prilaze: ${missing.join(', ')} – za njih ostaje procena.`);
  // vršni sat = sat sa najvećim ukupnim brojem vozila
  let peak = hours[0], best = -1;
  for (const h of hours) {
    const tot = Object.values(counts[h]).reduce((x, s) => x + s.L + s.T + s.R, 0);
    if (tot > best) { best = tot; peak = h; }
  }
  return { counts, hours, peak, quarterly, warnings, rows: rowsUsed };
}

// Primena brojanja na scenu: vršni sat postaje osnovni, ostali sati se računaju iz brojanja
export function applyCounts(scene, parsed) {
  scene.counts = parsed.counts;
  scene.baseHour = parsed.peak;
  const sh = sceneForHour(scene, parsed.peak);
  scene.approaches.forEach((a, i) => {
    const b = sh.approaches[i];
    if (!b.source.startsWith('brojanje')) return;
    Object.assign(a, { volume: b.volume, split: b.split, heavy: b.heavy, source: b.source });
    const peds = Math.max(0, ...parsed.hours.map((h) => parsed.counts[h][a.id]?.peds || 0));
    if (peds > 0) a.crosswalk = { ...(a.crosswalk || {}), on: true, peds: parsed.counts[parsed.peak][a.id]?.peds ?? peds };
  });
  scene.hour = parsed.peak;
}

// Šablon: jedan red po prilazu i satu (06–20 h) – popunjava se izbrojanim vozilima
export function templateRows(scene, hours = Array.from({ length: 15 }, (_, i) => i + 6)) {
  const rows = [['Sat', 'Prilaz', 'Naziv ulice', 'Levo', 'Pravo', 'Desno', 'Teška %', 'Pešaci']];
  for (const h of hours) for (const a of scene.approaches) {
    if (a.lanesIn <= 0) continue;
    rows.push([`${String(h).padStart(2, '0')}:00`, compass(a.bearing), a.name || '', '', '', '', '', '']);
  }
  return rows;
}

export const TEMPLATE_HELP = [
  ['Uputstvo za popunjavanje'],
  [''],
  ['Sat', 'početak intervala: 07:00 za ceo sat, ili 07:00, 07:15, 07:30, 07:45 za 15-minutne intervale (sabiraju se automatski)'],
  ['Prilaz', 'smer sa kog vozila DOLAZE: S, SI, I, JI, J, JZ, Z, SZ (ili naziv ulice)'],
  ['Levo / Pravo / Desno', 'broj vozila (putnička + teška) u intervalu, po pravcu kretanja'],
  ['Teška %', 'udeo teretnih vozila i autobusa u procentima (može ostati prazno)'],
  ['Pešaci', 'broj pešaka koji prelaze preko tog kraka u intervalu (može ostati prazno)'],
  [''],
  ['Ako imate samo ukupan broj vozila po prilazu, dodajte kolonu „Ukupno“ – raspodela levo/pravo/desno se tada uzima iz aplikacije.'],
];

// CSV sa ; , ili tabom (Excel u Srbiji obično koristi ;)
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
