import * as THREE from 'three';
import { AU_TO_U, CRUISE_MAX, MAX_C_FRACTION } from '../sim/constants';
import { evalKeplerOrbit } from '../sim/orbits';
import type { ShipState, StarSystem, Vec3d, WarpSnapshot } from '../types/space';

const W = 512;
const H = 256;
const UPDATE_INTERVAL = 0.055;
const LOG_REF_U = AU_TO_U * 0.28;
const ORBIT_SAMPLES = 48;
const CX = 286;
const CY = 132;
const RX = 136;
const RY = 86;
const TILT_Z = 0.63;
const TILT_Y = 0.22;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

type Pass6ShipState = ShipState & {
  throttle?: number;
  beta?: number;
  surgeTimer?: number;
  surgeArmed?: boolean;
  horizonLocked?: boolean;
  bhRadiusRatio?: number;
};

const fmtBeta = (s: Pass6ShipState, spd: number): string => {
  const b = typeof s.beta === 'number' && Number.isFinite(s.beta) ? s.beta : (Math.max(0, spd) / CRUISE_MAX) * MAX_C_FRACTION;
  return Math.max(0, Math.min(MAX_C_FRACTION, b)).toFixed(2);
};
const fmtDist = (d: number): string =>
  d >= AU_TO_U * 0.1 ? `${(d / AU_TO_U).toFixed(d / AU_TO_U >= 10 ? 1 : 2)} AU` : `${Math.round(Math.max(0, d)).toLocaleString('en-US')} U`;
const rgbCss = (rgb: readonly [number, number, number], a = 1): string => {
  const c = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return a >= 1 ? `rgb(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])})` : `rgba(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])},${a})`;
};
const drawText = (ctx: CanvasRenderingContext2D, t: string, x: number, y: number, font: string, fill: string, maxW?: number): void => {
  ctx.font = font; ctx.fillStyle = fill;
  if (maxW) ctx.fillText(t, x, y, maxW); else ctx.fillText(t, x, y);
};

export class CockpitScreen {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cacheCanvas: HTMLCanvasElement;
  private readonly cacheCtx: CanvasRenderingContext2D;
  private accumulator = UPDATE_INTERVAL;
  private cachedSeed: number | null = null;
  private logDenom = 1;
  private simTime = 0;
  private readonly tmpVec: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly tmpProj: [number, number] = [0, 0];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context for CockpitScreen');
    this.ctx = ctx;

