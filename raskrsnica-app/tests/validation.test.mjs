// Simulator validation against HCM 7 (Highway Capacity Manual) – checks that the simulated
// capacity matches the official formulas. Run: node tests/validation.test.mjs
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
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name.padEnd(44)} sim ${simV.toFixed(0).padStart(5)}  HCM ${hcm.toFixed(0).padStart(5)}  deviation ${err >= 0 ? '+' : ''}${err.toFixed(1)}%`);
  return { name, sim: Math.round(simV), hcm: Math.round(hcm), err: +err.toFixed(1) };
};
const out = [];

console.log('\n1) Roundabout, one lane – entry capacity c = 1380·e^(−0.00102·vc)');
for (const vc of [0, 300, 600, 900, 1200]) {
  // east (1) is oversaturated; the circulating flow in front of the east entry is made of
  // vehicles from the south (through) and from the west (left), as in real conditions
  const sc = mk([0, 2600, vc / 2, vc / 2], [null, null, { L: 0, T: 100, R: 0 }, { L: 100, T: 0, R: 0 }]);
  const d = { type: 'roundabout', params: { radius: 18, ringLanes: 1 } };
  const r = served(sc, d, 1);
  const vcA = vcFor(r.sim, 1);
  out.push(row(`vc = ${Math.round(vcA)} veh/h`, r.q, 1380 * Math.exp(-0.00102 * vcA), 12));
}
console.log('\n1b) Roundabout, two lanes – right entry lane capacity c = 1420·e^(−0.00085·vc)');
for (const vc of [300, 800]) {
  const sc = mk([0, 2600, vc / 2, vc / 2], [null, null, { L: 0, T: 100, R: 0 }, { L: 100, T: 0, R: 0 }]);
  const d = { type: 'roundabout', params: { radius: 24, ringLanes: 2 } };
  const r = served(sc, d, 1);
  out.push(row(`2 lanes, vc = ${Math.round(vcFor(r.sim, 1))} veh/h`, r.q, 1420 * Math.exp(-0.00085 * vcFor(r.sim, 1)), 15));
}
console.log('\n1c) Roundabout on the demo intersection (4 legs, mixed flows) – capacity of each entry');
{
  const { demoScene } = await import('../js/scene.js');
  for (let i = 0; i < 4; i++) {
    const base = demoScene();
    const ref = new Simulation(base, { type: 'roundabout', params: { radius: 16, ringLanes: 1 } }, {});
    const sc = demoScene(); sc.approaches[i].volume = 2600;
    const s = new Simulation(sc, { type: 'roundabout', params: { radius: 16, ringLanes: 1 } }, { duration: 1800, warmup: 300, seed: 2 });
    s.controller.tcSim = ref.controller.tcSim; // driver behaviour as under the real demand
    const r = s.runAll();
    out.push(row(`entry ${r.perApproach[i].dir}, vc = ${Math.round(ref.controller.vc[i])} veh/h`, r.perApproach[i].served, ref.controller.analytic()[i], 15));
  }
}
console.log('\n2) Signal – saturation flow of one lane (HCM base 1900, urban conditions ~1750–1900 veh/h of green)');
{
  const sc = mk([3000, 0, 3000, 0]);
  sc.approaches[1].lanesIn = 0; sc.approaches[3].lanesIn = 0;
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two', cycle: 90 } };
  const s = new Simulation(sc, d, { duration: 3600, warmup: 600, seed: 3 });
  const r = s.runAll();
  const g = s.controller.phases[0].green, C = s.controller.cycle;
  // effective green = green + amber − lost time (≈ 4 s)
  const sat = r.perApproach[0].served / ((g + 3 - 4) / C);
  out.push(row('saturation flow [veh/h/lane of green]', sat, 1850, 7));
}
console.log('\n3) Minor-road STOP – minor through capacity c = 3600/tf·e^(−vc(tc−tf/2)/3600), tc 6.5 tf 4.0');
for (const major of [0, 200, 400, 600]) {
  const sc = mk([major, 1500, major, 0]);
  const d = { type: 'priority', params: { stop: true, major: [0, 2] } };
  const r = served(sc, d, 1);
  const vc = 2 * major;
  // HCM: the minor through movement crosses both major directions; STOP correction: tc 6.5 + ~0 (two-lane major)
  out.push(row(`major flow ${vc} veh/h`, r.q, 3600 / 4.0 * Math.exp(-vc * (6.5 - 2.0) / 3600), 15));
}
function vcFor(sim, i) { return sim.controller.vc[i]; }
import { writeFileSync } from 'fs';
writeFileSync(new URL('./validation-results.json', import.meta.url), JSON.stringify({ date: new Date().toISOString().slice(0, 10), rows: out }, null, 1));
console.log(fail ? `\nFAILED: ${fail}` : '\nVALIDATION PASSED');
process.exit(fail ? 1 : 0);
