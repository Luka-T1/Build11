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

  phaseLanes(ph) {
    const lanes = [];
    for (const k of Object.keys(ph.moves)) {
      const m = this.sim.moves[k];
      const a = this.sim.aps[m.from];
      for (const ki of a.allowed[m.move]) if (!lanes.includes(a.lanes[ki])) lanes.push(a.lanes[ki]);
    }
    return lanes;
  }

  hasDemand(ph) {
    for (const i of ph.walk || []) if (this.sim.aps[i].cw.waiting.length) return true;
    for (const ln of this.phaseLanes(ph)) {
      for (const v of ln.vehicles) if (ph.moves[v.key] && ln.len - v.s < 120) return true;
    }
    return false;
  }

  update(t, dt) {
    this.timer += dt;
    const ph = this.phases[this.phase];
    if (this.stage === 'G') {
      let end;
      if (this.actuated) {
        const lanes = this.phaseLanes(ph);
        const lastDet = Math.max(-1e9, ...lanes.map((l) => l.detT));
        const gapOut = t - lastDet > 3.0;
        const othersWaiting = this.phases.some((p, i) => i !== this.phase && this.hasDemand(p));
        end = this.timer >= ph.minGreen && othersWaiting && (gapOut || this.timer >= ph.maxGreen);
      } else end = this.timer >= ph.green;
      if (end) { this.stage = 'Y'; this.timer = 0; }
    } else if (this.stage === 'Y' && this.timer >= this.yellow) { this.stage = 'AR'; this.timer = 0; }
    else if (this.stage === 'AR' && this.timer >= this.allRed) {
      let next = (this.phase + 1) % this.phases.length;
      if (this.actuated) {
        for (let i = 0; i < this.phases.length; i++) {
          const c = (this.phase + 1 + i) % this.phases.length;
          if (this.hasDemand(this.phases[c])) { next = c; break; }
        }
      }
      this.phase = next; this.stage = 'G'; this.timer = 0;
    }
  }

  permit(v, t, d, ta = 0) {
    const ph = this.phases[this.phase];
    const mode = ph.moves[v.key];
    if (!mode) {
      // dopunska zelena strelica za desno: skretanje na crveno uz ustupanje prvenstva
      // svim vozilima kojima je upaljeno zeleno/žuto i pešacima (vozilo prilazi skoro do zaustavljanja)
      if (v.move === 'R' && this.sim.aps[v.ap].rightArrow && d < 6 && v.v < 3) {
        const green = this.stage === 'AR' ? null : new Set([...this.sim.conflicts[v.key]].filter((k) => ph.moves[k]));
        return this.sim.gapOK(v, green, 6.2 + Math.max(0, ta - 1));
      }
      return false;
    }
    if (this.stage === 'G') {
      if (mode === 'P') return this.sim.gapOK(v, null, 0);
      return this.sim.gapOK(v, ph.yieldTo[v.key], 4.5);
    }
    if (this.stage === 'Y' && d < (v.v * v.v) / (2 * 3.5) + 1) return true; // ne može bezbedno da stane
    // "sneakers": levo skretanje koje čeka na sredini raskrsnice prolazi na kraju faze
    if (this.stage !== 'G' && mode === 'p' && d < 3 && v.v < 2 && this.timer < 2.5) return this.sim.gapOK(v, ph.yieldTo[v.key], 1.5, 0.4);
    return false;
  }

  // zeleno za pešake na prelazu preko kraka i: samo u fazi sa pešacima, i samo dok ima
  // dovoljno zelenog do kraja faze da pešak pređe ceo prelaz
  walk(i) {
    const ph = this.phases[this.phase];
    if (this.stage !== 'G' || !ph.walk.has(i)) return false;
    const g = this.actuated ? ph.minGreen : ph.green;
    return this.timer <= g - this.sim.aps[i].cw.dur;
  }

  signalState(i) {
    if (this.sim.aps[i].lanesIn === 0) return null;
    const ph = this.phases[this.phase];
    const st = {};
    for (const m of Object.values(this.sim.moves)) {
      if (m.from !== i) continue;
      const mode = ph.moves[m.key];
      let c = 'R';
      if (mode && this.stage === 'G') c = mode === 'P' ? 'G' : 'g';
      else if (mode && this.stage === 'Y') c = 'Y';
      else if (!mode && m.move === 'R' && this.sim.aps[i].rightArrow) c = 'A';
      if (!st[m.move] || (c !== 'R' && c !== 'A') || st[m.move] === 'R') st[m.move] = c;
    }
    return st;
  }

  pedState(i) {
    if (!this.sim.aps[i].cw) return null;
    return this.walk(i) ? 'walk' : (this.stage === 'G' && this.phases[this.phase].walk.has(i)) ? 'clear' : 'stop';
  }

  describe() {
    return {
      label: this.actuated ? 'Semafor – adaptivni (detektori)' : 'Semafor – fiksni plan (Webster)',
      cycle: this.cycle,
      lines: [
        `Ciklus ${this.cycle} s (žuto ${this.yellow} s, sve crveno ${this.allRed} s)`,
        ...this.phases.map((p, i) => `Faza ${i + 1}: ${p.name} – zeleno ${p.green} s${this.actuated ? ` (min ${p.minGreen}, max ${Math.round(p.maxGreen)})` : ''}${p.walk.size && !p.ped ? `, pešaci: ${[...p.walk].map((j) => this.sim.aps[j].dirName).join(', ')}` : ''}`),
        ...(this.manual ? ['Zelena vremena zadata ručno'] : []),
      ],
      phases: this.phases.map((p) => ({ name: p.name, green: p.green, ped: !!p.ped, pedMin: p.pedMin, y: p.y })),
      yellow: this.yellow, allRed: this.allRed,
    };
  }

  analytic() {
    const { aps } = this.sim;
    return aps.map((a) => {
      if (a.lanesIn === 0) return null;
      let g = 0;
      for (const ph of this.phases) if (Object.keys(ph.moves).some((k) => this.sim.moves[k].from === a.idx)) g += ph.green;
      const fhv = 1 / (1 + (a.heavy ?? 0.05));
      return a.lanesIn * SAT * fhv * Math.min(1, (g + 1) / this.cycle);
    });
  }
}

