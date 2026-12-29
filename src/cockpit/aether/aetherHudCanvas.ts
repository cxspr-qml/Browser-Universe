import * as THREE from 'three';
import { AU_TO_U, MAX_C_FRACTION } from '../../sim/constants';
import { evalKeplerOrbit } from '../../sim/orbits';
import { KM_PER_U } from '../../sim/speedUnits';
import type { KeplerElements, StarSystem, Vec3d } from '../../types/space';
import { drawMobileBackground, drawMobileHud, MOBILE_H, MOBILE_ORX, MOBILE_ORY, MOBILE_OX, MOBILE_OY, MOBILE_W } from './aetherHudMobile';
import type { AetherHudState } from './aetherTypes';

const DESK_W = 1024, DESK_H = 512, DESK_OX = 512, DESK_OY = 270, DESK_ORX = 356, DESK_ORY = 148, SEG = 48;
const LOG_REF = AU_TO_U * 0.28, ACTIVE_DT = 0.09, IDLE_DT = 0.20, MOBILE_DT = 0.20, MAX_ETA = 1.3;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace', SANS = 'system-ui, -apple-system, sans-serif';

interface HudKey {
  seed: number; mode: string; leftKind: string; warpPhase: string; warpQ: number; cruisePhase: string;
  cruiseApp: string; cruiseBadge: string; cruiseRec: string; cruiseSkips: number; expandQ: number;
  spdText: string; gammaQ: number; showGamma: boolean; wellName: string; dvrQ: number; etaQ: number;
  gravQ: number; bhQ: number; flags: number; sciName: string; sciCls: string; sciTeq: number;
  distText: string; orreryQ: number; shipX: number; shipY: number; angleHash: number; pulseQ: number; alertMode: number;
}
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const makeBuf = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'); if (!ctx) throw new Error('Could not create 2D context for AetherHudCanvas'); return [cv, ctx];
};
const emptyKey = (): HudKey => ({
  seed: Number.NaN, mode: '', leftKind: '', warpPhase: '', warpQ: -1, cruisePhase: '', cruiseApp: '', cruiseBadge: '',
  cruiseRec: '', cruiseSkips: -1, expandQ: -1, spdText: '', gammaQ: -1, showGamma: false, wellName: '', dvrQ: -1,
  etaQ: -1, gravQ: -1, bhQ: -1, flags: -1, sciName: '', sciCls: '', sciTeq: -1, distText: '', orreryQ: -1,
  shipX: -1, shipY: -1, angleHash: -1, pulseQ: -1, alertMode: -1,
});
const eqKey = (a: HudKey, b: HudKey): boolean => (
  a.seed === b.seed && a.mode === b.mode && a.leftKind === b.leftKind && a.warpPhase === b.warpPhase && a.warpQ === b.warpQ
  && a.cruisePhase === b.cruisePhase && a.cruiseApp === b.cruiseApp && a.cruiseBadge === b.cruiseBadge && a.cruiseRec === b.cruiseRec
  && a.cruiseSkips === b.cruiseSkips && a.expandQ === b.expandQ && a.spdText === b.spdText && a.gammaQ === b.gammaQ
  && a.showGamma === b.showGamma && a.wellName === b.wellName && a.dvrQ === b.dvrQ && a.etaQ === b.etaQ && a.gravQ === b.gravQ
  && a.bhQ === b.bhQ && a.flags === b.flags && a.sciName === b.sciName && a.sciCls === b.sciCls && a.sciTeq === b.sciTeq
  && a.distText === b.distText && a.orreryQ === b.orreryQ && a.shipX === b.shipX && a.shipY === b.shipY
  && a.angleHash === b.angleHash && a.pulseQ === b.pulseQ && a.alertMode === b.alertMode
);
const dot = (c: CanvasRenderingContext2D, x: number, y: number, r: number, f: string): void => {
  c.fillStyle = f; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
};
const rgbCss = (rgb: readonly [number, number, number], a = 1): string => {
  const r = Math.round(clamp01(rgb[0]) * 255), g = Math.round(clamp01(rgb[1]) * 255), b = Math.round(clamp01(rgb[2]) * 255);
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
};
const fmtDist = (d: number): string => d >= AU_TO_U * 0.1 ? `${(d / AU_TO_U).toFixed(d / AU_TO_U >= 10 ? 1 : 2)} AU` : `${Math.round(Math.max(0, d)).toLocaleString('en-US')} U`;
function fmtScienceStrip(hud: AetherHudState, distText: string): string {
  const cls = hud.science.spectralClass || '—', parts = [(hud.state.nearestName || hud.system.name).toUpperCase().slice(0, 14), distText, cls];
  if (cls === 'SINGULARITY') parts.push('v_esc c');
  else {
    const isStar = cls.endsWith('-STAR') || cls.endsWith('-GIANT');
    if (Number.isFinite(hud.science.teqK) && hud.science.teqK > 0) parts.push(`${isStar ? '' : 'Teq '}${Math.round(hud.science.teqK)}K`);
    if (Number.isFinite(hud.science.surfaceG) && hud.science.surfaceG > 0 && hud.science.surfaceG < 1e4) parts.push(`${hud.science.surfaceG >= 10 ? hud.science.surfaceG.toFixed(0) : hud.science.surfaceG.toFixed(1)}g`);
    if (Number.isFinite(hud.science.vEscKmS) && hud.science.vEscKmS > 0) parts.push(`${Math.round(hud.science.vEscKmS)} km/s`);
  }
  return parts.join(' · ');
}

