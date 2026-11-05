// Main UI logic: map, lasso, data, design, simulation and results.
import { CONFIG, getTomTomKey } from './config.js';
import { makeProjection, pointAt, fitCircle, compass, offsetPolyline, bearingOfXY, norm180, polylineLength } from './geometry.js';
import { demoScene, cloneScene, classInfo, sceneForHour, deriveScene, DEFAULT_PROFILE, hourLabel } from './scene.js';
import { fetchOSM, buildSceneFromOSM } from './osm.js';
import { enrichWithTraffic } from './traffic.js';
import { Simulation, runReplications } from './simulation.js';
import { MapCanvas } from './visual.js';
import { renderReport, toCSV, reliability } from './report.js';
import { parseCounts, applyCounts, templateRows, TEMPLATE_HELP, parseCSV } from './counts.js';
import { adviseDesign, GLOSSARY } from './advice.js';
import { SIGNS, SIGN_CATS, SIGN_BY_KEY, signSVG, signEffects, restrictTurns } from './signs.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const icon = (id) => `<svg><use href="#${id}"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  scene: null, proj: null, hour: 8,
  exKey: 'priority-stop', exParams: {},
  prKey: 'none', prParams: {}, prControl: 'none', signs: {}, legSigns: {}, signKey: 'speed50', edits: {}, newLegs: [],
  tool: 'select', sel: null, prSim: null,
  results: null, view: 'existing', lassoPoly: null,
};
try { const v = parseFloat(localStorage.getItem('valueOfTime')); if (v > 0) CONFIG.valueOfTime = v; } catch {}

// ------------------------------------------------------------------ design types
const TYPES = [
  { key: 'roundabout-1', ico: 'i-round1', name: 'Roundabout, 1 lane', desc: 'Calms speeds, few severe crashes. Works well up to about 2,000 veh/h in total.' },
  { key: 'roundabout-2', ico: 'i-round2', name: 'Roundabout, 2 lanes', desc: 'For heavier flows. Needs a 46–67 m diameter.' },
  { key: 'signal-fixed', ico: 'i-signal', name: 'Signal, fixed time', desc: 'The same cycle all the time. Timings by Webster or set manually.' },
  { key: 'signal-actuated', ico: 'i-signal-a', name: 'Signal, actuated', desc: 'Detectors extend the green and skip empty phases.' },
  { key: 'priority-stop', ico: 'i-stop', name: 'STOP on the minor road', desc: 'The cheapest option when the minor road is light.' },
  { key: 'priority-yield', ico: 'i-yield', name: 'Give way', desc: 'Like STOP, but drivers need not stop when the way is clear.' },
  { key: 'allstop', ico: 'i-allstop', name: 'All-way STOP', desc: 'For light, balanced flows.' },
];
const DESIGN_LABEL = { ...Object.fromEntries(TYPES.map((t) => [t.key, t.name])), none: 'No signal or signs' };

function designFromKey(key, p = {}) {
  if (key === 'none') return { type: 'priority', params: { stop: false, none: true } };
  if (key === 'priority-stop') return { type: 'priority', params: { stop: true, major: p.major, leftBay: p.leftBay } };
  if (key === 'priority-yield') return { type: 'priority', params: { stop: false, major: p.major, leftBay: p.leftBay } };
  if (key === 'allstop') return { type: 'allstop', params: {} };
  if (key.startsWith('signal')) return { type: 'signal', params: { control: key === 'signal-actuated' ? 'actuated' : 'fixed', phasing: p.phasing || 'two', cycle: p.cycle || 'auto', leftBay: p.leftBay, pedPhase: p.pedPhase, greens: p.greens } };
  return { type: 'roundabout', params: { radius: p.radius || defaultRadius(key), ringLanes: key === 'roundabout-2' ? 2 : 1 } };
}
function keyFromDesign(d) {
  if (d.type === 'priority') return d.params?.stop === false ? 'priority-yield' : 'priority-stop';
  if (d.type === 'signal') return d.params?.control === 'actuated' ? 'signal-actuated' : 'signal-fixed';
  if (d.type === 'roundabout') return d.params?.ringLanes > 1 ? 'roundabout-2' : 'roundabout-1';
  return d.type;
}
const defaultRadius = (key) => (key === 'roundabout-2' ? 24 : 16);
const profile = () => state.scene?.profile || DEFAULT_PROFILE;
const baseHour = () => state.scene?.baseHour ?? 8;
const exDesign = () => designFromKey(state.exKey, state.exParams);
// proposal for hour h: new streets are stored for the base hour and scaled by the daily profile
function prDesign(h = state.hour) {
  syncKey();
  const d = designFromKey(state.prKey, state.prParams);
  // signs placed by the designer: legs without a sign form the major road
  if (d.type === 'priority' && state.prKey !== 'none') {
    const ids = designIds();
    d.params.major = ids.map((id, i) => (state.signs[id] ? -1 : i)).filter((i) => i >= 0);
    d.params.stopLegs = ids.map((id, i) => (state.signs[id] === 'stop' ? i : -1)).filter((i) => i >= 0);
  }
  const k = profile()[h] / (profile()[baseHour()] || 1);
  if (Object.keys(state.edits).length) d.edits = JSON.parse(JSON.stringify(state.edits));
  if (state.newLegs.length) d.newLegs = state.newLegs.map((n) => ({ ...n, volume: Math.round(n.volume * k), crosswalk: n.crosswalk ? { ...n.crosswalk, peds: Math.round((n.crosswalk.peds || 0) * k) } : null }));
  applySignEffects(d);
  return d;
}
const curScene = (h = state.hour) => sceneForHour(state.scene, h);
// signs that change traffic: prohibitions and mandatory directions change the allowed movements per lane,
// no entry closes the exit into that street
function applySignEffects(d) {
  for (const [id, keys] of Object.entries(state.legSigns)) {
    if (!keys?.length) continue;
    const a = legById(id); if (!a) continue;
    const v = legView(a); if (v.removed) continue;
    const eff = signEffects(keys);
    const patch = {};
    if (eff.ban.size || eff.only) { patch.turns = restrictTurns(v.turns, eff); patch.lanesIn = v.lanesIn; }
    if (eff.noEntry && v.lanesIn > 0) patch.lanesOut = 0;
    if (!Object.keys(patch).length) continue;
    if (a.isNew) { const n = d.newLegs?.find((x) => x.id === id); if (n) Object.assign(n, patch); }
    else { d.edits = d.edits || {}; d.edits[id] = { ...(d.edits[id] || {}), ...patch }; }
  }
}

// ------------------------------------------------------------------ map
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([CONFIG.startView.lat, CONFIG.startView.lng], CONFIG.startView.zoom);
const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap contributors', className: 'osm-tiles' }).addTo(map);
const satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar' });
L.control.layers({ 'Map': osmLayer, 'Satellite': satLayer }, {}, { position: 'bottomleft' }).addTo(map);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
const canvas = new MapCanvas(map);
let polyLayer = null;
const labelLayer = L.layerGroup().addTo(map);

// ------------------------------------------------------------------ helpers
function toast(msg, ms = 3800) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), ms);
}
function setStatus(el, msg, cls = '') { el.className = 'status ' + cls; el.innerHTML = msg; }
function goStep(n) {
  $$('.step').forEach((s) => (s.hidden = s.dataset.step !== String(n)));
  $$('.steps button').forEach((b) => {
    const k = +b.dataset.step;
    b.classList.toggle('active', k === n);
    b.classList.toggle('done', k < n && !b.disabled);
  });
  $('#panel').scrollTop = 0;
  $('#palette').hidden = n !== 3;
  document.body.classList.toggle('editing', n === 3);
  if (document.body.classList.contains('results') !== (n === 4)) { document.body.classList.toggle('results', n === 4); setTimeout(() => map.invalidateSize({ pan: false }), 0); }
  if (n === 3) { setTool(state.tool === 'select' ? 'select' : state.tool); setView('proposal'); renderDesign(); renderAdvice(); centerForEditing(); }
  else { if (lasso.active && state.tool !== 'select') lasso.active(true); $('#toolHint').hidden = true; }
  if (n === 2) setView('existing'); else if (n === 4) setView(state.view);
}
function enableSteps(max) { $$('.steps button').forEach((b) => (b.disabled = +b.dataset.step > max)); }
$$('.steps button').forEach((b) => b.addEventListener('click', () => !b.disabled && goStep(+b.dataset.step)));

function srcBadge(src = '') {
  if (src.startsWith('count')) return `<span class="q hi" title="${esc(src)}">count</span>`;
  if (src.startsWith('manual')) return `<span class="q hi" title="${esc(src)}">manual entry</span>`;
  if (/TomTom/.test(src)) return `<span class="q mid" title="${esc(src)}">TomTom estimate</span>`;
  if (src === 'new street') return '<span class="q">new street</span>';
  return `<span class="q lo" title="${esc(src)}">estimate</span>`;
}
const MOVE_NAME = { L: 'Left', T: 'Through', R: 'Right' };

// ------------------------------------------------------------------ finger drawing (lasso, circle, new street)
function lasso(onDone, hint, minPts = 6, opt = {}) {
  stopAnim();
  const layer = document.createElement('div');
  layer.className = 'lasso-layer';
  map.getContainer().appendChild(layer);
  L.DomEvent.disableClickPropagation(layer); L.DomEvent.disableScrollPropagation(layer);
  ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'touchstart', 'touchmove', 'dblclick'].forEach((ev) => layer.addEventListener(ev, (e) => e.stopPropagation()));
  map.dragging.disable(); map.doubleClickZoom.disable(); if (map.tap) map.tap.disable();
  if (!opt.quiet) { $('#lassoHint').textContent = hint; $('#lassoHint').hidden = false; }
  if (!opt.keepPanel) { $('#btnLasso').classList.add('on'); $('#panel').classList.add('collapsed'); }
  layer.classList.toggle('stroke-mode', !!opt.quiet);
  let pts = [], line = null, drawing = false;
  const ll = (e) => { const r = map.getContainer().getBoundingClientRect(); return map.containerPointToLatLng([e.clientX - r.left, e.clientY - r.top]); };
  const end = (cancel) => {
    layer.remove(); $('#lassoHint').hidden = true;
    map.dragging.enable(); map.doubleClickZoom.enable(); if (map.tap) map.tap.enable();
    if (!opt.keepPanel) { $('#btnLasso').classList.remove('on'); $('#panel').classList.remove('collapsed'); }
    if (line) map.removeLayer(line);
    document.removeEventListener('keydown', escKey);
    lasso.active = null;
    if (!cancel && pts.length >= minPts) onDone(pts);
    else if (!cancel) toast('Too short');
  };
  const escKey = (e) => { if (e.key !== 'Escape') return; end(true); if (opt.quiet) setTool('select'); };
  document.addEventListener('keydown', escKey);
  layer.addEventListener('pointerdown', (e) => {
    drawing = true; pts = [ll(e)]; layer.setPointerCapture(e.pointerId);
    line = L.polyline(pts, { color: '#e8770e', weight: 4, dashArray: opt.quiet ? null : '6 6' }).addTo(map);
  });
  layer.addEventListener('pointermove', (e) => { if (!drawing) return; pts.push(ll(e)); line.setLatLngs(pts); });
  layer.addEventListener('pointerup', () => { drawing = false; end(false); });
  lasso.active = end;
}
function startAreaLasso() {
  if (lasso.active) return lasso.active(true);
  lasso(analyzeArea, 'Circle the intersection');
}
$('#btnLasso').addEventListener('click', startAreaLasso);
$('#btnLasso2').addEventListener('click', startAreaLasso);

