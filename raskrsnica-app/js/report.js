// Uporedni izveštaj: nivo usluge (LOS), pokazatelji, pešaci, više sati, grafikoni i izvoz.
import { CONFIG } from './config.js';
import { hourLabel } from './scene.js';

// HCM 7: granice kontrolnog kašnjenja vozila [s/voz]
const LOS_SIGNAL = [10, 20, 35, 55, 80];
const LOS_UNSIG = [10, 15, 25, 35, 50];
// HCM 7: kašnjenje pešaka [s/peš] – semafor (pogl. 19) i prelaz bez semafora (pogl. 20)
const PED_SIGNAL = [10, 20, 30, 40, 60];
const PED_UNSIG = [5, 10, 20, 30, 45];

export function los(delay, type, vc = 0) {
  if (vc > 1) return 'F';
  const t = type === 'signal' ? LOS_SIGNAL : LOS_UNSIG;
  const i = t.findIndex((x) => delay <= x);
  return 'ABCDEF'[i === -1 ? 5 : i];
}
export function pedLos(delay, type) {
  const t = type === 'signal' ? PED_SIGNAL : PED_UNSIG;
  const i = t.findIndex((x) => delay <= x);
  return 'ABCDEF'[i === -1 ? 5 : i];
}
export const LOS_TEXT = {
  A: 'slobodan tok, skoro bez čekanja', B: 'stabilan tok, malo čekanja', C: 'stabilan tok, primetno čekanje',
  D: 'blizu nestabilnog toka', E: 'na granici kapaciteta', F: 'zagušenje, kapacitet prekoračen',
};
export const LOS_COLOR = { A: '#2b7a46', B: '#5b8a2e', C: '#a07a10', D: '#c0601a', E: '#b3261e', F: '#6e1a14' };

const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : x.toLocaleString('sr-RS', { maximumFractionDigits: d, minimumFractionDigits: d }));
const losTag = (l, cls = '') => `<span class="los ${cls}" style="background:${LOS_COLOR[l]}" title="${LOS_TEXT[l]}">${l}</span>`;

export const KPIS = [
  { key: 'delay', label: 'Prosečno kašnjenje', unit: 's/voz', d: 1, better: 'low', help: 'Koliko vozilo izgubi zbog raskrsnice u odnosu na vožnju bez nje. Glavni kriterijum za nivo usluge (HCM).' },
  { key: 'tt', label: 'Vreme prolaska', unit: 's', d: 1, better: 'low', help: 'Od ≈260 m pre do ≈160 m posle raskrsnice.' },
  { key: 'throughput', label: 'Propušteno vozila', unit: 'voz/h', d: 0, better: 'high', help: 'Ako je manje od zahteva, raskrsnica nema dovoljan kapacitet.' },
  { key: 'queue95', label: 'Najduži red (95%)', unit: 'm', d: 0, better: 'low', help: 'Dužina reda koja nije premašena 95% vremena, na najopterećenijem prilazu.' },
  { key: 'stops', label: 'Zaustavljanja', unit: 'po vozilu', d: 2, better: 'low', help: 'Prosečan broj potpunih zaustavljanja.' },
  { key: 'unfinished', label: 'Vozila koja čekaju na kraju', unit: 'voz', d: 0, better: 'low', help: 'Pokazatelj prezasićenja.' },
  { key: 'co2PerHour', label: 'Emisija CO₂', unit: 'kg/h', d: 0, better: 'low', help: 'Model potrošnje zavisan od brzine i ubrzanja.' },
  { key: 'fuelPerHour', label: 'Potrošnja goriva', unit: 'L/h', d: 0, better: 'low', help: 'Sva vozila u posmatranom području.' },
];

export function pct(a, b) { return a ? (b - a) / a * 100 : null; }

