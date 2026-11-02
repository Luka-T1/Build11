// Downloads real road geometry from OpenStreetMap (Overpass API) and automatically
// detects the intersection inside the circled area.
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
  throw lastErr || new Error('Overpass unavailable');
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

// Per-lane arrows from the OSM turn:lanes tag ("left|through|through;right"; lanes left to right).
// Returns an array of lanes from the kerb (right lane = 0), e.g. [['T','R'], ['T'], ['L']], or null.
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
  // an unmarked lane defaults to "through"
  return lanes.map((l) => l || ['T']).reverse();
}

// Main function: OSM data + polygon -> scene (intersection with approaches)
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

  // candidates: nodes of degree >= 3 and roundabout nodes inside the polygon
  const cand = [];
  for (const [id, list] of adj) {
    const deg = new Set(list.map((e) => e.to)).size;
    const rb = list.some((e) => e.way.tags.junction === 'roundabout' || e.way.tags.junction === 'circular');
    if ((deg >= 3 || rb) && inside(id)) cand.push(id);
  }
  if (!cand.length) throw new Error('No intersection found in the circled area. Circle a wider area around the intersection.');

  // clustering (dual carriageways, roundabouts)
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
  // extend a roundabout cluster to every node of the ring
  const S = new Set(best);
  let rbWay = null;
  for (const n of best) for (const e of adj.get(n)) {
    if (e.way.tags.junction === 'roundabout' || e.way.tags.junction === 'circular') { rbWay = e.way; e.way.nodes.forEach((id) => S.add(id)); }
  }
  // short links inside the intersection (< 25 m between cluster nodes) also belong to the cluster
  const center = centroid([...S].map((n) => coord.get(n)));
  const proj = makeProjection(center);
  const xy = (id) => { const c = coord.get(id); return proj.toXY(c.lat, c.lng); };

  // approaches: edges leaving the cluster
  const raw = [];
  for (const n of S) {
    for (const e of adj.get(n)) {
      if (S.has(e.to)) continue;
      if (e.way.tags.junction === 'roundabout') continue;
      const path = trace(n, e, adj, xy, S);
      const fwdOut = e.forward; // the OSM way runs from the centre outwards
      const lanesOut = lanesDir(e.way.tags, fwdOut);
      const lanesIn = lanesDir(e.way.tags, !fwdOut);
      const p40 = pointAt(path, 40);
      const turns = lanesIn ? parseTurnLanes(e.way.tags, !fwdOut) : null;
      raw.push({ turns,
        wayId: e.way.id, path, bearing: bearingOfXY(p40[0], p40[1]), lanesIn, lanesOut,
        highway: e.way.tags.highway, name: e.way.tags.name || e.way.tags.ref || '',
        speed: parseSpeed(e.way.tags.maxspeed, e.way.tags.highway),
      });
    }
  }
  // merge dual carriageways (same bearing, inbound + outbound)
  raw.sort((a, b) => classInfo(b.highway).rank - classInfo(a.highway).rank);
  const merged = [];
  for (const r of raw) {
    const m = merged.find((x) => Math.abs(norm180(x.bearing - r.bearing)) < 32);
    if (m) {
      m.lanesIn += r.lanesIn; m.lanesOut += r.lanesOut;
      if (r.lanesIn && !m.hadIn) { m.path = r.path; m.turns = r.turns; }
      m.hadIn = m.hadIn || r.lanesIn > 0;
      if (!m.name && r.name) m.name = r.name;
    } else merged.push({ ...r, hadIn: r.lanesIn > 0 });
  }
  const approaches = merged
    .filter((a) => a.lanesIn + a.lanesOut > 0)
    .sort((a, b) => a.bearing - b.bearing)
    .map((a, i) => {
      const ci = classInfo(a.highway);
      return finalizeApproach({
        id: `a${i}_${a.wayId}`, name: a.name, bearing: Math.round(a.bearing), lanesIn: Math.min(a.lanesIn, 4), lanesOut: Math.min(Math.max(a.lanesOut, a.lanesIn ? 1 : 0), 4),
        speed: Math.round(a.speed), highway: a.highway, path: a.path, volume: Math.round(ci.vol * Math.max(1, a.lanesIn) * (a.lanesIn ? 1 : 0)),
        source: 'estimate (road class)',
        turns: a.turns && a.turns.length === Math.min(a.lanesIn, 4) ? a.turns : null,
      }, i);
    });
  // pedestrian crossings from OSM (highway=crossing) near the junction; pedestrian volume is unknown – estimated
  for (const n of ctrlNodes) {
    if (n.tags?.highway !== 'crossing') continue;
    const [x, y] = proj.toXY(n.lat, n.lon);
    const r = Math.hypot(x, y);
    if (r < 3 || r > 45) continue;
    const b = bearingOfXY(x, y);
    const a = approaches.reduce((best, ap) => (Math.abs(norm180(ap.bearing - b)) < Math.abs(norm180((best?.bearing ?? 999) - b)) ? ap : best), null);
    if (a && Math.abs(norm180(a.bearing - b)) < 30 && !a.crosswalk) {
      a.crosswalk = { on: true, peds: a.highway === 'residential' ? 60 : 120, signal: n.tags.crossing === 'traffic_signals', source: 'OSM (pedestrian volume estimated)' };
    }
  }
  if (approaches.length < 3) throw new Error(`Only ${approaches.length} approaches found – at least 3 are needed for the analysis. Circle the intersection more precisely.`);

  // existing traffic control
  let existing;
  const near = (n) => haversine({ lat: n.lat, lng: n.lon }, center) < 45;
  if (rbWay) {
    const ring = rbWay.nodes.map((id) => xy(id));
    const r = ring.reduce((s, p) => s + Math.hypot(p[0], p[1]), 0) / ring.length;
    existing = { type: 'roundabout', params: { radius: Math.round(Math.min(40, Math.max(10, r + 3))), ringLanes: Math.min(2, parseInt(rbWay.tags.lanes, 10) || 1) } };
  } else if (ctrlNodes.some((n) => n.tags?.highway === 'traffic_signals' && near(n))) {
    existing = { type: 'signal', params: { control: 'fixed', phasing: 'two' } };
  } else if (ctrlNodes.some((n) => n.tags?.highway === 'mini_roundabout' && near(n))) {
    existing = { type: 'roundabout', params: { radius: 10, ringLanes: 1 } };
  } else {
    const hasStop = ctrlNodes.some((n) => n.tags?.highway === 'stop' && near(n));
    const allStop = ctrlNodes.some((n) => n.tags?.highway === 'stop' && n.tags?.stop === 'all' && near(n));
    existing = allStop ? { type: 'allstop', params: {} } : { type: 'priority', params: { stop: hasStop } };
  }
  const names = [...new Set(approaches.map((a) => a.name).filter(Boolean))];
  return { center, approaches, existing, source: 'osm', title: names.slice(0, 2).join(' / ') || 'Intersection' };
}

function centroid(pts) {
  return { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length };
}

// Follows the road outwards from the junction for ~320 m (continuing onto the next way)
function trace(start, edge, adj, xy, S) {
  const path = [[0, 0], xy(start)];
  let prev = start, cur = edge.to, way = edge.way, len = dist([0, 0], xy(start));
  const visited = new Set([start]);
  while (len < 320 && !visited.has(cur)) {
    visited.add(cur);
    const p = xy(cur);
    len += dist(path[path.length - 1], p);
    path.push(p);
    const h = Math.atan2(p[1] - xy(prev)[1], p[0] - xy(prev)[0]);
    const nexts = adj.get(cur).filter((e) => e.to !== prev && !S.has(e.to));
    if (!nexts.length) break;
    let best = nexts.find((e) => e.way === way), bestTurn = Infinity;
    if (!best) {
      for (const e of nexts) {
        const q = xy(e.to);
        const turn = Math.abs(norm180((Math.atan2(q[1] - p[1], q[0] - p[0]) - h) * 180 / Math.PI));
        if (turn < bestTurn) { bestTurn = turn; best = e; }
      }
      if (bestTurn > 50) break;
    }
    prev = cur; cur = best.to; way = best.way;
  }
  return path;
}