async function analyzeArea(poly) {
  if (polyLayer) map.removeLayer(polyLayer);
  polyLayer = L.polygon(poly, { color: '#e8770e', weight: 2, dashArray: '6 6', fillOpacity: 0.04, interactive: false }).addTo(map);
  state.lassoPoly = poly.map((p) => ({ lat: p.lat, lng: p.lng }));
  goStep(1);
  const st = $('#status1');
  setStatus(st, 'OpenStreetMap…');
  try {
    const osm = await fetchOSM(state.lassoPoly);
    const scene = buildSceneFromOSM(osm, state.lassoPoly);
    setStatus(st, '', 'ok');
    setScene(scene);
  } catch (e) {
    console.error(e);
    setStatus(st, esc(e.message), 'err');
  }
}

$('#btnDemo').addEventListener('click', () => {
  if (polyLayer) { map.removeLayer(polyLayer); polyLayer = null; }
  setScene(demoScene());
  setStatus($('#status1'), '', 'ok');
});

// ------------------------------------------------------------------ scene
function setScene(scene, keep = false) {
  state.scene = scene;
  state.proj = makeProjection(scene.center);
  if (!keep) {
    state.hour = scene.baseHour ?? 8;
    state.exKey = keyFromDesign(scene.existing);
    state.exParams = { ...(scene.existing.params || {}) };
    state.results = null;
    initProposalFromExisting();
  }
  $('#sceneTitle').textContent = scene.title || 'Existing layout';
  const n = scene.approaches.length;
  $('#sceneMeta').textContent = `${n} legs · geometry: ${scene.source === 'demo' ? 'example' : 'OpenStreetMap'}`;
  $('#exType').value = state.exKey;
  updateExParamsUI();
  focusScene(18);
  refreshData();
  renderDesign();
  enableSteps(state.results ? 4 : 3);
  $('#viewToggle').hidden = false;
  setView('existing');
  goStep(2);
}
// phone: put the intersection in the middle of the visible map (between the palette and the bottom sheet)
function centerForEditing() {
  if (!state.scene || window.innerWidth >= 820) return;
  setTimeout(() => {
    const c = state.scene.center, mr = map.getContainer().getBoundingClientRect();
    const top = ($('#toolHint').hidden ? $('#palette') : $('#toolHint')).getBoundingClientRect().bottom - mr.top + 8;
    const bottom = $('#panel').getBoundingClientRect().top - mr.top;
    map.setView([c.lat, c.lng], 18, { animate: false });
    map.panBy([0, mr.height / 2 - (top + bottom) / 2], { animate: false });
  }, 320);
}
function focusScene(z) {
  const c = state.scene.center;
  map.setView([c.lat, c.lng], z, { animate: false });
  if (window.innerWidth < 820) map.panBy([0, $('#panel').offsetHeight / 2], { animate: false });
  else map.panBy([($('#panel').offsetWidth + 12) / 2, 0], { animate: false }); // the panel floats over the map: centre in the visible part
}

// signs placed on the proposal's streets: drawn beside the right kerb, ahead of the junction
const signLayer = L.layerGroup().addTo(map);
function drawSignMarkers() {
  signLayer.clearLayers();
  const sim = state.prSim;
  if (!state.scene || state.view !== 'proposal' || !sim) return;
  for (const a of sim.aps) {
    const keys = state.legSigns[a.id]; if (!keys?.length) continue;
    const base = a.lanes.length ? a.lanes[0] : null;
    const path = base ? base.path : a.center;
    const len = base ? base.len : 40;
    const off = base ? 3.5 / 2 + 2.2 : (a.lanesOut * 3.5) / 2 + 2.2;
    keys.forEach((k, i) => {
      const p = pointAt(path, Math.max(2, len - 6 - i * 7));
      const nx = Math.sin(p[2]), ny = -Math.cos(p[2]);
      const ll = state.proj.toLatLng(p[0] + nx * off, p[1] + ny * off);
      const m = L.marker(ll, { icon: L.divIcon({ className: 'map-sign', html: signSVG(k), iconSize: [26, 26], iconAnchor: [13, 13] }), title: SIGN_BY_KEY[k]?.name, keyboard: false });
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (state.tool === 'erase' || (state.tool === 'sign' && state.signKey === k)) removeLegSign(a.id, k);
        else if (!$('#palette').hidden) select(a.id);
      });
      m.addTo(signLayer);
    });
  }
}
function drawLabels() {
  labelLayer.clearLayers();
  drawSignMarkers();
  if (!state.scene) return;
  const sc = state.view === 'proposal' ? deriveScene(curScene(), prDesign()) : curScene();
  for (const a of sc.approaches) {
    if (!a.lanesIn && !a.lanesOut) continue;
    const w = (a.lanesIn + Math.max(1, a.lanesOut)) * 3.5 / 2;
    const p = pointAt(offsetPolyline(a.path, w + 24), 95);
    const ll = state.proj.toLatLng(p[0], p[1]);
    L.marker(ll, { interactive: false, icon: L.divIcon({ className: 'ap-label', html: `<span>${compass(a.bearing)} · ${Math.round(a.volume)} veh/h</span>`, iconSize: null }) }).addTo(labelLayer);
  }
}

function setView(v) {
  state.view = v;
  $$('#viewToggle button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  if (!state.scene || anim) return;
  const editing = !$('#palette').hidden;
  let sim = null, ghost = null;
  try {
    if (v === 'existing') sim = new Simulation(curScene(), exDesign(), { seed: 1 });
    else if (designIds().length >= 2) sim = new Simulation(curScene(), prDesign(), { seed: 1 });
    if (v === 'proposal' && editing) ghost = new Simulation(curScene(), exDesign(), { seed: 1 });
  } catch (e) { console.error(e); toast('Display error: ' + e.message); }
  if (v === 'proposal') state.prSim = sim;
  canvas.set(sim, state.proj, null, { ghost, sel: v === 'proposal' && editing ? state.sel : null, target: v === 'proposal' && editing && ['signal', 'roundabout', 'erase'].includes(state.tool) });
  drawLabels();
}
$$('#viewToggle button').forEach((b) => b.addEventListener('click', () => { stopAnim(); setView(b.dataset.view); }));

function invalidate() { if (state.results) { state.results = null; enableSteps(3); } }

// ------------------------------------------------------------------ STEP 2: data
function updateExParamsUI() {
  $('#exCycleWrap').hidden = !state.exKey.startsWith('signal');
  $('#exRadiusWrap').hidden = !state.exKey.startsWith('roundabout');
  $('#exCycle').value = typeof state.exParams.cycle === 'number' ? state.exParams.cycle : '';
  $('#exRadius').value = state.exParams.radius || defaultRadius(state.exKey);
}
$('#exType').addEventListener('change', (e) => { state.exKey = e.target.value; state.exParams = state.exKey.startsWith('roundabout') ? { radius: defaultRadius(state.exKey) } : {}; updateExParamsUI(); invalidate(); setView('existing'); });
$('#exCycle').addEventListener('change', (e) => { const v = +e.target.value; state.exParams.cycle = v >= 30 ? v : 'auto'; invalidate(); setView('existing'); });
$('#exRadius').addEventListener('change', (e) => { state.exParams.radius = Math.max(8, Math.min(45, +e.target.value || 16)); invalidate(); setView('existing'); });

function refreshData() { renderHourChart(); renderApList(); drawLabels(); }

// daily profile – 24 bars, click or drag to pick the hour
function renderHourChart() {
  const svg = $('#hourChart');
  const totals = Array.from({ length: 24 }, (_, h) => curScene(h).approaches.reduce((s, a) => s + (a.lanesIn ? a.volume : 0), 0));
  const max = Math.max(...totals, 1);
  const counted = new Set(Object.keys(state.scene.counts || {}).map(Number));
  svg.innerHTML = totals.map((t, h) => {
    const hgt = Math.max(2, 44 * t / max);
    return `<rect x="${h * 10 + 1}" y="${48 - hgt}" width="8" height="${hgt}" rx="1" class="${h === state.hour ? 'sel' : counted.has(h) ? 'counted' : ''}"><title>${hourLabel(h)}: ${Math.round(t)} veh/h</title></rect>`;
  }).join('') + '<rect class="hit" x="0" y="0" width="240" height="48"/>';
  $('#hourLabel').textContent = `${hourLabel(state.hour)} · ${Math.round(totals[state.hour])} veh/h`;
  const hrs = [...counted].sort((a, b) => a - b);
  $('#profileNote').textContent = hrs.length ? `Counted: ${hourLabel(hrs[0])} … ${hourLabel(hrs[hrs.length - 1])}` : '';
}
(() => {
  const svg = $('#hourChart');
  const pick = (e) => {
    const r = svg.getBoundingClientRect();
    const h = Math.max(0, Math.min(23, Math.floor((e.clientX - r.left) / r.width * 24)));
    if (h !== state.hour) { state.hour = h; invalidate(); refreshData(); setView(state.view); }
  };
  let down = false;
  svg.addEventListener('pointerdown', (e) => { down = true; svg.setPointerCapture(e.pointerId); pick(e); });
  svg.addEventListener('pointermove', (e) => down && pick(e));
  svg.addEventListener('pointerup', () => (down = false));
})();

function renderApList() {
  const sc = curScene();
  const box = $('#apList');
  const open = new Set($$('#apList details[open]').map((d) => d.dataset.i));
  box.innerHTML = sc.approaches.map((a, i) => {
    const t = a.traffic;
    const tt = t ? `<p class="note">TomTom: ${t.currentSpeed} of ${t.freeFlowSpeed} km/h (congestion ${t.congestion}%, confidence ${t.confidence}). Measured at ${t.hour}:00, scaled to the base hour ×${t.toPeak}.</p>` : '';
    const cw = a.crosswalk?.on;
    return `<details class="row" data-i="${i}" ${open.has(String(i)) ? 'open' : ''}>
      <summary><span class="dir">${compass(a.bearing)}</span><span class="nm"><b>${esc(a.name) || 'Unnamed'}</b><span>${a.lanesIn} in / ${a.lanesOut} out · ${srcBadge(a.source)}${cw ? ' · crossing' : ''}</span></span><span class="vol num">${a.lanesIn ? Math.round(a.volume) : '–'}<small>veh/h</small></span><svg class="chev"><use href="#i-chevron"/></svg></summary>
      <div class="row-body">
        <div class="fields">
          <label>Lanes in <input type="number" min="0" max="5" data-f="lanesIn" value="${a.lanesIn}"></label>
          <label>Lanes out <input type="number" min="0" max="5" data-f="lanesOut" value="${a.lanesOut}"></label>
          <label>Speed, km/h <input type="number" min="10" max="130" data-f="speed" value="${a.speed}"></label>
        </div>
        <div class="fields">
          <label>Flow, veh/h <input type="number" min="0" max="5000" step="10" data-f="volume" value="${Math.round(a.volume)}" ${a.lanesIn ? '' : 'disabled'}></label>
          <label>Left / through / right, % <span class="split"><input type="number" min="0" max="100" data-f="L" value="${a.split.L}"><input type="number" min="0" max="100" data-f="T" value="${a.split.T}"><input type="number" min="0" max="100" data-f="R" value="${a.split.R}"></span></label>
          <label>Heavy, % <input type="number" min="0" max="60" data-f="heavy" value="${Math.round(a.heavy * 100)}"></label>
        </div>
        <label class="check"><input type="checkbox" data-f="cw" ${cw ? 'checked' : ''}> Pedestrian crossing on this leg</label>
        ${cw ? `<div class="fields"><label>Pedestrians per hour <input type="number" min="0" max="5000" step="10" data-f="peds" value="${a.crosswalk.peds || 0}"></label></div>` : ''}
        ${tt}
      </div></details>`;
  }).join('');
  box.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => onApEdit(+inp.closest('details').dataset.i, inp)));
}

