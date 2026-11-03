// Crtanje raskrsnice, rešenja i animacije vozila preko Leaflet mape (canvas sloj u metrima).
import { pointAt } from './geometry.js';
import { LANE_W } from './simulation.js';

const HI = '#e8770e';
const SIG = { G: '#2fbf5b', g: '#9be0ad', Y: '#f2c230', R: '#e0443a', A: '#2fbf5b' };

export class MapCanvas {
  constructor(map) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sim-canvas';
    map.getContainer().appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.sim = null; this.proj = null;
    this.mode = 'existing';
    map.on('move zoom resize viewreset zoomanim', () => this.draw());
    window.addEventListener('resize', () => this.draw());
  }

  // ghost: postojeće stanje u pozadini predloga; sel: id izabrane ulice; target: istakni centar raskrsnice
  set(sim, proj, label, opt = {}) { this.sim = sim; this.proj = proj; this.label = label; this.ghost = opt.ghost || null; this.sel = opt.sel || null; this.target = !!opt.target; this.draw(); }
  clear() { this.sim = null; this.draw(); }

  transform() {
    const m = this.map, P = this.proj;
    const o = m.latLngToContainerPoint(P.toLatLng(0, 0));
    const ex = m.latLngToContainerPoint(P.toLatLng(10, 0));
    const ey = m.latLngToContainerPoint(P.toLatLng(0, 10));
    return [(ex.x - o.x) / 10, (ex.y - o.y) / 10, (ey.x - o.x) / 10, (ey.y - o.y) / 10, o.x, o.y];
  }

  draw() {
    const c = this.canvas, size = this.map.getSize();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== size.x * dpr || c.height !== size.y * dpr) {
      c.width = size.x * dpr; c.height = size.y * dpr;
      c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if ((!this.sim && !this.ghost) || !this.proj) return;
    const [a, b, cc, d, e, f] = this.transform();
    ctx.setTransform(a * dpr, b * dpr, cc * dpr, d * dpr, e * dpr, f * dpr);
    const pxPerM = Math.hypot(a, b);
    if (this.ghost) {
      const keep = this.sim; this.sim = this.ghost;
      ctx.globalAlpha = 0.2; this.drawRoads(ctx, 0); ctx.globalAlpha = 1;
      this.sim = keep;
    }
    if (this.target) {
      const r = this.sim ? (this.sim.isRoundabout ? this.sim.R + 3 : this.sim.setback + 3) : 14;
      ctx.setLineDash([2, 1.5]); ctx.strokeStyle = HI; ctx.lineWidth = Math.max(0.5, 2 / pxPerM);
      circle(ctx, 0, 0, r); ctx.stroke(); ctx.setLineDash([]);
    }
    if (!this.sim) return;
    this.drawRoads(ctx, pxPerM);
    this.drawSigns(ctx, pxPerM);
    this.drawCrosswalks(ctx, pxPerM);
    this.drawQueues(ctx);
    this.drawVehicles(ctx, pxPerM);
    this.drawPeds(ctx, pxPerM);
    this.drawSignals(ctx, pxPerM);
  }

  // zebra: bele trake paralelne sa pravcem kretanja vozila, 0,5 m široke, razmak 0,5 m
  drawCrosswalks(ctx, px) {
    const s = this.sim;
    for (const a of s.aps) {
      if (!a.cw) continue;
      const p = pointAt(a.path, a.cw.d);
      const w = a.cw.len;
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(p[2]);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      for (let y = a.cw.y0 + 0.25; y < a.cw.y1; y += 1.0) ctx.fillRect(-1.5, y, 3, 0.5);
      ctx.restore();
    }
  }

  drawPeds(ctx, px) {
    const s = this.sim, t = s.t || 0;
    const r = Math.max(0.45, 2.5 / px);
    for (const a of s.aps) {
      const c = a.cw;
      if (!c) continue;
      const p = pointAt(a.path, c.d);
      const w = c.len;
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(p[2]);
      const dot = (x, y) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = '#f5f5f0'; ctx.fill(); ctx.lineWidth = r * 0.5; ctx.strokeStyle = '#222'; ctx.stroke(); };
      for (const q of c.crossing) dot(((q.start * 7.3) % 2) - 1, s.pedY(c, q, t));
      c.waiting.slice(0, 8).forEach((q, i) => dot(-1.2 + (i % 3) * 1.2, q.side ? c.y1 + 0.9 + Math.floor(i / 3) * 1.1 : c.y0 - 0.9 - Math.floor(i / 3) * 1.1));
      // pešački signal (semafor)
      const st = s.controller.pedState?.(a.idx);
      if (st) {
        const col = st === 'walk' ? '#2fbf5b' : st === 'clear' ? '#f2c230' : '#e0443a';
        for (const yy of [c.y0 - 0.6, c.y1 + 0.6]) { ctx.fillStyle = '#111'; ctx.fillRect(2.1, yy - 0.6, 1.2, 1.2); ctx.fillStyle = col; ctx.fillRect(2.3, yy - 0.4, 0.8, 0.8); }
      }
      ctx.restore();
    }
  }

  drawRoads(ctx, px) {
    const s = this.sim;
    // površina kolovoza
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // kolovoz se crta po trakama (ulazne, izlazne i kratke trake za skretanje), pa je širina uvek tačna
    const surf = (a, extra) => {
      ctx.lineWidth = LANE_W + 0.5 + extra; ctx.lineCap = 'butt';
      for (const ln of a.lanes) line(ctx, ln.bay ? subPath(ln.path, ln.entryS - 6, ln.len + 0.5) : ln.path);
      for (const ol of a.outLanes || []) if (a.lanesOut > 0) line(ctx, ol.path);
      ctx.lineCap = 'round';
    };
    for (const a of s.aps) {
      if (this.sel && a.id === this.sel) { ctx.strokeStyle = HI; surf(a, 3.2); }
      else if (a.isNew) { ctx.strokeStyle = 'rgba(31,122,74,0.85)'; surf(a, 1.6); }
    }
    ctx.strokeStyle = 'rgba(40,44,52,0.86)';
    for (const a of s.aps) surf(a, 0);
    if (s.isRoundabout) {
      ctx.fillStyle = 'rgba(40,44,52,0.85)';
      circle(ctx, 0, 0, s.R + 1); ctx.fill();
      ctx.fillStyle = '#4ade80';
      circle(ctx, 0, 0, Math.max(3, s.R - s.ringLanes * LANE_W)); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.3; ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(40,44,52,0.85)';
      circle(ctx, 0, 0, s.setback + 1); ctx.fill();
    }
    if (px < 0.8) return;
    // oznake traka
    for (const a of s.aps) {
      ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.15;
      a.lanes.forEach((ln, k) => {
        if (k === a.lanes.length - 1) return;
        const nx = a.lanes[k + 1], bay = ln.bay ? ln : nx.bay ? nx : null;
        const q = shiftPath(ln.path, -LANE_W / 2); // granica između traka
        if (bay) { ctx.setLineDash([]); ctx.lineWidth = 0.2; line(ctx, subPath(q, bay.entryS, bay.len)); ctx.setLineDash([3, 4]); ctx.lineWidth = 0.15; }
        else line(ctx, q);
      });
      ctx.setLineDash([]);
      // središnja linija
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 0.2;
      line(ctx, a.center);
      // linija zaustavljanja
      if (a.lanes.length) {
        ctx.strokeStyle = '#fff'; ctx.lineWidth = s.isRoundabout ? 0.3 : 0.5;
        if (s.isRoundabout) ctx.setLineDash([1, 1]);
        const first = a.lanes[0].path, last = a.lanes[a.lanes.length - 1].path;
        const p1 = first[first.length - 1], p2 = last[last.length - 1];
        const dx = p2[0] - p1[0], dy = p2[1] - p1[1], L = Math.hypot(dx, dy) || 1;
        line(ctx, [[p1[0] - dx / L * 1.7, p1[1] - dy / L * 1.7], [p2[0] + dx / L * 1.7, p2[1] + dy / L * 1.7]]);
        ctx.setLineDash([]);
      }
      // strelice smera po trakama (levo, pravo, desno)
      if (px > 2) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        a.lanes.forEach((ln, k) => {
          const p = pointAt(ln.path, ln.len - 8);
          const moves = ['L', 'T', 'R'].filter((m) => a.allowed[m].includes(k) && a.routes.some((r) => r.move === m));
          arrow(ctx, p[0], p[1], p[2], moves);
        });
      }
    }
  }

  drawQueues(ctx) {
    const s = this.sim;
    if (!s.t) return;
    for (const a of s.aps) {
      for (const ln of a.lanes) {
        let back = null;
        for (const v of ln.vehicles) if (v.v < 1.5) back = v;
        if (!back) continue;
        const from = Math.max(0, back.s - back.len);
        const pts = [];
        for (let x = from; x <= ln.len; x += 5) { const p = pointAt(ln.path, x); pts.push([p[0], p[1]]); }
        pts.push(ln.path[ln.path.length - 1]);
        ctx.strokeStyle = 'rgba(239,68,68,0.35)'; ctx.lineWidth = LANE_W * 0.95; ctx.lineCap = 'butt';
        line(ctx, pts);
      }
    }
  }

  drawVehicles(ctx, px) {
    const s = this.sim;
    const minLen = 3 / px; // najmanje 3 piksela
    for (const v of s.vehicles) {
      const [x, y, h] = s.pose(v);
      const v0 = s.aps[v.ap].v0;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(h);
      ctx.fillStyle = speedColor(v.v / v0);
      const L = Math.max(v.len, minLen), W = Math.max(v.truck ? 2.5 : 1.9, minLen * 0.6);
      ctx.fillRect(-L, -W / 2, L, W);
      ctx.restore();
    }
  }

  // saobraćajni znakovi na sporednim krakovima: STOP (osmougao) i "ustupi prvenstvo" (trougao)
  drawSigns(ctx, px) {
    const s = this.sim, ctrl = s.controller;
    if (!ctrl?.signFor) return;
    const r = Math.max(1.6, 9 / px);
    for (const a of s.aps) {
      if (!a.lanes.length) continue;
      const sign = ctrl.signFor(a.idx);
      if (!sign) continue;
      const first = a.lanes[0].path;
      const p = pointAt(first, a.lanes[0].len - 2);
      const nx = Math.cos(p[2] - Math.PI / 2), ny = Math.sin(p[2] - Math.PI / 2);
      const cx = p[0] + nx * (LANE_W / 2 + r + 0.6), cy = p[1] + ny * (LANE_W / 2 + r + 0.6);
      ctx.save(); ctx.translate(cx, cy);
      ctx.beginPath();
      if (sign === 'stop') { for (let k = 0; k < 8; k++) { const t = Math.PI / 8 + k * Math.PI / 4; ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r); } }
      else { ctx.rotate(p[2] + Math.PI / 2); ctx.moveTo(0, r); ctx.lineTo(-r * 0.95, -r * 0.65); ctx.lineTo(r * 0.95, -r * 0.65); }
      ctx.closePath();
      ctx.fillStyle = sign === 'stop' ? '#c62828' : '#ffffff'; ctx.fill();
      ctx.lineWidth = r * 0.18; ctx.strokeStyle = sign === 'stop' ? '#ffffff' : '#c62828'; ctx.stroke();
      ctx.restore();
    }
  }

  drawSignals(ctx, px) {
    const s = this.sim;
    const ctrl = s.controller;
    if (!ctrl || !ctrl.signalState) return;
    const r = Math.max(0.9, 4 / px);
    for (const a of s.aps) {
      const st = ctrl.signalState(a.idx);
      if (!st || !a.lanes.length) continue;
      const last = a.lanes[a.lanes.length - 1].path;
      const p = pointAt(last, last.length ? a.lanes[a.lanes.length - 1].len + 1.5 : 0);
      const order = ['L', 'T', 'R'].filter((m) => st[m]);
      const nx = Math.cos(p[2] + Math.PI / 2), ny = Math.sin(p[2] + Math.PI / 2);
      order.forEach((m, i) => {
        const cx = p[0] - nx * i * r * 2.6, cy = p[1] - ny * i * r * 2.6;
        ctx.fillStyle = '#111'; circle(ctx, cx, cy, r * 1.35); ctx.fill();
        ctx.fillStyle = SIG[st[m]]; circle(ctx, cx, cy, r); ctx.fill();
      });
    }
  }
}

