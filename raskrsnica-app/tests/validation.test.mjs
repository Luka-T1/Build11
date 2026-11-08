// Validacija simulatora prema HCM 7 (Highway Capacity Manual) – proverava da simulirani
// kapacitet odgovara zvaničnim formulama. Pokretanje: node tests/validation.test.mjs
import { finalizeApproach } from '../js/scene.js';
import { Simulation } from '../js/simulation.js';

const mk = (vols, splits) => ({
  center: { lat: 44.8, lng: 20.46 },
  approaches: [0, 90, 180, 270].map((b, i) => finalizeApproach({ bearing: b, lanesIn: 1, lanesOut: 1, speed: 50, volume: vols[i], heavy: 0, split: splits?.[i] || { L: 0, T: 100, R: 0 } }, i)),
});
function served(scene, design, ap, dur = 3600) {
  const res = [];
  for (let seed = 1; seed <= 3; seed++) {
    const s = new Simulation(scene, design, { duration: dur, warmup: 600, seed });
    const r = s.runAll();
    res.push({ q: r.perApproach.find((p) => p.id === scene.approaches[ap].id).served, sim: s });
  }
  return { q: res.reduce((a, b) => a + b.q, 0) / res.length, sim: res[0].sim };
}
let fail = 0;
const row = (name, simV, hcm, tol) => {
  const err = (simV - hcm) / hcm * 100;
  const ok = Math.abs(err) <= tol;
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name.padEnd(44)} sim ${simV.toFixed(0).padStart(5)}  HCM ${hcm.toFixed(0).padStart(5)}  odstupanje ${err >= 0 ? '+' : ''}${err.toFixed(1)}%`);
  return { name, sim: Math.round(simV), hcm: Math.round(hcm), err: +err.toFixed(1) };
};
const out = [];

console.log('\n1) Kružni tok, jedna traka – kapacitet ulaza c = 1380·e^(−0.00102·vc)');
for (const vc of [0, 300, 600, 900, 1200]) {
  // istok (1) prezasićen; sever(0) vozi pravo na jug -> prolazi ispred ulaza istok? kretanje S->J prolazi pored I (u smeru suprotnom kazaljci: S(90°)->Z(180°)->J(270°)... računamo analitički)
  // kružni tok ispred ulaza Istok čine vozila sa Juga (pravo) i sa Zapada (levo), kao u realnim uslovima
  const sc = mk([0, 2600, vc / 2, vc / 2], [null, null, { L: 0, T: 100, R: 0 }, { L: 100, T: 0, R: 0 }]);
  const d = { type: 'roundabout', params: { radius: 18, ringLanes: 1 } };
  const r = served(sc, d, 1);
  const vcA = vcFor(r.sim, 1);
  out.push(row(`vc = ${Math.round(vcA)} voz/h`, r.q, 1380 * Math.exp(-0.00102 * vcA), 12));
}
console.log('\n1b) Kružni tok, dve trake – kapacitet desne trake ulaza c = 1420·e^(−0.00085·vc)');
for (const vc of [300, 800]) {
  const sc = mk([0, 2600, vc / 2, vc / 2], [null, null, { L: 0, T: 100, R: 0 }, { L: 100, T: 0, R: 0 }]);
  const d = { type: 'roundabout', params: { radius: 24, ringLanes: 2 } };
  const r = served(sc, d, 1);
  out.push(row(`2 trake, vc = ${Math.round(vcFor(r.sim, 1))} voz/h`, r.q, 1420 * Math.exp(-0.00085 * vcFor(r.sim, 1)), 15));
}
console.log('\n1c) Kružni tok na demo raskrsnici (4 kraka, mešoviti tokovi) – kapacitet svakog ulaza');
{
  const { demoScene } = await import('../js/scene.js');
  for (let i = 0; i < 4; i++) {
    const base = demoScene();
    const ref = new Simulation(base, { type: 'roundabout', params: { radius: 16, ringLanes: 1 } }, {});
    const sc = demoScene(); sc.approaches[i].volume = 2600;
    const s = new Simulation(sc, { type: 'roundabout', params: { radius: 16, ringLanes: 1 } }, { duration: 1800, warmup: 300, seed: 2 });
    s.controller.tcSim = ref.controller.tcSim; // ponašanje vozača kao pri stvarnom opterećenju
    const r = s.runAll();
    out.push(row(`ulaz ${r.perApproach[i].dir}, vc = ${Math.round(ref.controller.vc[i])} voz/h`, r.perApproach[i].served, ref.controller.analytic()[i], 15));
  }
}
console.log('\n2) Semafor – zasićeni tok jedne trake (HCM osnovni 1900, gradski uslovi ~1750–1900 voz/h zelenog)');
{
  const sc = mk([3000, 0, 3000, 0]);
  sc.approaches[1].lanesIn = 0; sc.approaches[3].lanesIn = 0;
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two', cycle: 90 } };
  const s = new Simulation(sc, d, { duration: 3600, warmup: 600, seed: 3 });
  const r = s.runAll();
  const g = s.controller.phases[0].green, C = s.controller.cycle;
  // efektivno zeleno = zeleno + žuto − izgubljeno vreme (≈ 4 s)
  const sat = r.perApproach[0].served / ((g + 3 - 4) / C);
  out.push(row('zasićeni tok [voz/h/traci zelenog]', sat, 1850, 7));
}
console.log('\n3) STOP na sporednom – kapacitet sporednog "pravo" c = 3600/tf·e^(−vc(tc−tf/2)/3600), tc 6,5 tf 4,0');
for (const major of [0, 200, 400, 600]) {
  const sc = mk([major, 1500, major, 0]);
  const d = { type: 'priority', params: { stop: true, major: [0, 2] } };
  const r = served(sc, d, 1);
  const vc = 2 * major;
  // HCM: sporedni "pravo" ukršta oba smera glavnog toka; korekcija za STOP: tc 6,5 + ~0 (dvotračni glavni)
  out.push(row(`glavni tok ${vc} voz/h`, r.q, 3600 / 4.0 * Math.exp(-vc * (6.5 - 2.0) / 3600), 15));
}
function vcFor(sim, i) { return sim.controller.vc[i]; }
import { writeFileSync } from 'fs';
writeFileSync(new URL('./validation-results.json', import.meta.url), JSON.stringify({ date: new Date().toISOString().slice(0, 10), rows: out }, null, 1));
console.log(fail ? `\nNEUSPEŠNO: ${fail}` : '\nVALIDACIJA PROŠLA');
process.exit(fail ? 1 : 0);