function onApEdit(i, inp) {
  const a = state.scene.approaches[i];
  const f = inp.dataset.f, v = Math.max(0, +inp.value || 0);
  const h = state.hour, counts = state.scene.counts;
  const countSlot = () => {
    // when counts exist, a manual edit is stored for the selected hour
    const cur = curScene().approaches[i];
    counts[h] ||= {};
    const c = counts[h][a.id] || { L: cur.volume * cur.split.L / 100, T: cur.volume * cur.split.T / 100, R: cur.volume * cur.split.R / 100, heavy: cur.heavy };
    c.manual = true; counts[h][a.id] = c; return c;
  };
  if (f === 'volume') {
    if (counts) { const c = countSlot(); const tot = c.L + c.T + c.R || 1; for (const m of 'LTR') c[m] = (tot > 1 ? c[m] / tot : a.split[m] / 100) * v; }
    else { a.volume = Math.round(v * (profile()[baseHour()] / (profile()[h] || 1))); a.source = 'manual entry'; }
  } else if (f === 'L' || f === 'T' || f === 'R') {
    if (counts && (counts[h]?.[a.id])) { const c = countSlot(); const tot = c.L + c.T + c.R; c[f] = tot * v / 100; }
    else a.split[f] = v;
  } else if (f === 'heavy') { a.heavy = Math.min(0.6, v / 100); if (counts?.[h]?.[a.id]) counts[h][a.id].heavy = a.heavy; }
  else if (f === 'cw') a.crosswalk = inp.checked ? { ...(a.crosswalk || {}), on: true, peds: a.crosswalk?.peds || 100 } : { ...(a.crosswalk || {}), on: false };
  else if (f === 'peds') a.crosswalk = { ...(a.crosswalk || {}), on: true, peds: Math.round(v * (profile()[baseHour()] / (profile()[h] || 1))) };
  else if (f === 'lanesIn' || f === 'lanesOut') { a[f] = Math.min(5, Math.round(v)); delete a.turns; if (f === 'lanesIn' && a[f] > 0 && !a.volume) a.volume = classInfo(a.highway).vol * a[f]; }
  else a[f] = v;
  invalidate(); refreshData(); renderDesign(); setView(state.view);
}

// --- count import
$('#fileCounts').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !state.scene) return;
  const st = $('#status2');
  setStatus(st, `Reading ${esc(f.name)}…`);
  try {
    let parsed = null, lastErr = null;
    const tryRows = (rows) => { try { parsed = parseCounts(rows, state.scene.approaches); return true; } catch (err) { lastErr = err; return false; } };
    if (/\.csv$/i.test(f.name)) tryRows(parseCSV(await f.text()));
    else {
      if (!window.XLSX) throw new Error('The Excel library did not load. Save the table as CSV and try again.');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      for (const name of wb.SheetNames) if (tryRows(XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }))) break;
    }
    if (!parsed) throw lastErr || new Error('The table was not recognised.');
    applyCounts(state.scene, parsed);
    state.hour = parsed.peak;
    invalidate(); refreshData(); renderDesign(); setView('existing');
    setStatus(st, `Imported ${parsed.rows} rows${parsed.quarterly ? ' (15-min intervals summed into hours)' : ''}. Peak hour: ${hourLabel(parsed.peak)}.${parsed.warnings.length ? '<br>' + parsed.warnings.map(esc).join('<br>') : ''}`, parsed.warnings.length ? '' : 'ok');
  } catch (err) {
    console.error(err);
    setStatus(st, esc(err.message), 'err');
  }
});
$('#btnTemplate').addEventListener('click', () => {
  if (!state.scene) return;
  const rows = templateRows(state.scene);
  if (window.XLSX) {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 7 }, { wch: 8 }, { wch: 24 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 9 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Counts');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(TEMPLATE_HELP), 'How to fill in');
    XLSX.writeFile(wb, 'counts-template.xlsx');
  } else download('counts-template.csv', '﻿' + rows.map((r) => r.join(';')).join('\n'), 'text/csv');
});

$('#btnTraffic').addEventListener('click', async () => {
  const key = getTomTomKey();
  const st = $('#status2');
  if (!key) { setStatus(st, 'Add a TomTom API key in Settings first.', 'err'); openSettings(); return; }
  const btn = $('#btnTraffic'); btn.disabled = true;
  let n = 0;
  const total = state.scene.approaches.filter((a) => a.lanesIn && !/^(count|manual)/.test(a.source)).length;
  setStatus(st, 'Fetching speeds from TomTom…');
  try {
    // counts take precedence: TomTom is not applied to counted legs
    const keepSrc = state.scene.approaches.map((a) => /^(count|manual)/.test(a.source) ? { ...a } : null);
    const res = await enrichWithTraffic(state.scene, state.proj, key, 'peak', () => setStatus(st, `Leg ${++n} of ${state.scene.approaches.filter((a) => a.lanesIn).length}…`), profile());
    keepSrc.forEach((k, i) => { if (k) Object.assign(state.scene.approaches[i], { volume: k.volume, source: k.source, speed: k.speed }); });
    const ok = res.filter((r) => r.ok).length, low = res.filter((r) => r.lowConfidence).length;
    setStatus(st, `TomTom data for ${ok} of ${res.length} legs (${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}).${low ? ` ${low} with low confidence.` : ''} Flow is estimated from speed; a count is more accurate.`, ok ? 'ok' : 'err');
    invalidate(); refreshData(); setView(state.view);
  } catch (e) { setStatus(st, esc(e.message), 'err'); }
  finally { btn.disabled = false; }
  void total;
});
$('#toStep3').addEventListener('click', () => goStep(3));

// ------------------------------------------------------------------ STEP 3: drawing the design from components
// The designer builds the design: erases existing streets, draws new ones, places a roundabout, signal,
// signs and crossings. Intersection control is derived from the placed components (syncKey).
const TOOLS = {
  select: 'Tap a street or the centre of the intersection to see and change its settings. Drag to move the map.',
  road: 'Drag outwards from the intersection. A street always connects to the intersection. To move the map, pick "Select".',
  roundabout: 'Draw a circle around the intersection. Its size sets the diameter; a short tap places the usual size.',
  signal: 'Tap the centre of the intersection to place a signal.',
  stop: 'Tap a street to add or remove a STOP sign.',
  yield: 'Tap a street to add or remove a "Give way" sign.',
  crosswalk: 'Tap a street to add or remove a pedestrian crossing.',
  erase: 'Tap a street to erase it, or the centre to remove the signal, roundabout and signs.',
};
const legById = (id) => state.newLegs.find((n) => n.id === id) || state.scene.approaches.find((x) => x.id === id);

function setTool(t) {
  if (lasso.active) lasso.active(true);
  state.tool = t;
  $$('#palette button[data-tool]').forEach((b) => { b.classList.toggle('on', b.dataset.tool === t); b.setAttribute('aria-pressed', b.dataset.tool === t); });
  const sb = $('#palette [data-menu="signs"]'); sb.classList.toggle('on', t === 'sign'); sb.setAttribute('aria-pressed', t === 'sign');
  const hint = $('#toolHint');
  hint.hidden = true;
  $('#btnEraseAll').hidden = t !== 'erase';
  if (!$('#palette').hidden && state.view !== 'proposal') setView('proposal'); else redraw();
  if (t === 'road') armStroke('road');
  if (t === 'roundabout') armStroke('roundabout');
}
// stroke tools: the tool stays active after each stroke
function armStroke(kind) {
  if (state.tool !== kind || $('#palette').hidden) return;
  const done = (pts) => {
    if (kind === 'road') newLegDone(pts); else drawCircleDone(pts);
    setTimeout(() => armStroke(kind), 0);
  };
  lasso(done, '', 1, { keepPanel: true, quiet: true });
}
$$('#palette button[data-tool]').forEach((b) => b.addEventListener('click', () => { closePops(); setTool(b.dataset.tool); }));

