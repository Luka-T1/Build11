// =====================================================================================
//  INTERSECTION CONTROLLER – šablon (template) za upravljanje raskrsnicom
// =====================================================================================
//  Svaki tip raskrsnice je jedna klasa koja nasleđuje IntersectionController i
//  implementira isti interfejs. Simulacija ne zna ništa o semaforima ili kružnim
//  tokovima – samo pita kontroler "sme li ovo vozilo da uđe?".
//
//    update(t, dt)        – napreduje interno stanje (faze, tajmeri, detektori)
//    requiresStop(veh)    – da li vozilo mora potpuno da stane (znak STOP)
//    permit(veh, t, d)    – da li vozilo na d metara od linije sme da uđe u raskrsnicu
//    signalState(apIdx)   – stanje signala po prilazu (za crtanje) ili null
//    describe()           – opis plana upravljanja (za izveštaj)
//    analytic()           – analitička (HCM) procena kapaciteta po prilazu, za v/c
//
//  Novi tip upravljanja (npr. adaptivni SCOOT/SCATS, rampni semafor, turbo kružni tok)
//  dodaje se pisanjem nove klase i registracijom u createController().
// =====================================================================================

import { bearingToAngle, norm180 } from './geometry.js';

const TWO_PI = Math.PI * 2;
const mod2pi = (x) => ((x % TWO_PI) + TWO_PI) % TWO_PI;
const SAT = 1800; // zasićeni tok [voz/h/traci]

export class IntersectionController {
  constructor(sim, params = {}) { this.sim = sim; this.params = params; }
  update() {}
  // na kom rastojanju [m] od linije vozilo "pita" kontroler za dozvolu
  decisionDist(v) { return Math.max(4, v.v * 2.2 + 3); }
  requiresStop() { return false; }
  permit() { return true; }
  signalState() { return null; }
  describe() { return { label: 'Bez upravljanja', lines: [] }; }
  analytic() { return this.sim.aps.map(() => null); }

  // interval sleđenja meri se u trenutku kada vozilo stigne do linije (t + ta)
  followUpOK(v, t, tf, ta = 0) { return t + ta - Math.max(v.lane.lastEntryT, v.lane.plannedT ?? -1e9) >= tf; }
  approachVolume(i) { return this.sim.aps[i].volume; }
}

// ------------------------------------------------------------------ pomoćne funkcije
function pairApproaches(aps) {
  const used = new Set(), axes = [];
  const act = aps.filter((a) => a.lanesIn > 0 || a.lanesOut > 0);
  const sorted = act.slice().sort((a, b) => b.volume - a.volume);
  for (const a of sorted) {
    if (used.has(a.idx)) continue;
    let best = null, bestErr = 50;
    for (const b of act) {
      if (b === a || used.has(b.idx)) continue;
      const err = Math.abs(norm180(a.bearing - b.bearing - 180));
      if (err < bestErr) { bestErr = err; best = b; }
    }
    used.add(a.idx);
    if (best) { used.add(best.idx); axes.push([a.idx, best.idx]); } else axes.push([a.idx]);
  }
  return axes; // sortirano po opterećenju
}

// Kalibracija kritičnog intervala: u simulaciji konfliktni tok nije potpuno slučajan (vozila
// drže minimalni razmak tm), pa se tc podešava tako da kapacitet simulacije odgovara HCM 7
// jednačini za dati konfliktni tok (Tanner/Cowan M3 model: c = q·e^(−λ(tc−tm)) / (1−e^(−λ·tf))).
export function calibratedTc(vc, cTarget, tf, tm, tc0) {
  const q = vc / 3600;
  if (q < 0.005 || !(cTarget > 0)) return tc0;
  if (q * tm >= 0.9) return Math.max(tf, tc0 - 1.5);
  const lam = q / (1 - tm * q);
  const x = (cTarget / 3600) * (1 - Math.exp(-lam * tf)) / q;
  const tc = tm - Math.log(x) / lam;
  return Math.min(tc0 + 1.5, Math.max(tf + 0.3, tc));
}
const harders = (vc, tc, tf) => (vc < 1 ? 3600 / tf : vc * Math.exp(-vc * tc / 3600) / (1 - Math.exp(-vc * tf / 3600)));

