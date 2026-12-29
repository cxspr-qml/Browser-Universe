import { AU_TO_U, MAX_C_FRACTION } from '../../sim/constants';
import type { StarSystem, Vec3d } from '../../types/space';
import type { AetherHudState } from './aetherTypes';

export const MOBILE_W = 512, MOBILE_H = 256, MOBILE_OX = 256, MOBILE_OY = 102, MOBILE_ORX = 76, MOBILE_ORY = 58;
const MAX_ETA = 1.3, PILL_BG = 'rgba(4,12,20,0.88)';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const SANS = 'system-ui, -apple-system, sans-serif';
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const dot = (c: CanvasRenderingContext2D, x: number, y: number, r: number, f: string): void => {
  c.fillStyle = f; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
};
const rgbCss = (rgb: readonly [number, number, number], a = 1): string => {
  const r = Math.round(clamp01(rgb[0]) * 255), g = Math.round(clamp01(rgb[1]) * 255), b = Math.round(clamp01(rgb[2]) * 255);
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
};
function roundPill(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 2): void {
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  c.fillStyle = fill; c.fill(); if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
}
function shortClass(cls: string): string {
  const up = cls.toUpperCase();
  if (!up || up === '—') return 'BODY';
  if (up === 'SINGULARITY') return 'BH';
  if (up.includes('ICE') && up.includes('GIANT')) return 'ICE';
  if (up.includes('GAS') && up.includes('GIANT')) return 'GAS';
  if (up.endsWith('-STAR')) return up.replace('-STAR', '');
  if (up.endsWith('-GIANT')) return up.replace('-GIANT', '');
  return up.slice(0, 5);
}
function fmtCompactDist(d: number): string {
  if (d >= AU_TO_U * 0.1) { const au = d / AU_TO_U; return `${au.toFixed(au >= 10 ? 0 : 1)}AU`; }
  return `${Math.round(Math.max(0, d))}U`;
}
export function fmtMobileStrip(hud: AetherHudState, distOverride?: string): string {
  const rawName = (hud.state.nearestName || hud.system.name || 'TARGET').toUpperCase().trim();
  const tail = ` · ${distOverride ?? fmtCompactDist(hud.state.nearestSurfaceDist)} · ${shortClass(hud.science.spectralClass)}`;
  const name = rawName.slice(0, Math.max(3, 24 - tail.length)).trimEnd();
  return `${name}${tail}`.slice(0, 24);
}
const fmtMobileSpeed = (fullText: string): string => {
  const s = fullText.replace(/\s+/g, '').replace('/s', '').toUpperCase();
  return s.length > 6 ? s.slice(0, 6) : s;
};
export function drawMobileBackground(c: CanvasRenderingContext2D): void {
  c.clearRect(0, 0, MOBILE_W, MOBILE_H);
  roundPill(c, 6, 6, 158, 188, 14, PILL_BG, 'rgba(72,196,255,0.42)', 2);
  roundPill(c, 172, 6, 168, 188, 14, PILL_BG, 'rgba(72,196,255,0.42)', 2);
  roundPill(c, 348, 6, 158, 188, 14, PILL_BG, 'rgba(72,196,255,0.42)', 2);
  roundPill(c, 6, 202, 500, 48, 12, PILL_BG, 'rgba(72,196,255,0.48)', 2);
}

export type MobileProjectFn = (x: number, y: number, z: number, out: [number, number], scale: number) => void;