// --- menus: signs and preset designs
let signCat = 'priority';
function closePops() { $$('.pop').forEach((p) => (p.hidden = true)); $$('#palette [data-menu]').forEach((b) => b.classList.remove('open')); }
function openPop(which) {
  const pop = which === 'signs' ? $('#popSigns') : $('#popSolutions');
  const was = !pop.hidden; closePops(); if (was) return;
  const r = $('#palette').getBoundingClientRect(), m = $('#map').getBoundingClientRect();
  if (innerWidth > 820) { pop.style.left = (r.right - m.left + 8) + 'px'; pop.style.top = (r.top - m.top) + 'px'; }
  else { pop.style.left = ''; pop.style.top = (r.bottom - m.top + 6) + 'px'; }
  pop.hidden = false; $(`#palette [data-menu="${which}"]`).classList.add('open');
  if (which === 'signs') renderSignMenu(); else renderSolutions();
}
$$('#palette [data-menu]').forEach((b) => b.addEventListener('click', () => openPop(b.dataset.menu)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePops(); });
function renderSignMenu() {
  $('#signTabs').innerHTML = SIGN_CATS.map((c) => `<button type="button" data-cat="${c.key}" class="${c.key === signCat ? 'on' : ''}" title="${c.label}" aria-label="${c.label}">${signSVG(c.ico)}</button>`).join('');
  $$('#signTabs button').forEach((b) => b.addEventListener('click', () => { signCat = b.dataset.cat; renderSignMenu(); }));
  $('#signGrid').innerHTML = SIGNS.filter((x) => x.cat === signCat).map((x) => `<button type="button" data-k="${x.key}" class="${state.tool === 'sign' && state.signKey === x.key ? 'on' : ''}" title="${esc(x.name)}" aria-label="${esc(x.name)}">${signSVG(x.key)}${x.fx ? '<i class="fx"></i>' : ''}</button>`).join('');
  const nm = $('#signName'); nm.textContent = SIGN_BY_KEY[state.signKey]?.name || '';
  $$('#signGrid button').forEach((b) => {
    b.addEventListener('mouseenter', () => (nm.textContent = SIGN_BY_KEY[b.dataset.k].name));
    b.addEventListener('mouseleave', () => (nm.textContent = SIGN_BY_KEY[state.signKey]?.name || ''));
    b.addEventListener('click', () => pickSign(b.dataset.k));
  });
}
function pickSign(k) {
  state.signKey = k;
  $('#signIco').innerHTML = signSVG(k);
  closePops(); setTool('sign');
  toast(SIGN_BY_KEY[k].name, 1800);
}
function renderSolutions() {
  $('#typeList').innerHTML = TYPES.map((t) => `<button type="button" data-k="${t.key}" class="${state.prKey === t.key ? 'on' : ''}">${icon(t.ico)}<span>${t.name}</span></button>`).join('');
  $$('#typeList button').forEach((b) => b.addEventListener('click', () => {
    applyTemplate(b.dataset.k); state.sel = 'node'; closePops();
    toast(DESIGN_LABEL[b.dataset.k], 1800);
    changedDesign();
  }));
}
$('#signIco').innerHTML = signSVG(state.signKey);

// place a sign on a street; tapping again with the same sign removes it
function placeSign(a, k) {
  const s = SIGN_BY_KEY[k]; if (!s) return;
  const fx = s.fx || {};
  if (fx.sign) return toggleSign(a, fx.sign);
  const list = (state.legSigns[a.id] || []).slice();
  if (list.includes(k)) { removeLegSign(a.id, k); return; }
  // a street holds only one speed limit and one mandatory direction
  const same = (x) => (fx.speed && SIGN_BY_KEY[x]?.fx?.speed) || (fx.only && SIGN_BY_KEY[x]?.fx?.only);
  const next = [...list.filter((x) => !same(x)), k].slice(-5);
  state.legSigns[a.id] = next;
  if (k === 'priority' && state.signs[a.id]) delete state.signs[a.id];
  if (fx.speed) return setEdit(a, { speed: fx.speed });
  if (fx.crosswalk) { const v = legView(a); if (!v.crosswalk?.on) return setEdit(a, { crosswalk: { on: true, peds: v.crosswalk?.peds || 100 } }); }
  changedDesign();
}
function removeLegSign(id, k) {
  const list = (state.legSigns[id] || []).filter((x) => x !== k);
  if (list.length) state.legSigns[id] = list; else delete state.legSigns[id];
  changedDesign();
}

function redraw() {
  if (!state.scene || anim) return;
  canvas.set(canvas.sim, state.proj, null, { ghost: canvas.ghost, sel: state.view === 'proposal' ? state.sel : null, target: state.view === 'proposal' && ['signal', 'roundabout', 'erase'].includes(state.tool) && !$('#palette').hidden });
}

function syncKey() {
  const c = state.prControl, p = state.prParams;
  if (c === 'roundabout') state.prKey = p.ringLanes > 1 ? 'roundabout-2' : 'roundabout-1';
  else if (c === 'signal') state.prKey = p.actuated ? 'signal-actuated' : 'signal-fixed';
  else {
    const legs = activeLegs().filter((a) => a.lanesIn > 0);
    const signed = legs.filter((a) => state.signs[a.id]);
    if (!signed.length) state.prKey = 'none';
    else if (signed.length === legs.length) state.prKey = 'allstop';
    else state.prKey = signed.some((a) => state.signs[a.id] === 'stop') ? 'priority-stop' : 'priority-yield';
  }
  return state.prKey;
}
// proposal leg ids in the order the simulation numbers them
const designIds = () => [
  ...state.scene.approaches.filter((a) => !state.edits[a.id]?.removed).map((a) => ({ ...a, ...(state.edits[a.id] || {}) })).filter((a) => a.lanesIn + a.lanesOut > 0),
  ...state.newLegs,
].map((a) => a.id);

// the proposal starts as a copy of the existing layout; the designer then edits or erases it
function initProposalFromExisting() {
  state.edits = {}; state.newLegs = []; state.signs = {}; state.legSigns = {}; state.sel = null;
  const ex = exDesign();
  state.prParams = { ...(state.exParams || {}) }; delete state.prParams.greens;
  if (ex.type === 'roundabout') { state.prControl = 'roundabout'; state.prParams.ringLanes = ex.params.ringLanes; state.prParams.radius = ex.params.radius; }
  else if (ex.type === 'signal') { state.prControl = 'signal'; state.prParams.actuated = ex.params.control === 'actuated'; }
  else {
    state.prControl = 'none';
    try {
      const sim = new Simulation(curScene(), ex, {});
      sim.aps.forEach((a) => { const s = sim.controller.signFor?.(a.idx); if (s && a.lanesIn) state.signs[a.id] = s; });
    } catch (e) { console.error(e); }
  }
  syncKey();
}
function applyTemplate(key) {
  delete state.prParams.greens;
  if (key.startsWith('roundabout')) {
    state.prControl = 'roundabout'; state.prParams.ringLanes = key === 'roundabout-2' ? 2 : 1; state.prParams.radius = defaultRadius(key); state.signs = {};
  } else if (key.startsWith('signal')) {
    state.prControl = 'signal'; state.prParams.actuated = key === 'signal-actuated'; state.signs = {};
  } else {
    state.prControl = 'none'; state.signs = {};
    const legs = activeLegs().filter((a) => a.lanesIn > 0);
    if (key === 'allstop') legs.forEach((a) => (state.signs[a.id] = 'stop'));
    else {
      try {
        const sim = new Simulation(curScene(), { type: 'priority', params: { stop: true }, edits: state.edits, newLegs: state.newLegs }, {});
        sim.aps.forEach((a) => { if (a.lanesIn && !sim.controller.major.has(a.idx)) state.signs[a.id] = key === 'priority-yield' ? 'yield' : 'stop'; });
      } catch (e) { console.error(e); }
    }
  }
  syncKey();
}