export class AetherHudCanvas {
  readonly canvas: HTMLCanvasElement; readonly texture: THREE.CanvasTexture;
  private readonly isMobile: boolean; private readonly w: number; private readonly h: number;
  private readonly ox: number; private readonly oy: number; private readonly orx: number; private readonly ory: number;
  private readonly ctx: CanvasRenderingContext2D; private readonly cacheCanvas: HTMLCanvasElement; private readonly cacheCtx: CanvasRenderingContext2D;
  private readonly orbitCanvas: HTMLCanvasElement; private readonly orbitCtx: CanvasRenderingContext2D;
  private readonly tmpVec: Vec3d = { x: 0, y: 0, z: 0 }; private readonly tmpProj: [number, number] = [0, 0];
  private readonly el: KeplerElements = { semiMajor: 0, eccentricity: 0, inclination: 0, ascNode: 0, argPeriapsis: 0, meanAnomaly0: 0, omega: 1 };
  private readonly prevKey: HudKey = emptyKey(); private readonly nextKey: HudKey = emptyKey();
  private readonly projectBound: (x: number, y: number, z: number, out: [number, number], scale?: number) => void;
  private acc = MOBILE_DT; private cachedSeed: number | null = null; private logDenom = 1;
  private simTime = 0; private lastDistVal = -1; private lastDistText = '0 U'; private disposed = false;

  constructor() {
    this.isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    this.w = this.isMobile ? MOBILE_W : DESK_W; this.h = this.isMobile ? MOBILE_H : DESK_H;
    this.ox = this.isMobile ? MOBILE_OX : DESK_OX; this.oy = this.isMobile ? MOBILE_OY : DESK_OY;
    this.orx = this.isMobile ? MOBILE_ORX : DESK_ORX; this.ory = this.isMobile ? MOBILE_ORY : DESK_ORY;
    [this.canvas, this.ctx] = makeBuf(this.w, this.h); [this.cacheCanvas, this.cacheCtx] = makeBuf(this.w, this.h); [this.orbitCanvas, this.orbitCtx] = makeBuf(this.w, this.h);
    this.projectBound = (x, y, z, out, scale = 1): void => { this.project(x, y, z, out, scale); };
    // POT (512x256 mobile / 1024x512 desktop) + NoColorSpace + LinearFilter stays safe on Safari WebKit and Mali-G57.
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps = false; this.texture.minFilter = THREE.LinearFilter; this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping; this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.anisotropy = 1; this.texture.colorSpace = THREE.NoColorSpace;
  }

  setAnisotropy(_n: number): void { if (this.texture.anisotropy !== 1) this.texture.anisotropy = 1; }