// ================================================================== PRVENSTVO (STOP / USTUPI)
const GAP = { // HCM 7, dvotračni glavni put
  majorL: { tc: 4.1, tf: 2.2 }, minorR: { tc: 6.2, tf: 3.3 }, minorT: { tc: 6.5, tf: 4.0 }, minorL: { tc: 7.1, tf: 3.5 },
};

export class PriorityController extends IntersectionController {
  constructor(sim, params) {
    super(sim, params);
    const { aps, moves } = sim;
    let major = params.major;
    if (!major) {
      const axes = pairApproaches(aps).map((ax) => ({ ax, w: ax.reduce((s, i) => s + aps[i].volume + (aps[i].classRank || 0) * 300, 0) }));
      axes.sort((x, y) => y.w - x.w);
      major = axes[0]?.ax || [];
      if (major.length === 1 && axes[1]) major = [...major, ...axes[1].ax.slice(0, 1)];
    }
    this.major = new Set(major);
    this.rank = {}; this.gap = {};
    for (const m of Object.values(moves)) {
      const maj = this.major.has(m.from);
      let r, g;
      if (maj) { r = m.move === 'L' ? 2 : 1; g = m.move === 'L' ? GAP.majorL : null; }
      else { r = m.move === 'R' ? 2 : m.move === 'T' ? 3 : 4; g = m.move === 'R' ? GAP.minorR : m.move === 'T' ? GAP.minorT : GAP.minorL; }
      this.rank[m.key] = r; this.gap[m.key] = g;
    }
    this.yieldTo = {};
    for (const k of Object.keys(moves)) this.yieldTo[k] = new Set([...sim.conflicts[k]].filter((c) => this.rank[c] < this.rank[k]));
    // kalibrisani tc po pokretu (cilj: HCM 7 kapacitet pokreta, Harders)
    this.tcSim = {};
    for (const k of Object.keys(moves)) {
      const g = this.gap[k]; if (!g) continue;
      const vc = [...this.yieldTo[k]].reduce((s, c) => s + moves[c].volume, 0);
      this.tcSim[k] = calibratedTc(vc, harders(vc, g.tc, g.tf), g.tf, PriorityController.TM, g.tc);
    }
  }
  static TM = 1.2;