// godišnja ušteda: iz simuliranih sati (ako ih ima više), inače iz broja vršnih sati dnevno
export function savings(data) {
  const vot = CONFIG.valueOfTime;
  if (data.hourly?.length > 1) {
    const dayVehH = data.hourly.reduce((s, h) => s + (h.ex.total.delay - h.pr.total.delay) * h.pr.total.demand / 3600, 0);
    return { vehH: dayVehH * CONFIG.daysPerYear, eur: dayVehH * CONFIG.daysPerYear * vot, basis: `${data.hourly.length} simuliranih sati × ${CONFIG.daysPerYear} radnih dana × ${fmt(vot, 1)} €/h` };
  }
  const { ex, pr } = data;
  const vehH = (ex.total.delay - pr.total.delay) * pr.total.demand / 3600 * CONFIG.peakHoursPerDay * CONFIG.daysPerYear;
  return { vehH, eur: vehH * vot, basis: `${CONFIG.peakHoursPerDay} vršna sata × ${CONFIG.daysPerYear} radnih dana × ${fmt(vot, 1)} €/h` };
}

export function verdict(data) {
  const { ex, pr, exType, prType } = data;
  const dEx = ex.total.delay, dPr = pr.total.delay;
  const lEx = los(dEx, exType), lPr = los(dPr, prType);
  const p = pct(dEx, dPr);
  let cls, title;
  if (p != null && p < -10) { cls = 'good'; title = `Predlog smanjuje kašnjenje za ${fmt(-p)}%`; }
  else if (p != null && p > 10) { cls = 'bad'; title = `Predlog povećava kašnjenje za ${fmt(p)}%`; }
  else { cls = 'neutral'; title = 'Predlog radi približno kao postojeće stanje'; }
  const lines = [];
  lines.push(`Prosečno vozilo sada čeka ${fmt(dEx, 0)} s, a sa predlogom ${fmt(dPr, 0)} s. Nivo usluge prelazi iz ${lEx} (${LOS_TEXT[lEx]}) u ${lPr} (${LOS_TEXT[lPr]}).`);
  if (pr.total.throughput < pr.total.demand * 0.95) lines.push(`Predlog ne propušta ceo saobraćaj: ${fmt(pr.total.throughput)} od ${fmt(pr.total.demand)} voz/h.`);
  const s = savings(data);
  if (s.vehH > 0) lines.push(`Godišnje se uštedi oko ${fmt(s.vehH)} vozilo-sati, što je približno ${fmt(s.eur)} € (${s.basis}).`);
  else if (s.vehH < 0) lines.push(`Godišnji gubitak vremena oko ${fmt(-s.vehH)} vozilo-sati (${s.basis}).`);
  return { cls, title, lines, lEx, lPr };
}

// pouzdanost rezultata zavisi pre svega od izvora protoka
export function reliability(scene) {
  const aps = scene.approaches.filter((a) => a.lanesIn > 0);
  const counted = aps.filter((a) => a.source.startsWith('brojanje') || a.source.startsWith('ruč')).length;
  const tt = aps.filter((a) => /TomTom/.test(a.source)).length;
  if (counted === aps.length) return { lvl: 'hi', label: 'visoka', text: 'Svi protoci su iz brojanja ili ručnog unosa.' };
  if (counted + tt === aps.length) return { lvl: 'mid', label: 'srednja', text: `Protok za ${tt} od ${aps.length} krakova je procenjen iz TomTom brzina, ne iz broja vozila.` };
  return { lvl: 'lo', label: 'orijentaciona', text: `Protok za ${aps.length - counted - tt} od ${aps.length} krakova je procenjen iz klase puta. Uvezite brojanje za projekat.` };
}

// ------------------------------------------------------------------ vizuelni izveštaj
const DIR_BEARING = { S: 0, SI: 45, I: 90, JI: 135, J: 180, JZ: 225, Z: 270, SZ: 315 };
const METRICS = [
  { key: 'delay', label: 'Kašnjenje', unit: 's/voz', d: 0 },
  { key: 'queue95', label: 'Red 95%', unit: 'm', d: 0 },
  { key: 'stopsPerVeh', label: 'Zaustavljanja', unit: 'po voz.', d: 2 },
  { key: 'tt', label: 'Vreme prolaska', unit: 's', d: 0 },
];
const TILE_KPIS = ['delay', 'throughput', 'queue95', 'stops', 'tt', 'co2PerHour', 'fuelPerHour', 'unfinished'];
const ui = { metric: 'delay', side: 'pr', hl: null };