    this.cacheCanvas = document.createElement('canvas');
    this.cacheCanvas.width = W; this.cacheCanvas.height = H;
    const cacheCtx = this.cacheCanvas.getContext('2d');
    if (!cacheCtx) throw new Error('Could not initialize cache 2D context for CockpitScreen');
    this.cacheCtx = cacheCtx;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
  }

  update(state: ShipState, system: StarSystem, warp: WarpSnapshot, dt: number, force = false): void {
    const safeDt = Math.max(0, Math.min(0.25, dt));
    if (this.cachedSeed !== system.seed) {
      this.simTime = 0;
      this.rebuildStaticCache(system);
      this.cachedSeed = system.seed;
      force = true;
    } else if (warp.phase === 'idle') {
      this.simTime += safeDt;
    }
    this.accumulator += safeDt;
    if (!force && this.accumulator < UPDATE_INTERVAL) return;
    this.accumulator = 0;
    this.draw(state as Pass6ShipState, system, warp);
    this.texture.needsUpdate = true;
  }

  // Logarithmic radial mapping keeps inner rocky worlds and outer giants legible together.
  private project(x: number, y: number, z: number, out: [number, number]): void {
    const r = Math.hypot(x, y, z);
    if (r < 1e-3) { out[0] = CX; out[1] = CY; return; }
    const norm = Math.min(0.98, Math.log1p(r / LOG_REF_U) / this.logDenom);
    const inv = 1 / Math.max(1e-3, Math.hypot(x, z));
    out[0] = CX + x * inv * norm * RX;
    out[1] = CY + (z * inv * TILT_Z - (y / r) * TILT_Y) * norm * RY * 1.48;
  }

  private rebuildStaticCache(system: StarSystem): void {
    const ctx = this.cacheCtx;
    let maxR = Math.max(AU_TO_U * 4, system.belt.outerR * 1.15);
    for (let i = 0; i < system.planets.length; i++) {
      const p = system.planets[i];
      maxR = Math.max(maxR, p.semiMajor * (1 + p.eccentricity));
    }
    this.logDenom = Math.log1p((maxR * 1.08) / LOG_REF_U);

    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0a1624'); bg.addColorStop(0.55, '#050c17'); bg.addColorStop(1, '#030811');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(CX, CY, 6, CX, CY, 168);
    glow.addColorStop(0, 'rgba(34,72,108,0.32)'); glow.addColorStop(0.6, 'rgba(14,34,56,0.14)'); glow.addColorStop(1, 'rgba(3,8,17,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(72,198,224,0.28)'; ctx.lineWidth = 1.5; ctx.strokeRect(7, 7, W - 14, H - 14);
    ctx.strokeStyle = 'rgba(92,180,212,0.22)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let tx = 32; tx <= W - 32; tx += 32) { ctx.moveTo(tx, 7); ctx.lineTo(tx, 12); ctx.moveTo(tx, H - 7); ctx.lineTo(tx, H - 12); }
    ctx.moveTo(138, 20); ctx.lineTo(138, H - 20); ctx.moveTo(432, 20); ctx.lineTo(432, H - 20); ctx.stroke();

    ctx.strokeStyle = 'rgba(84,170,206,0.11)';
    for (const f of [0.33, 0.66, 0.96]) { ctx.beginPath(); ctx.ellipse(CX, CY, RX * f, RY * f, 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath();
    ctx.moveTo(CX - RX - 6, CY); ctx.lineTo(CX + RX + 6, CY); ctx.moveTo(CX, CY - RY - 4); ctx.lineTo(CX, CY + RY + 4); ctx.stroke();

    const beltMid = (system.belt.innerR + system.belt.outerR) * 0.5;
    const beltSpan = (system.belt.outerR - system.belt.innerR) * 0.6;
    ctx.fillStyle = 'rgba(130,178,204,0.24)';
    for (let i = 0; i < 42; i++) {
      const a = (i / 42) * Math.PI * 2;
      const br = beltMid + ((((i * 37) % 11) / 10) - 0.5) * beltSpan;
      this.project(Math.cos(a) * br, 0, Math.sin(a) * br, this.tmpProj);
      ctx.fillRect(this.tmpProj[0], this.tmpProj[1], 1.5, 1.5);
    }

    const el = { semiMajor: 0, eccentricity: 0, inclination: 0, ascNode: 0, argPeriapsis: 0, meanAnomaly0: 0, omega: 1 };
    for (let i = 0; i < system.planets.length; i++) {
      const p = system.planets[i];
      Object.assign(el, { semiMajor: p.semiMajor, eccentricity: p.eccentricity, inclination: p.inclination, ascNode: p.ascNode, argPeriapsis: p.argPeriapsis });
      ctx.strokeStyle = p.id === system.heroPlanetId ? 'rgba(130,228,245,0.46)' : 'rgba(116,176,208,0.26)';
      ctx.lineWidth = p.id === system.heroPlanetId ? 1.25 : 1;
      ctx.beginPath();
      for (let s = 0; s <= ORBIT_SAMPLES; s++) {
        evalKeplerOrbit(el, (s / ORBIT_SAMPLES) * Math.PI * 2, this.tmpVec);
        this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj);
        if (s === 0) ctx.moveTo(this.tmpProj[0], this.tmpProj[1]); else ctx.lineTo(this.tmpProj[0], this.tmpProj[1]);
      }
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    drawText(ctx, 'SYSTEM ORRERY', CX, 22, `600 9px ${MONO}`, 'rgba(125,211,252,0.62)');
  }

  private drawBodies(ctx: CanvasRenderingContext2D, state: Pass6ShipState, system: StarSystem): void {
    if (system.blackHole) {
      ctx.strokeStyle = 'rgba(251,191,36,0.68)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(CX, CY, 15, 5.5, -0.22, 0, Math.PI * 2); ctx.stroke();
      const g = ctx.createRadialGradient(CX, CY, 3, CX, CY, 17);
      g.addColorStop(0, 'rgba(255,220,145,0.85)'); g.addColorStop(0.55, 'rgba(245,130,32,0.26)'); g.addColorStop(1, 'rgba(245,130,32,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CX, CY, 17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#02040a'; ctx.beginPath(); ctx.arc(CX, CY, 5.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,238,190,0.72)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(CX, CY, system.blackHole.discInnerR > 0 ? 5.6 : 5.2, 0, Math.PI * 2); ctx.stroke();
    } else {
      const hr = system.stars.length > 1 ? 15 : 22;
      const cr = system.stars.length > 1 ? 3.8 : 5.2;
      for (let i = 0; i < system.stars.length; i++) {
        const star = system.stars[i];
        star.getPosition(this.simTime, this.tmpVec);
        this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj);
        const [sx, sy] = this.tmpProj;
        const g = ctx.createRadialGradient(sx, sy, 1, sx, sy, hr);
        g.addColorStop(0, '#fffdf2'); g.addColorStop(0.26, rgbCss(star.coreColor, 0.92));
        g.addColorStop(0.6, rgbCss(star.coronaColor, 0.34)); g.addColorStop(1, rgbCss(star.coronaColor, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, hr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fffef7'; ctx.beginPath(); ctx.arc(sx, sy, cr, 0, Math.PI * 2); ctx.fill();
      }
    }

    for (let i = 0; i < system.planets.length; i++) {
      const p = system.planets[i];
      p.getPosition(this.simTime, this.tmpVec);
      this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj);
      const [px, py] = this.tmpProj;
      const dotR = p.kind === 'gas' ? 4.4 : p.biome === 'icegiant' ? 3.8 : 2.9;
      if (p.ring) {
        ctx.strokeStyle = rgbCss(p.ring.colorA, 0.65); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.ellipse(px, py, dotR * 2.1, dotR * 0.72, -0.25, 0, Math.PI * 2); ctx.stroke();
      }
      if (p.name === state.nearestName) {
        ctx.strokeStyle = 'rgba(60,227,240,0.9)'; ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.arc(px, py, dotR + 3.8, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = rgbCss(p.primaryColor, 1); ctx.beginPath(); ctx.arc(px, py, dotR, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.beginPath(); ctx.arc(px - dotR * 0.25, py - dotR * 0.25, dotR * 0.35, 0, Math.PI * 2); ctx.fill();
    }

    this.project(state.posX, state.posY, state.posZ, this.tmpProj);
    ctx.save(); ctx.translate(this.tmpProj[0], this.tmpProj[1]);
    ctx.rotate(Math.atan2(-Math.cos(state.yaw) * TILT_Z, -Math.sin(state.yaw)));
    ctx.fillStyle = state.horizonLocked ? '#fb7185' : '#3ce3f0';
    ctx.beginPath(); ctx.moveTo(7.5, 0); ctx.lineTo(-4.5, -4); ctx.lineTo(-2.5, 0); ctx.lineTo(-4.5, 4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  private draw(state: Pass6ShipState, system: StarSystem, warp: WarpSnapshot): void {
    const ctx = this.ctx;
    ctx.drawImage(this.cacheCanvas, 0, 0);
    const isWarping = warp.phase !== 'idle';
    const isSurge = (state.surgeTimer ?? 0) > 0;
    const isLocked = Boolean(state.horizonLocked);
    const isArmed = Boolean(state.surgeArmed) || (state.throttle ?? 0) >= 0.985;
    const accent = isLocked ? '#fb7185' : isWarping || isSurge ? '#3ce3f0' : state.engineOn ? '#f59e0b' : 'rgba(125,211,252,0.58)';

    ctx.strokeStyle = accent; ctx.lineWidth = 2.5;
    const c = 13; ctx.beginPath();
    ctx.moveTo(7, 7 + c); ctx.lineTo(7, 7); ctx.lineTo(7 + c, 7);
    ctx.moveTo(W - 7 - c, 7); ctx.lineTo(W - 7, 7); ctx.lineTo(W - 7, 7 + c);
    ctx.moveTo(7, H - 7 - c); ctx.lineTo(7, H - 7); ctx.lineTo(7 + c, H - 7);
    ctx.moveTo(W - 7 - c, H - 7); ctx.lineTo(W - 7, H - 7); ctx.lineTo(W - 7, H - 7 - c);
    ctx.stroke();

    this.drawBodies(ctx, state, system);

    ctx.textAlign = 'left';
    const mode = isWarping ? (warp.phase === 'spool' ? 'WARP SPOOL' : warp.phase === 'tunnel' ? 'HYPERSPACE' : 'ARRIVING')
      : isSurge ? 'SURGE ACTIVE' : isLocked ? 'HORIZON LOCK' : state.engineOn ? 'ENGINE ON' : 'STANDBY';
    drawText(ctx, mode, 18, 28, `700 10px ${MONO}`, isLocked ? '#fda4af' : isWarping || isSurge ? '#3ce3f0' : state.engineOn ? '#fbbf24' : '#7ea2bf', 114);
    const thr = Math.max(0, Math.min(1, (state.throttle ?? (state.engineOn ? state.throttleBlend : 0)) / MAX_C_FRACTION));
    ctx.fillStyle = 'rgba(30,41,59,0.9)'; ctx.fillRect(18, 35, 108, 4);
    ctx.fillStyle = accent; ctx.fillRect(18, 35, Math.round(108 * (isWarping ? warp.progress : thr)), 4);

    const showSpd = state.activeFrame.blend > 0.2 ? state.relSpeed : state.speed;
    drawText(ctx, isWarping ? '---' : fmtBeta(state, showSpd), 16, 88, `700 36px ${MONO}`, isWarping ? '#a5f3fc' : '#f1f5f9', 92);
    drawText(ctx, 'c', 112, 74, `700 14px ${MONO}`, '#3ce3f0');
    drawText(ctx, state.activeFrame.blend > 0.2 ? 'SOI REL' : 'VELOCITY', 18, 104, `500 9px ${MONO}`, 'rgba(148,163,184,0.8)');
    drawText(ctx, 'NEAREST', 18, 142, `600 9px ${MONO}`, 'rgba(125,211,252,0.68)');
    drawText(ctx, state.nearestName.slice(0, 12), 18, 159, `700 13px ${MONO}`, '#f8fafc', 112);
    drawText(ctx, fmtDist(state.nearestSurfaceDist), 18, 176, `700 12px ${MONO}`, '#38bdf8', 112);
    drawText(ctx, `${system.gx}·${system.gy}·${system.gz}`, 18, 224, `600 9px ${MONO}`, 'rgba(60,227,240,0.82)', 112);
    drawText(ctx, system.name.slice(0, 13), 18, 237, `600 9px ${MONO}`, '#cbd5e1', 112);

    const rx = 468; ctx.textAlign = 'center';
    const gColor = state.gravG > 4 ? '#fb7185' : state.gravG > 1.5 ? '#fbbf24' : '#e2e8f0';
    drawText(ctx, 'GRAV', rx, 26, `600 9px ${MONO}`, 'rgba(125,211,252,0.68)');
    drawText(ctx, state.gravG.toFixed(1), rx, 46, `700 16px ${MONO}`, gColor, 56);
    drawText(ctx, 'G', rx, 58, `600 9px ${MONO}`, 'rgba(148,163,184,0.8)');
    ctx.fillStyle = 'rgba(30,41,59,0.88)'; ctx.fillRect(rx - 5, 68, 10, 74);
    const fillH = Math.round(74 * Math.min(1, state.gravG / 18));
    ctx.fillStyle = state.gravG > 4 ? '#fb7185' : state.gravG > 1.5 ? '#fbbf24' : '#38bdf8';
    ctx.fillRect(rx - 5, 142 - fillH, 10, fillH);

    const bhR = state.bhRadiusRatio;
    if (typeof bhR === 'number' && bhR < 50) drawText(ctx, `${bhR.toFixed(2)} rₛ`, rx, 162, `700 9px ${MONO}`, bhR <= 1.03 ? '#fb7185' : '#fbbf24', 58);
    else drawText(ctx, system.badge.slice(0, 8), rx, 162, `600 8px ${MONO}`, 'rgba(148,163,184,0.72)', 58);

    const pillText = isLocked ? 'LOCK' : isSurge ? 'SURGE' : isArmed ? 'ARMED' : state.starHeat > 0.08 ? 'HEAT' : state.cushionActive ? 'CUSH' : 'NOMINAL';
    const pillFg = isLocked ? '#fecdd3' : isSurge ? '#a5f3fc' : isArmed ? '#fde68a' : state.starHeat > 0.08 ? '#fdba74' : '#94a3b8';
    ctx.fillStyle = isLocked ? 'rgba(225,29,72,0.34)' : isSurge ? 'rgba(6,182,212,0.34)' : isArmed ? 'rgba(245,158,11,0.28)' : 'rgba(30,41,59,0.72)';
    ctx.fillRect(rx - 26, 214, 52, 18); ctx.strokeStyle = pillFg; ctx.lineWidth = 1; ctx.strokeRect(rx - 26, 214, 52, 18);
    drawText(ctx, pillText, rx, 226, `700 8px ${MONO}`, pillFg, 48);

    if (isLocked || isArmed || isSurge) {
      const msg = isSurge ? 'METRIC-BREAK SURGE' : isLocked ? 'HORIZON LOCK · SURGE TO ESCAPE' : 'SURGE ARMED · 0.99c';
      const w = isLocked ? 186 : 142, fg = isLocked ? '#fb7185' : isSurge ? '#3ce3f0' : '#fbbf24';
      ctx.fillStyle = isLocked ? 'rgba(136,19,55,0.82)' : isSurge ? 'rgba(8,51,68,0.84)' : 'rgba(69,26,3,0.78)';
      ctx.fillRect(CX - w * 0.5, 194, w, 18); ctx.strokeStyle = fg; ctx.lineWidth = 1; ctx.strokeRect(CX - w * 0.5, 194, w, 18);
      drawText(ctx, msg, CX, 206, `700 8.5px ${MONO}`, isLocked ? '#ffe4e6' : isSurge ? '#cffafe' : '#fef3c7', w - 8);
    }
    if (isWarping) {
      ctx.fillStyle = 'rgba(2,8,18,0.52)'; ctx.fillRect(140, 102, 290, 56);
      ctx.strokeStyle = 'rgba(60,227,240,0.7)'; ctx.lineWidth = 1; ctx.strokeRect(140, 102, 290, 56);
      const tLabel = warp.phase === 'spool' ? `WARP · ${warp.targetGx}·${warp.targetGy}·${warp.targetGz}` : warp.phase === 'tunnel' ? 'HYPERSPACE TRANSIT' : 'ARRIVING · LOCKED';
      drawText(ctx, tLabel, 285, 126, `700 13px ${MONO}`, '#3ce3f0', 270);
      ctx.fillStyle = 'rgba(15,23,42,0.9)'; ctx.fillRect(160, 138, 250, 7);
      ctx.fillStyle = '#3ce3f0'; ctx.fillRect(160, 138, Math.round(250 * Math.max(0, Math.min(1, warp.progress))), 7);
    }
  }

  dispose(): void {
    this.cachedSeed = null; this.cacheCanvas.width = 0; this.cacheCanvas.height = 0;
    this.texture.dispose();
  }
}