  update(hud: AetherHudState, elapsed: number, dt: number, force = false): void {
    if (this.disposed) return;
    const safeDt = Math.max(0, Math.min(0.25, dt)), { state, system, warp, grav, speed, btnState, cruise } = hud;
    if (this.cachedSeed !== system.seed) { this.simTime = 0; this.lastDistVal = -1; this.rebuildCache(system); this.cachedSeed = system.seed; force = true; }
    else if (warp.phase === 'idle') this.simTime += safeDt;
    const isCr = cruise?.phase === 'interstellar_cruise', isEx = cruise?.phase === 'system_expand', isW = warp.phase !== 'idle';
    const al = btnState.horizonLocked || state.horizonLocked ? 2 : grav.gravG >= 1.5 || state.gravG >= 1.5 ? 1 : 0;
    const active = isW || isCr || isEx || state.engineOn || state.surgeTimer > 0 || al > 0 || speed.beta > 0.01;
    this.acc += safeDt; if (!force && this.acc < (this.isMobile ? MOBILE_DT : active ? ACTIVE_DT : IDLE_DT)) return; this.acc = 0;
    if (this.lastDistVal < 0 || Math.abs(state.nearestSurfaceDist - this.lastDistVal) > Math.max(1, state.nearestSurfaceDist * 0.005)) {
      this.lastDistVal = state.nearestSurfaceDist; this.lastDistText = fmtDist(state.nearestSurfaceDist);
    }
    const beta = clamp01(speed.beta), expS = isEx ? clamp01(cruise?.expandPos ?? 1) : 1, s = (1 - 0.68 * beta * beta) * expS;
    this.project(state.posX, state.posY, state.posZ, this.tmpProj, s);
    const gravG = grav.visible ? grav.gravG : state.gravG, dvr = grav.radialVelU * KM_PER_U, pHz = al === 2 ? 5.0 : al === 1 ? 3.2 : 0;
    const p01 = al > 0 ? 0.5 + 0.5 * Math.sin(elapsed * pHz * Math.PI * 2) : active ? 0.5 + 0.5 * Math.sin(elapsed * 6) : 0;
    const k = this.nextKey;
    k.seed = system.seed; k.mode = btnState.mode; k.leftKind = btnState.leftKind; k.warpPhase = warp.phase;
    k.warpQ = isW ? Math.round(warp.progress * 50) : -1; k.cruisePhase = cruise?.phase ?? ''; k.cruiseApp = cruise?.approachingName ?? '';
    k.cruiseBadge = cruise?.approachingBadge ?? ''; k.cruiseRec = cruise?.recedingName ?? ''; k.cruiseSkips = cruise?.skipCount ?? 0;
    k.expandQ = isEx ? Math.round(expS * 40) : 40; k.spdText = isW ? '---' : speed.fullText;
    k.showGamma = speed.showGamma || speed.gamma > 1.02; k.gammaQ = k.showGamma ? Math.round(speed.gamma * 100) : 100;
    k.wellName = grav.visible ? grav.bodyName : state.nearestName; k.dvrQ = Math.round(dvr * 10);
    k.etaQ = Math.round(Math.min(9.99, grav.escapeRatio) * 100); k.gravQ = Math.round(gravG * 10);
    k.bhQ = Math.round((isW ? 1 : state.engineOn ? 0.25 + 0.75 * clamp01(state.throttle / MAX_C_FRACTION) : 0.1) * 40);
    k.flags = (state.engineOn ? 1 : 0) | (state.surgeTimer > 0 ? 2 : 0) | (state.horizonLocked ? 4 : 0) | (grav.visible ? 8 : 0);
    k.sciName = state.nearestName; k.sciCls = hud.science.spectralClass; k.sciTeq = Math.round(hud.science.teqK);
    k.distText = this.lastDistText; k.orreryQ = Math.round(s * 60); k.shipX = Math.round(this.tmpProj[0]);
    k.shipY = Math.round(this.tmpProj[1]); k.angleHash = this.angleHash(system); k.alertMode = al;
    k.pulseQ = al > 0 ? Math.round(p01 * 8) : active ? Math.round(p01 * 4) : 0;
    if (!force && eqKey(this.prevKey, k)) return;
    Object.assign(this.prevKey, k);
    if (this.isMobile) drawMobileHud(this.ctx, this.cacheCanvas, this.orbitCanvas, hud, s, gravG, isCr, isW, al, p01, this.simTime, this.tmpVec, this.tmpProj, this.projectBound);
    else this.drawFrame(hud, s, gravG, dvr, isCr, isW, al, p01);
    this.texture.needsUpdate = true;
  }

