// Intersection detection from OSM data (synthetic Overpass response). Run: node tests/osm.test.mjs
import { buildSceneFromOSM } from '../js/osm.js';
import { makeProjection } from '../js/geometry.js';
import { runReplications } from '../js/simulation.js';

const C = { lat: 44.81, lng: 20.46 };
const P = makeProjection(C);
let nid = 1, wid = 1;
const nodes = new Map();
const node = (x, y) => { const k = `${Math.round(x)},${Math.round(y)}`; if (!nodes.has(k)) nodes.set(k, { id: nid++, ...P.toLatLng(x, y) }); return nodes.get(k); };
const way = (pts, tags) => {
  const ns = pts.map(([x, y]) => node(x, y));
  return { type: 'way', id: wid++, nodes: ns.map((n) => n.id), geometry: ns.map((n) => ({ lat: n.lat, lon: n.lng })), tags };
};
let fail = 0;
const check = (c, msg) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + msg); if (!c) fail++; };
const poly = [[-60, -60], [60, -60], [60, 60], [-60, 60]].map(([x, y]) => P.toLatLng(x, y));

// 1) Intersection: N–S dual-carriageway boulevard, E–W street, traffic signal
{
  nodes.clear();
  const els = [
    way([[-4, 300], [-4, 8], [-4, 0], [-4, -8], [-4, -300]], { highway: 'primary', oneway: 'yes', lanes: '2', name: 'Boulevard', maxspeed: '50' }),
    way([[4, -300], [4, -8], [4, 0], [4, 8], [4, 300]], { highway: 'primary', oneway: 'yes', lanes: '2', name: 'Boulevard', maxspeed: '50' }),
    way([[-300, 0], [-4, 0], [4, 0], [300, 0]], { highway: 'tertiary', name: 'Street', maxspeed: '40' }),
    { type: 'node', id: 9999, lat: C.lat, lon: C.lng, tags: { highway: 'traffic_signals' } },
  ];
  const s = buildSceneFromOSM({ elements: els }, poly);
  console.log(s.approaches.map((a) => `${a.dirName} ${a.name} in=${a.lanesIn} out=${a.lanesOut} v=${a.speed} q=${a.volume}`).join(' | '));
  check(s.approaches.length === 4, '4 approaches');
  check(s.existing.type === 'signal', 'traffic signal detected');
  const n = s.approaches.find((a) => a.dirName === 'N');
  check(n && n.lanesIn === 2 && n.lanesOut === 2, 'dual carriageway merged (2 in + 2 out lanes)');
  const r = runReplications(s, s.existing, { duration: 600, warmup: 120 }, 1);
  check(r.total.throughput > 0, `simulation runs on the OSM scene (delay ${r.total.delay.toFixed(1)} s)`);
}
// 2) Existing roundabout
{
  nodes.clear();
  const ring = [];
  for (let i = 0; i <= 16; i++) { const a = (i % 16) / 16 * Math.PI * 2; ring.push([Math.cos(a) * 15, Math.sin(a) * 15]); }
  const els = [
    way(ring, { highway: 'secondary', junction: 'roundabout' }),
    way([[15, 0], [300, 10]], { highway: 'secondary' }),
    way([[0, 15], [5, 300]], { highway: 'secondary' }),
    way([[-15, 0], [-300, -20]], { highway: 'residential' }),
  ];
  // connect the ends to the ring: ring nodes (15,0), (0,15), (-15,0) exist in both ways
  const s = buildSceneFromOSM({ elements: els }, poly);
  console.log(s.approaches.map((a) => `${a.dirName} in=${a.lanesIn} out=${a.lanesOut}`).join(' | '));
  check(s.approaches.length === 3, '3 roundabout approaches');
  check(s.existing.type === 'roundabout' && s.existing.params.radius >= 14, `roundabout detected R=${s.existing.params.radius} m`);
}
// 3) Lane arrows (turn:lanes) and pedestrian crossings (highway=crossing)
{
  nodes.clear();
  const cr = P.toLatLng(0, 20);
  const els = [
    way([[0, 300], [0, 20], [0, 0]], { highway: 'secondary', oneway: 'yes', lanes: '2', 'turn:lanes': 'left|through;right' }),
    way([[0, 0], [0, -300]], { highway: 'secondary', oneway: 'yes', lanes: '2' }),
    way([[-300, 0], [0, 0], [300, 0]], { highway: 'residential' }),
    { type: 'node', id: 8888, lat: cr.lat, lon: cr.lng, tags: { highway: 'crossing', crossing: 'zebra' } },
  ];
  const s = buildSceneFromOSM({ elements: els }, poly);
  const n = s.approaches.find((a) => a.dirName === 'N');
  check(n && JSON.stringify(n.turns) === JSON.stringify([['T', 'R'], ['L']]), `turn:lanes → per-lane arrows ${JSON.stringify(n?.turns)}`);
  check(n && n.crosswalk?.on, 'OSM pedestrian crossing detected on the north leg');
}
console.log(fail ? `FAILED: ${fail}` : 'ALL OSM TESTS PASSED');
process.exit(fail ? 1 : 0);
