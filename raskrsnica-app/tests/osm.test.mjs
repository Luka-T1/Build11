// Test prepoznavanja raskrsnice iz OSM podataka (sintetički Overpass odgovor). Pokretanje: node tests/osm.test.mjs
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

// 1) Raskrsnica: bulevar S–J sa dvostrukim kolovozom, ulica I–Z, semafor
{
  nodes.clear();
  const els = [
    way([[-4, 300], [-4, 8], [-4, 0], [-4, -8], [-4, -300]], { highway: 'primary', oneway: 'yes', lanes: '2', name: 'Bulevar', maxspeed: '50' }),
    way([[4, -300], [4, -8], [4, 0], [4, 8], [4, 300]], { highway: 'primary', oneway: 'yes', lanes: '2', name: 'Bulevar', maxspeed: '50' }),
    way([[-300, 0], [-4, 0], [4, 0], [300, 0]], { highway: 'tertiary', name: 'Ulica', maxspeed: '40' }),
    { type: 'node', id: 9999, lat: C.lat, lon: C.lng, tags: { highway: 'traffic_signals' } },
  ];
  const s = buildSceneFromOSM({ elements: els }, poly);
  console.log(s.approaches.map((a) => `${a.dirName} ${a.name} in=${a.lanesIn} out=${a.lanesOut} v=${a.speed} q=${a.volume}`).join(' | '));
  check(s.approaches.length === 4, '4 prilaza');
  check(s.existing.type === 'signal', 'prepoznat semafor');
  const n = s.approaches.find((a) => a.dirName === 'S');
  check(n && n.lanesIn === 2 && n.lanesOut === 2, 'dvostruki kolovoz spojen (2 ulazne + 2 izlazne trake)');
  const r = runReplications(s, s.existing, { duration: 600, warmup: 120 }, 1);
  check(r.total.throughput > 0, `simulacija na OSM sceni radi (kašnjenje ${r.total.delay.toFixed(1)} s)`);
}
// 2) Postojeći kružni tok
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
  // spoji krajeve sa prstenom: čvorovi na prstenu (15,0), (0,15), (-15,0) postoje u oba puta
  const s = buildSceneFromOSM({ elements: els }, poly);
  console.log(s.approaches.map((a) => `${a.dirName} in=${a.lanesIn} out=${a.lanesOut}`).join(' | '));
  check(s.approaches.length === 3, '3 prilaza kružnog toka');
  check(s.existing.type === 'roundabout' && s.existing.params.radius >= 14, `prepoznat kružni tok R=${s.existing.params.radius} m`);
}
// 3) Strelice na trakama (turn:lanes) i pešački prelazi (highway=crossing)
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
  const n = s.approaches.find((a) => a.dirName === 'S');
  check(n && JSON.stringify(n.turns) === JSON.stringify([['T', 'R'], ['L']]), `turn:lanes → strelice po trakama ${JSON.stringify(n?.turns)}`);
  check(n && n.crosswalk?.on, 'pešački prelaz sa OSM prepoznat na severnom kraku');
}
console.log(fail ? `NEUSPEŠNO: ${fail}` : 'SVI OSM TESTOVI PROŠLI');
process.exit(fail ? 1 : 0);