  private drawFrame(hud: AetherHudState, s: number, gravG: number, dvr: number, isCr: boolean, isW: boolean, al: number, p: number): void {
    const c = this.ctx; c.clearRect(0, 0, DESK_W, DESK_H); c.drawImage(this.cacheCanvas, 0, 0);
    c.save(); c.strokeStyle = al === 2 ? '#ff2230' : al === 1 ? '#ffb020' : '#48c4ff';
    c.globalAlpha = al > 0 ? 0.6 + 0.4 * p : 0.95; c.lineWidth = al > 0 ? 4.5 : 3; c.beginPath();
    c.moveTo(8, 38); c.lineTo(8, 8); c.lineTo(38, 8); c.moveTo(DESK_W - 38, 8); c.lineTo(DESK_W - 8, 8); c.lineTo(DESK_W - 8, 38);
    c.moveTo(8, DESK_H - 38); c.lineTo(8, DESK_H - 8); c.lineTo(38, DESK_H - 8); c.moveTo(DESK_W - 38, DESK_H - 8); c.lineTo(DESK_W - 8, DESK_H - 8); c.lineTo(DESK_W - 8, DESK_H - 38);
    c.stroke(); c.restore();
    if (isCr && hud.cruise) this.drawCruise(hud.cruise);
    else { if (s > 0.01) { c.save(); c.translate(DESK_OX, DESK_OY); c.scale(s, s); c.drawImage(this.orbitCanvas, -DESK_OX, -DESK_OY); c.restore(); } this.drawBodies(hud, s, p, al); }
    this.drawTopBar(hud, dvr, isW, al); this.drawRails(hud, gravG); this.drawStrip(hud, al);
    if (!isW) return;
    const w = hud.warp; c.fillStyle = 'rgba(2,8,18,0.86)'; c.fillRect(312, 224, 400, 92);
    c.strokeStyle = '#38a6ff'; c.lineWidth = 2.5; c.strokeRect(312, 224, 400, 92);
    c.textAlign = 'center'; c.font = `700 22px ${MONO}`; c.fillStyle = '#eef9ff';
    c.fillText(w.phase === 'spool' ? `WARP · ${w.targetGx}·${w.targetGy}·${w.targetGz}` : w.phase === 'tunnel' ? 'HYPERSPACE TRANSIT' : 'ARRIVING · LOCKED', DESK_OX, 262);
    c.fillStyle = 'rgba(16,44,68,0.92)'; c.fillRect(344, 280, 336, 14); c.fillStyle = '#38a6ff'; c.fillRect(344, 280, Math.round(336 * clamp01(w.progress)), 14); c.textAlign = 'left';
  }

