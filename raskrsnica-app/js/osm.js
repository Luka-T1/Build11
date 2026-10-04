// Preuzimanje stvarne geometrije puteva iz OpenStreetMap (Overpass API) i automatsko
// prepoznavanje raskrsnice unutar zaokruženog područja.
import { makeProjection, pointInPolygon, pointAt, bearingOfXY, norm180, dist, haversine } from './geometry.js';
import { classInfo, finalizeApproach } from './scene.js';
import { CONFIG } from './config.js';

const HW = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';

export async function fetchOSM(polygon) {
  const lats = polygon.map((p) => p.lat), lngs = polygon.map((p) => p.lng);
  const pad = 0.004;
  const bbox = [Math.min(...lats) - pad, Math.min(...lngs) - pad, Math.max(...lats) + pad, Math.max(...lngs) + pad].map((x) => x.toFixed(6)).join(',');
  const q = `[out:json][timeout:25];(way["highway"~"^(${HW})$"](${bbox}););out body geom;node["highway"~"^(traffic_signals|stop|give_way|mini_roundabout|crossing)$"](${bbox});out;`;
  let lastErr;
  for (const url of CONFIG.overpassUrls) {
    try {
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      return await res.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Overpass nedostupan');
}

function parseSpeed(tag, hw) {
  if (!tag) return classInfo(hw).speed;
  if (/RS:urban|urban/i.test(tag)) return 50;
  if (/RS:rural|rural/i.test(tag)) return 80;
  if (/RS:motorway/i.test(tag)) return 130;
  const n = parseFloat(tag);
  if (!isFinite(n)) return classInfo(hw).speed;
  return /mph/.test(tag) ? n * 1.609 : n;
}

function isOneway(tags) {
  const o = tags.oneway;
  if (o === 'yes' || o === '1' || o === 'true') return 1;
  if (o === '-1' || o === 'reverse') return -1;
  if (tags.junction === 'roundabout' || tags.highway === 'motorway') return 1;
  return 0;
}

function lanesDir(tags, forward) {
  const ow = isOneway(tags);
  const lanes = parseInt(tags.lanes, 10);
  if (ow) return (ow === 1) === forward ? (lanes || 1) : 0;
  const f = parseInt(tags['lanes:forward'], 10), b = parseInt(tags['lanes:backward'], 10);
  if (forward && f) return f;
  if (!forward && b) return b;
  return lanes ? Math.max(1, Math.floor(lanes / 2)) : 1;
}

// Strelice po trakama iz OSM oznake turn:lanes ("left|through|through;right"; trake s leva na desno).
// Vraća niz po trakama od ivice (desna traka = 0), npr. [['T','R'], ['T'], ['L']], ili null.
export function parseTurnLanes(tags, forward) {
  const ow = isOneway(tags);
  const raw = ow ? tags['turn:lanes'] : tags[forward ? 'turn:lanes:forward' : 'turn:lanes:backward'];
  if (!raw) return null;
  const map = (t) => {
    if (/left|reverse/.test(t)) return 'L';
    if (/right/.test(t)) return 'R';
    return 'T'; // through, none, merge_to_*
  };
  const lanes = raw.split('|').map((l) => {
    const parts = l.split(';').map((x) => x.trim()).filter((x) => x && x !== 'none');
    return parts.length ? [...new Set(parts.map(map))] : null;
  });
  if (lanes.every((l) => l === null)) return null;
  // neoznačena traka nasleđuje susedni pravac "pravo"
  return lanes.map((l) => l || ['T']).reverse();
}

// Glavna funkcija: OSM podaci + poligon -> scena (raskrsnica sa prilazima)
export function buildSceneFromOSM(osm, polygon) {
  const ways = osm.elements.filter((e) => e.type === 'way' && e.geometry);
  const ctrlNodes = osm.elements.filter((e) => e.type === 'node');
  const coord = new Map();
  const adj = new Map(); // nodeId -> [{to, way, forward}]
  for (const w of ways) {
    w.nodes.forEach((id, i) => coord.set(id, { lat: w.geometry[i].lat, lng: w.geometry[i].lon }));
    for (let i = 1; i < w.nodes.length; i++) {
      const a = w.nodes[i - 1], b = w.nodes[i];
      if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push({ to: b, way: w, forward: true });
      adj.get(b).push({ to: a, way: w, forward: false });
    }
  }
  const cLat = polygon.reduce((s, p) => s + p.lat, 0) / polygon.length;
  const cLng = polygon.reduce((s, p) => s + p.lng, 0) / polygon.length;
  const P0 = makeProjection({ lat: cLat, lng: cLng });
  const polyXY = polygon.map((p) => P0.toXY(p.lat, p.lng));
  const inside = (id) => { const c = coord.get(id); return pointInPolygon(P0.toXY(c.lat, c.lng), polyXY); };

  // kandidati: čvorovi stepena >= 3 i čvorovi kružnih tokova unutar poligona
  const cand = [];
  for (const [id, list] of adj) {
    const deg = new Set(list.map((e) => e.to)).size;
    const rb = list.some((e) => e.way.tags.junction === 'roundabout' || e.way.tags.junction === 'circular');
    if ((deg >= 3 || rb) && inside(id)) cand.push(id);
  }
  if (!cand.length) throw new Error('U zaokruženom delu nije pronađena raskrsnica. Zaokružite širu oblast oko raskrsnice.');

  // klasterovanje (dvostruki kolovozi, kružni tokovi)
  const parent = new Map(cand.map((c) => [c, c]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const union = (a, b) => parent.set(find(a), find(b));
  for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
    if (haversine(coord.get(cand[i]), coord.get(cand[j])) < 28) union(cand[i], cand[j]);
  }
  for (const w of ways) {
    if (w.tags.junction !== 'roundabout' && w.tags.junction !== 'circular') continue;
    const ids = w.nodes.filter((n) => parent.has(n));
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
  }
  const clusters = new Map();
  for (const c of cand) { const r = find(c); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(c); }

  let best = null, bestScore = -Infinity;
  for (const nodes of clusters.values()) {
    const ways2 = new Set();
    for (const n of nodes) for (const e of adj.get(n)) ways2.add(e.way);
    let score = 0;
    for (const w of ways2) score += classInfo(w.tags.highway).rank + 1;
    const c = centroid(nodes.map((n) => coord.get(n)));
    const [x, y] = P0.toXY(c.lat, c.lng);
    score -= Math.hypot(x, y) / 25;
    if (score > bestScore) { bestScore = score; best = nodes; }
  }
  // proširi klaster kružnog toka na sve čvorove prstena
  const S = new Set(best);
  let rbWay = null;
  for (const n of best) for (const e of adj.get(n)) {
    if (e.way.tags.junction === 'roundabout' || e.way.tags.junction === 'circular') { rbWay = e.way; e.way.nodes.forEach((id) => S.add(id)); }
  }
  // kratke veze unutar raskrsnice (< 25 m između čvorova klastera) takođe pripadaju klasteru
  const center = centroid([...S].map((n) => coord.get(n)));
  const proj = makeProjection(center);
  const xy = (id) => { const c = coord.get(id); return proj.toXY(c.lat, c.lng); };
