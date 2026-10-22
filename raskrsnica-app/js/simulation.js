// Mikroskopska simulacija saobraćaja na raskrsnici.
// - Vozila se generišu po Poisson procesu iz izmerenih/procenjenih protoka po prilazu.
// - Kretanje po prilaznim trakama: Intelligent Driver Model (IDM) – realistično kočenje, ubrzanje i formiranje reda.
// - Prolazak kroz raskrsnicu odlučuje kontroler raskrsnice (semafor, prvenstvo, kružni tok...) sa prihvatanjem
//   vremenskih praznina (kritični interval tc i interval sleđenja tf, vrednosti iz HCM 7).
// - Potrošnja goriva i CO2 iz modela zasnovanog na brzini i ubrzanju (VT-micro pojednostavljen).

import {
  bearingToAngle, norm180, trimPolyline, offsetPolyline, polylineLength, pointAt,
  bezierPolyline, lineIntersect, segmentsIntersect, dist, rng, compass,
} from './geometry.js';
import { createController } from './controllers.js';
import { deriveScene } from './scene.js';

export const LANE_W = 3.5;
const IDM = { T: 1.3, a: 1.7, b: 2.3, s0: 2.0 };
const CAR = { len: 4.5, a: 1.7 };
export const PED_SPEED = 1.2; // brzina pešaka [m/s] (HCM: 1,07–1,2)
const TRUCK = { len: 11, a: 0.9 };
const TWO_PI = Math.PI * 2;
const mod2pi = (x) => ((x % TWO_PI) + TWO_PI) % TWO_PI;

export const MOVE_NAMES = { L: 'levo', T: 'pravo', R: 'desno' };

export class Simulation {
  constructor(scene, design, opts = {}) {
    this.scene = deriveScene(scene, design); // primenjuje izmene predloga (trake, strelice, nove ulice…)
    this.design = design;
    this.opts = { duration: 3600, warmup: 600, dt: 0.5, seed: 1, ...opts };
    this.rand = rng(this.opts.seed * 7919 + 13);
    this.t = 0;
    this.vehicles = [];
    this.nextId = 1;
    this.done = false;
    this.build();
    this.controller = createController(this, design);
    this.initStats();
  }