export function drawMobileHud(
  c: CanvasRenderingContext2D, cacheCanvas: HTMLCanvasElement, orbitCanvas: HTMLCanvasElement,
  hud: AetherHudState, s: number, gravG: number, isCr: boolean, isW: boolean, al: number, p: number,
  simTime: number, tmpVec: Vec3d, tmpProj: [number, number], project: MobileProjectFn,
): void {
  const { state, system, speed, grav, btnState, warp } = hud;
  c.clearRect(0, 0, MOBILE_W, MOBILE_H); c.drawImage(cacheCanvas, 0, 0);
  if (al > 0) {
    c.save(); c.globalAlpha = 0.65 + 0.35 * p;
    roundPill(c, 4, 4, MOBILE_W - 8, MOBILE_H - 8, 16, 'rgba(0,0,0,0)', al === 2 ? '#ff2230' : '#ffb020', 4);
    c.restore();
  }
  // Left zone: 24px mode badge, 56px bold speed, 16px thick WELL bar.
  const tag = isW ? 'WARP' : btnState.leftKind === 'ESCAPE' ? 'ESCAPE' : btnState.leftKind === 'SURGE' || state.surgeTimer > 0 ? 'SURGE' : state.engineOn ? 'CRUISE' : 'DRIFT';
  const col = tag === 'WARP' ? '#38a6ff' : tag === 'ESCAPE' ? '#ffb020' : tag === 'SURGE' ? '#00e5ff' : tag === 'CRUISE' ? '#ff4452' : '#ffc06a';
  roundPill(c, 16, 16, 138, 38, 10, 'rgba(8,22,36,0.92)', col, 2.5);
  c.textAlign = 'center'; c.font = `700 24px ${SANS}`; c.fillStyle = col; c.fillText(tag, 85, 43);
  c.font = `700 56px ${MONO}`; c.fillStyle = '#f2fbff'; c.fillText(isW ? '---' : fmtMobileSpeed(speed.fullText), 85, 118, 142);

  const eta = Math.max(0, grav.escapeRatio);
  c.font = `700 18px ${MONO}`; c.fillStyle = al === 2 ? '#ff8a90' : al === 1 ? '#ffd580' : '#8fd4f8'; c.textAlign = 'left'; c.fillText('WELL', 18, 152);
  c.fillStyle = 'rgba(14,36,56,0.95)'; c.fillRect(16, 162, 138, 16);
  c.fillStyle = eta >= 1 ? '#48d8a8' : eta >= 0.707 ? '#48c4ff' : al === 2 ? '#ff2230' : '#f2a84b';
  c.fillRect(16, 162, Math.round(Math.min(1, eta / MAX_ETA) * 138), 16);

  // Center zone: simplified bold orrery (2-3px rings, 5-8px pips).
  if (isCr && hud.cruise) {
    c.save(); c.setLineDash([7, 5]); c.strokeStyle = '#48c4ff'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(MOBILE_OX - 52, MOBILE_OY + 22); c.lineTo(MOBILE_OX + 46, MOBILE_OY - 18); c.stroke(); c.restore();
    dot(c, MOBILE_OX - 52, MOBILE_OY + 22, 6, '#cbd5e1'); dot(c, MOBILE_OX + 46, MOBILE_OY - 18, 14, 'rgba(56,166,255,0.34)'); dot(c, MOBILE_OX + 46, MOBILE_OY - 18, 7, '#eef9ff');
  } else {
    if (s > 0.01) {
      c.save(); c.beginPath(); c.rect(176, 10, 160, 180); c.clip();
      c.translate(MOBILE_OX, MOBILE_OY); c.scale(s, s); c.drawImage(orbitCanvas, -MOBILE_OX, -MOBILE_OY); c.restore();
    }
    drawMobileBodies(c, system, state.nearestName, state.posX, state.posY, state.posZ, s, p, al, simTime, tmpVec, tmpProj, project);
  }
  // Right zone: 34px key readout (GRAV g / BH %) + 24px status pill.
  const bhPct = Math.round((isW ? 1 : state.engineOn ? 0.25 + 0.75 * clamp01(state.throttle / MAX_C_FRACTION) : 0.1) * 100);
  const showGrav = gravG >= 0.2 || al > 0;
  c.textAlign = 'center'; c.font = `700 20px ${MONO}`; c.fillStyle = al === 2 ? '#ff6b72' : al === 1 ? '#ffd27d' : showGrav ? '#5eead4' : '#76d2ff';
  c.fillText(showGrav ? 'GRAV' : 'BH OUT', 427, 46);
  c.font = `700 34px ${MONO}`; c.fillStyle = '#f2fbff';
  c.fillText(showGrav ? `${gravG >= 10 ? gravG.toFixed(0) : gravG.toFixed(1)}g` : `${bhPct}%`, 427, 94, 140);
  const stText = isW ? 'WARP' : al === 2 ? 'LOCK' : al === 1 ? 'WARN' : state.engineOn ? 'LIVE' : 'SAFE';
  const stCol = isW ? '#38a6ff' : al === 2 ? '#ff2230' : al === 1 ? '#ffb020' : state.engineOn ? '#5eead4' : '#7ee8c4';
  roundPill(c, 362, 134, 130, 44, 10, 'rgba(8,22,36,0.92)', stCol, 2.5);
  c.font = `700 24px ${SANS}`; c.fillStyle = stCol; c.fillText(stText, 427, 165);

  // Bottom strip: ONE 27px bold strip (<= 24 chars).
  c.textAlign = 'center'; c.font = `700 27px ${MONO}`; c.fillStyle = al === 2 ? '#ffb4ba' : al === 1 ? '#ffd580' : '#d8f2ff';
  c.fillText(fmtMobileStrip(hud), MOBILE_OX, 236, 480);

  if (isW) {
    roundPill(c, 96, 62, 320, 82, 14, 'rgba(4,12,24,0.94)', '#38a6ff', 3);
    c.textAlign = 'center'; c.font = `700 24px ${MONO}`; c.fillStyle = '#eef9ff';
    c.fillText(warp.phase === 'spool' ? 'WARP SPOOL' : warp.phase === 'tunnel' ? 'TRANSIT' : 'ARRIVING', MOBILE_OX, 98);
    c.fillStyle = 'rgba(16,44,68,0.92)'; c.fillRect(118, 112, 276, 18);
    c.fillStyle = '#38a6ff'; c.fillRect(118, 112, Math.round(276 * clamp01(warp.progress)), 18);
  }
  c.textAlign = 'left';
}

