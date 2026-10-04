// Geometrijske pomoćne funkcije. Lokalni koordinatni sistem: metri, x = istok, y = sever,
// koordinatni početak u centru raskrsnice.

export const DEG = Math.PI / 180;

export function makeProjection(center) {
  const kx = 111320 * Math.cos(center.lat * DEG);
  const ky = 110540;
  return {
    center,
    toXY: (lat, lng) => [(lng - center.lng) * kx, (lat - center.lat) * ky],
    toLatLng: (x, y) => ({ lat: center.lat + y / ky, lng: center.lng + x / kx }),
  };
}

export function haversine(a, b) {
  const R = 6371000;
  const dLat = (b.lat - a.lat) * DEG, dLng = (b.lng - a.lng) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// Kompasni azimut (0 = sever, u smeru kazaljke) -> matematički ugao (rad, 0 = istok, suprotno kazaljci)
export const bearingToAngle = (b) => (90 - b) * DEG;
export const angleToBearing = (a) => norm360(90 - a / DEG);
export const norm360 = (d) => ((d % 360) + 360) % 360;
export const norm180 = (d) => { d = norm360(d); return d > 180 ? d - 360 : d; };
export const bearingOfXY = (x, y) => norm360(Math.atan2(x, y) / DEG);

export function dist(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }

export function polylineLength(p) {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += dist(p[i - 1], p[i]);
  return L;
}

// Tačka i pravac na rastojanju s duž polilinije
export function pointAt(p, s) {
  if (s <= 0) { const h = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]); return [p[0][0] + Math.cos(h) * s, p[0][1] + Math.sin(h) * s, h]; }
  for (let i = 1; i < p.length; i++) {
    const d = dist(p[i - 1], p[i]);
    if (s <= d || i === p.length - 1) {
      const t = d > 0 ? s / d : 0;
      const h = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]);
      return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t, h];
    }
    s -= d;
  }
  return [...p[p.length - 1], 0];
}

// Odseca poliliniju (od centra ka spolja) tako da počinje na rastojanju `from` od centra i ima dužinu `len`
export function trimPolyline(p, from, len) {
  const out = [];
  const total = polylineLength(p);
  const end = Math.min(total, from + len);
  const steps = Math.max(2, Math.ceil((end - from) / 10));
  for (let i = 0; i <= steps; i++) {
    const q = pointAt(p, from + (end - from) * i / steps);
    out.push([q[0], q[1]]);
  }
  // ako je put prekratak, produži pravolinijski
  if (end - from < len) {
    const a = out[out.length - 2], b = out[out.length - 1];
    const h = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const extra = len - (end - from);
    out.push([b[0] + Math.cos(h) * extra, b[1] + Math.sin(h) * extra]);
  }
  return out;
}

// Paralelni pomeraj polilinije (pozitivno = desno u smeru crtanja)
export function offsetPolyline(p, off) {
  return p.map((pt, i) => {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
    const h = Math.atan2(b[1] - a[1], b[0] - a[0]);
    return [pt[0] + Math.sin(h) * off, pt[1] - Math.cos(h) * off];
  });
}

export function bezierPolyline(p0, p1, p2, n = 12) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return out;
}

// Presek dve prave (tačka + pravac); vraća null ako su paralelne
export function lineIntersect(p, hp, q, hq) {
  const d = Math.cos(hp) * Math.sin(hq) - Math.sin(hp) * Math.cos(hq);
  if (Math.abs(d) < 1e-3) return null;
  const t = ((q[0] - p[0]) * Math.sin(hq) - (q[1] - p[1]) * Math.cos(hq)) / d;
  return [p[0] + Math.cos(hp) * t, p[1] + Math.sin(hp) * t];
}

export function segmentsIntersect(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

export function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Uklapanje kruga u nacrtane tačke (centar = težište, poluprečnik = srednje rastojanje)
export function fitCircle(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const r = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length;
  return { cx, cy, r };
}

export function compass(b) {
  const names = ['S', 'SI', 'I', 'JI', 'J', 'JZ', 'Z', 'SZ'];
  return names[Math.round(norm360(b) / 45) % 8];
}

// Determinističan generator slučajnih brojeva (ponovljivi rezultati)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
