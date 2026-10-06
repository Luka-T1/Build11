// Realni saobraćajni podaci: TomTom Traffic Flow API (trenutna i slobodna brzina po deonici).
// TomTom ne daje broj vozila, već brzine. Protok se procenjuje inverznom BPR funkcijom
// (odnos trenutne i slobodne brzine -> stepen zasićenja) i tipičnim kapacitetom klase puta.
// Za najtačnije rezultate projektant može da unese brojanje saobraćaja ručno u tabeli.
import { pointAt, offsetPolyline } from './geometry.js';
import { classInfo, TIME_FACTORS, DEFAULT_PROFILE } from './scene.js';

export async function fetchTomTomFlow(lat, lng, key) {
  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/16/json?point=${lat.toFixed(6)},${lng.toFixed(6)}&unit=KMPH&openLr=false&key=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (res.status === 403 || res.status === 401) throw new Error('TomTom ključ nije ispravan');
  if (!res.ok) throw new Error('TomTom greška ' + res.status);
  const j = await res.json();
  return j.flowSegmentData;
}

// Inverzna BPR: t/t0 = 1 + 0.15·x^4  =>  x = ((v0/v − 1)/0.15)^(1/4)
export function saturationFromSpeeds(current, free) {
  if (!current || !free) return null;
  const r = Math.min(1, current / free);
  if (r > 0.97) return 0.35;
  return Math.min(1.1, Math.max(0.35, Math.pow((1 / r - 1) / 0.15, 0.25)));
}

export function estimateVolume(ap, timeKey = 'peak', flow = null) {
  if (!ap.lanesIn) return 0;
  const ci = classInfo(ap.highway);
  const f = TIME_FACTORS[timeKey]?.f ?? 1;
  let base = ci.vol * ap.lanesIn * f;
  if (flow) {
    const x = saturationFromSpeeds(flow.currentSpeed, flow.freeFlowSpeed);
    // tipičan vršni protok odgovara x ≈ 0.7; skaliranje prema izmerenom zagušenju
    if (x != null) base = ci.vol * ap.lanesIn * (x / 0.7);
  }
  return Math.round(base / 10) * 10;
}

// Za svaki prilaz uzima TomTom podatke na 2 tačke uzvodno (≈120 i ≈220 m od centra, na ulaznoj
// strani) – dovoljno daleko da red ispred raskrsnice ne utiče na brzinu deonice – i koristi medijanu.
// Izmereno trenutno stanje se dnevnim profilom svodi na osnovni (vršni) sat.
export async function enrichWithTraffic(scene, proj, key, timeKey, onEach, profile = DEFAULT_PROFILE) {
  const out = [];
  const hNow = new Date().getHours();
  const baseH = scene.baseHour ?? 8;
  const toPeak = Math.min(2.5, Math.max(1, (profile[baseH] || 1) / Math.max(0.05, profile[hNow])));
  for (const ap of scene.approaches) {
    if (!ap.lanesIn) continue;
    const side = offsetPolyline(ap.path.slice().reverse(), 3).reverse();
    const len = ap.path.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - ap.path[i - 1][0], p[1] - ap.path[i - 1][1]) : 0), 0);
    const ds = [120, 220].filter((d) => d < len - 10);
    if (!ds.length) ds.push(Math.max(30, len * 0.6));
    try {
      const flows = [];
      for (const d of ds) {
        const p = pointAt(side, d);
        const ll = proj.toLatLng(p[0], p[1]);
        const f = await fetchTomTomFlow(ll.lat, ll.lng, key);
        if (f && f.freeFlowSpeed) flows.push(f);
      }
      if (!flows.length) throw new Error('nema podataka za deonicu');
      const good = flows.filter((f) => (f.confidence ?? 1) >= 0.5);
      const use = good.length ? good : flows;
      const med = (arr) => { const a = arr.slice().sort((x, y) => x - y); return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
      const flow = { currentSpeed: med(use.map((f) => f.currentSpeed)), freeFlowSpeed: med(use.map((f) => f.freeFlowSpeed)), confidence: med(use.map((f) => f.confidence ?? 1)) };
      ap.traffic = {
        currentSpeed: Math.round(flow.currentSpeed), freeFlowSpeed: Math.round(flow.freeFlowSpeed),
        confidence: +flow.confidence.toFixed(2), closed: use.some((f) => f.roadClosure), points: use.length,
        congestion: Math.round(100 * (1 - flow.currentSpeed / flow.freeFlowSpeed)),
        at: new Date().toISOString(), hour: hNow, toPeak: +toPeak.toFixed(2),
      };
      ap.volume = Math.round(estimateVolume(ap, 'peak', flow) * toPeak / 10) * 10;
      if (flow.freeFlowSpeed) ap.speed = Math.round(Math.min(ap.speed * 1.2, Math.max(20, flow.freeFlowSpeed)));
      ap.source = 'TomTom procena';
      out.push({ ap: ap.id, ok: true, lowConfidence: flow.confidence < 0.5 });
    } catch (e) {
      out.push({ ap: ap.id, ok: false, error: e.message });
      if (/ključ/.test(e.message)) throw e;
    }
    onEach && onEach();
  }
  return out;
}
