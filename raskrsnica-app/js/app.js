// Glavna logika interfejsa: mapa, zaokruživanje, podaci, rešenje, simulacija i rezultati.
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

// ------------------------------------------------------------------ tipovi rešenja
const TYPES = [
  { key: 'roundabout-1', ico: 'i-round1', name: 'Kružni tok, 1 traka', desc: 'Smiruje brzine, malo teških sudara. Radi dobro do oko 2.000 voz/h ukupno.' },
  { key: 'roundabout-2', ico: 'i-round2', name: 'Kružni tok, 2 trake', desc: 'Za jače tokove. Traži prečnik 46–67 m.' },
  { key: 'signal-fixed', ico: 'i-signal', name: 'Semafor, fiksni plan', desc: 'Isti ciklus stalno. Vremena po Websteru ili ručno.' },
  { key: 'signal-actuated', ico: 'i-signal-a', name: 'Semafor, adaptivni', desc: 'Detektori produžavaju zeleno i preskaču prazne faze.' },
  { key: 'priority-stop', ico: 'i-stop', name: 'STOP na sporednom putu', desc: 'Najjeftinije rešenje kada je sporedni put slab.' },
  { key: 'priority-yield', ico: 'i-yield', name: 'Ustupi prvenstvo', desc: 'Kao STOP, ali vozač ne mora da stane ako je slobodno.' },
  { key: 'allstop', ico: 'i-allstop', name: 'STOP na svim prilazima', desc: 'Za slabe i ujednačene tokove.' },
];
const DESIGN_LABEL = { ...Object.fromEntries(TYPES.map((t) => [t.key, t.name])), none: 'Bez semafora i znakova' };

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
// predlog za sat h: nove ulice su zapisane za osnovni sat i skaliraju se dnevnim profilom
function prDesign(h = state.hour) {
  syncKey();
  const d = designFromKey(state.prKey, state.prParams);
  // znakovi koje je projektant postavio: krakovi bez znaka čine glavni put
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
// znakovi koji menjaju saobraćaj: zabrane i obavezni smerovi menjaju dozvoljene pokrete po traci,
// zabrana ulaska zatvara izlaz u tu ulicu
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

// ------------------------------------------------------------------ mapa
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([CONFIG.startView.lat, CONFIG.startView.lng], CONFIG.startView.zoom);
const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap saradnici', className: 'osm-tiles' }).addTo(map);
const satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Snimak © Esri, Maxar, Earthstar' });
L.control.layers({ 'Mapa': osmLayer, 'Satelit': satLayer }, {}, { position: 'bottomleft' }).addTo(map);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
const canvas = new MapCanvas(map);
let polyLayer = null;
const labelLayer = L.layerGroup().addTo(map);

// ------------------------------------------------------------------ pomoćno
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
  if (src.startsWith('brojanje')) return `<span class="q hi" title="${esc(src)}">brojanje</span>`;
  if (src.startsWith('ruč')) return `<span class="q hi" title="${esc(src)}">ručni unos</span>`;
  if (/TomTom/.test(src)) return `<span class="q mid" title="${esc(src)}">TomTom procena</span>`;
  if (src === 'nova ulica') return '<span class="q">nova ulica</span>';
  return `<span class="q lo" title="${esc(src)}">procena</span>`;
}
const MOVE_NAME = { L: 'levo', T: 'pravo', R: 'desno' };

// ------------------------------------------------------------------ crtanje prstom (zaokruživanje, krug, nova ulica)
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
    else if (!cancel) toast('Prekratko');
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
  lasso(analyzeArea, 'Zaokružite');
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

// ------------------------------------------------------------------ scena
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
  $('#sceneTitle').textContent = scene.title || 'Postojeće stanje';
  const n = scene.approaches.length;
  $('#sceneMeta').textContent = `${n} ${n === 3 ? 'kraka' : n < 5 ? 'kraka' : 'krakova'} · geometrija: ${scene.source === 'demo' ? 'primer' : 'OpenStreetMap'}`;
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
// telefon: raskrsnica ide u sredinu vidljivog dela mape (između palete i donjeg panela)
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
}

// znakovi postavljeni na ulice predloga: crtaju se pored desne ivice kolovoza, ispred raskrsnice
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
    L.marker(ll, { interactive: false, icon: L.divIcon({ className: 'ap-label', html: `<span>${compass(a.bearing)} · ${Math.round(a.volume)} voz/h</span>`, iconSize: null }) }).addTo(labelLayer);
  }
}
