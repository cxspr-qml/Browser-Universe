import { AU_TO_U } from '../sim/constants';
import type { BodyScienceTelemetry } from '../sim/eclipseMath';
import type { SpeedReadout } from '../sim/speedUnits';
import type { ShipState, StarSystem, Vec3d, WarpSnapshot } from '../types/space';

export const MFD_W = 512, MFD_H = 256, MFD_CX = 293, MFD_CY = 128, MFD_RX = 124, MFD_RY = 80;
export const MFD_TILT_Z = 0.63, MFD_TILT_Y = 0.22, MFD_LOG_REF_U = AU_TO_U * 0.28;

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const LX = 16, LMW = 130, RAIL_L = 152, RAIL_R = 434, RCX = 469;

export interface CockpitCruiseOverlay {
  phase: string; expandPos?: number; approachingName?: string;
  approachingBadge?: string; recedingName?: string; skipCount?: number;
}
export interface MfdFrameContext {
  state: ShipState; system: StarSystem; warp: WarpSnapshot; cruise?: CockpitCruiseOverlay;
  speed: SpeedReadout; distText: string; scienceLine: string; simTime: number;
  orreryScale: number; thrRatio: number; isCruise: boolean; isExpand: boolean;
  isWarping: boolean; isSurge: boolean; isLocked: boolean; isArmed: boolean;
}

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const fmtMfdDist = (d: number): string =>
  d >= AU_TO_U * 0.1
    ? `${(d / AU_TO_U).toFixed(d / AU_TO_U >= 10 ? 1 : 2)} AU`
    : `${Math.round(Math.max(0, d)).toLocaleString('en-US')} U`;

export function fmtScienceLine(sci: BodyScienceTelemetry | null): string {
  if (!sci) return '';
  const parts: string[] = [];
  const cls = sci.spectralClass;
  const isStar = cls.endsWith('-STAR') || cls.endsWith('-GIANT');
  if (cls && cls !== '—') parts.push(cls.slice(0, 11));
  if (Number.isFinite(sci.teqK) && sci.teqK > 0) parts.push(`${isStar ? '' : 'Teq '}${Math.round(sci.teqK)}K`);
  if (Number.isFinite(sci.surfaceG) && sci.surfaceG > 0 && sci.surfaceG < 1e4) {
    parts.push(`${sci.surfaceG >= 10 ? sci.surfaceG.toFixed(0) : sci.surfaceG.toFixed(1)}g`);
  }
  if (Number.isFinite(sci.vEscKmS) && sci.vEscKmS > 0) {
    parts.push(sci.vEscKmS >= 299000 ? 'v_esc c' : `${Math.round(sci.vEscKmS)}km/s`);
  }
  return parts.join(' · ').slice(0, 36);
}

const rgbCss = (rgb: readonly [number, number, number], a = 1): string => {
  const c = (v: number): number => Math.round(clamp01(v) * 255);
  return a >= 1 ? `rgb(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])})` : `rgba(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])},${a})`;
};
const drawText = (ctx: CanvasRenderingContext2D, t: string, x: number, y: number, font: string, fill: string, maxW?: number): void => {
  ctx.font = font; ctx.fillStyle = fill;
  if (maxW !== undefined) ctx.fillText(t, x, y, maxW); else ctx.fillText(t, x, y);
};
const drawBannerPill = (ctx: CanvasRenderingContext2D, text: string, w: number, stroke: string, bg: string, fg: string): void => {
  ctx.fillStyle = bg; ctx.fillRect(MFD_CX - w * 0.5, 192, w, 22);
  ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.strokeRect(MFD_CX - w * 0.5, 192, w, 22);
  ctx.textAlign = 'center'; drawText(ctx, text, MFD_CX, 207, `700 11px ${MONO}`, fg, w - 10);
};

