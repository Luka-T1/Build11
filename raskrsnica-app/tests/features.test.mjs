// Run: node tests/features.test.mjs
// Feature checks: pedestrian crossings, banned movements (arrows), supplementary arrow,
// new streets, manual green times, daily profile, signs.
import { demoScene, sceneForHour, deriveScene, DEFAULT_PROFILE } from '../js/scene.js';
import { Simulation, runReplications } from '../js/simulation.js';
import { SIGNS, SIGN_BY_KEY, signEffects, restrictTurns } from '../js/signs.js';

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fail++; };
const opts = { duration: 1800, warmup: 300 };
const base = demoScene();
const withPeds = (s, peds = 300) => { const c = JSON.parse(JSON.stringify(s)); c.approaches.forEach((a) => (a.crosswalk = { on: true, peds })); return c; };

// 1) pedestrians at a signal: every crossing gets green, pedestrian delay < cycle
{
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two' } };
  const r = runReplications(withPeds(base), d, opts, 1);
  const sim = new Simulation(withPeds(base), d, opts);
  const pedMins = sim.controller.phases.map((p) => p.green >= p.pedMin);
  check(pedMins.every(Boolean), `signal: green ≥ pedestrian minimum in every phase (${sim.controller.phases.map((p) => `${p.green}/${p.pedMin}`).join(', ')})`);
  check(r.peds.length === 4 && r.peds.every((p) => p.n > 0), `signal: pedestrians cross on all 4 crossings (${r.peds.map((p) => p.n).join(', ')})`);
  const C = sim.controller.cycle;
  check(r.peds.every((p) => p.delay < C), `signal: average pedestrian wait < cycle ${C} s (${r.peds.map((p) => p.delay.toFixed(0)).join(', ')} s)`);
}
// 2) exclusive pedestrian phase
{
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two', pedPhase: 'exclusive' } };
  const sim = new Simulation(withPeds(base), d, opts);
  check(sim.controller.phases.some((p) => p.ped), 'signal: an exclusive pedestrian phase exists');
  const r = runReplications(withPeds(base), d, opts, 1);
  check(r.total.throughput > 0 && r.peds.every((p) => p.n > 0), 'signal + pedestrian phase: vehicles and pedestrians get through');
}
// 3) unsignalised zebra: pedestrians increase vehicle delay
{
  const d = { type: 'priority', params: { stop: true } };
  const r0 = runReplications(base, d, opts, 2), r1 = runReplications(withPeds(base, 600), d, opts, 2);
  check(r1.total.delay > r0.total.delay, `zebra: vehicle delay grows with pedestrians (${r0.total.delay.toFixed(1)} → ${r1.total.delay.toFixed(1)} s)`);
  check(r1.peds.every((p) => p.delay < 15), `zebra: pedestrians have priority, short wait (${r1.peds.map((p) => p.delay.toFixed(1)).join(', ')} s)`);
}
// 4) lane arrows: left from the north is banned
{
  const s = JSON.parse(JSON.stringify(base));
  const n = s.approaches[0]; n.turns = [['T', 'R'], ['T']];
  const sim = new Simulation(s, { type: 'signal', params: { control: 'fixed' } }, opts);
  check(sim.banned.length === 1 && sim.banned[0].move === 'L', `arrows: left from the north is banned and reported (${sim.banned.map((b) => b.move).join(',')})`);
  const r = runReplications(s, { type: 'signal', params: { control: 'fixed' } }, opts, 1);
  const byMove = r.byMove || {};
  const leftN = Object.entries(byMove).filter(([k]) => k.startsWith('0-') && byMove[k].move === 'L').reduce((x, [, m]) => x + (m.n || 0), 0);
  check(leftN === 0, 'arrows: no vehicle turns left from the north');
}
// 5) the supplementary right arrow reduces right-turn delay
{
  const s = JSON.parse(JSON.stringify(base));
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two' } };
  const r0 = runReplications(s, d, opts, 2);
  s.approaches[1].rightArrow = true; s.approaches[3].rightArrow = true;
  const r1 = runReplications(s, d, opts, 2);
  const dR = (r, i) => r.perApproach[i].delay;
  check(dR(r1, 1) < dR(r0, 1), `supplementary arrow: east approach delay ${dR(r0, 1).toFixed(1)} → ${dR(r1, 1).toFixed(1)} s`);
}
// 6) new street (leg) and removing a leg
{
  const design = { type: 'priority', params: { stop: true }, newLegs: [{ id: 'n1', bearing: 225, name: 'New street', lanesIn: 1, lanesOut: 1, volume: 200, isNew: true, highway: 'residential' }], edits: { [base.approaches[3].id]: { removed: true } } };
  const sc = deriveScene(base, design);
  check(sc.approaches.length === 4 && sc.approaches.some((a) => a.id === 'n1') && !sc.approaches.some((a) => a.id === base.approaches[3].id), 'new street: leg added, west leg removed');
  const r = runReplications(base, design, opts, 1);
  check(r.total.throughput > 0 && r.perApproach.some((p) => p.name === 'New street' && p.served > 0), 'new street: vehicles from the new street get through');
}
// 7) manually set green times
{
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two', greens: [40, 15] } };
  const sim = new Simulation(base, d, opts);
  check(sim.controller.phases[0].green === 40 && sim.controller.cycle === 40 + 15 + 10, `manual greens: cycle ${sim.controller.cycle} s`);
}
// 8) daily profile and counts
{
  const h17 = sceneForHour(base, 17);
  check(Math.abs(h17.approaches[0].volume - Math.round(820 * DEFAULT_PROFILE[17])) <= 1, `profile: 17:00 north ${h17.approaches[0].volume} veh/h`);
  const s = JSON.parse(JSON.stringify(base));
  s.counts = { 9: { [s.approaches[0].id]: { L: 100, T: 300, R: 50, heavy: 0.1 } } };
  const h9 = sceneForHour(s, 9);
  check(h9.approaches[0].volume === 450 && h9.approaches[0].split.L === 22 && h9.approaches[0].source === 'count', 'counts: hour 9 uses the counted values');
}