// ================================================================== SEMAFOR
export class SignalController extends IntersectionController {
  constructor(sim, params) {
    super(sim, params);
    this.actuated = params.control === 'actuated';
    this.yellow = 3; this.allRed = 2;
    this.buildPhases(params.phasing || 'two');
    this.computeTiming();
    this.phase = 0; this.stage = 'G'; this.timer = 0;
    this.dynamic = true; // dozvola se preispituje svakog koraka (promena signala)
  }

  decisionDist() { return 90; }

  buildPhases(scheme) {
    const { aps, moves } = this.sim;
    const axes = pairApproaches(aps);
    const phases = [];
    const movesOf = (i, types) => Object.values(moves).filter((m) => m.from === i && types.includes(m.move)).map((m) => m.key);
    if (scheme === 'split') {
      for (const a of aps) if (a.lanesIn > 0) phases.push({ name: `Faza ${a.name || a.idx}`, moves: Object.fromEntries(movesOf(a.idx, 'LTR').map((k) => [k, 'P'])) });
    } else {
      for (const ax of axes) {
        const label = ax.map((i) => aps[i].dirName || i).join('–');
        if (ax.length === 2 && scheme === 'protLeft') {
          const left = {}, main = {};
          for (const i of ax) { movesOf(i, 'L').forEach((k) => (left[k] = 'P')); movesOf(i, 'TR').forEach((k) => (main[k] = 'P')); }
          if (Object.keys(left).length) phases.push({ name: `${label} levo (zaštićeno)`, moves: left });
          if (Object.keys(main).length) phases.push({ name: `${label} pravo/desno`, moves: main });
        } else {
          const mv = {};
          for (const i of ax) {
            movesOf(i, 'TR').forEach((k) => (mv[k] = 'P'));
            movesOf(i, 'L').forEach((k) => (mv[k] = ax.length === 2 ? 'p' : 'P'));
          }
          if (Object.keys(mv).length) phases.push({ name: `${label}`, moves: mv });
        }
      }
    }
    this.phases = phases.filter((p) => Object.keys(p.moves).length);
    // pokreti za koje se proverava prihvatanje praznine (dozvoljeno levo)
    for (const ph of this.phases) {
      ph.yieldTo = {};
      for (const [k, mode] of Object.entries(ph.moves)) {
        if (mode !== 'p') continue;
        ph.yieldTo[k] = new Set([...this.sim.conflicts[k]].filter((c) => ph.moves[c] === 'P'));
      }
    }
    // Pešački prelazi. Prelaz preko kraka i dobija zeleno u fazi u kojoj nijedno vozilo ne izlazi
    // sa kraka i i nijedno ne ulazi pravo u krak i (skretači u krak i ustupaju pešacima).
    // Opcija "isključiva pešačka faza": sva vozila stoje, svi pešaci prelaze istovremeno.
    const cws = aps.filter((a) => a.cw);
    this.pedMode = this.params.pedPhase === 'exclusive' ? 'exclusive' : 'concurrent';
    for (const ph of this.phases) ph.walk = new Set();
    if (cws.length) {
      if (this.pedMode !== 'exclusive') {
        for (const ph of this.phases) for (const a of cws) {
          const blocked = Object.keys(ph.moves).some((k) => { const m = moves[k]; return m.from === a.idx || (m.to === a.idx && m.move === 'T'); });
          if (!blocked) ph.walk.add(a.idx);
        }
      }
      const unserved = cws.filter((a) => !this.phases.some((ph) => ph.walk.has(a.idx)));
      if (unserved.length) this.phases.push({ name: 'Pešaci (sva vozila stoje)', moves: {}, yieldTo: {}, ped: true, walk: new Set(unserved.map((a) => a.idx)) });
    }
  }

  // najkraće zeleno koje omogućava pešacima da bezbedno pređu: 5 s polazak + dužina / 1,2 m/s
  // Minimum važi samo za "glavnu" fazu prelaza (ph.pedPrimary); u ostalim fazama pešaci prelaze
  // samo ako zeleno to dozvoljava, pa ne produžavaju ciklus bez potrebe.
  pedMinGreen(ph, all = false) {
    let g = 0;
    for (const i of ph.walk || []) if (all || !ph.pedPrimary || ph.pedPrimary.has(i)) g = Math.max(g, 5 + this.sim.aps[i].cw.dur);
    return Math.ceil(g);
  }