export function drawMfdBackdrop(ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, MFD_W, MFD_H);
  const bg = ctx.createLinearGradient(0, 0, 0, MFD_H);
  bg.addColorStop(0, '#091523'); bg.addColorStop(0.55, '#040b15'); bg.addColorStop(1, '#02070f');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, MFD_W, MFD_H);
  const glow = ctx.createRadialGradient(MFD_CX, MFD_CY, 6, MFD_CX, MFD_CY, 162);
  glow.addColorStop(0, 'rgba(38,84,126,0.34)'); glow.addColorStop(0.6, 'rgba(14,36,58,0.16)'); glow.addColorStop(1, 'rgba(2,7,15,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, MFD_W, MFD_H);
  ctx.strokeStyle = 'rgba(103,232,249,0.42)'; ctx.lineWidth = 2; ctx.strokeRect(7, 7, MFD_W - 14, MFD_H - 14);
  ctx.strokeStyle = 'rgba(125,211,252,0.34)'; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let tx = 32; tx <= MFD_W - 32; tx += 32) { ctx.moveTo(tx, 7); ctx.lineTo(tx, 13); ctx.moveTo(tx, MFD_H - 7); ctx.lineTo(tx, MFD_H - 13); }
  ctx.moveTo(RAIL_L, 18); ctx.lineTo(RAIL_L, MFD_H - 18); ctx.moveTo(RAIL_R, 18); ctx.lineTo(RAIL_R, MFD_H - 18); ctx.stroke();
  ctx.strokeStyle = 'rgba(125,211,252,0.18)'; ctx.lineWidth = 1; ctx.beginPath();
  ctx.moveTo(MFD_CX - MFD_RX - 6, MFD_CY); ctx.lineTo(MFD_CX + MFD_RX + 6, MFD_CY); ctx.moveTo(MFD_CX, MFD_CY - MFD_RY - 4); ctx.lineTo(MFD_CX, MFD_CY + MFD_RY + 4); ctx.stroke();
}