  // stopLegs: krakovi sa znakom STOP kada ih projektant postavi pojedinačno (ostali sporedni imaju "ustupi")
  requiresStop(v) {
    if (this.major.has(v.ap)) return false;
    if (Array.isArray(this.params.stopLegs)) return this.params.stopLegs.includes(v.ap);
    return this.params.stop !== false;
  }
  signFor(i) { return this.major.has(i) ? null : this.requiresStop({ ap: i }) ? 'stop' : 'yield'; }
  decisionDist(v) { return this.rank[v.key] === 1 ? 90 : this.requiresStop(v) ? 6 : 60; }

  permit(v, t, d, ta = 0) {
    const g = this.gap[v.key];
    if (!g) return this.sim.gapOK(v, null, 0);
    // kod STOP znaka vreme sleđenja nastaje fizički (zaustavljanje + polazak), kod "ustupi" se kontroliše tf
    if (!this.requiresStop(v) && !this.followUpOK(v, t, g.tf, ta)) return false;
    // kod STOP-a tc se meri od zaustavljenog vozila na liniji (ta do ~1 s je već sadržano u tc)
    return this.sim.gapOK(v, this.yieldTo[v.key], this.tcSim[v.key] + (this.requiresStop(v) ? Math.max(0, ta - 1) : ta));
  }

  describe() {
    const names = [...this.major].map((i) => this.sim.aps[i].name || i).join(' – ');
    const label = this.params.none ? 'Bez saobraćajnih znakova (glavni pravac uzet po opterećenju)'
      : Array.isArray(this.params.stopLegs) ? 'Znakovi STOP / ustupi prvenstvo na sporednim krakovima'
      : this.params.stop === false ? 'Prvenstvo prolaza (znak "Ukrštanje sa putem sa prvenstvom")' : 'Raskrsnica sa znakom STOP na sporednom putu';
    return { label, lines: [`Glavni pravac: ${names}`, 'Kritični intervali (HCM): levo s glavnog 4,1 s; sporedni desno 6,2 s, pravo 6,5 s, levo 7,1 s'] };
  }

  analytic() {
    const { aps, moves } = this.sim;
    return aps.map((a) => {
      if (a.lanesIn === 0) return null;
      if (this.major.has(a.idx)) return a.lanesIn * SAT;
      let cap = 0, vol = 0;
      for (const m of Object.values(moves)) {
        if (m.from !== a.idx) continue;
        const vc = [...this.yieldTo[m.key]].reduce((s, k) => s + moves[k].volume, 0);
        const g = this.gap[m.key];
        const c = 3600 / g.tf * Math.exp(-vc * (g.tc - g.tf / 2) / 3600);
        cap += m.volume / Math.max(c, 1); vol += m.volume;
      }
      return vol > 0 ? vol / cap : null; // kapacitet zajedničke trake: Σv / Σ(v/c)
    });
  }
}

// ================================================================== SVE-STOP
export class AllWayStopController extends IntersectionController {
  requiresStop() { return true; }
  signFor() { return 'stop'; }
  permit(v, t) {
    if (!this.sim.gapOK(v, null, 0)) return false;
    if (t - (this.lastEntry || -1e9) < 1.0) return false;
    const conf = this.sim.conflicts[v.key];
    for (const a of this.sim.aps) {
      if (a.idx === v.ap) continue;
      for (const ln of a.lanes) {
        const u = ln.vehicles.find((x) => !x.committed);
        if (!u || !u.hasStopped || !conf.has(u.key)) continue;
        if (u.stopT < v.stopT || (u.stopT === v.stopT && u.id < v.id)) return false;
      }
    }
    if (!this.followUpOK(v, t, 3.5)) return false;
    this.lastEntry = t;
    return true;
  }
  describe() { return { label: 'Raskrsnica sa STOP znakom na svim prilazima', lines: ['Redosled: ko prvi stane, prvi prolazi'] }; }
  analytic() {
    const tot = this.sim.aps.reduce((s, a) => s + a.volume, 0) || 1;
    return this.sim.aps.map((a) => (a.lanesIn ? Math.max(250, 1600 * a.volume / tot) * (a.lanesIn > 1 ? 1.2 : 1) : null));
  }
}