function speedColor(r) {
  r = Math.max(0, Math.min(1, r));
  const h = r * 120; // 0 = crveno, 120 = zeleno
  return `hsl(${h},85%,48%)`;
}
function subPath(pts, s0, s1) {
  const out = []; let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], L = Math.hypot(bx - ax, by - ay);
    const a = Math.max(s0, acc), b = Math.min(s1, acc + L);
    if (b > a && L > 0) {
      const f0 = (a - acc) / L, f1 = (b - acc) / L;
      if (!out.length) out.push([ax + (bx - ax) * f0, ay + (by - ay) * f0]);
      out.push([ax + (bx - ax) * f1, ay + (by - ay) * f1]);
    }
    acc += L;
  }
  return out;
}
function line(ctx, pts) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
function shiftPath(p, off) {
  return p.map((pt, i) => {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
    const h = Math.atan2(b[1] - a[1], b[0] - a[0]);
    return [pt[0] + Math.sin(h) * off, pt[1] - Math.cos(h) * off];
  });
}
function arrow(ctx, x, y, h, moves) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(h);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 0.25;
  ctx.beginPath(); ctx.moveTo(-2.5, 0); ctx.lineTo(0, 0); ctx.stroke();
  for (const m of moves) {
    const ang = m === 'L' ? Math.PI / 2 : m === 'R' ? -Math.PI / 2 : 0;
    ctx.save(); ctx.rotate(ang * 0.8);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(1.6, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(2.2, 0); ctx.lineTo(1.3, 0.55); ctx.lineTo(1.3, -0.55); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}