export function drawMfdCruise(ctx: CanvasRenderingContext2D, cruise: CockpitCruiseOverlay): void {
  const ox = MFD_CX - 76, oy = MFD_CY + 22, ax = MFD_CX + 50, ay = MFD_CY - 14;
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(103,232,249,0.68)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ax, ay); ctx.stroke(); ctx.restore();
  ctx.fillStyle = '#cbd5e1'; ctx.beginPath(); ctx.arc(ox, oy, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.textAlign = 'center';
  if (cruise.recedingName) drawText(ctx, cruise.recedingName.slice(0, 12), ox, oy + 19, `700 11px ${MONO}`, '#cbd5e1', 102);
  const g = ctx.createRadialGradient(ax, ay, 2, ax, ay, 28);
  g.addColorStop(0, 'rgba(248,250,252,0.96)'); g.addColorStop(0.28, 'rgba(60,227,240,0.62)'); g.addColorStop(1, 'rgba(60,227,240,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ax, ay, 28, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(ax, ay, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#3ce3f0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(ax, ay, 10.5, 0, Math.PI * 2); ctx.stroke();
  drawText(ctx, ([cruise.approachingName, cruise.approachingBadge].filter(Boolean).join(' · ') || 'NEXT SYSTEM').slice(0, 22), ax, ay + 27, `700 11px ${MONO}`, '#f8fafc', 164);
  if ((cruise.skipCount ?? 0) > 0) drawText(ctx, `SKIP ${cruise.skipCount}`, MFD_CX, MFD_CY + 52, `700 11px ${MONO}`, '#fde68a', 120);
  drawBannerPill(ctx, 'SLOW <= 0.84c TO DROP', 194, '#3ce3f0', 'rgba(8,51,68,0.92)', '#f8fafc');
}

export function drawMfdBodies(
  ctx: CanvasRenderingContext2D, f: MfdFrameContext,
  project: (x: number, y: number, z: number, out: [number, number], scale: number) => void,
  tmpVec: Vec3d, tmpProj: [number, number],
): void {
  const { system, state, simTime, orreryScale } = f;
  const sVis = Math.max(0.3, Math.min(1, orreryScale * 1.6));
  if (system.blackHole) {
    ctx.strokeStyle = 'rgba(253,230,138,0.92)'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.ellipse(MFD_CX, MFD_CY, 15 * sVis, 5.5 * sVis, -0.22, 0, Math.PI * 2); ctx.stroke();
    const g = ctx.createRadialGradient(MFD_CX, MFD_CY, 3 * sVis, MFD_CX, MFD_CY, 17 * sVis);
    g.addColorStop(0, 'rgba(255,220,145,0.92)'); g.addColorStop(0.55, 'rgba(245,130,32,0.32)'); g.addColorStop(1, 'rgba(245,130,32,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(MFD_CX, MFD_CY, 17 * sVis, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#02040a'; ctx.beginPath(); ctx.arc(MFD_CX, MFD_CY, 5.4 * sVis, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(254,243,199,0.92)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(MFD_CX, MFD_CY, (system.blackHole.discInnerR > 0 ? 5.8 : 5.4) * sVis, 0, Math.PI * 2); ctx.stroke();
  } else {
    const hr = (system.stars.length > 1 ? 15 : 22) * sVis, cr = (system.stars.length > 1 ? 4.0 : 5.4) * sVis;
    for (let i = 0; i < system.stars.length; i++) {
      const star = system.stars[i]; star.getPosition(simTime, tmpVec); project(tmpVec.x, tmpVec.y, tmpVec.z, tmpProj, orreryScale);
      const sx = tmpProj[0], sy = tmpProj[1], g = ctx.createRadialGradient(sx, sy, 1, sx, sy, Math.max(2, hr));
      g.addColorStop(0, '#fffdf2'); g.addColorStop(0.28, rgbCss(star.coreColor, 0.96));
      g.addColorStop(0.62, rgbCss(star.coronaColor, 0.42)); g.addColorStop(1, rgbCss(star.coronaColor, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, hr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fffef7'; ctx.beginPath(); ctx.arc(sx, sy, cr, 0, Math.PI * 2); ctx.fill();
    }
  }
  const dotScale = Math.max(0.48, Math.min(1, orreryScale * 1.4));
  for (let i = 0; i < system.planets.length; i++) {
    const p = system.planets[i]; p.getPosition(simTime, tmpVec); project(tmpVec.x, tmpVec.y, tmpVec.z, tmpProj, orreryScale);
    const px = tmpProj[0], py = tmpProj[1], dotR = (p.kind === 'gas' ? 4.6 : p.biome === 'icegiant' ? 4.0 : 3.1) * dotScale;
    if (p.ring && orreryScale > 0.1) {
      ctx.strokeStyle = rgbCss(p.ring.colorA, 0.85); ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(px, py, dotR * 2.1, dotR * 0.72, -0.25, 0, Math.PI * 2); ctx.stroke();
    }
    if (p.name === state.nearestName && orreryScale > 0.12) {
      ctx.strokeStyle = '#3ce3f0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, dotR + 4.2, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = rgbCss(p.primaryColor, 1); ctx.beginPath(); ctx.arc(px, py, dotR, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(248,250,252,0.58)'; ctx.beginPath(); ctx.arc(px - dotR * 0.25, py - dotR * 0.25, dotR * 0.35, 0, Math.PI * 2); ctx.fill();
  }
  project(state.posX, state.posY, state.posZ, tmpProj, orreryScale);
  ctx.save(); ctx.translate(tmpProj[0], tmpProj[1]); ctx.rotate(Math.atan2(-Math.cos(state.yaw) * MFD_TILT_Z, -Math.sin(state.yaw)));
  ctx.fillStyle = state.horizonLocked ? '#fb7185' : '#3ce3f0';
  ctx.beginPath(); ctx.moveTo(8.5, 0); ctx.lineTo(-5, -4.5); ctx.lineTo(-2.6, 0); ctx.lineTo(-5, 4.5); ctx.closePath(); ctx.fill(); ctx.restore();
}

export function drawMfdChrome(ctx: CanvasRenderingContext2D, f: MfdFrameContext): void {
  const { state, system, warp, cruise, speed, isCruise, isExpand, isWarping, isSurge, isLocked, isArmed } = f;
  const accent = isLocked ? '#fb7185' : isWarping || isSurge || isCruise ? '#3ce3f0' : state.engineOn ? '#fde68a' : '#7dd3fc';
  ctx.strokeStyle = accent; ctx.lineWidth = 2.5;
  const c = 14; ctx.beginPath();
  ctx.moveTo(7, 7 + c); ctx.lineTo(7, 7); ctx.lineTo(7 + c, 7); ctx.moveTo(MFD_W - 7 - c, 7); ctx.lineTo(MFD_W - 7, 7); ctx.lineTo(MFD_W - 7, 7 + c);
  ctx.moveTo(7, MFD_H - 7 - c); ctx.lineTo(7, MFD_H - 7); ctx.lineTo(7 + c, MFD_H - 7); ctx.moveTo(MFD_W - 7 - c, MFD_H - 7); ctx.lineTo(MFD_W - 7, MFD_H - 7); ctx.lineTo(MFD_W - 7, MFD_H - 7 - c); ctx.stroke();
  ctx.textAlign = 'center';
  drawText(ctx, isCruise ? 'INTERSTELLAR TRANSIT' : 'SYSTEM ORRERY', MFD_CX, 24, `700 11px ${MONO}`, '#bae6fd', 260);
  if (!isCruise && !isWarping && f.scienceLine.length > 0) drawText(ctx, f.scienceLine, MFD_CX, 237, `700 11px ${MONO}`, '#f8fafc', 264);

  ctx.textAlign = 'left';
  const mode = isWarping ? (warp.phase === 'spool' ? 'WARP SPOOL' : warp.phase === 'tunnel' ? 'HYPERSPACE' : 'ARRIVING')
    : isCruise ? 'CRUISE' : isExpand ? 'ARRIVAL' : isSurge ? 'SURGE ACTIVE' : isLocked ? 'HORIZON LOCK' : state.engineOn ? 'ENGINE ON' : 'STANDBY';
  drawText(ctx, mode, LX, 27, `700 12px ${MONO}`, isLocked ? '#fecdd3' : isWarping || isSurge || isCruise ? '#67e8f9' : state.engineOn ? '#fde68a' : '#e2e8f0', LMW);
  ctx.fillStyle = 'rgba(30,41,59,0.95)'; ctx.fillRect(LX, 34, 126, 6);
  ctx.fillStyle = accent; ctx.fillRect(LX, 34, Math.round(126 * (isWarping ? clamp01(warp.progress) : f.thrRatio)), 6);
  const valStr = isWarping ? '---' : speed.valueStr;
  drawText(ctx, valStr, LX, 78, `700 ${valStr.length >= 5 ? 24 : 28}px ${MONO}`, isWarping ? '#a5f3fc' : '#f8fafc', 92);
  drawText(ctx, speed.unit, 112, 76, `700 12px ${MONO}`, '#67e8f9', 36);
  drawText(ctx, state.activeFrame.blend > 0.2 ? 'SOI REL' : 'VELOCITY', LX, 97, `700 11px ${MONO}`, '#cbd5e1', 70);
  if (!isWarping && speed.showGamma) {
    ctx.fillStyle = 'rgba(69,26,3,0.9)'; ctx.fillRect(88, 84, 58, 17);
    ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2; ctx.strokeRect(88, 84, 58, 17);
    ctx.textAlign = 'center'; drawText(ctx, `γ ${speed.gamma >= 10 ? speed.gamma.toFixed(1) : speed.gamma.toFixed(2)}`, 117, 96, `700 11px ${MONO}`, '#fde68a', 52); ctx.textAlign = 'left';
  }
  drawText(ctx, isCruise ? 'APPROACHING' : 'NEAREST', LX, 130, `700 11px ${MONO}`, '#7dd3fc', LMW);
  drawText(ctx, (isCruise ? (cruise?.approachingName ?? 'DEEP SPACE') : state.nearestName).slice(0, 12), LX, 149, `700 13px ${MONO}`, '#f8fafc', LMW);
  drawText(ctx, isCruise ? (cruise?.approachingBadge ?? 'TRANSIT').slice(0, 14) : f.distText, LX, 168, `700 13px ${MONO}`, '#67e8f9', LMW);
  drawText(ctx, `${system.gx}·${system.gy}·${system.gz}`, LX, 217, `700 11px ${MONO}`, '#67e8f9', LMW);
  drawText(ctx, system.name.slice(0, 12), LX, 236, `700 12px ${MONO}`, '#f8fafc', LMW);

  const fillH = Math.round(74 * Math.min(1, state.gravG / 18)), bhR = state.bhRadiusRatio;
  ctx.textAlign = 'center';
  drawText(ctx, 'GRAV', RCX, 27, `700 11px ${MONO}`, '#bae6fd', 60);
  drawText(ctx, state.gravG.toFixed(1), RCX, 50, `700 18px ${MONO}`, state.gravG > 4 ? '#fda4af' : state.gravG > 1.5 ? '#fde68a' : '#f8fafc', 60);
  drawText(ctx, 'G', RCX, 65, `700 11px ${MONO}`, '#cbd5e1', 28);
  ctx.fillStyle = 'rgba(30,41,59,0.95)'; ctx.fillRect(RCX - 6, 73, 12, 74);
  ctx.fillStyle = state.gravG > 4 ? '#fb7185' : state.gravG > 1.5 ? '#fde68a' : '#38bdf8'; ctx.fillRect(RCX - 6, 147 - fillH, 12, fillH);
  drawText(ctx, bhR < 50 ? `${bhR.toFixed(1)}rₛ` : system.badge.slice(0, 7), RCX, 170, `700 11px ${MONO}`, bhR < 50 ? (bhR <= 1.03 ? '#fda4af' : '#fde68a') : '#cbd5e1', 60);
  const pillText = isCruise ? 'CRUISE' : isLocked ? 'LOCK' : isSurge ? 'SURGE' : isArmed ? 'ARMED' : state.starHeat > 0.08 ? 'HEAT' : state.cushionActive ? 'CUSH' : 'NOMINAL';
  const pillFg = isCruise || isSurge ? '#a5f3fc' : isLocked ? '#fecdd3' : isArmed ? '#fde68a' : state.starHeat > 0.08 ? '#fed7aa' : '#f8fafc';
  ctx.fillStyle = isLocked ? 'rgba(225,29,72,0.45)' : isSurge || isCruise ? 'rgba(6,182,212,0.45)' : isArmed ? 'rgba(245,158,11,0.38)' : 'rgba(30,41,59,0.88)';
  ctx.fillRect(RCX - 29, 212, 58, 24); ctx.strokeStyle = pillFg; ctx.lineWidth = 2; ctx.strokeRect(RCX - 29, 212, 58, 24);
  drawText(ctx, pillText, RCX, 228, `700 11px ${MONO}`, pillFg, 52);

  if (!isCruise && (isLocked || isArmed || isSurge)) {
    drawBannerPill(ctx, isSurge ? 'METRIC-BREAK SURGE' : isLocked ? 'HORIZON LOCK · SURGE' : 'SURGE ARMED · 0.99c',
      isLocked ? 196 : 174, isLocked ? '#fb7185' : isSurge ? '#3ce3f0' : '#fde68a',
      isLocked ? 'rgba(136,19,55,0.92)' : isSurge ? 'rgba(8,51,68,0.94)' : 'rgba(69,26,3,0.9)',
      isLocked ? '#ffe4e6' : isSurge ? '#cffafe' : '#fef3c7');
  }
  if (isWarping) {
    ctx.fillStyle = 'rgba(2,8,18,0.82)'; ctx.fillRect(158, 98, 270, 62); ctx.strokeStyle = '#3ce3f0'; ctx.lineWidth = 2; ctx.strokeRect(158, 98, 270, 62);
    ctx.textAlign = 'center'; drawText(ctx, warp.phase === 'spool' ? `WARP · ${warp.targetGx}·${warp.targetGy}·${warp.targetGz}` : warp.phase === 'tunnel' ? 'HYPERSPACE TRANSIT' : 'ARRIVING · LOCKED', MFD_CX, 124, `700 13px ${MONO}`, '#f8fafc', 254);
    ctx.fillStyle = 'rgba(15,23,42,0.95)'; ctx.fillRect(174, 137, 238, 8); ctx.fillStyle = '#3ce3f0'; ctx.fillRect(174, 137, Math.round(238 * clamp01(warp.progress)), 8);
  }
}
