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
