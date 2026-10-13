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

    this.paths = {};
    for (const a of aps) for (const r of a.routes) for (const k of a.allowed[r.move]) this.buildPath(a, k, r);

    // geometrijski konflikti između pokreta (za raskrsnice bez kružnog toka)
    this.conflicts = {};
    this.confS = {}; // rastojanje [m] duž putanje do tačke konflikta sa drugim pokretom
    const keys = Object.keys(this.moves);
    for (const k1 of keys) this.conflicts[k1] = new Set();
    if (!this.isRoundabout) {
      const rep = {};
      for (const k of keys) {
        const m = this.moves[k];
        const a = aps[m.from];
        const al = a.allowed[m.move], lane = m.move === 'L' ? Math.max(...al) : m.move === 'R' ? Math.min(...al) : al[0];
        rep[k] = this.paths[`${m.from}-${lane}-${m.to}`].path;
      }
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          const m1 = this.moves[keys[i]], m2 = this.moves[keys[j]];
          if (m1.from === m2.from) continue;
          // tačka konflikta: presek putanja ili ulivanje u isti izlaz (kraj putanje)
          let x = polylinesCross(rep[keys[i]], rep[keys[j]]);
          if (!x && m1.to === m2.to) x = [polylineLength(rep[keys[i]]), polylineLength(rep[keys[j]])];
          if (x) {
            this.conflicts[keys[i]].add(keys[j]); this.conflicts[keys[j]].add(keys[i]);
            (this.confS[keys[i]] ||= {})[keys[j]] = x[0];
            (this.confS[keys[j]] ||= {})[keys[i]] = x[1];
          }
        }
      }
    }

    // poisson dolasci
    this.nextArrival = aps.map((a) => this.expSample(a.volEff));
    this.pending = aps.map(() => []);
  }

  buildPath(a, k, r) {
    const lane = a.lanes[k];
    const b = this.aps[r.dest];
    const nOut = b.outLanes.length;
    let j;
    if (r.move === 'R') j = nOut - 1;
    else if (r.move === 'L') j = 0;
    else j = Math.max(0, nOut - 1 - Math.min(k, nOut - 1));
    const out = b.outLanes[j];
    const P0 = lane.path[lane.path.length - 1];
    const e0 = pointAt(lane.path, lane.len);
    const P2 = out.path[0];
    const e2 = pointAt(out.path, 0);
    let path, info = {};
    if (this.isRoundabout) {
      const ringLane = Math.min(this.ringLanes - 1, r.move === 'R' ? 0 : Math.min(k, this.ringLanes - 1));
      const Rc = this.R - (ringLane + 0.5) * LANE_W - (this.ringLanes - 1 - ringLane) * 0;
      const thIn = Math.atan2(P0[1], P0[0]) + 0.28;
      let thOut = Math.atan2(P2[1], P2[0]) - 0.28;
      let span = mod2pi(thOut - thIn);
      if (span < 0.3) span += TWO_PI;
      const ringPt = (th, r0 = Rc) => [Math.cos(th) * r0, Math.sin(th) * r0];
      const entry = bezierPolyline(P0, ringPt(thIn - 0.18, Rc + 2.2), ringPt(thIn), 6);
      const arc = [];
      const steps = Math.max(3, Math.ceil(span / 0.12));
      for (let i = 1; i <= steps; i++) arc.push(ringPt(thIn + span * i / steps));
      const exit = bezierPolyline(ringPt(thIn + span), ringPt(thIn + span + 0.18, Rc + 2.2), P2, 6).slice(1);
      path = [...entry, ...arc, ...exit];
      const sArcStart = polylineLength(entry);
      const sArcEnd = sArcStart + Rc * span;
      info = { thIn: mod2pi(thIn), span, Rc, sArcStart, sArcEnd };
    } else {
      let c = lineIntersect(P0, e0[2], P2, e2[2]);
      if (!c || dist(c, P0) > 2.5 * dist(P0, P2) || dist(c, P2) > 2.5 * dist(P0, P2)) c = [(P0[0] + P2[0]) / 2, (P0[1] + P2[1]) / 2];
      path = bezierPolyline(P0, c, P2, 14);
    }
    const len = polylineLength(path);
    const vRing = this.isRoundabout ? Math.min(9.5, 1.9 * Math.sqrt(info.Rc)) : 0;
    const vT = this.isRoundabout ? vRing : r.move === 'L' ? 7.5 : r.move === 'R' ? 5.5 : Math.min(a.v0, b.v0, 16.7);
    const rec = { path, len, vT, out, outJ: j, info, key: r.key, move: r.move, dest: r.dest };
    rec.ff = this.freeFlowTime(lane.len, a.v0, len, vT, out.len, b.v0);
    this.paths[`${a.idx}-${k}-${r.dest}`] = rec;
  }

  // vreme putovanja bez ometanja (sa realnim usporenjem i ubrzanjem)
  freeFlowTime(L1, v1, L2, vT, L3, v3) {
    const dt = 0.1;
    let s = 0, v = v1, t = 0;
    const total = L1 + L2 + L3;
    while (s < total && t < 600) {
      let target;
      if (s < L1) target = Math.min(v1, Math.sqrt(vT * vT + 2 * 1.5 * (L1 - s)));
      else if (s < L1 + L2) target = vT;
      else target = v3;
      v = v < target ? Math.min(target, v + CAR.a * dt) : Math.max(target, v - 3 * dt);
      s += v * dt; t += dt;
    }
    return t;
  }

  expSample(volPerHour) {
    if (volPerHour <= 0) return Infinity;
    return this.t - Math.log(1 - this.rand()) * 3600 / volPerHour;
  }

  // ---------------------------------------------------------------- statistika
  initStats() {
    this.stats = {
      ap: this.aps.map(() => ({ exits: 0, n: 0, delay: 0, tt: 0, stops: 0, fuel: 0, co2: 0, arrivals: 0, qSamples: [], qMaxM: 0, qMaxV: 0 })),
      done: [],
      timeline: [],
      exitedInPeriod: 0,
    };
    this.minuteAcc = { q: 0, n: 0, served: 0, delay: 0, dn: 0 };
  }

  // ---------------------------------------------------------------- korak simulacije
  step() {
    const dt = this.opts.dt;
    this.t += dt;
    const t = this.t;
    const measuring = t > this.opts.warmup;

    // 1) generisanje vozila
    for (const a of this.aps) {
      if (a.lanesIn === 0) continue;
      while (this.nextArrival[a.idx] <= t) {
        const at = this.nextArrival[a.idx];
        const truck = this.rand() < (a.heavy ?? 0.05);
        let u = this.rand(), route = a.routes[a.routes.length - 1];
        for (const r of a.routes) { if (u < r.prob) { route = r; break; } u -= r.prob; }
        if (route) this.pending[a.idx].push({ at, truck, route });
        if (at > this.opts.warmup) this.stats.ap[a.idx].arrivals++;
        this.nextArrival[a.idx] = at - Math.log(1 - this.rand()) * 3600 / a.volEff;
      }
      const pend = this.pending[a.idx];
      while (pend.length) {
        const p = pend[0];
        const lanes = a.allowed[p.route.move];
        let best = null, bestScore = Infinity;
        for (const k of lanes) {
          const ln = a.lanes[k];
          const src = ln.bay ? a.lanes[ln.feeder] : ln;
          const last = src.vehicles[src.vehicles.length - 1];
          const free = !last || last.s - last.len > IDM.s0 + 6;
          if (!free) continue;
          // vozači izbegavaju traku u kojoj čeka vozilo koje skreće (npr. levo uz propuštanje)
          let blocked = 0;
          if (lanes.length > 1) for (const u of ln.vehicles) if (u.move !== p.route.move && u.v < 2) { blocked = 4; break; }
          const score = ln.vehicles.length + (ln.bay ? src.vehicles.length * 0.5 : 0) + blocked + this.rand() * 0.5;
          if (score < bestScore) { bestScore = score; best = k; }
        }
        if (best === null) break;
        pend.shift();
        this.spawn(a, best, p);
      }
    }

    this.controller.update(t, dt);
    this.updatePeds(t, measuring);

    // 2) vozila na prilazima (IDM)
    for (const a of this.aps) {
      for (const ln of a.lanes) this.updateLane(a, ln, t, dt);
    }

    // 3) vozila u raskrsnici i na izlazu
    const keep = [];
    for (const v of this.vehicles) {
      if (v.seg === 0) { keep.push(v); continue; }
      const seg = v.seg === 1 ? v.p : v.p.out;
      const target = v.seg === 1 ? v.p.vT : this.aps[v.p.dest].v0;
      const acc = v.v < target ? v.amax : -2.5;
      const nv = Math.max(0, v.v < target ? Math.min(target, v.v + acc * dt) : Math.max(target, v.v + acc * dt));
      this.trackVehicle(v, nv, (nv - v.v) / dt, dt);
      v.s += (v.v + nv) / 2 * dt; v.v = nv;
      if (v.s >= seg.len) {
        if (v.seg === 1) { v.s -= seg.len; v.seg = 2; keep.push(v); }
        else this.finish(v, t);
      } else keep.push(v);
    }
    this.vehicles = keep;

    // 4) uzorkovanje redova (svake sekunde)
    if (Math.abs(t - Math.round(t)) < 1e-6) this.sampleQueues(t, measuring);

    if (t >= this.opts.warmup + this.opts.duration) this.done = true;
  }

  // ---------------------------------------------------------------- pešaci
  updatePeds(t, measuring) {
    for (const a of this.aps) {
      const c = a.cw;
      if (!c) continue;
      while (c.next <= t) {
        c.waiting.push({ at: c.next, side: this.rand() < 0.5 ? 0 : 1, measured: c.next > this.opts.warmup });
        c.next += -Math.log(1 - this.rand()) * 3600 / c.peds;
      }
      c.crossing = c.crossing.filter((p) => t - p.start < p.dur);
      if (!c.waiting.length) continue;
      if (!this.pedCanStart(a, t)) continue;
      for (const w of c.waiting) {
        const wait = t - w.at;
        c.crossing.push({ start: t, dur: c.dur * (0.85 + this.rand() * 0.3), side: w.side });
        if (w.measured) { c.n++; c.delay += wait; c.maxWait = Math.max(c.maxWait, wait); }
      }
      c.waiting = [];
    }
  }

  // Pešak sme da krene: na semaforu kada ima "zeleno za pešake", na zebri kada nijedno vozilo
  // nije toliko blizu da ne može bezbedno da stane (Zakon o bezbednosti saobraćaja – prvenstvo pešaka na prelazu).
  pedCanStart(a, t) {
    const w = this.controller.walk?.(a.idx);
    if (w !== undefined && w !== null) return w;
    for (const ln of a.lanes) for (const v of ln.vehicles) {
      if (v.committed && ln.len - v.s < Math.max(8, (v.v * v.v) / (2 * 3) + 3)) return false;
    }
    for (const v of this.vehicles) {
      if (v.seg === 1 && v.p.dest === a.idx) return false;
      if (v.seg === 2 && v.p.dest === a.idx && v.s < 6) return false;
    }
    return true;
  }

  // trenutni poprečni položaj pešaka na prelazu
  pedY(c, q, t) {
    const f = Math.min(1, Math.max(0, (t - q.start) / q.dur));
    return q.side ? c.y1 - f * (c.y1 - c.y0) : c.y0 + f * (c.y1 - c.y0);
  }
  // vozilo čeka pešaka koji je u traci kroz koju vozilo prelazi prelaz (svoja ulazna traka na
  // prelazu polaznog kraka, izlazna traka na prelazu odredišnog), ili joj se približava (≤2 s)
  pedBlocked(v) {
    const t = this.t;
    const hit = (c, yv) => {
      for (const q of c.crossing) {
        const y = this.pedY(c, q, t);
        const toward = q.side ? y > yv : y < yv;
        if (Math.abs(y - yv) < LANE_W / 2 + 1 + (toward ? 2.4 : 0)) return true;
      }
      return false;
    };
    const a = this.aps[v.ap], o = a.cw, dst = this.aps[v.p.dest].cw;
    if (o && o.crossing.length && hit(o, (a.lanesIn - v.k - 0.5) * LANE_W)) return true;
    if (dst && dst.crossing.length && hit(dst, -((v.p.outJ ?? 0) + 0.5) * LANE_W)) return true;
    return false;
  }

  spawn(a, k, p) {
    const target = a.lanes[k];
    const ln = target.bay ? a.lanes[target.feeder] : target;
    const last = ln.vehicles[ln.vehicles.length - 1];
    const path = this.paths[`${a.idx}-${k}-${p.route.dest}`];
    const kind = p.truck ? TRUCK : CAR;
    const v = {
      id: this.nextId++, ap: a.idx, k: ln.k, lane: ln, p: path, bayK: target.bay ? k : null, key: p.route.key, move: p.route.move,
      seg: 0, s: 0, v: last ? Math.min(a.v0, last.v + 2) : a.v0, len: kind.len, amax: kind.a, truck: p.truck,
      committed: false, hasStopped: false, spawnT: p.at, stops: 0, stopped: false, stoppedTime: 0, fuel: 0,
      measured: p.at > this.opts.warmup,
    };
    ln.vehicles.push(v);
    this.vehicles.push(v);
  }

  // ulazak u kratku traku za skretanje
  bayFull(a, k) {
    const b = a.lanes[k], last = b.vehicles[b.vehicles.length - 1];
    return !!last && last.s - last.len < b.entryS + 1.5;
  }
  updateLane(a, ln, t, dt) {
    const vs = ln.vehicles;
    if (!vs.length) return;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      if (v.bayK == null) continue;
      const b = a.lanes[v.bayK];
      if (v.s >= b.entryS - 1 && !this.bayFull(a, v.bayK)) {
        vs.splice(i, 1); i--;
        v.s = Math.max(v.s, b.entryS); v.k = v.bayK; v.lane = b; v.bayK = null;
        b.vehicles.push(v);
      }
    }
    if (!vs.length) return;
    const accs = new Array(vs.length);
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      const d = ln.len - v.s;
      // detektor 30 m ispred linije (za adaptivni semafor)
      if (d < 32 && d > 0) ln.detT = t;
      // odluka o ulasku u raskrsnicu – samo prvo vozilo koje još nema dozvolu
      const C = this.controller;
      if (v.bayK == null && (!v.committed || C.dynamic) && (i === 0 || vs[i - 1].committed)) {
        if (C.requiresStop(v) && !v.hasStopped && d < 6 && v.v < 1.5) { v.hasStopped = true; v.stopT = t; }
        const near = d < C.decisionDist(v, d);
        if (near && (!C.requiresStop(v) || v.hasStopped)) {
          // ta = vreme do linije zaustavljanja (vozilo odlučuje unapred, kao vozač koji gleda prazninu)
          const ac = v.amax * 0.8;
          const ta = d <= 0.5 ? 0 : (-v.v + Math.sqrt(v.v * v.v + 2 * ac * d)) / ac;
          const ok = !this.pedBlocked(v, d) && C.permit(v, t, d, ta);
          if (ok && !v.committed) { v.committed = true; v.commitT = t; ln.plannedT = t + ta; }
          else if (!ok && v.committed) v.committed = false; // semafor prešao u žuto/crveno, vozilo može da stane
        } else if (C.dynamic && v.committed) v.committed = false;
      } else if (C.dynamic && v.committed) v.committed = false;
      // vođa
      let gap = Infinity, dv = 0;
      if (i > 0) {
        const L = vs[i - 1];
        gap = L.s - L.len - v.s; dv = v.v - L.v;
      } else if (ln.lastEntered && ln.lastEntered.seg === 1 && ln.lastEntered.s < 40) {
        const L = ln.lastEntered;
        gap = d + L.s - L.len; dv = v.v - L.v;
      }
      if (!v.committed) {
        const gs = d - 0.5 + IDM.s0; // vozilo staje ~0,5 m pre linije
        if (gs < gap) { gap = gs; dv = v.v; }
      }
      if (v.bayK != null && this.bayFull(a, v.bayK)) { // traka za skretanje je puna: čeka na ulazu u nju
        const gs = a.lanes[v.bayK].entryS - 1 - v.s + IDM.s0;
        if (gs < gap) { gap = gs; dv = v.v; }
      }
      // željena brzina – usporavanje pred skretanje
      const v0 = Math.min(a.v0, Math.sqrt(v.p.vT * v.p.vT + 2 * 1.5 * Math.max(0, d)));
      accs[i] = idmAcc(v.v, v0, gap, dv, v.amax);
    }
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      let nv = Math.max(0, v.v + accs[i] * dt);
      let ns = v.s + (v.v + nv) / 2 * dt;
      if (i > 0) {
        const L = vs[i - 1];
        const lim = L.s - L.len - 0.5;
        if (ns > lim) { ns = Math.max(v.s, lim); nv = Math.min(nv, L.v); }
      }
      if (!v.committed && ns > ln.len - 0.3) { ns = Math.max(v.s, ln.len - 0.3); nv = 0; }
      if (v.bayK != null && this.bayFull(a, v.bayK) && ns > a.lanes[v.bayK].entryS - 1) { ns = Math.max(v.s, a.lanes[v.bayK].entryS - 1); nv = 0; }
      this.trackVehicle(v, nv, (nv - v.v) / dt, dt);
      v.s = ns; v.v = nv;
    }
    // prelazak linije zaustavljanja
    while (vs.length && vs[0].s >= ln.len) {
      const v = vs.shift();
      v.s -= ln.len; v.seg = 1;
      ln.lastEntered = v; ln.lastEntryT = t;
      v.entryT = t;
    }
  }

  trackVehicle(v, nv, acc, dt) {
    if (nv < 0.5) {
      v.stoppedTime += dt;
      if (!v.stopped) { v.stops++; v.stopped = true; }
    } else if (nv > 3) v.stopped = false;
    // gorivo [L/s]: prazan hod + otpor kretanja + ubrzanje
    const k = v.truck ? 3.2 : 1;
    const rate = 0.00028 + 4.0e-5 * nv + 1.6e-4 * Math.max(0, acc) * nv;
    v.fuel += rate * k * dt;
  }

  finish(v, t) {
    this.minuteAcc.served++;
    if (t > this.opts.warmup) { this.stats.exitedInPeriod++; this.stats.ap[v.ap].exits++; }
    if (!v.measured) return;
    const tt = t - v.spawnT;
    const delay = Math.max(0, tt - v.p.ff);
    const st = this.stats.ap[v.ap];
    st.n++; st.delay += delay; st.tt += tt; st.stops += v.stops; st.fuel += v.fuel; st.co2 += v.fuel * (v.truck ? 2.64 : 2.35);
    this.stats.done.push({ ap: v.ap, move: v.move, key: v.key, delay, tt, stops: v.stops });
    this.minuteAcc.delay += delay; this.minuteAcc.dn++;
  }

  sampleQueues(t, measuring) {
    let totalQ = 0;
    for (const a of this.aps) {
      let qv = this.pending[a.idx].length, qm = 0;
      for (const ln of a.lanes) {
        let back = null;
        for (const v of ln.vehicles) if (v.v < 1.5 && ln.len - v.s < 400) { qv++; back = v; }
        if (back) qm = Math.max(qm, ln.len - back.s + back.len);
      }
      qm += this.pending[a.idx].length * 7 / Math.max(1, a.lanesIn);
      totalQ += qv;
      if (measuring) {
        const st = this.stats.ap[a.idx];
        st.qSamples.push(qm);
        st.qMaxM = Math.max(st.qMaxM, qm);
        st.qMaxV = Math.max(st.qMaxV, qv);
      }
      a.queueM = qm; a.queueV = qv;
    }
    this.minuteAcc.q += totalQ; this.minuteAcc.n++;
    if (Math.round(t) % 60 === 0) {
      const m = this.minuteAcc;
      if (measuring) this.stats.timeline.push({
        min: Math.round((t - this.opts.warmup) / 60),
        queue: m.n ? m.q / m.n : 0, served: m.served, delay: m.dn ? m.delay / m.dn : null,
      });
      this.minuteAcc = { q: 0, n: 0, served: 0, delay: 0, dn: 0 };
    }
  }

  // ---------------------------------------------------------------- prihvatanje praznina
  // Vraća true ako vozilo v može bezbedno da uđe u raskrsnicu s obzirom na konfliktne tokove.
  // yieldTo: skup ključeva pokreta kojima v ustupa prvenstvo (ili null), tc: kritični interval [s]
  gapOK(v, yieldTo, tc, boxFrac = 0.8) {
    if (this.isRoundabout) return this.ringGapOK(v, tc);
    const conf = this.conflicts[v.key];
    // raskrsnica zauzeta konfliktnim vozilom?
    const cs = this.confS[v.key] || {};
    for (const u of this.vehicles) {
      if (u.seg !== 1 || u === v || !conf.has(u.key)) continue;
      // vozilo u raskrsnici blokira dok ne prođe tačku konflikta
      const sc = this.confS[u.key]?.[v.key] ?? u.p.len * boxFrac;
      if (u.s < Math.min(sc + u.len + 1, u.p.len * boxFrac + u.len)) return false;
    }
    if (!yieldTo || !yieldTo.size) return true;
    for (const a of this.aps) {
      if (a.idx === v.ap) continue;
      for (const ln of a.lanes) {
        for (const u of ln.vehicles) {
          if (!yieldTo.has(u.key)) continue;
          const d = ln.len - u.s;
          if (d > 150) continue;
          // vreme dolaska konfliktnog vozila do tačke konflikta
          const sc = this.confS[u.key]?.[v.key] ?? 0;
          // sporo ili zaustavljeno vozilo koje ima pravo prolaza (npr. red koji kreće na zeleno)
          // stiže za vreme ubrzanja (a ≈ 2 m/s²), a ne D / v
          const D = d + sc;
          const eta = u.v > 6 ? D / u.v : Math.min(D / Math.max(u.v, 1), (-u.v + Math.sqrt(u.v * u.v + 4 * D)) / 2);
          if (eta < tc) return false;
        }
      }
    }
    return true;
  }

  ringGapOK(v, tc) {
    const th = v.p.info.thIn;
    const myRc = v.p.info.Rc;
    // vozila sa drugih ulaza koja su već dobila dozvolu, a još nisu na prstenu
    for (const a of this.aps) {
      if (a.idx === v.ap) continue;
      for (const ln of a.lanes) for (const u of ln.vehicles) {
        if (!u.committed) continue;
        const I = u.p.info;
        const delta = mod2pi(th - I.thIn);
        if (delta > I.span + 0.05) continue;
        const eta = (ln.len - u.s) / Math.max((u.v + u.p.vT) / 2, 3) + (I.sArcStart + delta * I.Rc) / Math.max(u.p.vT, 3);
        if (eta < tc) return false;
      }
    }
    for (const u of this.vehicles) {
      if (u.seg !== 1 || u === v || u.ap === v.ap) continue;
      const I = u.p.info;
      let ang, extra = 0;
      if (u.s < I.sArcStart) { ang = I.thIn; extra = I.sArcStart - u.s; }
      else if (u.s <= I.sArcEnd) ang = I.thIn + (u.s - I.sArcStart) / I.Rc;
      else continue;
      const traveled = ang - I.thIn;
      const ahead = mod2pi(ang - th) * myRc; // koliko je u ispred tačke ulaska
      if (ahead < 6 && extra === 0 && u.ap !== v.ap) return false; // fizički zauzeto mesto ulivanja
      const delta = mod2pi(th - ang);
      if (traveled + delta > I.span + 0.05) continue; // izlazi pre naše tačke ulaska
      const eta = (delta * I.Rc + extra) / Math.max(u.v, 3);
      if (eta < tc) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- pokretanje
  runAll(onProgress) {
    const end = this.opts.warmup + this.opts.duration;
    let lastP = 0;
    while (!this.done) {
      this.step();
      if (onProgress && this.t - lastP > 300) { lastP = this.t; onProgress(this.t / end); }
    }
    return this.results();
  }

  results() {
    const T = this.opts.duration;
    const tEnd = this.t;
    // vozila koja nisu stigla da izađu (zagušenje) – uračunati njihovo dosadašnje kašnjenje
    const unfinished = this.aps.map(() => ({ n: 0, delay: 0, fuel: 0, co2: 0, tt: 0, stops: 0 }));
    for (const v of this.vehicles) {
      if (!v.measured) continue;
      const tt = tEnd - v.spawnT;
      const dGuess = Math.max(0, tt - v.p.ff * 0.5);
      const u = unfinished[v.ap];
      u.n++; u.delay += dGuess; u.tt += tt; u.stops += v.stops; u.fuel += v.fuel; u.co2 += v.fuel * (v.truck ? 2.64 : 2.35);
    }
    this.aps.forEach((a, i) => this.pending[i].forEach((p) => {
      if (p.at > this.opts.warmup) {
        const u = unfinished[i], f = 0.00028 * (tEnd - p.at) * (p.truck ? 3.2 : 1);
        u.n++; u.delay += tEnd - p.at; u.tt += tEnd - p.at; u.stops += 1; u.fuel += f; u.co2 += f * 2.4;
      }
    }));

    const per = this.aps.map((a, i) => {
      const s = this.stats.ap[i];
      const u = unfinished[i];
      const n = s.n + u.n;
      const delay = n ? (s.delay + u.delay) / n : 0;
      const q = s.qSamples.slice().sort((x, y) => x - y);
      return {
        id: a.id, name: a.name, dir: compass(a.bearing), lanesIn: a.lanesIn,
        demand: Math.round(a.volume), arrivals: Math.round(s.arrivals * 3600 / T),
        served: Math.round(s.exits * 3600 / T), unfinished: u.n,
        delay, tt: n ? (s.tt + u.tt) / n : 0, stopsPerVeh: n ? (s.stops + u.stops) / n : 0,
        nMeas: s.n, queueMax: s.qMaxM, queue95: q.length ? q[Math.floor(q.length * 0.95)] : 0,
        queueAvg: q.length ? q.reduce((x, y) => x + y, 0) / q.length : 0, queueMaxVeh: s.qMaxV,
        fuel: s.fuel + u.fuel, co2: s.co2 + u.co2,
      };
    }).filter((r, i) => this.aps[i].lanesIn > 0);

    const sum = (f) => per.reduce((x, r) => x + f(r), 0);
    const nServed = this.stats.done.length;
    const nAll = nServed + sum((r) => r.unfinished);
    const totDelay = sum((r) => r.delay * (r.nMeas + r.unfinished));
    const fuel = sum((r) => r.fuel), co2 = sum((r) => r.co2);
    const byMove = { L: [], T: [], R: [] };
    for (const d of this.stats.done) byMove[d.move].push(d.delay);
    return {
      design: this.design,
      controller: this.controller.describe(),
      perApproach: per,
      total: {
        demand: sum((r) => r.demand),
        throughput: Math.round(this.stats.exitedInPeriod * 3600 / T),
        delay: nAll ? totDelay / nAll : 0,
        tt: nAll ? (this.stats.done.reduce((x, d) => x + d.tt, 0) + unfinished.reduce((x, u) => x + u.tt, 0)) / nAll : 0,
        stops: nAll ? (this.stats.done.reduce((x, d) => x + d.stops, 0) + unfinished.reduce((x, u) => x + u.stops, 0)) / nAll : 0,
        queueMax: Math.max(0, ...per.map((r) => r.queueMax)),
        queue95: Math.max(0, ...per.map((r) => r.queue95)),
        unfinished: sum((r) => r.unfinished),
        fuelPerVeh: nAll ? fuel / nAll : 0,
        co2PerHour: co2 * 3600 / T,
        fuelPerHour: fuel * 3600 / T,
        vehHoursDelay: totDelay / 3600 * 3600 / T,
      },
      peds: this.aps.filter((a) => a.cw).map((a) => {
        const c = a.cw;
        // pešaci koji još čekaju ulaze u prosek
        let n = c.n, del = c.delay;
        for (const w of c.waiting) if (w.measured) { n++; del += tEnd - w.at; }
        return { id: a.id, name: a.name, dir: compass(a.bearing), peds: c.peds, n, delay: n ? del / n : 0, maxWait: Math.max(c.maxWait, ...c.waiting.map((w) => tEnd - w.at), 0), len: c.len };
      }),
      banned: this.banned.map((b) => ({ ...b, dir: compass(this.aps[b.from].bearing), name: this.aps[b.from].name })),
      byMove: Object.fromEntries(Object.entries(byMove).map(([k, arr]) => [k, arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null])),
      timeline: this.stats.timeline,
    };
  }

  // pozicija vozila u lokalnim koordinatama [x, y, pravac]
  pose(v) {
    if (v.seg === 0) return pointAt(v.lane.path, v.s);
    if (v.seg === 1) return pointAt(v.p.path, v.s);
    return pointAt(v.p.out.path, v.s);
  }
}

function idmAcc(v, v0, gap, dv, amax) {
  const sStar = IDM.s0 + Math.max(0, v * IDM.T + v * dv / (2 * Math.sqrt(amax * IDM.b)));
  const free = 1 - Math.pow(v / Math.max(v0, 0.1), 4);
  const inter = gap === Infinity ? 0 : (sStar / Math.max(gap, 0.1)) ** 2;
  return Math.max(-9, amax * (free - inter));
}

function polylinesCross(p, q) {
  // vraća [s duž p, s duž q] prve tačke preseka ili null
  let sp = 0;
  for (let i = 1; i < p.length; i++) {
    let sq = 0;
    for (let j = 1; j < q.length; j++) {
      const t = segIntersectT(p[i - 1], p[i], q[j - 1], q[j]);
      if (t) return [sp + t[0] * dist(p[i - 1], p[i]), sq + t[1] * dist(q[j - 1], q[j])];
      sq += dist(q[j - 1], q[j]);
    }
    sp += dist(p[i - 1], p[i]);
  }
  return null;
}
function segIntersectT(a, b, c, d) {
  if (!segmentsIntersect(a, b, c, d)) return null;
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return [t, u];
}

// Pokreće više ponavljanja sa različitim seed-om i usrednjava rezultate (statistička pouzdanost)
export function runReplications(scene, design, opts = {}, reps = 3, onProgress) {
  const all = [];
  for (let r = 0; r < reps; r++) {
    const sim = new Simulation(scene, design, { ...opts, seed: (opts.seed || 1) + r });
    all.push(sim.runAll((p) => onProgress && onProgress((r + p) / reps)));
  }
  return averageResults(all);
}

export function averageResults(all) {
  const n = all.length;
  const avg = (f) => all.reduce((s, r) => s + f(r), 0) / n;
  const base = all[0];
  const total = {};
  for (const k of Object.keys(base.total)) total[k] = avg((r) => r.total[k]);
  const delays = all.map((r) => r.total.delay);
  const mean = total.delay;
  const sd = Math.sqrt(delays.reduce((s, d) => s + (d - mean) ** 2, 0) / Math.max(1, n - 1));
  total.delayCI = n > 1 ? 1.96 * sd / Math.sqrt(n) : 0;
  const perApproach = base.perApproach.map((p, i) => {
    const o = { ...p };
    for (const k of Object.keys(p)) if (typeof p[k] === 'number') o[k] = avg((r) => r.perApproach[i][k]);
    return o;
  });
  const byMove = {};
  for (const m of ['L', 'T', 'R']) {
    const vals = all.map((r) => r.byMove[m]).filter((x) => x != null);
    byMove[m] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  const len = Math.min(...all.map((r) => r.timeline.length));
  const timeline = [];
  for (let i = 0; i < len; i++) {
    timeline.push({
      min: base.timeline[i].min,
      queue: avg((r) => r.timeline[i].queue),
      served: avg((r) => r.timeline[i].served),
    });
  }
  const peds = base.peds.map((p, i) => ({ ...p, delay: avg((r) => r.peds[i].delay), maxWait: avg((r) => r.peds[i].maxWait), n: avg((r) => r.peds[i].n) }));
  const pn = peds.reduce((x, p) => x + p.n, 0);
  total.pedDelay = pn ? peds.reduce((x, p) => x + p.delay * p.n, 0) / pn : null;
  return { design: base.design, controller: base.controller, perApproach, total, byMove, timeline, peds, banned: base.banned, reps: n };
}