  // Webster: optimalni ciklus C0 = (1.5L + 5) / (1 - Y), zeleno proporcionalno kritičnim y.
  // Posle raspodele poštuju se minimumi za pešake; ručno zadata zelena (params.greens) imaju prednost.
  computeTiming() {
    const { aps, moves } = this.sim;
    // Kritični odnos protoka y po fazi. Dozvoljeno levo (uz propuštanje) se preračunava u
    // ekvivalentna vozila pravo: E_L = s_pravo / s_levo, gde je s_levo zasićeni tok levih kroz
    // praznine suprotnog toka (tc 4,5 s, tf 2,5 s; HCM). Desno: E_R = 1,18 (HCM).
    const ys = this.phases.map((ph) => {
      if (ph.ped) return 0;
      let y = 0;
      const byAp = new Map();
      for (const [k, mode] of Object.entries(ph.moves)) {
        const m = moves[k], a = aps[m.from];
        const lanes = a.allowed[m.move];
        if (!lanes.length) continue;
        let E = m.move === 'R' ? 1.18 : 1;
        if (mode === 'p') {
          const vo = [...(ph.yieldTo[k] || [])].reduce((s2, c) => s2 + moves[c].volume, 0);
          const sl = vo < 1 ? SAT : vo * Math.exp(-vo * 4.5 / 3600) / (1 - Math.exp(-vo * 2.5 / 3600));
          E = Math.min(8, Math.max(1, SAT / Math.max(sl, 1)));
        }
        const g = byAp.get(a.idx) || { a, eq: 0, lanes: new Set(), parts: [] };
        g.eq += m.volume * E; lanes.forEach((l) => g.lanes.add(l)); g.parts.push({ eq: m.volume * E, n: lanes.length, all: lanes.length });
        byAp.set(a.idx, g);
      }
      for (const g of byAp.values()) {
        const fhv = 1 / (1 + (g.a.heavy ?? 0.05));
        y = Math.max(y, g.eq / (g.lanes.size * SAT * fhv));
        // pokret ograničen na deo traka (npr. levo samo iz leve trake) – ta traka je kritična
        for (const pt of g.parts) if (pt.n < g.lanes.size) y = Math.max(y, pt.eq / (pt.n * SAT * fhv));
      }
      return Math.max(y, 0.03);
    });
    const n = this.phases.length;
    const L = n * 5; // izgubljeno vreme po fazi [s]
    const Y = ys.reduce((s, y) => s + y, 0);
    const pedFixed = this.phases.reduce((s, ph) => s + (ph.ped ? this.pedMinGreen(ph, true) : 0), 0);
    // Isključiva pešačka faza je za vozila izgubljeno vreme: ulazi u L u Websterovoj formuli.
    let C = typeof this.params.cycle === 'number' ? this.params.cycle : Y < 0.95 ? (1.5 * (L + pedFixed) + 5) / (1 - Y) : 150;
    C = Math.max(30 + n * 10, Math.min(150, Math.round(C)));
    const gTot = Math.max(n * 7, C - n * (this.yellow + this.allRed) - pedFixed);
    this.Y = Y;
    // glavna faza svakog prelaza = faza sa najdužim zelenim za vozila među onima u kojima prelaz ima zeleno
    const g0 = this.phases.map((ph, i) => ph.ped ? 0 : gTot * ys[i] / (Y || 1));
    for (const ph of this.phases) ph.pedPrimary = new Set();
    for (const a of aps) if (a.cw) {
      let best = -1;
      this.phases.forEach((ph, i) => { if (ph.walk.has(a.idx) && (best < 0 || g0[i] > g0[best] || (ph.ped && !this.phases[best].ped))) best = i; });
      if (best >= 0) this.phases[best].pedPrimary.add(a.idx);
    }
    const manual = Array.isArray(this.params.greens) && this.params.greens.length === n ? this.params.greens : null;
    this.phases.forEach((ph, i) => {
      ph.y = ys[i];
      ph.pedMin = this.pedMinGreen(ph);
      ph.green = ph.ped ? ph.pedMin : Math.max(7, Math.round(gTot * ys[i] / (Y || 1)), ph.pedMin);
      if (manual && manual[i] > 0) ph.green = Math.max(5, Math.round(manual[i]));
      ph.minGreen = Math.max(ph.ped ? ph.pedMin : Math.max(6, Math.min(10, ph.green)), ph.pedMin);
      ph.maxGreen = Math.max(ph.green * 1.6, 20, ph.minGreen);
    });
    this.manual = !!manual;
    this.cycle = this.phases.reduce((s, p) => s + p.green + this.yellow + this.allRed, 0);
  }