  private drawTopBar(hud: AetherHudState, dvr: number, isW: boolean, al: number): void {
    const c = this.ctx, { state, speed, grav, btnState } = hud, alCol = al === 2 ? '#ff2230' : al === 1 ? '#ffb020' : 'rgba(72,196,255,0.28)';
    c.fillStyle = al > 0 ? 'rgba(18,8,8,0.92)' : 'rgba(5,16,28,0.80)'; c.fillRect(16, 12, 992, 70); c.strokeStyle = alCol; c.lineWidth = al > 0 ? 2 : 1.5; c.strokeRect(16, 12, 992, 70);
    const tag = isW ? 'WARP' : btnState.leftKind === 'ESCAPE' ? 'ESCAPE' : btnState.leftKind === 'SURGE' || state.surgeTimer > 0 ? 'SURGE' : state.engineOn ? 'CRUISE' : 'DRIFT';
    const col = tag === 'WARP' ? '#38a6ff' : tag === 'ESCAPE' ? '#ffb020' : tag === 'SURGE' ? '#00e5ff' : tag === 'CRUISE' ? '#ff4452' : '#ffc06a';
    c.fillStyle = tag === 'WARP' ? 'rgba(26,144,255,0.22)' : tag === 'ESCAPE' ? 'rgba(255,176,32,0.24)' : tag === 'SURGE' ? 'rgba(0,229,255,0.20)' : tag === 'CRUISE' ? 'rgba(255,34,48,0.22)' : 'rgba(255,192,106,0.16)';
    c.fillRect(26, 22, 162, 50); c.strokeStyle = col; c.lineWidth = 2; c.strokeRect(26, 22, 162, 50); dot(c, 44, 47, 6.5, col);
    c.font = `700 24px ${SANS}`; c.fillStyle = col; c.fillText(tag, 59, 56);
    if (speed.gamma > 1.02) { c.fillStyle = 'rgba(255,204,92,0.20)'; c.fillRect(196, 26, 98, 42); c.strokeStyle = '#f6c453'; c.lineWidth = 1.6; c.strokeRect(196, 26, 98, 42); c.font = `700 18px ${MONO}`; c.fillStyle = '#ffd978'; c.fillText(`γ ${speed.gamma.toFixed(2)}`, 207, 53); }
    else { c.font = `600 16px ${MONO}`; c.fillStyle = 'rgba(148,188,212,0.58)'; c.fillText('γ 1.00', 206, 53); }
    const gx0 = 308, gwW = 474, eta = Math.max(0, grav.escapeRatio); c.save(); c.globalAlpha = al > 0 ? 1 : state.engineOn || isW || grav.visible ? 1 : 0.62;
    if (al > 0) { c.fillStyle = al === 2 ? 'rgba(42,6,10,0.92)' : 'rgba(34,20,4,0.92)'; c.fillRect(gx0 - 8, 16, gwW + 16, 62); }
    c.font = `700 16px ${MONO}`; c.fillStyle = al === 2 ? '#ffb4ba' : al === 1 ? '#ffd580' : '#8fd4f8'; c.fillText(`WELL: ${(grav.visible ? grav.bodyName : state.nearestName).toUpperCase().slice(0, 14)}`, gx0, 35);
    c.textAlign = 'right'; c.fillStyle = eta >= 1 ? '#7ee8c4' : al === 2 ? '#ff6b72' : '#ffd27d'; c.fillText(`Δvr ${dvr >= 0 ? '+' : ''}${Math.abs(dvr) >= 100 ? Math.round(dvr) : dvr.toFixed(1)} km/s  η ${Math.min(9.99, eta).toFixed(2)} ${dvr >= 0 ? '↗' : '↘'}`, gx0 + gwW, 35);
    c.fillStyle = 'rgba(14,36,56,0.92)'; c.fillRect(gx0, 42, gwW, 18); c.fillStyle = eta >= 1 ? '#48d8a8' : eta >= 0.707 ? '#48c4ff' : al === 2 ? '#ff2230' : '#f2a84b'; c.fillRect(gx0, 42, Math.min(1, eta / MAX_ETA) * gwW, 18);
    c.strokeStyle = '#e8f8ff'; c.lineWidth = 2; c.font = `700 11px ${MONO}`; c.textAlign = 'center';
    for (const tk of [0.707, 1.0]) { const tx = gx0 + (tk / MAX_ETA) * gwW; c.beginPath(); c.moveTo(tx, 39); c.lineTo(tx, 63); c.stroke(); c.fillStyle = 'rgba(210,236,252,0.92)'; c.fillText(tk === 1 ? '1.0' : '0.707', tx, 75); }
    c.restore(); c.font = `700 34px ${MONO}`; c.fillStyle = '#eef9ff'; c.textAlign = 'right'; c.fillText(isW ? '---' : speed.fullText, 994, 59, 200); c.textAlign = 'left';
  }
  private drawRails(hud: AetherHudState, gravG: number): void {
    const c = this.ctx, { state, warp } = hud, rY = 138, rH = 268, bh = warp.phase !== 'idle' ? 1 : state.engineOn ? 0.25 + 0.75 * clamp01(state.throttle / MAX_C_FRACTION) : 0.1, gl = clamp01(gravG / 6);
    c.fillStyle = 'rgba(5,16,28,0.72)'; c.fillRect(16, 90, 64, 360); c.fillRect(944, 90, 64, 360); c.strokeStyle = 'rgba(72,196,255,0.24)'; c.lineWidth = 1.4; c.strokeRect(16, 90, 64, 360); c.strokeRect(944, 90, 64, 360);
    c.textAlign = 'center'; c.font = `700 14px ${MONO}`; c.fillStyle = '#76d2ff'; c.fillText('BH', 48, 110); c.fillText('OUT', 48, 127);
    c.fillStyle = 'rgba(16,44,68,0.88)'; c.fillRect(36, rY, 24, rH);
    const g = c.createLinearGradient(0, rY + rH, 0, rY); g.addColorStop(0, '#ff2230'); g.addColorStop(0.55, '#ff6b4a'); g.addColorStop(1, '#1a90ff');
    c.fillStyle = g; c.fillRect(36, rY + rH - rH * bh, 24, rH * bh); c.strokeStyle = 'rgba(3,10,18,0.68)'; c.lineWidth = 1.5;
    for (let s = 1; s < 8; s++) { const sy = rY + (s / 8) * rH; c.beginPath(); c.moveTo(36, sy); c.lineTo(60, sy); c.stroke(); }
    c.font = `700 15px ${MONO}`; c.fillStyle = '#e0f4ff'; c.fillText(`${Math.round(bh * 100)}%`, 48, 434);
    c.font = `700 14px ${MONO}`; c.fillStyle = gravG >= 4 ? '#ff8a90' : gravG >= 1.5 ? '#ffd27d' : '#76d2ff'; c.fillText('GRAV', 976, 110); c.fillText(`${gravG >= 10 ? gravG.toFixed(0) : gravG.toFixed(1)}g`, 976, 127);
    c.fillStyle = 'rgba(16,44,68,0.88)'; c.fillRect(964, rY, 24, 186); c.fillStyle = gravG >= 4 ? '#ff2230' : gravG >= 1.5 ? '#ffb020' : '#5eead4'; c.fillRect(964, rY + 186 * (1 - gl), 24, 186 * gl);
    c.strokeStyle = 'rgba(72,196,255,0.24)'; c.beginPath(); c.moveTo(954, 340); c.lineTo(998, 340); c.stroke();
    dot(c, 976, 360, 7, '#5eead4'); c.font = `700 12px ${MONO}`; c.fillStyle = '#a8e0ff'; c.fillText('SPR', 976, 382);
    dot(c, 976, 405, 7, '#48c4ff'); c.fillStyle = '#a8e0ff'; c.fillText('HUL', 976, 427); c.fillStyle = '#7ee8c4'; c.fillText('100%', 976, 444); c.textAlign = 'left';
  }
  private drawCruise(cr: NonNullable<AetherHudState['cruise']>): void {
    const c = this.ctx, ox = DESK_OX - 140, oy = DESK_OY + 30, ax = DESK_OX + 120, ay = DESK_OY - 20;
    c.save(); c.setLineDash([8, 6]); c.strokeStyle = 'rgba(72,196,255,0.72)'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(ox, oy); c.lineTo(ax, ay); c.stroke(); c.restore();
    dot(c, ox, oy, 6, '#cbd5e1'); dot(c, ax, ay, 24, 'rgba(56,166,255,0.28)'); dot(c, ax, ay, 8, '#eef9ff');
    c.textAlign = 'center'; c.font = `700 16px ${MONO}`; if (cr.recedingName) { c.fillStyle = '#b4c8d8'; c.fillText(cr.recedingName.slice(0, 14), ox, oy + 28); }
    c.fillStyle = '#eef9ff'; c.fillText([cr.approachingName, cr.approachingBadge].filter(Boolean).join(' · ') || 'NEXT SYSTEM', ax, ay + 40);
    c.font = `700 18px ${MONO}`; c.fillStyle = '#67e8f9'; c.fillText('SLOW <= 0.84c TO DROP', DESK_OX, 424); c.textAlign = 'left';
  }
  private drawBodies(hud: AetherHudState, s: number, p: number, al: number): void {
    const c = this.ctx, { system, state } = hud, sV = Math.max(0.32, Math.min(1, s * 1.4)), dS = Math.max(0.55, Math.min(1, s * 1.25));
    if (system.blackHole) {
      c.strokeStyle = 'rgba(255,196,92,0.88)'; c.lineWidth = 3; c.beginPath(); c.ellipse(DESK_OX, DESK_OY, 30 * sV, 10 * sV, -0.2, 0, Math.PI * 2); c.stroke();
      dot(c, DESK_OX, DESK_OY, 12 * sV, '#02040a'); c.strokeStyle = '#ffdf9e'; c.lineWidth = 2; c.beginPath(); c.arc(DESK_OX, DESK_OY, 13 * sV, 0, Math.PI * 2); c.stroke();
    } else for (let i = 0; i < system.stars.length; i++) {
      const st = system.stars[i]; st.getPosition(this.simTime, this.tmpVec); this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj, s);
      dot(c, this.tmpProj[0], this.tmpProj[1], 32 * sV, rgbCss(st.coronaColor, 0.28)); dot(c, this.tmpProj[0], this.tmpProj[1], 14 * sV, '#ffe7a8');
      c.strokeStyle = rgbCss(st.coreColor, 0.72); c.lineWidth = 1.6; c.beginPath(); c.arc(this.tmpProj[0], this.tmpProj[1], 21 * sV, 0, Math.PI * 2); c.stroke();
    }
    for (let i = 0; i < system.planets.length; i++) {
      const pl = system.planets[i]; pl.getPosition(this.simTime, this.tmpVec); this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj, s);
      const px = this.tmpProj[0], py = this.tmpProj[1], r = (pl.kind === 'gas' ? 8.8 : pl.biome === 'icegiant' ? 7.6 : 5.8) * dS;
      if (pl.ring && s > 0.1) { c.strokeStyle = rgbCss(pl.ring.colorA, 0.8); c.lineWidth = 2; c.beginPath(); c.ellipse(px, py, r * 2.1, r * 0.7, -0.22, 0, Math.PI * 2); c.stroke(); }
      if (pl.name === state.nearestName && s > 0.12) { c.strokeStyle = '#76d2ff'; c.lineWidth = 2; c.beginPath(); c.arc(px, py, r + 7, 0, Math.PI * 2); c.stroke(); }
      dot(c, px, py, r, rgbCss(pl.primaryColor, 1));
    }
    this.project(state.posX, state.posY, state.posZ, this.tmpProj, s);
    c.strokeStyle = al === 2 ? '#ff2230' : al === 1 ? '#ffb020' : '#5eead4'; c.lineWidth = 2.4;
    c.beginPath(); c.arc(this.tmpProj[0], this.tmpProj[1], 10 + 5 * p, 0, Math.PI * 2); c.stroke(); dot(c, this.tmpProj[0], this.tmpProj[1], 3.8, '#eaffff');
  }
  private drawStrip(hud: AetherHudState, al: number): void {
    const c = this.ctx; c.fillStyle = al > 0 ? 'rgba(20,8,8,0.92)' : 'rgba(5,16,28,0.82)'; c.fillRect(16, 458, 992, 44);
    c.strokeStyle = al === 2 ? '#ff2230' : al === 1 ? '#ffb020' : 'rgba(72,196,255,0.28)'; c.lineWidth = 1.4; c.strokeRect(16, 458, 992, 44);
    c.font = `700 18px ${MONO}`; c.fillStyle = '#a8e0ff'; c.textAlign = 'left'; c.fillText(fmtScienceStrip(hud, this.lastDistText), 32, 486, 700);
    c.textAlign = 'right'; c.font = `700 16px ${MONO}`; c.fillStyle = al === 2 ? '#ff8a90' : al === 1 ? '#ffd27d' : '#7ee8c4';
    c.fillText(al === 2 ? 'HORIZON LOCK · AETHER-09' : al === 1 ? 'WELL ALERT · AETHER-09' : 'NAV LOCK · AETHER-09', 992, 486); c.textAlign = 'left';
  }
  private project(x: number, y: number, z: number, out: [number, number], scale = 1): void {
    const r = Math.hypot(x, y, z); if (r < 1e-3 || scale <= 0) { out[0] = this.ox; out[1] = this.oy; return; }
    const norm = Math.min(0.96, Math.log1p(r / LOG_REF) / this.logDenom) * scale, inv = 1 / Math.max(1e-3, Math.hypot(x, z));
    out[0] = this.ox + x * inv * norm * this.orx; out[1] = this.oy + (z * inv * 0.65 - (y / r) * 0.22) * norm * this.ory * 1.45;
  }
  private angleHash(sys: StarSystem): number {
    let h = 0;
    for (let i = 0; i < sys.stars.length; i++) h = (h * 31 + Math.round((sys.stars[i].theta0 + sys.stars[i].omega * this.simTime) * 180)) | 0;
    for (let i = 0; i < sys.planets.length; i++) h = (h * 31 + Math.round((sys.planets[i].meanAnomaly0 + sys.planets[i].omega * this.simTime) * 180)) | 0;
    return h;
  }
  private rebuildCache(sys: StarSystem): void {
    let maxR = Math.max(AU_TO_U * 4, sys.belt.outerR * 1.15);
    for (let i = 0; i < sys.planets.length; i++) maxR = Math.max(maxR, sys.planets[i].semiMajor * (1 + sys.planets[i].eccentricity));
    this.logDenom = Math.log1p((maxR * 1.08) / LOG_REF);
    const c = this.cacheCtx, o = this.orbitCtx;
    if (this.isMobile) drawMobileBackground(c);
    else {
      c.clearRect(0, 0, this.w, this.h); const bg = c.createRadialGradient(512, 256, 40, 512, 256, 560);
      bg.addColorStop(0, 'rgba(7,24,40,0.92)'); bg.addColorStop(0.78, 'rgba(3,10,18,0.89)'); bg.addColorStop(1, 'rgba(3,10,18,0.74)');
      c.fillStyle = bg; c.fillRect(4, 4, DESK_W - 8, DESK_H - 8); c.strokeStyle = 'rgba(72,196,255,0.22)'; c.lineWidth = 1.5; c.strokeRect(5, 5, DESK_W - 10, DESK_H - 10);
      c.strokeStyle = 'rgba(72,196,255,0.08)'; c.lineWidth = 1; c.beginPath();
      for (let gx = 104; gx < 928; gx += 52) { c.moveTo(gx, 92); c.lineTo(gx, 448); } for (let gy = 106; gy < 448; gy += 48) { c.moveTo(92, gy); c.lineTo(932, gy); } c.stroke();
    }
    o.clearRect(0, 0, this.w, this.h); o.strokeStyle = this.isMobile ? 'rgba(72,196,255,0.28)' : 'rgba(72,196,255,0.16)'; o.lineWidth = this.isMobile ? 2 : 1.4;
    o.beginPath(); o.moveTo(this.ox - this.orx, this.oy); o.lineTo(this.ox + this.orx, this.oy); o.moveTo(this.ox, this.oy - this.ory); o.lineTo(this.ox, this.oy + this.ory); o.stroke();
    if (!this.isMobile) {
      const bm = (sys.belt.innerR + sys.belt.outerR) * 0.5, bs = (sys.belt.outerR - sys.belt.innerR) * 0.6; o.fillStyle = 'rgba(186,230,253,0.40)';
      for (let i = 0; i < 42; i++) { const a = (i / 42) * Math.PI * 2, br = bm + ((((i * 37) % 11) / 10) - 0.5) * bs; this.project(Math.cos(a) * br, 0, Math.sin(a) * br, this.tmpProj); o.fillRect(this.tmpProj[0], this.tmpProj[1], 2.2, 2.2); }
    }
    for (let i = 0; i < sys.planets.length; i++) {
      const p = sys.planets[i], hero = p.id === sys.heroPlanetId;
      this.el.semiMajor = p.semiMajor; this.el.eccentricity = p.eccentricity; this.el.inclination = p.inclination; this.el.ascNode = p.ascNode; this.el.argPeriapsis = p.argPeriapsis;
      o.strokeStyle = hero ? 'rgba(118,210,255,0.82)' : this.isMobile ? 'rgba(72,164,220,0.62)' : 'rgba(47,126,176,0.48)'; o.lineWidth = this.isMobile ? (hero ? 3 : 2.2) : (hero ? 2.2 : 1.6); o.beginPath();
      for (let s = 0; s <= SEG; s++) { evalKeplerOrbit(this.el, (s / SEG) * Math.PI * 2, this.tmpVec); this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj); if (s === 0) o.moveTo(this.tmpProj[0], this.tmpProj[1]); else o.lineTo(this.tmpProj[0], this.tmpProj[1]); }
      o.stroke();
    }
  }
  dispose(): void { if (this.disposed) return; this.disposed = true; this.cachedSeed = null; this.cacheCanvas.width = this.cacheCanvas.height = this.orbitCanvas.width = this.orbitCanvas.height = 0; this.texture.dispose(); }
}
