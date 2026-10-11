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