// ---------- signs per street: the designer picks STOP / give way; streets without a sign are the major road
{
  const sc = demoScene();
  const sim = new Simulation(sc, { type: 'priority', params: { major: [0, 2], stopLegs: [1] } }, {});
  const c = sim.controller;
  check(c.signFor(0) === null && c.signFor(1) === 'stop' && c.signFor(3) === 'yield', 'signs: north no sign, east STOP, west give way');
  const r = runReplications(sc, { type: 'priority', params: { major: [0, 2], stopLegs: [1] } }, { duration: 900, warmup: 300, dt: 0.5, seed: 3 }, 1);
  check(r.total.throughput > 0.8 * r.total.demand || r.total.throughput > 500, `signs: vehicles get through (${Math.round(r.total.throughput)} veh/h)`);
}
// ---------- sign catalogue: no-left and mandatory direction change the allowed movements
{
  check(SIGNS.length >= 100 && SIGNS.every((x) => x.svg && x.name), `signs: the catalogue has ${SIGNS.length} signs with artwork and name`);
  const sc = demoScene(); const a = sc.approaches[0];
  const turns = restrictTurns([['T', 'R'], ['L', 'T']], signEffects(['noLeft']));
  check(turns.every((t) => !t.includes('L')) && turns[1].join('') === 'T', 'signs: no-left removes left from the lanes');
  const sim = new Simulation(sc, { type: 'priority', params: { stop: true }, edits: { [a.id]: { lanesIn: 2, turns } } }, {});
  check(sim.banned.some((b) => b.from === 0 && b.move === 'L'), 'signs: the simulation records the banned left turn');
  const only = restrictTurns([['L', 'T', 'R']], signEffects(['onlyRight']));
  check(only[0].join('') === 'R', 'signs: turn right only');
  check(signEffects(['speed40']).speed === 40 && signEffects(['noEntry']).noEntry && SIGN_BY_KEY.stop.fx.sign === 'stop', 'signs: speed, no entry, STOP');
}
console.log(fail ? `FAILED: ${fail}` : 'ALL TESTS PASSED');
process.exit(fail ? 1 : 0);
