// Run: node tests/sim.test.mjs
import { demoScene } from '../js/scene.js';
import { Simulation, runReplications } from '../js/simulation.js';

const scene = demoScene();
const designs = {
  'STOP (existing)': { type: 'priority', params: { stop: true } },
  'Signal fixed 2 phases': { type: 'signal', params: { control: 'fixed', phasing: 'two' } },
  'Signal actuated': { type: 'signal', params: { control: 'actuated', phasing: 'two' } },
  'Signal prot. left + bay': { type: 'signal', params: { control: 'fixed', phasing: 'protLeft', leftBay: true } },
  'Signal 2ph + left bay': { type: 'signal', params: { control: 'actuated', phasing: 'two', leftBay: true } },
  'Roundabout 1 lane': { type: 'roundabout', params: { radius: 16, ringLanes: 1 } },
  'Roundabout 2 lanes': { type: 'roundabout', params: { radius: 22, ringLanes: 2 } },
  'All-way STOP': { type: 'allstop', params: {} },
};
let fail = 0;
for (const [name, d] of Object.entries(designs)) {
  const t0 = Date.now();
  const r = runReplications(scene, d, { duration: 1800, warmup: 300 }, 2);
  const T = r.total;
  console.log(`${name.padEnd(24)} delay ${T.delay.toFixed(1).padStart(6)} s | flow ${T.throughput.toFixed(0)}/${T.demand} | queue95 ${T.queue95.toFixed(0)} m | stops ${T.stops.toFixed(2)} | CO2 ${T.co2PerHour.toFixed(0)} kg/h | unfinished ${T.unfinished.toFixed(0)} | ${Date.now() - t0} ms`);
  console.log('   ', r.controller.lines.join(' | '));
  if (!(T.throughput > 0) || !isFinite(T.delay)) { fail++; console.log('  !! invalid'); }
}
// low-demand test: delay must be small
const low = JSON.parse(JSON.stringify(scene));
low.approaches.forEach((a) => (a.volume = 60));
const rl = runReplications(low, { type: 'roundabout', params: { radius: 16, ringLanes: 1 } }, { duration: 1200, warmup: 300 }, 1);
console.log('Low demand, roundabout: delay', rl.total.delay.toFixed(1));
if (rl.total.delay > 8) { fail++; console.log('  !! delay too high at low demand'); }
const rp = runReplications(low, { type: 'priority', params: { stop: false } }, { duration: 1200, warmup: 300 }, 1);
console.log('Low demand, priority: delay', rp.total.delay.toFixed(1));
if (rp.total.delay > 8) { fail++; }
console.log(fail ? `FAILED: ${fail}` : 'ALL TESTS PASSED');
process.exit(fail ? 1 : 0);
