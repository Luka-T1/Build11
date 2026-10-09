// Pokretanje: node tests/sim.test.mjs
import { demoScene } from '../js/scene.js';
import { Simulation, runReplications } from '../js/simulation.js';

const scene = demoScene();
const designs = {
  'STOP (postojeće)': { type: 'priority', params: { stop: true } },
  'Semafor fiksni 2 faze': { type: 'signal', params: { control: 'fixed', phasing: 'two' } },
  'Semafor adaptivni': { type: 'signal', params: { control: 'actuated', phasing: 'two' } },
  'Semafor zašt. levo+traka': { type: 'signal', params: { control: 'fixed', phasing: 'protLeft', leftBay: true } },
  'Semafor 2f + leva traka': { type: 'signal', params: { control: 'actuated', phasing: 'two', leftBay: true } },
  'Kružni tok 1 traka': { type: 'roundabout', params: { radius: 16, ringLanes: 1 } },
  'Kružni tok 2 trake': { type: 'roundabout', params: { radius: 22, ringLanes: 2 } },
  'Sve-STOP': { type: 'allstop', params: {} },
};
let fail = 0;
for (const [name, d] of Object.entries(designs)) {
  const t0 = Date.now();
  const r = runReplications(scene, d, { duration: 1800, warmup: 300 }, 2);
  const T = r.total;
  console.log(`${name.padEnd(24)} kašnj ${T.delay.toFixed(1).padStart(6)} s | protok ${T.throughput.toFixed(0)}/${T.demand} | red95 ${T.queue95.toFixed(0)} m | stops ${T.stops.toFixed(2)} | CO2 ${T.co2PerHour.toFixed(0)} kg/h | nezavrš ${T.unfinished.toFixed(0)} | ${Date.now() - t0} ms`);
  console.log('   ', r.controller.lines.join(' | '));
  if (!(T.throughput > 0) || !isFinite(T.delay)) { fail++; console.log('  !! neispravno'); }
}
// test niskog opterećenja: kašnjenje mora biti malo
const low = JSON.parse(JSON.stringify(scene));
low.approaches.forEach((a) => (a.volume = 60));
const rl = runReplications(low, { type: 'roundabout', params: { radius: 16, ringLanes: 1 } }, { duration: 1200, warmup: 300 }, 1);
console.log('Nisko opterećenje, kružni tok: kašnjenje', rl.total.delay.toFixed(1));
if (rl.total.delay > 8) { fail++; console.log('  !! previsoko kašnjenje pri niskom opterećenju'); }
const rp = runReplications(low, { type: 'priority', params: { stop: false } }, { duration: 1200, warmup: 300 }, 1);
console.log('Nisko opterećenje, prvenstvo: kašnjenje', rp.total.delay.toFixed(1));
if (rp.total.delay > 8) { fail++; }
console.log(fail ? `NEUSPEŠNO: ${fail}` : 'SVI TESTOVI PROŠLI');
process.exit(fail ? 1 : 0);
