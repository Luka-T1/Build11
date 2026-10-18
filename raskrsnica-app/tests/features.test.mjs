// Pokretanje: node tests/features.test.mjs
// Provera novih funkcija: pešački prelazi, zabranjeni pokreti (strelice), dopunska strelica,
// nove ulice, ručna zelena vremena, dnevni profil.
import { demoScene, sceneForHour, deriveScene, DEFAULT_PROFILE } from '../js/scene.js';
import { Simulation, runReplications } from '../js/simulation.js';
import { SIGNS, SIGN_BY_KEY, signEffects, restrictTurns } from '../js/signs.js';

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'NE  '} ${msg}`); if (!ok) fail++; };
const opts = { duration: 1800, warmup: 300 };
const base = demoScene();
const withPeds = (s, peds = 300) => { const c = JSON.parse(JSON.stringify(s)); c.approaches.forEach((a) => (a.crosswalk = { on: true, peds })); return c; };

// 1) pešaci na semaforu: svaki prelaz dobija zeleno, kašnjenje pešaka < ciklus
{
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two' } };
  const r = runReplications(withPeds(base), d, opts, 1);
  const sim = new Simulation(withPeds(base), d, opts);
  const pedMins = sim.controller.phases.map((p) => p.green >= p.pedMin);
  check(pedMins.every(Boolean), `semafor: zeleno ≥ pešački minimum u svim fazama (${sim.controller.phases.map((p) => `${p.green}/${p.pedMin}`).join(', ')})`);
  check(r.peds.length === 4 && r.peds.every((p) => p.n > 0), `semafor: pešaci prelaze na sva 4 prelaza (${r.peds.map((p) => p.n).join(', ')})`);
  const C = sim.controller.cycle;
  check(r.peds.every((p) => p.delay < C), `semafor: prosečno čekanje pešaka < ciklus ${C} s (${r.peds.map((p) => p.delay.toFixed(0)).join(', ')} s)`);
}
// 2) isključiva pešačka faza
{
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two', pedPhase: 'exclusive' } };
  const sim = new Simulation(withPeds(base), d, opts);
  check(sim.controller.phases.some((p) => p.ped), 'semafor: postoji isključiva pešačka faza');
  const r = runReplications(withPeds(base), d, opts, 1);
  check(r.total.throughput > 0 && r.peds.every((p) => p.n > 0), 'semafor + pešačka faza: vozila i pešaci prolaze');
}
// 3) zebra bez semafora: pešaci povećavaju kašnjenje vozila
{
  const d = { type: 'priority', params: { stop: true } };
  const r0 = runReplications(base, d, opts, 2), r1 = runReplications(withPeds(base, 600), d, opts, 2);
  check(r1.total.delay > r0.total.delay, `zebra: kašnjenje vozila raste sa pešacima (${r0.total.delay.toFixed(1)} → ${r1.total.delay.toFixed(1)} s)`);
  check(r1.peds.every((p) => p.delay < 15), `zebra: pešaci imaju prvenstvo, kratko čekanje (${r1.peds.map((p) => p.delay.toFixed(1)).join(', ')} s)`);
}
// 4) strelice na trakama: zabranjeno levo sa severa
{
  const s = JSON.parse(JSON.stringify(base));
  const n = s.approaches[0]; n.turns = [['T', 'R'], ['T']];
  const sim = new Simulation(s, { type: 'signal', params: { control: 'fixed' } }, opts);
  check(sim.banned.length === 1 && sim.banned[0].move === 'L', `strelice: levo sa severa je zabranjeno i prijavljeno (${sim.banned.map((b) => b.move).join(',')})`);
  const r = runReplications(s, { type: 'signal', params: { control: 'fixed' } }, opts, 1);
  const byMove = r.byMove || {};
  const leftN = Object.entries(byMove).filter(([k]) => k.startsWith('0-') && byMove[k].move === 'L').reduce((x, [, m]) => x + (m.n || 0), 0);
  check(leftN === 0, 'strelice: nijedno vozilo ne skreće levo sa severa');
}
// 5) dopunska strelica za desno smanjuje kašnjenje desnih skretača
{
  const s = JSON.parse(JSON.stringify(base));
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two' } };
  const r0 = runReplications(s, d, opts, 2);
  s.approaches[1].rightArrow = true; s.approaches[3].rightArrow = true;
  const r1 = runReplications(s, d, opts, 2);
  const dR = (r, i) => r.perApproach[i].delay;
  check(dR(r1, 1) < dR(r0, 1), `dopunska strelica: kašnjenje istočnog prilaza ${dR(r0, 1).toFixed(1)} → ${dR(r1, 1).toFixed(1)} s`);
}
// 6) nova ulica (krak) i uklanjanje kraka
{
  const design = { type: 'priority', params: { stop: true }, newLegs: [{ id: 'n1', bearing: 225, name: 'Nova ulica', lanesIn: 1, lanesOut: 1, volume: 200, isNew: true, highway: 'residential' }], edits: { [base.approaches[3].id]: { removed: true } } };
  const sc = deriveScene(base, design);
  check(sc.approaches.length === 4 && sc.approaches.some((a) => a.id === 'n1') && !sc.approaches.some((a) => a.id === base.approaches[3].id), 'nova ulica: krak dodat, zapadni uklonjen');
  const r = runReplications(base, design, opts, 1);
  check(r.total.throughput > 0 && r.perApproach.some((p) => p.name === 'Nova ulica' && p.served > 0), 'nova ulica: vozila sa nove ulice prolaze');
}
// 7) ručno zadata zelena vremena
{
  const d = { type: 'signal', params: { control: 'fixed', phasing: 'two', greens: [40, 15] } };
  const sim = new Simulation(base, d, opts);
  check(sim.controller.phases[0].green === 40 && sim.controller.cycle === 40 + 15 + 10, `ručna zelena: ciklus ${sim.controller.cycle} s`);
}
// 8) dnevni profil i brojanje
{
  const h17 = sceneForHour(base, 17);
  check(Math.abs(h17.approaches[0].volume - Math.round(820 * DEFAULT_PROFILE[17])) <= 1, `profil: 17 h sever ${h17.approaches[0].volume} voz/h`);
  const s = JSON.parse(JSON.stringify(base));
  s.counts = { 9: { [s.approaches[0].id]: { L: 100, T: 300, R: 50, heavy: 0.1 } } };
  const h9 = sceneForHour(s, 9);
  check(h9.approaches[0].volume === 450 && h9.approaches[0].split.L === 22 && h9.approaches[0].source === 'brojanje', 'brojanje: sat 9 uzima izbrojane vrednosti');
}

// ---------- znakovi po ulici: projektant sam bira STOP / ustupi; ulice bez znaka su glavni put
{
  const sc = demoScene();
  const sim = new Simulation(sc, { type: 'priority', params: { major: [0, 2], stopLegs: [1] } }, {});
  const c = sim.controller;
  check(c.signFor(0) === null && c.signFor(1) === 'stop' && c.signFor(3) === 'yield', 'znakovi: sever bez znaka, istok STOP, zapad ustupi');
  const r = runReplications(sc, { type: 'priority', params: { major: [0, 2], stopLegs: [1] } }, { duration: 900, warmup: 300, dt: 0.5, seed: 3 }, 1);
  check(r.total.throughput > 0.8 * r.total.demand || r.total.throughput > 500, `znakovi: vozila prolaze (${Math.round(r.total.throughput)} voz/h)`);
}
// ---------- katalog znakova: zabrana levo i obavezan smer menjaju dozvoljene pokrete
{
  check(SIGNS.length >= 100 && SIGNS.every((x) => x.svg && x.name), `znakovi: katalog ima ${SIGNS.length} znakova sa slikom i nazivom`);
  const sc = demoScene(); const a = sc.approaches[0];
  const turns = restrictTurns([['T', 'R'], ['L', 'T']], signEffects(['noLeft']));
  check(turns.every((t) => !t.includes('L')) && turns[1].join('') === 'T', 'znakovi: zabrana levo uklanja levo iz traka');
  const sim = new Simulation(sc, { type: 'priority', params: { stop: true }, edits: { [a.id]: { lanesIn: 2, turns } } }, {});
  check(sim.banned.some((b) => b.from === 0 && b.move === 'L'), 'znakovi: simulacija beleži zabranjeno levo skretanje');
  const only = restrictTurns([['L', 'T', 'R']], signEffects(['onlyRight']));
  check(only[0].join('') === 'R', 'znakovi: obavezan smer udesno');
  check(signEffects(['speed40']).speed === 40 && signEffects(['noEntry']).noEntry && SIGN_BY_KEY.stop.fx.sign === 'stop', 'znakovi: brzina, zabrana ulaska, STOP');
}
console.log(fail ? `NEUSPEŠNO: ${fail}` : 'SVI TESTOVI PROŠLI');
process.exit(fail ? 1 : 0);