function drawMobileBodies(
  c: CanvasRenderingContext2D, system: StarSystem, nearestName: string,
  sx: number, sy: number, sz: number, s: number, p: number, al: number,
  simTime: number, tmpVec: Vec3d, tmpProj: [number, number], project: MobileProjectFn,
): void {
  if (system.blackHole) {
    c.strokeStyle = '#ffcb70'; c.lineWidth = 3; c.beginPath(); c.ellipse(MOBILE_OX, MOBILE_OY, 18, 6.5, -0.2, 0, Math.PI * 2); c.stroke();
    dot(c, MOBILE_OX, MOBILE_OY, 7, '#02040a');
  } else for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i]; st.getPosition(simTime, tmpVec); project(tmpVec.x, tmpVec.y, tmpVec.z, tmpProj, s);
    dot(c, tmpProj[0], tmpProj[1], 11, rgbCss(st.coronaColor, 0.36)); dot(c, tmpProj[0], tmpProj[1], 6, '#ffe7a8');
  }
  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i]; pl.getPosition(simTime, tmpVec); project(tmpVec.x, tmpVec.y, tmpVec.z, tmpProj, s);
    const r = pl.kind === 'gas' ? 8 : pl.biome === 'icegiant' ? 6.8 : 5.2;
    if (pl.name === nearestName && s > 0.12) { c.strokeStyle = '#76d2ff'; c.lineWidth = 2.5; c.beginPath(); c.arc(tmpProj[0], tmpProj[1], r + 4.5, 0, Math.PI * 2); c.stroke(); }
    dot(c, tmpProj[0], tmpProj[1], r, rgbCss(pl.primaryColor, 1));
  }
  project(sx, sy, sz, tmpProj, s);
  c.strokeStyle = al === 2 ? '#ff2230' : al === 1 ? '#ffb020' : '#5eead4'; c.lineWidth = 2.6;
  c.beginPath(); c.arc(tmpProj[0], tmpProj[1], 7 + 3 * p, 0, Math.PI * 2); c.stroke(); dot(c, tmpProj[0], tmpProj[1], 3.2, '#eaffff');
}