// LOS skala A–F sa oznakama za postojeće i predlog
function losScale(dEx, dPr, type) {
  const t = type === 'signal' ? LOS_SIGNAL : LOS_UNSIG;
  const max = t[4] * 1.6;
  const x = (d) => Math.min(100, (d / max) * 100);
  const segs = ['A', 'B', 'C', 'D', 'E', 'F'].map((l, i) => {
    const a = i ? t[i - 1] : 0, b = i < 5 ? t[i] : max;
    return `<div style="left:${x(a)}%;width:${x(b) - x(a)}%;background:${LOS_COLOR[l]}"><span>${l}</span></div>`;
  }).join('');
  return `<div class="los-scale">${segs}<i class="mk ex" style="left:${x(dEx)}%"></i><i class="mk pr" style="left:${x(dPr)}%"></i></div>`;
}

export function renderReport(el, data) {
  const { ex, pr, exType, prType, exLabel, prLabel, analytic } = data;
  const v = verdict(data);
  const rel = data.reliability;
  const p = pct(ex.total.delay, pr.total.delay);
  const sv = savings(data);
  const big = (val, cls) => `<b class="${cls}">${val}</b>`;
  const tile = (key) => {
    const k = KPIS.find((x) => x.key === key);
    const a = ex.total[k.key], b = pr.total[k.key];
    const q = pct(a, b);
    const cls = q == null || Math.abs(q) < 3 ? 'same' : (k.better === 'low') === (q < 0) ? 'better' : 'worse';
    const m = Math.max(a || 0, b || 0, 1e-9);
    return `<button type="button" class="kpi" data-kpi="${k.key}" title="${k.help}">
      <span class="k-l">${k.label}</span>
      <span class="k-ch ${cls}">${q == null || !isFinite(q) ? '–' : (q > 0 ? '+' : '−') + fmt(Math.abs(q)) + '%'}</span>
      <span class="bars"><i class="ex" style="width:${(a || 0) / m * 100}%"></i><em>${fmt(a, k.d)}</em></span>
      <span class="bars"><i class="pr" style="width:${(b || 0) / m * 100}%"></i><em>${fmt(b, k.d)}</em></span>
      <span class="k-u">${k.unit}</span></button>`;
  };
  const banned = (pr.banned || []).filter((b) => b.volume > 0);
  const hasPeds = (ex.peds || []).length || (pr.peds || []).length;

  el.innerHTML = `
    <div class="hero ${v.cls}">
      <div class="hero-los">
        <div class="lc">${losTag(v.lEx, 'xl')}<span>${fmt(ex.total.delay)} s</span><small>Postojeće</small></div>
        <svg class="hero-arrow" viewBox="0 0 40 20"><path d="M2 10h32M26 3l8 7-8 7"/></svg>
        <div class="lc">${losTag(v.lPr, 'xl')}<span>${fmt(pr.total.delay)} s</span><small>Predlog</small></div>
      </div>
      <div class="hero-pct ${v.cls}">${p == null ? '–' : (p > 0 ? '+' : '−') + fmt(Math.abs(p)) + '%'}<small>kašnjenje</small></div>
      ${losScale(ex.total.delay, pr.total.delay, prType)}
      <div class="hero-meta"><span class="dot ex"></span>${esc(exLabel)} <span class="dot pr"></span>${esc(prLabel)}</div>
    </div>
    <div class="tiles2">
      <div class="big-tile ${sv.eur >= 0 ? 'good' : 'bad'}" title="${sv.basis}"><small>€ / godina</small>${big(fmt(Math.abs(sv.eur)), '')}<small>${fmt(Math.abs(sv.vehH))} voz·h ${sv.eur >= 0 ? 'ušteda' : 'gubitak'}</small></div>
      <div class="big-tile" title="Odnos propuštenih vozila i zahteva"><small>Propušteno</small>${big(fmt(pr.total.throughput / Math.max(1, pr.total.demand) * 100) + '%', pr.total.throughput >= pr.total.demand * 0.95 ? 'good' : 'bad')}<small>${fmt(pr.total.throughput)} / ${fmt(pr.total.demand)} voz/h</small></div>
    </div>
    <div class="kpis">${TILE_KPIS.map(tile).join('')}</div>

    <div class="group viz">
      <div class="viz-head"><div class="chips" id="metricChips">${METRICS.map((m) => `<button type="button" data-m="${m.key}" class="${ui.metric === m.key ? 'on' : ''}">${m.label}</button>`).join('')}</div></div>
      <div class="radial-wrap">
        <svg id="radial" viewBox="-132 -132 264 264" role="img" aria-label="Ulice"></svg>
        <div class="seg small" id="radialSide"><button type="button" data-s="ex" class="${ui.side === 'ex' ? 'on' : ''}">Postojeće</button><button type="button" data-s="pr" class="${ui.side === 'pr' ? 'on' : ''}">Predlog</button></div>
        <div class="radial-tip" id="radialTip"></div>
      </div>
      <div class="chart"><canvas id="chDelay"></canvas></div>
    </div>
    <div class="group"><h3>Red tokom simulacije</h3><div class="chart"><canvas id="chQueue"></canvas></div></div>
    <div class="group"><h3>Kašnjenje po smeru</h3><div class="chart sm"><canvas id="chMove"></canvas></div></div>
    ${data.hourly?.length > 1 ? '<div class="group"><h3>Tokom dana</h3><div class="chart"><canvas id="chHours"></canvas></div></div>' : ''}
    ${hasPeds ? '<div class="group"><h3>Pešaci</h3><div class="chart sm"><canvas id="chPeds"></canvas></div></div>' : ''}
    ${banned.length ? `<div class="group"><h3>Zabranjeni pokreti</h3><div class="ban-chips">${banned.map((b) => `<span class="chip">${b.dir} ${b.move === 'L' ? '↰' : b.move === 'R' ? '↱' : '↑'} ${fmt(b.volume)} voz/h</span>`).join('')}</div></div>` : ''}
    <details class="group plan"><summary>Tabela i plan upravljanja</summary>${detailTable(data)}
      <p><b>${ex.controller.label}</b></p>${ex.controller.lines.map((l) => `<p class="hint">${l}</p>`).join('')}
      <p><b>${pr.controller.label}</b></p>${pr.controller.lines.map((l) => `<p class="hint">${l}</p>`).join('')}
      ${rel ? `<p class="hint">Pouzdanost podataka: ${rel.label}. ${rel.text}</p>` : ''}
      <p class="hint">${ex.reps} ponavljanja · ±${fmt(ex.total.delayCI, 1)} / ±${fmt(pr.total.delayCI, 1)} s · ${hourLabel(data.hour ?? 8)}</p>
    </details>`;

  const bearings = data.bearings || {};
  const ids = [...new Set([...ex.perApproach.map((a) => a.id), ...pr.perApproach.map((a) => a.id)])];
  const rows = ids.map((id) => {
    const a = ex.perApproach.find((x) => x.id === id), b = pr.perApproach.find((x) => x.id === id), r = a || b;
    return { id, dir: r.dir, name: r.name, demand: r.demand, ex: a, pr: b, brg: bearings[id] ?? DIR_BEARING[r.dir] ?? 0 };
  });
  const rerender = () => { drawRadial(rows, data); drawCharts(ex, pr, data.hourly, rows); };
  el.querySelectorAll('#metricChips button').forEach((b) => b.addEventListener('click', () => { ui.metric = b.dataset.m; el.querySelectorAll('#metricChips button').forEach((x) => x.classList.toggle('on', x === b)); rerender(); }));
  el.querySelectorAll('#radialSide button').forEach((b) => b.addEventListener('click', () => { ui.side = b.dataset.s; el.querySelectorAll('#radialSide button').forEach((x) => x.classList.toggle('on', x === b)); drawRadial(rows, data); }));
  el.querySelectorAll('.kpi').forEach((b) => b.addEventListener('click', () => {
    const map = { delay: 'delay', queue95: 'queue95', stops: 'stopsPerVeh', tt: 'tt' }[b.dataset.kpi];
    if (map) { el.querySelector(`#metricChips [data-m="${map}"]`).click(); el.querySelector('.viz').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }));
  rerender();
  return v;
}

function detailTable(data) {
  const { ex, pr, exType, prType, analytic } = data;
  const rows = ex.perApproach.map((a) => {
    const b = pr.perApproach.find((x) => x.id === a.id) || {};
    const vcA = analytic.ex[a.id], vcB = analytic.pr[a.id];
    return `<tr><td><b>${a.dir}</b></td><td>${fmt(a.demand)}</td><td>${fmt(a.delay, 0)} ${losTag(los(a.delay, exType, vcA))}</td><td class="pr">${b.delay != null ? `${fmt(b.delay, 0)} ${losTag(los(b.delay, prType, vcB))}` : '–'}</td><td>${fmt(a.queue95)} / ${fmt(b.queue95)}</td><td>${fmt(vcA, 2)} / ${fmt(vcB, 2)}</td></tr>`;
  }).join('') + pr.perApproach.filter((b) => !ex.perApproach.some((a) => a.id === b.id)).map((b) => `<tr><td><b>${b.dir}</b>*</td><td>${fmt(b.demand)}</td><td>–</td><td class="pr">${fmt(b.delay, 0)} ${losTag(los(b.delay, prType, analytic.pr[b.id]))}</td><td>– / ${fmt(b.queue95)}</td><td>– / ${fmt(analytic.pr[b.id], 2)}</td></tr>`).join('');
  return `<div class="table-wrap"><table class="tbl"><thead><tr><th></th><th>voz/h</th><th>Sada s</th><th>Predlog s</th><th>Red m</th><th>v/c</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="table-wrap"><table class="tbl kpi-table"><tbody>${KPIS.map((k) => `<tr><td>${k.label} <small>${k.unit}</small></td><td>${fmt(ex.total[k.key], k.d)}</td><td class="pr">${fmt(pr.total[k.key], k.d)}</td></tr>`).join('')}</tbody></table></div>`;
}

// radijalni prikaz raskrsnice: krak u pravcu ulice, širina = protok, boja = nivo usluge
function drawRadial(rows, data) {
  const svg = document.getElementById('radial'); if (!svg) return;
  const side = ui.side, type = side === 'ex' ? data.exType : data.prType, M = METRICS.find((m) => m.key === ui.metric);
  const maxDem = Math.max(1, ...rows.map((r) => r.demand));
  const vals = rows.map((r) => r[side]?.[M.key]).filter((x) => x != null);
  const maxV = Math.max(1e-9, ...rows.flatMap((r) => [r.ex?.[M.key] ?? 0, r.pr?.[M.key] ?? 0]));
  let html = `<circle r="16" class="node"/>`;
  for (const r of rows) {
    const d = r[side];
    const th = (r.brg - 90) * Math.PI / 180, ux = Math.cos(th), uy = Math.sin(th);
    const w = 6 + 16 * Math.sqrt(r.demand / maxDem);
    const len = d ? 34 + 66 * Math.min(1, (d[M.key] || 0) / maxV) : 0;
    const col = d ? (M.key === 'delay' ? LOS_COLOR[los(d.delay, type, data.analytic[side]?.[r.id])] : `color-mix(in srgb, var(--hi) ${30 + 70 * Math.min(1, (d[M.key] || 0) / maxV)}%, #2a6145)`) : 'transparent';
    html += `<g class="spoke ${ui.hl === r.id ? 'hl' : ''}" data-id="${r.id}">
      <line x1="${ux * 20}" y1="${uy * 20}" x2="${ux * 104}" y2="${uy * 104}" class="track" stroke-width="${w}"/>
      ${d ? `<line x1="${ux * 20}" y1="${uy * 20}" x2="${ux * (20 + len * 0.84)}" y2="${uy * (20 + len * 0.84)}" stroke="${col}" stroke-width="${w}" stroke-linecap="butt"/>` : ''}
      <text x="${ux * 114}" y="${uy * 114 + 4}" text-anchor="middle">${r.dir}</text></g>`;
  }
  svg.innerHTML = html;
  const tip = document.getElementById('radialTip');
  const show = (id) => {
    const r = rows.find((x) => x.id === id); ui.hl = id;
    svg.querySelectorAll('.spoke').forEach((g) => g.classList.toggle('hl', g.dataset.id === id));
    if (!r) { tip.innerHTML = ''; return; }
    const f = (o) => (o ? fmt(o[M.key], M.d) : '–');
    tip.innerHTML = `<b>${r.dir}</b> ${esc(r.name || '')} · ${fmt(r.demand)} voz/h<br><span class="dot ex"></span>${f(r.ex)} → <span class="dot pr"></span><b>${f(r.pr)}</b> ${M.unit}`;
    const ch = charts.find((c) => c.canvas.id === 'chDelay');
    if (ch) { const i = rows.findIndex((x) => x.id === id); ch.setActiveElements([0, 1].map((k) => ({ datasetIndex: k, index: i }))); ch.tooltip.setActiveElements([0, 1].map((k) => ({ datasetIndex: k, index: i })), { x: 0, y: 0 }); ch.update(); }
  };
  svg.querySelectorAll('.spoke').forEach((g) => { g.addEventListener('mouseenter', () => show(g.dataset.id)); g.addEventListener('click', () => show(g.dataset.id)); });
  show(ui.hl && rows.some((r) => r.id === ui.hl) ? ui.hl : rows.reduce((m, r) => ((r.pr?.[M.key] ?? 0) > (m.pr?.[M.key] ?? 0) ? r : m), rows[0])?.id);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let charts = [];
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function drawCharts(ex, pr, hourly, rows) {
  charts.forEach((c) => c.destroy()); charts = [];
  if (!window.Chart) return;
  const cEx = '#b8d3c3', cPr = cssVar('--hi') || '#f28c28', grid = 'rgba(255,255,255,.08)', ink = cssVar('--muted') || '#b8d3c3';
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = ink;
  const M = METRICS.find((m) => m.key === ui.metric);
  const base = (y) => ({
    responsive: true, maintainAspectRatio: false, animation: { duration: 500 },
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { backgroundColor: '#0b2a1c', borderColor: cPr, borderWidth: 1, padding: 10, callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.parsed.y, 1)} ${y}` } } },
    scales: { x: { grid: { color: grid } }, y: { beginAtZero: true, grid: { color: grid }, title: { display: true, text: y } } },
  });
  const mk = (id, cfg) => { const el = document.getElementById(id); if (el) charts.push(new Chart(el, cfg)); };
  const ds = (label, data, c, extra = {}) => ({ label, data, backgroundColor: c, borderColor: c, borderRadius: 3, borderWidth: 2, ...extra });
  mk('chDelay', { type: 'bar', data: { labels: rows.map((r) => r.dir), datasets: [ds('Postojeće', rows.map((r) => r.ex?.[M.key] ?? null), cEx), ds('Predlog', rows.map((r) => r.pr?.[M.key] ?? null), cPr)] }, options: { ...base(M.unit), onHover: (e, el) => { if (el[0]) { const r = rows[el[0].index]; if (r && ui.hl !== r.id) { ui.hl = r.id; document.querySelectorAll('#radial .spoke').forEach((g) => g.classList.toggle('hl', g.dataset.id === r.id)); } } } } });
  const o = base('vozila'); o.scales.x.title = { display: true, text: 'minut' };
  const n = Math.max(ex.timeline.length, pr.timeline.length);
  mk('chQueue', { type: 'line', data: { labels: Array.from({ length: n }, (_, i) => i + 1), datasets: [
    ds('Postojeće', ex.timeline.map((t) => t.queue), cEx, { fill: true, backgroundColor: 'rgba(184,211,195,.15)', tension: 0.3, pointRadius: 0, pointHoverRadius: 4 }),
    ds('Predlog', pr.timeline.map((t) => t.queue), cPr, { fill: true, backgroundColor: 'rgba(242,140,40,.18)', tension: 0.3, pointRadius: 0, pointHoverRadius: 4 }),
  ] }, options: o });
  const mv = ['L', 'T', 'R'], mvLab = ['levo', 'pravo', 'desno'];
  mk('chMove', { type: 'bar', data: { labels: mvLab, datasets: [ds('Postojeće', mv.map((m) => ex.byMove?.[m] ?? null), cEx), ds('Predlog', mv.map((m) => pr.byMove?.[m] ?? null), cPr)] }, options: { ...base('s/voz'), indexAxis: 'y', scales: { y: { grid: { color: grid } }, x: { beginAtZero: true, grid: { color: grid }, title: { display: true, text: 's/voz' } } } } });
  const pids = [...new Set([...(ex.peds || []), ...(pr.peds || [])].map((p) => p.id))];
  const pf = (arr, id) => (arr || []).find((p) => p.id === id);
  mk('chPeds', { type: 'bar', data: { labels: pids.map((id) => (pf(ex.peds, id) || pf(pr.peds, id)).dir), datasets: [ds('Postojeće', pids.map((id) => pf(ex.peds, id)?.delay ?? null), cEx), ds('Predlog', pids.map((id) => pf(pr.peds, id)?.delay ?? null), cPr)] }, options: base('s/peš') });
  if (hourly?.length > 1) {
    mk('chHours', { type: 'line', data: { labels: hourly.map((h) => `${h.h}h`), datasets: [
      ds('Postojeće', hourly.map((h) => h.ex.total.delay), cEx, { pointRadius: 3, tension: 0.3 }),
      ds('Predlog', hourly.map((h) => h.pr.total.delay), cPr, { pointRadius: 3, tension: 0.3 }),
    ] }, options: base('s/voz') });
  }
}

export function toCSV(data) {
  const { ex, pr } = data;
  const L = [['Pokazatelj', 'Jedinica', 'Postojeće', 'Predlog', 'Promena %']];
  for (const k of KPIS) L.push([k.label, k.unit, ex.total[k.key]?.toFixed(2), pr.total[k.key]?.toFixed(2), pct(ex.total[k.key], pr.total[k.key])?.toFixed(1)]);
  L.push([]);
  L.push(['Krak', 'Smer', 'Zahtev voz/h', 'Kašnjenje postojeće', 'Kašnjenje predlog', 'Red95 postojeće m', 'Red95 predlog m']);
  const ids = [...new Set([...ex.perApproach.map((a) => a.id), ...pr.perApproach.map((a) => a.id)])];
  for (const id of ids) {
    const a = ex.perApproach.find((x) => x.id === id) || {}, b = pr.perApproach.find((x) => x.id === id) || {};
    L.push([a.name || b.name, a.dir || b.dir, a.demand ?? b.demand, a.delay?.toFixed(1), b.delay?.toFixed(1), a.queue95?.toFixed(0), b.queue95?.toFixed(0)]);
  }
  if ((pr.peds || []).length || (ex.peds || []).length) {
    L.push([]); L.push(['Pešački prelaz', 'Smer', 'Pešaka/h', 'Čekanje postojeće s', 'Čekanje predlog s']);
    const ids2 = [...new Set([...(ex.peds || []), ...(pr.peds || [])].map((p) => p.id))];
    for (const id of ids2) {
      const a = (ex.peds || []).find((p) => p.id === id), b = (pr.peds || []).find((p) => p.id === id), r = a || b;
      L.push([r.name, r.dir, r.peds, a?.delay.toFixed(1), b?.delay.toFixed(1)]);
    }
  }
  if (data.hourly?.length > 1) {
    L.push([]); L.push(['Sat', 'Zahtev voz/h', 'Kašnjenje postojeće', 'Kašnjenje predlog']);
    for (const h of data.hourly) L.push([hourLabel(h.h), h.pr.total.demand, h.ex.total.delay.toFixed(1), h.pr.total.delay.toFixed(1)]);
  }
  return L.map((r) => r.map((c) => `"${c ?? ''}"`).join(';')).join('\n');
}