  // ---------------------------------------------------------------- geometrija
  build() {
    const d = this.design;
    const p = d.params || {};
    this.isRoundabout = d.type === 'roundabout';
    const aps = this.scene.approaches.map((a, i) => ({
      ...a,
      idx: i,
      lanesIn: Math.max(0, d.lanes?.[a.id] ?? a.lanesIn) + (p.leftBay && (d.lanes?.[a.id] ?? a.lanesIn) > 0 ? 1 : 0),
      leftBay: !!p.leftBay && (d.lanes?.[a.id] ?? a.lanesIn) > 0,
      lanesOut: Math.max(0, a.lanesOut),
      v0: Math.min(Math.max(a.speed || 50, 20), 90) / 3.6,
    }));
    this.aps = aps;

    const anyCw = aps.some((a) => a.crosswalk?.on);
    if (this.isRoundabout) {
      this.R = p.radius || 16;
      this.ringLanes = p.ringLanes || 1;
      this.setback = this.R + 3;
    } else {
      const half = Math.max(...aps.map((a) => (a.lanesIn + a.lanesOut) * LANE_W / 2));
      this.setback = Math.max(9, half + 5) + (anyCw ? 1 : 0); // zebra (3 m) staje između linije zaustavljanja i ivice kolovoza
    }
    // pešački prelazi (zebra): između linije zaustavljanja i raskrsnice; kod kružnog toka jedno vozilo iza linije
    for (const a of aps) {
      if (!a.crosswalk?.on) { a.cw = null; continue; }
      const len = (a.lanesIn + Math.max(1, a.lanesOut)) * LANE_W + 1;
      // poprečna osa prelaza (y): ulazne trake su na y > 0, izlazne na y < 0
      a.cw = {
        y0: -Math.max(1, a.lanesOut) * LANE_W - 0.5, y1: a.lanesIn * LANE_W + 0.5,
        peds: Math.max(0, +a.crosswalk.peds || 0), len, dur: len / PED_SPEED,
        d: this.isRoundabout ? this.setback + 6 : this.setback - 2.5,
        waiting: [], crossing: [], next: 0, n: 0, delay: 0, maxWait: 0, served: 0,
      };
      a.cw.next = a.cw.peds > 0 ? -Math.log(1 - this.rand()) * 3600 / a.cw.peds : Infinity;
    }

    for (const a of aps) {
      const base = trimPolyline(a.path, this.setback, 260);
      const rev = base.slice().reverse();
      a.center = base;
      a.lanes = [];
      for (let k = 0; k < a.lanesIn; k++) {
        const path = offsetPolyline(rev, (a.lanesIn - k - 0.5) * LANE_W);
        a.lanes.push({ ap: a.idx, k, path, len: polylineLength(path), vehicles: [], lastEntered: null, lastEntryT: -1e9, detT: -1e9 });
      }
      // kratke trake za skretanje (ugibališta): traka k postoji samo poslednjih bays[k] metara pred linijom.
      // Vozila u nju ulaze iz susedne pune trake; kad je puna, čekaju u susednoj traci i zaustavljaju je.
      const full = a.lanes.filter((ln) => !(a.bays?.[ln.k] > 0));
      if (full.length) for (const ln of a.lanes) {
        const B = a.bays?.[ln.k];
        if (!(B > 0)) continue;
        ln.bay = Math.min(B, ln.len - 20);
        ln.entryS = ln.len - ln.bay;
        ln.feeder = full.reduce((b, f) => (Math.abs(f.k - ln.k) < Math.abs(b.k - ln.k) ? f : b)).k;
      }
      const outBase = trimPolyline(a.path, this.setback, 160);
      a.outLanes = [];
      for (let j = 0; j < Math.max(1, a.lanesOut); j++) {
        const path = offsetPolyline(outBase, (j + 0.5) * LANE_W);
        a.outLanes.push({ path, len: polylineLength(path) });
      }
    }

    // pokreti (origin -> destinacija) i raspodela
    this.moves = {};
    this.banned = [];
    for (const a of aps) {
      a.routes = [];
      if (a.lanesIn === 0) continue;
      const cats = { L: [], T: [], R: [] };
      for (const b of aps) {
        if (b === a || b.lanesOut === 0) continue;
        const turn = norm180(b.bearing - (a.bearing + 180));
        if (Math.abs(turn) > 160) continue; // polukružno okretanje se ne modeluje
        const m = turn > 35 ? 'R' : turn < -35 ? 'L' : 'T';
        cats[m].push(b.idx);
      }
      // ako na T raskrsnici nema "pravo", dva kraka postaju L i R
      const split = a.split || { L: 15, T: 70, R: 15 };
      let tot = 0;
      for (const m of ['L', 'T', 'R']) if (cats[m].length) tot += split[m];
      for (const m of ['L', 'T', 'R']) {
        if (!cats[m].length) continue;
        for (const j of cats[m]) {
          const prob = tot > 0 ? split[m] / tot / cats[m].length : 1 / 3;
          const key = `${a.idx}>${j}`;
          a.routes.push({ dest: j, move: m, prob, key });
          this.moves[key] = { key, from: a.idx, to: j, move: m, volume: a.volume * prob };
        }
      }
    }

    // trake dozvoljene po pokretu (strelice na kolovozu); traka 0 = krajnja desna
    for (const a of aps) {
      const n = a.lanesIn;
      a.allowed = { L: [], T: [], R: [] };
      let turns = Array.isArray(a.turns) && a.turns.length === n - (a.leftBay ? 1 : 0) ? a.turns.slice() : null;
      if (turns && a.leftBay) turns.push('L');
      if (!turns) {
        turns = [];
        for (let k = 0; k < n; k++) {
          let t = '';
          if (n === 1) t = 'LTR';
          else {
            if (k === 0) t += 'R';
            if ((n === 2 && !a.leftBay) || k < n - 1) t += 'T';
            if (k === n - 1) t += 'L';
          }
          turns.push(t);
        }
      }
      a.laneTurns = turns;
      turns.forEach((t, k) => { for (const m of 'LTR') if (t.includes(m)) a.allowed[m].push(k); });
      // pokreti bez ijedne dozvoljene trake su zabranjeni – ta vozila biraju drugi put
      const keep = a.routes.filter((r) => a.allowed[r.move].length);
      const bannedP = a.routes.filter((r) => !a.allowed[r.move].length).reduce((x, r) => x + r.prob, 0);
      for (const r of a.routes) if (!a.allowed[r.move].length) {
        this.banned.push({ from: a.idx, move: r.move, volume: this.moves[r.key].volume });
        delete this.moves[r.key];
      }
      const kp = 1 - bannedP;
      a.volEff = a.volume * kp;
      a.routes = kp > 0 ? keep.map((r) => ({ ...r, prob: r.prob / kp })) : [];
    }