function changedDesign() { invalidate(); renderDesign(); setView('proposal'); renderAdvice(); }
function select(id) {
  state.sel = id;
  renderDesign(); redraw();
  requestAnimationFrame(() => {
    const el = id === 'node' ? $('#nodeCard') : id && $(`#legList details[data-id="${CSS.escape(id)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
}
function setControl(c) {
  const hadSigns = Object.keys(state.signs).length > 0;
  state.prControl = c; state.signs = {}; delete state.prParams.greens;
  if (c === 'signal') toast('Traffic signal');
  if (c === 'roundabout') toast(`Roundabout ⌀ ${2 * state.prParams.radius} m`);
  state.sel = 'node';
  changedDesign();
}
function toggleSign(a, kind) {
  if (state.prControl !== 'none') { toast(`${state.prControl === 'signal' ? 'Signal' : 'Roundabout'} removed`); state.prControl = 'none'; }
  if (state.signs[a.id] === kind) delete state.signs[a.id]; else state.signs[a.id] = kind;
  state.sel = a.id;
  changedDesign();
}
function eraseLeg(id) {
  const a = legById(id); if (!a) return;
  if (a.isNew) state.newLegs = state.newLegs.filter((n) => n.id !== id);
  else state.edits[id] = { ...(state.edits[id] || {}), removed: true };
  delete state.signs[id]; delete state.legSigns[id];
  if (state.sel === id) state.sel = null;
  changedDesign();
}
function eraseNode() {
  if (state.prControl !== 'none') { toast(`${state.prControl === 'signal' ? 'Signal' : 'Roundabout'} removed`); state.prControl = 'none'; }
  else if (Object.keys(state.signs).length || Object.keys(state.legSigns).length) { state.signs = {}; state.legSigns = {}; toast('Signs removed'); }
  else return;
  changedDesign();
}
function eraseAll() {
  for (const a of state.scene.approaches) state.edits[a.id] = { ...(state.edits[a.id] || {}), removed: true };
  state.newLegs = []; state.signs = {}; state.legSigns = {}; state.prControl = 'none'; state.sel = null;
  changedDesign();
  setTool('road');
}
$('#btnEraseAll').addEventListener('click', eraseAll);

function distToPolyline(p, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2));
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return best;
}
function hitTest(ll) {
  const p = state.proj.toXY(ll.lat, ll.lng);
  const sim = state.prSim;
  const rNode = sim ? (sim.isRoundabout ? sim.R : sim.setback) + 5 : 14;
  if (Math.hypot(p[0], p[1]) < rNode) return { node: true };
  let best = null;
  for (const a of sim ? sim.aps : []) {
    a.lanes.forEach((ln) => { const d = distToPolyline(p, ln.path); if (d < 4.5 && (!best || d < best.d)) best = { d, id: a.id, side: 'in', k: ln.k }; });
    if (a.lanesOut > 0) a.outLanes.forEach((ol, j) => { const d = distToPolyline(p, ol.path); if (d < 4.5 && (!best || d < best.d)) best = { d, id: a.id, side: 'out', k: j }; });
    if (!best || best.id !== a.id) {
      const w = (a.lanesIn + Math.max(1, a.lanesOut)) * 3.5 / 2 + 6;
      const d = distToPolyline(p, [[0, 0], ...a.center]) + 3;
      if (d < w && (!best || d < best.d)) best = { d, id: a.id, side: 'in', k: null };
    }
  }
  return best ? { leg: best.id, side: best.side, k: best.k } : null;
}

// --- lane components: add/remove a lane, turn bays (with length), arrows, speed
const ARROW_CYCLE = ['T', 'L', 'R', 'LT', 'TR', 'LTR', 'LR'];
const SPEEDS = [30, 40, 50, 60, 70, 80];
const BAY_LEN = [30, 60, 90, 120];
const sortM = (t) => [...t].sort((x, y) => 'LTR'.indexOf(x) - 'LTR'.indexOf(y));
function laneSet(a, turns, bays) {
  const nb = bays.map((b) => (b > 0 ? b : 0));
  setEdit(a, { lanesIn: turns.length, turns: turns.map(sortM), bays: nb.some((b) => b > 0) ? nb : undefined });
}
function laneTool(t, a, hit) {
  const v = legView(a);
  const turns = v.turns.map((x) => x.slice()), bays = v.bays.slice();
  const k = hit.k ?? (hit.side === 'in' ? turns.length - 1 : 0);
  if (t === 'laneAdd') {
    if (hit.side === 'out') return v.lanesOut >= 5 ? toast('Maximum 5 lanes') : setEdit(a, { lanesOut: v.lanesOut + 1 });
    if (turns.length >= 6) return toast('Maximum 6 lanes');
    if (!turns.length) return laneSet(a, [['L', 'T', 'R']], [0]);
    let at = Math.min(k + 1, turns.length);
    if (at === turns.length && turns[at - 1].includes('L') && turns.length > 0) at -= 1; // the new lane does not take over the left turn
    if (at === 0 && turns[0]?.includes('R')) at = 1;
    turns.splice(at, 0, ['T']); bays.splice(at, 0, 0);
    return laneSet(a, turns, bays);
  }
  if (t === 'laneRemove') {
    if (hit.side === 'out') {
      if (v.lanesOut <= (v.lanesIn ? 0 : 1)) return;
      return setEdit(a, { lanesOut: v.lanesOut - 1 });
    }
    if (turns.length <= 1) {
      if (activeLegs().filter((x) => x.lanesIn > 0).length <= 2 || !v.lanesOut) return toast('Not possible');
      return setEdit(a, { lanesIn: 0, turns: [], bays: undefined });
    }
    const gone = turns.splice(k, 1)[0]; bays.splice(k, 1);
    for (const m of gone) if (!turns.some((x) => x.includes(m))) (m === 'L' ? turns[turns.length - 1] : m === 'R' ? turns[0] : turns[Math.min(k, turns.length - 1)]).push(m);
    return laneSet(a, turns.map((x) => [...new Set(x)]), bays);
  }
  if (t === 'bayL' || t === 'bayR') {
    const left = t === 'bayL', m = left ? 'L' : 'R';
    if (hit.side === 'in' && hit.k != null && bays[hit.k] > 0 && turns[hit.k].join('') === m) { // tapping an existing bay cycles its length
      bays[hit.k] = BAY_LEN[(BAY_LEN.indexOf(bays[hit.k]) + 1) % BAY_LEN.length] || 60;
      toast(`${bays[hit.k]} m`);
      return laneSet(a, turns, bays);
    }
    if (turns.length >= 6) return toast('Maximum 6 lanes');
    const rest = turns.map((x) => x.filter((y) => y !== m));
    rest.forEach((x) => { if (!x.length) x.push('T'); });
    if (left) { rest.push([m]); bays.push(60); } else { rest.unshift([m]); bays.unshift(50); }
    return laneSet(a, rest, bays);
  }
  if (t === 'arrows') {
    if (hit.side !== 'in' || hit.k == null) return;
    const cur = sortM(turns[hit.k]).join('');
    turns[hit.k] = [...ARROW_CYCLE[(ARROW_CYCLE.indexOf(cur) + 1) % ARROW_CYCLE.length]];
    return laneSet(a, turns, bays);
  }
  if (t === 'speed') {
    const sp = SPEEDS[(SPEEDS.indexOf(SPEEDS.reduce((b, x) => (Math.abs(x - v.speed) < Math.abs(b - v.speed) ? x : b))) + 1) % SPEEDS.length];
    toast(`${sp} km/h`);
    return setEdit(a, { speed: sp });
  }
  if (t === 'rightArrow') {
    if (state.prControl !== 'signal') return toast('Only with a traffic signal');
    return setEdit(a, { rightArrow: !v.rightArrow });
  }
}
map.on('click', (e) => {
  closePops();
  if (!state.scene || $('#palette').hidden || anim || lasso.active) return;
  if (state.view !== 'proposal') setView('proposal');
  const t = state.tool, hit = hitTest(e.latlng);
  if (t === 'select') return select(hit ? hit.leg || 'node' : null);
  if (t === 'signal') return setControl('signal');
  if (t === 'erase') { if (!hit) return; return hit.node ? eraseNode() : eraseLeg(hit.leg); }
  if (!hit?.leg) return;
  const a = legById(hit.leg);
  state.sel = a.id;
  if (['laneAdd', 'laneRemove', 'bayL', 'bayR', 'arrows', 'speed', 'rightArrow'].includes(t)) return laneTool(t, a, hit);
  if (t === 'sign') return placeSign(a, state.signKey);
  if (t === 'crosswalk') {
    const v = legView(a);
    state.sel = a.id;
    setEdit(a, { crosswalk: v.crosswalk?.on ? { ...v.crosswalk, on: false } : { on: true, peds: v.crosswalk?.peds || 100 } });
  }
});

function renderDesign() {
  if (!state.scene) return;
  syncKey();
  if (state.sel && state.sel !== 'node' && !legById(state.sel)) state.sel = null;
  renderNode();
  renderLegs();
  // the panel shows only what is selected
  const sel = state.sel;
  $('#inspector').hidden = !sel;
  $('#nodeCard').hidden = sel !== 'node';
  $('#legGroup').hidden = !sel || sel === 'node';
  if (document.body.classList.contains('compact') !== !sel) { document.body.classList.toggle('compact', !sel); setTimeout(() => map.invalidateSize({ pan: false }), 0); }
  if (!$('#popSolutions').hidden) renderSolutions();
}

const CONTROL_TEXT = {
  'none': 'No signal or signs',
  'priority-stop': 'Signs on the minor streets',
  'priority-yield': 'Signs on the minor streets',
  'allstop': 'STOP on every street',
};
function renderNode() {
  const box = $('#nodeCard'), k = state.prKey, p = state.prParams;
  const sel = state.sel === 'node';
  let html = `<div class="node-head ${sel ? 'sel' : ''}"><span class="node-ico">${icon(state.prControl === 'signal' ? 'i-signal' : state.prControl === 'roundabout' ? 'i-round1' : 'i-stop')}</span>
    <div><b>Intersection</b><span>${state.prControl === 'signal' ? (p.actuated ? 'Signal, actuated' : 'Signal, fixed time') : state.prControl === 'roundabout' ? `Roundabout, ${p.ringLanes > 1 ? '2 lanes' : '1 lane'}` : CONTROL_TEXT[k]}</span></div></div>`;
  if (state.prControl === 'roundabout') {
    const r = p.radius || 16;
    html += `<label>Inscribed diameter: <b id="rVal" class="num">${2 * r} m</b>
      <input type="range" id="pRadius" min="10" max="40" step="1" value="${r}"></label>
      <div class="fields"><label>Circulating lanes <span class="seg" id="pRing"><button type="button" data-v="1" class="${p.ringLanes > 1 ? '' : 'on'}">1</button><button type="button" data-v="2" class="${p.ringLanes > 1 ? 'on' : ''}">2</button></span></label></div>
`;
  } else if (state.prControl === 'signal') {
    html += `<div class="fields">
        <label class="grow">Signal operation <select id="pCtl"><option value="fixed">Fixed time</option><option value="actuated">Actuated (detectors)</option></select></label>
        <label>Cycle, s <input type="number" id="pCycle" min="30" max="180" placeholder="auto" value="${typeof p.cycle === 'number' ? p.cycle : ''}"></label></div>
      <div class="fields"><label class="grow">Phases <select id="pPhasing">
          <option value="two">2 phases, permitted left</option>
          <option value="protLeft">4 phases, protected left</option>
          <option value="split">Each street separately</option></select></label></div>
      <div class="fields"><label class="grow">Pedestrians <select id="pPed">
        <option value="concurrent">With vehicles that don't cross their path</option>
        <option value="exclusive">Exclusive pedestrian phase (all vehicles stop)</option></select></label></div>
      <label class="check"><input type="checkbox" id="pLeftBay" ${p.leftBay ? 'checked' : ''}> Dedicated left-turn lane on every street</label>
      <div class="sub">Green per phase, s</div>
      <div id="phaseTable"></div>
`;
  } else {
    const legs = activeLegs().filter((a) => a.lanesIn > 0);
    const list = legs.filter((a) => state.signs[a.id]).map((a) => `${compass(a.bearing)}: ${state.signs[a.id] === 'stop' ? 'STOP' : 'give way'}`).join(', ');
    html += k === 'none'
      ? ''
      : `<p class="hint">${esc(list)}</p>`;
  }
  html += `<div class="btn-row" style="margin-top:10px">
    ${state.prControl !== 'none' || Object.keys(state.signs).length ? `<button type="button" class="btn ghost" id="btnClearNode">${icon('i-trash')}Remove ${state.prControl === 'signal' ? 'signal' : state.prControl === 'roundabout' ? 'roundabout' : 'signs'}</button>` : ''}
    </div>`;
  box.innerHTML = html;
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  const changed = () => { invalidate(); renderNode(); setView('proposal'); renderAdvice(); };
  on('#pRadius', 'input', (e) => { p.radius = +e.target.value; $('#rVal').textContent = `${2 * p.radius} m`; invalidate(); setView('proposal'); });
  on('#pRadius', 'change', () => renderAdvice());
  $$('#pRing button').forEach((b) => b.addEventListener('click', () => { p.ringLanes = +b.dataset.v; if (p.ringLanes > 1 && p.radius < 22) p.radius = 24; syncKey(); changed(); }));
  if ($('#pCtl')) $('#pCtl').value = p.actuated ? 'actuated' : 'fixed';
  if ($('#pPhasing')) $('#pPhasing').value = p.phasing || 'two';
  if ($('#pPed')) $('#pPed').value = p.pedPhase || 'concurrent';
  on('#pCtl', 'change', (e) => { p.actuated = e.target.value === 'actuated'; syncKey(); changed(); });
  on('#pPhasing', 'change', (e) => { p.phasing = e.target.value; if (p.phasing === 'protLeft') p.leftBay = true; delete p.greens; changed(); });
  on('#pPed', 'change', (e) => { p.pedPhase = e.target.value; delete p.greens; changed(); });
  on('#pCycle', 'change', (e) => { const v = +e.target.value; p.cycle = v >= 30 ? v : 'auto'; delete p.greens; changed(); });
  on('#pLeftBay', 'change', (e) => { p.leftBay = e.target.checked; changed(); });
  on('#btnClearNode', 'click', eraseNode);
  if (state.prControl === 'signal') renderPhaseTable();
}

function renderPhaseTable() {
  const p = state.prParams;
  const box = $('#phaseTable'); if (!box) return;
  let ctrl;
  try { ctrl = new Simulation(curScene(), prDesign(), {}).controller; } catch { box.innerHTML = ''; return; }
  box.innerHTML = `<table class="tbl phase-table"><tbody>${ctrl.phases.map((ph, i) => `<tr><td>${i + 1}. ${esc(ph.name)}${ph.pedMin ? `<small>pedestrians: at least ${ph.pedMin} s</small>` : ''}</td><td><input type="number" min="5" max="120" data-i="${i}" value="${p.greens ? ph.green : ''}" placeholder="${ph.green}"></td></tr>`).join('')}
    <tr><td>Cycle (incl. amber and all-red)</td><td class="num"><b>${ctrl.cycle} s</b></td></tr></tbody></table>
    ${p.greens ? '<button class="btn ghost" id="resetGreens">Back to Webster timings</button>' : ''}`;
  box.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => {
    const g = ctrl.phases.map((ph, i) => (p.greens ? p.greens[i] : ph.green) ?? ph.green);
    const v = +inp.value;
    g[+inp.dataset.i] = v >= 5 ? v : ctrl.phases[+inp.dataset.i].green;
    p.greens = g;
    invalidate(); renderPhaseTable(); setView('proposal'); renderAdvice();
  }));
  const r = $('#resetGreens'); if (r) r.addEventListener('click', () => { delete p.greens; invalidate(); renderPhaseTable(); setView('proposal'); });
}

function drawCircleDone(pts) {
  const xy = pts.map((p) => state.proj.toXY(p.lat, p.lng));
  const c = xy.length >= 6 ? fitCircle(xy) : null;
  const maxIn = Math.max(1, ...activeLegs().map((a) => a.lanesIn || 0));
  const r = c && c.r > 7 ? c.r : maxIn >= 2 ? 24 : 16;
  state.prParams.radius = Math.round(Math.max(10, Math.min(40, r)));
  state.prParams.ringLanes = state.prParams.radius >= 22 && maxIn >= 2 ? 2 : 1;
  setControl('roundabout');
}

// --- streets in the proposal: lanes, arrows, sign, crossing, supplementary arrow
function defaultTurns(n) {
  const t = [];
  for (let k = 0; k < n; k++) {
    if (n === 1) { t.push(['L', 'T', 'R']); continue; }
    const s = [];
    if (k === n - 1) s.push('L');
    if (n === 2 || k < n - 1) s.push('T');
    if (k === 0) s.push('R');
    t.push(s);
  }
  return t;
}
function legView(a) {
  const e = a.isNew ? {} : (state.edits[a.id] || {});
  const lanesIn = e.lanesIn ?? a.lanesIn;
  const turns = e.turns || (lanesIn === a.lanesIn && a.turns) || defaultTurns(lanesIn);
  return {
    lanesIn, lanesOut: e.lanesOut ?? a.lanesOut, speed: e.speed ?? a.speed, removed: !!e.removed,
    turns: turns.map((t) => (Array.isArray(t) ? t : [...t])),
    crosswalk: e.crosswalk ?? a.crosswalk ?? null, rightArrow: e.rightArrow ?? !!a.rightArrow,
    bays: Array.from({ length: lanesIn }, (_, k) => +((e.bays !== undefined ? e.bays : lanesIn === a.lanesIn ? a.bays : null)?.[k] || 0)),
  };
}
function setEdit(a, patch) {
  if (a.isNew) Object.assign(a, patch);
  else {
    const e = { ...(state.edits[a.id] || {}), ...patch };
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    if (Object.keys(e).length) state.edits[a.id] = e; else delete state.edits[a.id];
  }
  changedDesign();
}

function renderLegs() {
  const legs = [...state.scene.approaches.map((src) => ({ ...curScene().approaches.find((x) => x.id === src.id), ...(state.edits[src.id]?.bearing != null ? { bearing: state.edits[src.id].bearing } : {}) })), ...state.newLegs];
  const signal = state.prControl === 'signal', signs = state.prControl === 'none';
  const active = legs.filter((a) => !legView(a).removed), removed = legs.filter((a) => legView(a).removed);
  $('#legEmpty').hidden = active.length > 0;
  const row = (a) => {
    const v = legView(a);
    const changed = !a.isNew && state.edits[a.id] && !v.removed;
    const sign = state.signs[a.id];
    const lanesUI = v.turns.map((t, k) => ({ t, k })).reverse().map(({ t, k }, idx) => `
      <div class="lane"><span class="num">${idx + 1}</span>
        <span class="seg" data-k="${k}">${['L', 'T', 'R'].map((m) => `<button type="button" data-m="${m}" class="${t.includes(m) ? 'on' : ''}" aria-pressed="${t.includes(m)}">${MOVE_NAME[m]}</button>`).join('')}</span>
        ${v.bays[k] ? `<label class="bay"><input type="number" min="15" max="250" step="5" data-bay="${k}" value="${v.bays[k]}"> m</label>` : ''}</div>`).join('');
    const tags = [a.isNew ? 'new' : changed ? 'modified' : 'existing', signs && sign ? (sign === 'stop' ? 'STOP' : 'give way') : '', v.crosswalk?.on ? 'crossing' : '', signal && v.rightArrow ? 'right arrow' : ''].filter(Boolean).join(' · ');
    return `<details class="row ${a.isNew ? 'isnew' : ''} ${state.sel === a.id ? 'sel' : ''}" data-id="${esc(a.id)}" ${state.sel === a.id ? 'open' : ''}>
      <summary><span class="dir">${compass(a.bearing)}</span><span class="nm"><b>${esc(a.name) || 'Unnamed'}</b><span>${tags}</span></span><span class="vol num">${v.lanesIn}<small>lanes in</small></span><svg class="chev"><use href="#i-chevron"/></svg></summary>
      <div class="row-body">
        <div class="fields">
          <label>Lanes in <span class="stepper" data-f="lanesIn"><button type="button" data-d="-1" aria-label="Fewer">${icon('i-minus')}</button><span>${v.lanesIn}</span><button type="button" data-d="1" aria-label="More">${icon('i-plus')}</button></span></label>
          <label>Lanes out <span class="stepper" data-f="lanesOut"><button type="button" data-d="-1" aria-label="Fewer">${icon('i-minus')}</button><span>${v.lanesOut}</span><button type="button" data-d="1" aria-label="More">${icon('i-plus')}</button></span></label>
          <label>Speed, km/h <input type="number" min="10" max="130" data-f="speed" value="${v.speed}"></label>
        </div>
        ${v.lanesIn ? `<div class="sub">Lanes</div><div class="lanes">${lanesUI}</div>` : ''}
        ${a.isNew ? `<div class="fields"><label>Name <input type="text" data-f="name" value="${esc(a.name)}"></label><label>Flow, veh/h <input type="number" min="0" step="10" data-f="volume" value="${Math.round(a.volume * profile()[state.hour] / (profile()[baseHour()] || 1))}"></label>
          <label>Left / through / right, % <span class="split"><input type="number" data-f="sL" value="${a.split.L}"><input type="number" data-f="sT" value="${a.split.T}"><input type="number" data-f="sR" value="${a.split.R}"></span></label></div>` : ''}
        ${(signs && sign) || (state.legSigns[a.id] || []).length ? `<div class="leg-signs">${signs && sign ? `<button type="button" data-rmprio title="${esc(SIGN_BY_KEY[sign].name)}">${signSVG(sign)}<i>×</i></button>` : ''}${(state.legSigns[a.id] || []).map((k) => `<button type="button" data-rmsign="${k}" title="${esc(SIGN_BY_KEY[k]?.name)}">${signSVG(k)}<i>×</i></button>`).join('')}</div>` : ''}
        <label class="check"><input type="checkbox" data-f="cw" ${v.crosswalk?.on ? 'checked' : ''}> Pedestrian crossing</label>
        ${v.crosswalk?.on ? `<div class="fields"><label>Pedestrians per hour <input type="number" min="0" step="10" data-f="peds" value="${v.crosswalk.peds || 0}"></label></div>` : ''}
        ${signal ? `<label class="check"><input type="checkbox" data-f="rightArrow" ${v.rightArrow ? 'checked' : ''}> Green right arrow</label>` : ''}
        <div class="btn-row" style="margin-top:8px">
          <button type="button" class="btn ghost" data-act="erase">${icon('i-trash')}Erase street</button>
          ${changed ? '<button type="button" class="btn ghost" data-act="reset">Undo changes</button>' : ''}
        </div>
      </div></details>`;
  };
  $('#legList').innerHTML = active.filter((a) => a.id === state.sel).map(row).join('');
  $('#removedLegs').hidden = !removed.length;
  $('#removedLegs').innerHTML = removed.length ? `<span class="muted">Erased:</span> ${removed.map((a) => `<button type="button" class="chip" data-restore="${esc(a.id)}">↺ ${compass(a.bearing)}</button>`).join(' ')}` : '';
  $$('#removedLegs [data-restore]').forEach((b) => b.addEventListener('click', () => { const e = { ...state.edits[b.dataset.restore] }; delete e.removed; if (Object.keys(e).length) state.edits[b.dataset.restore] = e; else delete state.edits[b.dataset.restore]; changedDesign(); }));

  $$('#legList details').forEach((d) => {
    const id = d.dataset.id;
    const a = legById(id);
    const v = legView(a);
    d.querySelector('summary').addEventListener('click', (ev) => { ev.preventDefault(); select(null); });
    d.querySelectorAll('.stepper').forEach((s) => s.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const f = s.dataset.f, n = Math.max(0, Math.min(f === 'lanesIn' ? 6 : 5, v[f] + +b.dataset.d)); // same limits as the Lane + tool
      if (f === 'lanesIn' && n === 0 && activeLegs().filter((x) => x.lanesIn > 0).length <= 2) return toast('Not possible');
      if (f === 'lanesOut' && n === 0 && v.lanesIn === 0) return toast('Not possible');
      const patch = { [f]: n };
      if (f === 'lanesIn') patch.turns = undefined;
      if (f === 'lanesIn' && a.isNew) delete a.turns;
      setEdit(a, patch);
    })));
    d.querySelectorAll('.seg[data-k]').forEach((s) => s.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const k = +s.dataset.k, m = b.dataset.m;
      const turns = v.turns.map((t) => t.slice());
      turns[k] = turns[k].includes(m) ? turns[k].filter((x) => x !== m) : [...turns[k], m].sort((x, y) => 'LTR'.indexOf(x) - 'LTR'.indexOf(y));
      if (!turns[k].length) return toast('A lane needs at least one direction');
      setEdit(a, { turns });
    })));
    d.querySelectorAll('[data-rmprio]').forEach((b) => b.addEventListener('click', () => { delete state.signs[id]; changedDesign(); }));
    d.querySelectorAll('[data-rmsign]').forEach((b) => b.addEventListener('click', () => removeLegSign(id, b.dataset.rmsign)));
    d.querySelectorAll('[data-sign] button').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.s) state.signs[id] = b.dataset.s; else delete state.signs[id];
      changedDesign();
    }));
    d.querySelectorAll('input[data-bay]').forEach((inp) => inp.addEventListener('change', () => {
      const b = v.bays.slice(); b[+inp.dataset.bay] = Math.max(15, Math.min(250, +inp.value || 60));
      setEdit(a, { bays: b, turns: v.turns, lanesIn: v.lanesIn });
    }));
    d.querySelectorAll('input[data-f]').forEach((inp) => inp.addEventListener('change', () => {
      const f = inp.dataset.f, val = +inp.value;
      if (f === 'speed') setEdit(a, { speed: Math.max(10, Math.min(130, val || 50)) });
      else if (f === 'cw') setEdit(a, { crosswalk: inp.checked ? { on: true, peds: v.crosswalk?.peds || 100 } : { on: false, peds: v.crosswalk?.peds || 0 } });
      else if (f === 'peds') setEdit(a, { crosswalk: { on: true, peds: Math.max(0, val) } });
      else if (f === 'rightArrow') setEdit(a, { rightArrow: inp.checked });
      else if (f === 'name') setEdit(a, { name: inp.value });
      else if (f === 'volume') setEdit(a, { volume: Math.round(Math.max(0, val) * (profile()[baseHour()] / (profile()[state.hour] || 1))) });
      else if (f[0] === 's') setEdit(a, { split: { ...a.split, [f[1]]: Math.max(0, val) } });
    }));
    d.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.act === 'erase') eraseLeg(id);
      else if (b.dataset.act === 'reset') { const keepPath = state.edits[id]?.path ? { path: state.edits[id].path, bearing: state.edits[id].bearing } : null; if (keepPath) state.edits[id] = keepPath; else delete state.edits[id]; changedDesign(); }
    }));
  });
}
const activeLegs = () => [...state.scene.approaches.filter((a) => !state.edits[a.id]?.removed).map((a) => ({ ...a, ...(state.edits[a.id] || {}) })), ...state.newLegs];

$('#btnResetDesign').addEventListener('click', () => { initProposalFromExisting(); changedDesign(); });
$('#btnEraseAll2').addEventListener('click', eraseAll);

// new street: always connects to the centre of the intersection. If drawn over an erased existing street,
// it takes over that street's traffic (counts), so the comparison stays on the same data.
function newLegDone(pts) {
  let xy = pts.map((p) => state.proj.toXY(p.lat, p.lng));
  if (Math.hypot(...xy[0]) > Math.hypot(...xy[xy.length - 1])) xy.reverse();
  if (Math.hypot(...xy[0]) > 60) return toast('Start at the intersection');
  xy = xy.filter((p) => Math.hypot(p[0], p[1]) > 10);
  if (xy.length < 2 || polylineLength(xy) < 15) return toast('Too short');
  const path = [[0, 0], ...xy];
  const L0 = polylineLength(path);
  if (L0 < 320) { const e = pointAt(path, L0); path.push([e[0] + Math.cos(e[2]) * (320 - L0), e[1] + Math.sin(e[2]) * (320 - L0)]); }
  const p40 = pointAt(path, 40);
  const bearing = Math.round((bearingOfXY(p40[0], p40[1]) + 360) % 360);
  const near = activeLegs().find((a) => Math.abs(norm180(a.bearing - bearing)) < 25);
  if (near) return toast('A street already exists there');
  const old = state.scene.approaches.filter((a) => state.edits[a.id]?.removed && Math.abs(norm180(a.bearing - bearing)) < 30)
    .sort((x, y) => Math.abs(norm180(x.bearing - bearing)) - Math.abs(norm180(y.bearing - bearing)))[0];
  if (old) {
    const e = { ...state.edits[old.id], path, bearing }; delete e.removed;
    state.edits[old.id] = e; state.sel = old.id;
    changedDesign();
    return;
  }
  const n = state.newLegs.length + 1;
  const leg = { id: `n${Date.now().toString(36)}${n}`, name: `New street ${n}`, bearing, path, lanesIn: 1, lanesOut: 1, speed: 40, volume: 150, split: { L: 30, T: 40, R: 30 }, heavy: 0.03, highway: 'residential', isNew: true, source: 'new street' };
  state.newLegs.push(leg); state.sel = leg.id;
  changedDesign();
}

function renderAdvice() {
  if (!state.scene) return;
  let list = [];
  try {
    if (designIds().length >= 2) {
      const sc = curScene();
      const sim = new Simulation(sc, prDesign(), {});
      list = adviseDesign(sim, sim.controller.analytic(), sc);
    }
  } catch (e) { console.error(e); }
  const ico = { warn: 'i-warn', tip: 'i-info', info: 'i-info', ok: 'i-check' };
  const nWarn = list.filter((x) => x.lvl === 'warn').length;
  $('#adviceCount').textContent = nWarn ? `${nWarn} warning${nWarn === 1 ? '' : 's'}` : '';
  if (!list.some((x) => x.lvl === 'warn' || x.lvl === 'tip')) list.push({ lvl: 'ok', t: 'No obvious problems', d: 'Check the design with a simulation.' });
  $('#adviceList').innerHTML = list.map((x) => `<li class="${x.lvl}">${icon(ico[x.lvl])}<div><b>${esc(x.t)}</b><p>${esc(x.d)}</p></div></li>`).join('');
}

// --- simulation period
(() => {
  const opts = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('');
  $('#rangeFrom').innerHTML = opts; $('#rangeTo').innerHTML = opts;
  $('#rangeFrom').value = '6'; $('#rangeTo').value = '20';
  $('#simPeriod').addEventListener('change', (e) => {
    const r = e.target.value === 'range';
    $('#rangeFromWrap').hidden = !r; $('#rangeToWrap').hidden = !r;
    if (r) $('#simReps').value = '1';
  });
})();

// ------------------------------------------------------------------ simulation (Web Worker)
let worker = null, jobId = 0;
function simulate(scene, design, opts, reps, onProgress) {
  return new Promise((resolve, reject) => {
    try { if (!worker) worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch { worker = null; }
    if (!worker) { setTimeout(() => { try { resolve(runReplications(scene, design, opts, reps, onProgress)); } catch (e) { reject(e); } }, 30); return; }
    const id = ++jobId;
    const h = (e) => {
      if (e.data.id !== id) return;
      if (e.data.progress != null) onProgress(e.data.progress);
      else { worker.removeEventListener('message', h); e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.result); }
    };
    worker.addEventListener('message', h);
    worker.onerror = (err) => { worker = null; reject(new Error('Background simulation error: ' + (err.message || ''))); };
    worker.postMessage({ id, scene, design, opts, reps });
  });
}

$('#btnSimulate').addEventListener('click', async () => {
  stopAnim();
  if (designIds().length < 3) return toast('At least 3 streets are needed');
  if (activeLegs().filter((a) => a.lanesIn > 0).length < 2) return toast('At least 2 streets need inbound lanes');
  setTool('select');
  const btn = $('#btnSimulate'), pg = $('#simProgress');
  btn.disabled = true; pg.hidden = false;
  const bar = pg.querySelector('div'), lbl = pg.querySelector('span');
  const dur = +$('#simDur').value, reps = +$('#simReps').value;
  const opts = { duration: dur, warmup: 600, dt: 0.5, seed: 11 };
  let hours = [state.hour];
  if ($('#simPeriod').value === 'range') {
    const a = +$('#rangeFrom').value, b = +$('#rangeTo').value;
    hours = []; for (let h = a; ; h = (h + 1) % 24) { hours.push(h); if (h === b || hours.length >= 24) break; }
  }
  const jobs = hours.length * 2;
  let done = 0;
  const prog = (label) => (p) => { const v = (done + p) / jobs * 100; bar.style.width = v + '%'; lbl.textContent = `${label} ${Math.round(v)}%`; };
  try {
    const hourly = [];
    for (const h of hours) {
      const sc = curScene(h);
      const tag = hours.length > 1 ? `${hourLabel(h)}:` : '';
      const ex = await simulate(sc, exDesign(), opts, reps, prog(`${tag} existing`)); done++;
      const pr = await simulate(sc, prDesign(h), opts, reps, prog(`${tag} proposal`)); done++;
      hourly.push({ h, ex, pr });
    }
    // show the hour with the highest demand (the design hour)
    const main = hourly.reduce((m, x) => (x.ex.total.demand > m.ex.total.demand ? x : m), hourly[0]);
    const sc = curScene(main.h);
    state.results = {
      ex: main.ex, pr: main.pr, hour: main.h, hourly: hourly.length > 1 ? hourly : null,
      analytic: { ex: analyticVC(sc, exDesign()), pr: analyticVC(sc, prDesign(main.h)) },
      exType: exDesign().type, prType: prDesign().type, exLabel: DESIGN_LABEL[state.exKey], prLabel: state.prControl === 'none' && state.prKey.startsWith('priority') ? 'Signs on the minor streets' : DESIGN_LABEL[state.prKey],
      reliability: reliability(sc), at: new Date().toISOString(),
      bearings: Object.fromEntries([...curScene().approaches.map((x) => [x.id, state.edits[x.id]?.bearing ?? x.bearing]), ...state.newLegs.map((x) => [x.id, x.bearing])]),
    };
    renderReport($('#report'), state.results);
    enableSteps(4); goStep(4);
  } catch (e) {
    console.error(e); toast('Simulation error: ' + e.message, 6000);
  } finally { btn.disabled = false; pg.hidden = true; bar.style.width = '0'; }
});

function analyticVC(scene, design) {
  const sim = new Simulation(scene, design, {});
  const caps = sim.controller.analytic();
  const out = {};
  sim.aps.forEach((a, i) => { if (caps[i]) out[a.id] = a.volEff / caps[i]; });
  return out;
}

// ------------------------------------------------------------------ animation
let anim = null;
function startAnim(which) {
  stopAnim();
  const h = state.results?.hour ?? state.hour;
  const design = which === 'existing' ? exDesign() : prDesign(h);
  const sim = new Simulation(curScene(h), design, { duration: 3600 * 4, warmup: 0, seed: 5 });
  for (let i = 0; i < 240; i++) sim.step();
  anim = { sim, last: performance.now(), playing: true, which };
  state.view = which;
  $$('#viewToggle button').forEach((b) => b.classList.toggle('active', b.dataset.view === which));
  canvas.set(sim, state.proj);
  $('#animBar').hidden = false; $('#speedLegend').hidden = false;
  $('#animPlay').innerHTML = icon('i-pause');
  if (window.innerWidth < 820) $('#panel').classList.add('collapsed');
  focusScene(Math.max(map.getZoom(), 17));
  requestAnimationFrame(tick);
}
function tick(now) {
  if (!anim) return;
  const dtReal = Math.min(0.1, (now - anim.last) / 1000); anim.last = now;
  if (anim.playing) {
    anim.acc = (anim.acc || 0) + dtReal * +$('#animSpeed').value;
    let n = 0;
    while (anim.acc >= anim.sim.opts.dt && n < 400) { anim.sim.step(); anim.acc -= anim.sim.opts.dt; n++; }
    canvas.draw();
    const s = anim.sim, t = Math.floor(s.t);
    $('#animClock').textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    const q = s.aps.reduce((x, a) => x + (a.queueV || 0), 0);
    $('#animStats').textContent = `${anim.which === 'existing' ? 'Existing' : 'Proposal'} · on network ${s.vehicles.length} · queued ${q}`;
  }
  requestAnimationFrame(tick);
}
function stopAnim() {
  if (!anim) return;
  anim = null;
  $('#animBar').hidden = true; $('#speedLegend').hidden = true;
  $('#panel').classList.remove('collapsed');
  setView(state.view);
}
$$('[data-anim]').forEach((b) => b.addEventListener('click', () => startAnim(b.dataset.anim)));
$('#animPlay').addEventListener('click', () => { if (!anim) return; anim.playing = !anim.playing; $('#animPlay').innerHTML = icon(anim.playing ? 'i-pause' : 'i-play'); });
$('#animClose').addEventListener('click', stopAnim);

// ------------------------------------------------------------------ export and project
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('#btnCSV').addEventListener('click', () => state.results && download('intersection-comparison.csv', '﻿' + toCSV(state.results), 'text/csv'));
$('#btnJSON').addEventListener('click', () => download('intersection-project.json', JSON.stringify({
  version: 3, scene: state.scene, hour: state.hour, exKey: state.exKey, exParams: state.exParams, prKey: state.prKey, prParams: state.prParams, prControl: state.prControl, signs: state.signs, legSigns: state.legSigns,
  edits: state.edits, newLegs: state.newLegs, results: state.results,
}, null, 1), 'application/json'));
$('#btnPrint').addEventListener('click', () => window.print());
$('#btnBack3').addEventListener('click', () => goStep(3));
$('#loadProject').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; // reset so the same file can be opened again
  try {
    const j = JSON.parse(await f.text());
    const edits = { ...(j.edits || {}) };
    for (const [id, n] of Object.entries(j.lanes || {})) edits[id] = { lanesIn: n, ...(edits[id] || {}) }; // projects from version 1
    Object.assign(state, { exKey: j.exKey, exParams: j.exParams || {}, prKey: j.prKey, prParams: j.prParams || {}, prControl: j.prControl || 'none', signs: j.signs || {}, legSigns: j.legSigns || {}, edits, newLegs: j.newLegs || [], results: j.results || null, hour: j.hour ?? j.scene.baseHour ?? 8, sel: null });
    migrateLegacy(j.scene, j.newLegs);
    state.scene = j.scene;
    if (!j.prControl) applyTemplate(j.prKey || 'roundabout-1'); // projects from earlier versions
    setScene(j.scene, true);
    if (state.results) { renderReport($('#report'), state.results); enableSteps(4); }
    $('#settings').close(); toast('Project opened');
  } catch (err) { toast('Invalid project file: ' + err.message); }
});

// projects saved by the earlier Serbian-language version use Serbian source tags and compass letters
function migrateLegacy(scene, newLegs = []) {
  const src = (x = '') => x.replace(/^TomTom procena/, 'TomTom estimate').replace(/^brojanje/, 'count').replace(/^ručni unos/, 'manual entry')
    .replace(/^procena \(klasa puta\)/, 'estimate (road class)').replace(/^procena/, 'estimate').replace(/^nova ulica$/, 'new street').replace(/ × profil$/, ' × profile');
  for (const a of [...(scene?.approaches || []), ...newLegs]) {
    a.source = src(a.source);
    if (a.bearing != null) a.dirName = compass(a.bearing);
  }
}

// ------------------------------------------------------------------ search, location, settings, glossary
$('#searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#searchInput').value.trim(); if (!q) return;
  const ul = $('#searchResults');
  try {
    const res = await fetch(`${CONFIG.geocodeUrl}?format=json&limit=6&accept-language=en&q=${encodeURIComponent(q)}`);
    const list = await res.json();
    ul.innerHTML = list.length ? list.map((r, i) => `<li data-i="${i}">${esc(r.display_name)}</li>`).join('') : '<li>No results</li>';
    ul.hidden = false;
    ul.querySelectorAll('li[data-i]').forEach((li) => li.addEventListener('click', () => {
      const r = list[+li.dataset.i]; map.setView([+r.lat, +r.lon], 18); ul.hidden = true;
    }));
  } catch { toast('No connection'); }
});
document.addEventListener('click', (e) => { if (!e.target.closest('#searchForm')) $('#searchResults').hidden = true; });
$('#btnLocate').addEventListener('click', () => map.locate({ setView: true, maxZoom: 18 }));
map.on('locationerror', () => toast('Location is not available.'));
function openSettings() { $('#tomtomKey').value = getTomTomKey(); $('#valueOfTime').value = CONFIG.valueOfTime; $('#settings').showModal(); }
$('#btnSettings').addEventListener('click', openSettings);
$('#saveSettings').addEventListener('click', () => {
  try {
    localStorage.setItem('tomtomKey', $('#tomtomKey').value.trim());
    const v = parseFloat($('#valueOfTime').value);
    if (v > 0) { CONFIG.valueOfTime = v; localStorage.setItem('valueOfTime', String(v)); }
  } catch {}
  if (state.results) renderReport($('#report'), state.results);
  toast('Saved');
});
$('#glossary').innerHTML = GLOSSARY.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('');
$('#btnHelp').addEventListener('click', () => $('#help').showModal());
// video tutorial: only on first open, later from the button
function openTutorial() {
  const d = $('#tutorial'), v = $('#tutorialVideo');
  d.showModal(); v.currentTime = 0; v.play().catch(() => {});
}
$('#tutorial').addEventListener('close', () => { $('#tutorialVideo').pause(); try { localStorage.setItem('tutorialSeen', '1'); } catch {} });
$('#btnTutorial').addEventListener('click', openTutorial);
(() => { let seen = false; try { seen = localStorage.getItem('tutorialSeen') === '1'; } catch {} if (!seen && !navigator.webdriver) setTimeout(openTutorial, 400); })();

// phone: bottom sheet
new MutationObserver(() => {
  const p = $('#panel');
  document.body.dataset.sheet = p.classList.contains('collapsed') ? 'collapsed' : p.classList.contains('expanded') ? 'expanded' : 'normal';
}).observe($('#panel'), { attributes: true, attributeFilter: ['class'] });
document.body.dataset.sheet = 'normal';
$('#panelHandle').addEventListener('click', () => {
  const p = $('#panel');
  if (p.classList.contains('collapsed')) p.classList.remove('collapsed');
  else if (p.classList.contains('expanded')) { p.classList.remove('expanded'); p.classList.add('collapsed'); }
  else p.classList.add('expanded');
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

window.__app = { state, pickSign, placeSign, openPop, closePops, map, startAnim, stopAnim, setScene, goStep, renderDesign, newLegDone, drawCircleDone, setTool, eraseAll, eraseLeg, select, toggleSign, setControl, applyTemplate, hitTest };