// ================================================================== KRUŽNI TOK
export class RoundaboutController extends IntersectionController {
  constructor(sim, params) {
    super(sim, params);
    // HCM 7 (jedn. 22-1..22-4): 1 traka c = 1380·e^(−0.00102·vc); 2 trake: desna 1420·e^(−0.00085·vc), leva 1350·e^(−0.00092·vc)
    this.g = sim.ringLanes > 1 ? { tc: 4.4, tf: 2.55 } : { tc: 5.0, tf: 2.6 };
    this.vc = this.conflictingFlows();
    this.tcSim = this.vc.map((vc, i) => {
      if (vc == null) return this.g.tc;
      const c = sim.ringLanes > 1 ? 1420 * Math.exp(-0.00085 * vc) : 1380 * Math.exp(-0.00102 * vc);
      // dodatna empirijska korekcija za jako opterećen prsten (dobijena validacijom, tests/validation.test.mjs)
      return calibratedTc(vc, c, this.g.tf, RoundaboutController.TM, this.g.tc) - 0.7 * Math.min(1, Math.max(0, (vc - 450) / 450));
    });
  }
  static TM = 2.6;
  decisionDist() { return 60; }
  permit(v, t, d, ta = 0) {
    // −0,2 s: kompenzacija vremena ubrzanja u simulaciji (kalibrisano na 1380 voz/h pri vc = 0)
    // jednotračni kružni tok ima jednu ulaznu traku: sve trake prilaza se ulivaju u nju
    if (this.sim.ringLanes === 1) {
      const lanes = this.sim.aps[v.ap].lanes;
      const last = Math.max(...lanes.map((l) => Math.max(l.lastEntryT, l.plannedT ?? -1e9)));
      if (t + ta - last < this.g.tf - 0.2) return false;
    } else if (!this.followUpOK(v, t, this.g.tf - 0.2, ta)) return false;
    return this.sim.gapOK(v, null, this.tcSim[v.ap] + Math.max(0, ta - 1));
  }
  describe() {
    return { label: `Kružni tok – ${this.sim.ringLanes === 1 ? 'jednotračni' : 'dvotračni'}`, lines: [`Spoljni poluprečnik ${this.sim.R} m`, `Kapacitet ulaza po HCM 7; interval sleđenja ${this.g.tf} s`] };
  }
  // konfliktni (kružni) tok ispred svakog ulaza [voz/h]
  conflictingFlows() {
    const { aps, moves } = this.sim;
    const ang = (i) => bearingToAngle(aps[i].bearing);
    // krug se obilazi suprotno kazaljci; tok a→b prolazi ispred ulaza i ako je i između a i b
    return aps.map((a) => {
      if (a.lanesIn === 0) return null;
      let vc = 0;
      for (const m of Object.values(moves)) {
        if (m.from === a.idx || m.to === a.idx) continue;
        const span = mod2pi(ang(m.to) - ang(m.from) - 0.01);
        if (mod2pi(ang(a.idx) - ang(m.from)) < span) vc += m.volume;
      }
      return vc;
    });
  }
  analytic() {
    return this.vc.map((vc, i) => {
      if (vc == null) return null;
      const a = this.sim.aps[i];
      if (this.sim.ringLanes > 1 && a.lanesIn > 1) return 1420 * Math.exp(-0.00085 * vc) + 1350 * Math.exp(-0.00092 * vc);
      return (this.sim.ringLanes > 1 ? 1420 * Math.exp(-0.00085 * vc) : 1380 * Math.exp(-0.00102 * vc));
    });
  }
}

export const CONTROLLER_TYPES = {
  signal: SignalController,
  priority: PriorityController,
  allstop: AllWayStopController,
  roundabout: RoundaboutController,
};

export function createController(sim, design) {
  const C = CONTROLLER_TYPES[design.type];
  if (!C) throw new Error('Nepoznat tip raskrsnice: ' + design.type);
  return new C(sim, design.params || {});
}
