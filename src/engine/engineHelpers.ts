import * as THREE from 'three';
import type { PlanetPipItem } from '../components/PlanetPips';
import { computeGlareState, type GlareState } from '../render/glareState';
import { aberrateDirFwd, computeRelativisticWarpState, type RelativisticWarpState } from '../render/relativisticWarp';
import type { InterstellarRenderState } from '../render/systemRenderer';
import { AU_TO_U, CRUISE_MAX } from '../sim/constants';
import type { InterstellarSnapshot } from '../sim/interstellarController';
import { applyCruisePinpointsFromBearing, type InterstellarCruiseState } from '../sim/interstellarCruise';
import type { ShipState, StarSystem, SystemArchetype, Vec3d } from '../types/space';

export interface TelemetryFx { streaksVisible: boolean; rimVisible: boolean; shatterCount: number; }
export interface TelemetryEnv { cdlodNodes: number; stormActive: boolean; dpr: number; debrisCount?: number; debrisVisible?: boolean; }
export interface SurgeDomCache { el: HTMLElement | null; lastArmed: string; lastLock: string; }
export interface PlanetPipProjector {
  pool: PlanetPipItem[]; clusterPool: PlanetPipItem[]; out: PlanetPipItem[];
  lastSeed: number | null; lastDist: Float64Array; used: Uint8Array; rects: Float32Array;
}

const MAX_PIPS = 10, PIP_PAD_X = 22, PIP_PAD_TOP = 30, CLUSTER_RADIUS_PX = 28;
const PIP_PAD_BOTTOM_MOBILE = 178, PIP_PAD_BOTTOM_WIDE = 148;
const _pipWp: Vec3d = { x: 0, y: 0, z: 0 }, _abDir: Vec3d = { x: 0, y: 0, z: -1 };
const _pipDir = new THREE.Vector3(), _invCamQuat = new THREE.Quaternion();
const _xy: [number, number] = [0, 0];

const formatPipDist = (d: number): string =>
  d >= AU_TO_U * 0.1 ? `${(d / AU_TO_U).toFixed(d / AU_TO_U >= 10 ? 1 : 2)} AU` : `${Math.round(Math.max(0, d)).toLocaleString('en-US')} U`;
const rgbCss = (rgb: readonly [number, number, number]): string => {
  const c = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])})`;
};
const makePip = (): PlanetPipItem => ({ x: 0, y: 0, color: '#94a3b8', label: '', dist: '', offscreen: false, active: false, hideLabel: false, clustered: false, clusterCount: 1 });

export function createPlanetPipProjector(): PlanetPipProjector {
  return {
    pool: Array.from({ length: MAX_PIPS }, makePip), clusterPool: Array.from({ length: MAX_PIPS }, makePip),
    out: [], lastSeed: null, lastDist: new Float64Array(MAX_PIPS).fill(-1),
    used: new Uint8Array(MAX_PIPS), rects: new Float32Array(MAX_PIPS * 4),
  };
}

function projectDir(
  ux: number, uy: number, uz: number, halfW: number, halfH: number, viewW: number, viewH: number,
  cx: number, cy: number, maxRx: number, topR: number, botR: number
): boolean {
  _pipDir.set(ux, uy, uz).applyQuaternion(_invCamQuat);
  let x = cx, y = cy, offscreen = false;
  if (_pipDir.z < -1e-4) {
    x = (_pipDir.x / (-_pipDir.z * halfW) * 0.5 + 0.5) * viewW;
    y = (-_pipDir.y / (-_pipDir.z * halfH) * 0.5 + 0.5) * viewH;
    if (x < PIP_PAD_X || x > viewW - PIP_PAD_X || y < PIP_PAD_TOP || y > cy + botR) offscreen = true;
  } else {
    offscreen = true;
    const len = Math.hypot(_pipDir.x, _pipDir.y), ex = len > 1e-4 ? _pipDir.x / len : 0, ey = len > 1e-4 ? -_pipDir.y / len : 1;
    const rEdge = Math.max(maxRx, topR, botR) * 2;
    x = cx + ex * rEdge; y = cy + ey * rEdge;
  }
  if (offscreen) {
    const rx = x - cx, ry = y - cy;
    const tx = Math.abs(rx) > 1e-4 ? maxRx / Math.abs(rx) : 1e6;
    const ty = ry < -1e-4 ? topR / -ry : ry > 1e-4 ? botR / ry : 1e6;
    const t = Math.min(1, tx, ty);
    x = cx + rx * t; y = cy + ry * t;
  }
  _xy[0] = x; _xy[1] = y;
  return offscreen;
}

function writeLabelRect(item: PlanetPipItem, viewW: number, rects: Float32Array, off: number): void {
  const fullLen = item.clustered
    ? item.label.length + (item.clusterCount && item.clusterCount > 1 ? 3 : 0)
    : item.label.length + (item.active || !item.offscreen ? item.dist.length + 1 : 0);
  const w = Math.max(46, fullLen * 5.6 + (item.clustered ? 16 : 4));
  const x0 = item.x > viewW - 130 ? item.x - 10 - w : item.x + 10;
  rects[off] = x0; rects[off + 1] = item.y - 7; rects[off + 2] = x0 + w; rects[off + 3] = item.y + 7;
}

function clusterAndReject(proj: PlanetPipProjector, count: number, systemName: string, viewW: number): void {
  const { pool, clusterPool, out, used, rects } = proj;
  used.fill(0); out.length = 0; let cSlot = 0;
  for (let i = 0; i < count; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const a = pool[i];
    let cCount = 1, sumX = a.x, sumY = a.y, activeIdx = a.active ? i : -1, minIdx = i, minD = proj.lastDist[i];
    for (let j = i + 1; j < count; j++) {
      if (used[j] || Math.hypot(pool[j].x - a.x, pool[j].y - a.y) > CLUSTER_RADIUS_PX) continue;
      used[j] = 1; cCount++; sumX += pool[j].x; sumY += pool[j].y;
      if (pool[j].active) activeIdx = j;
      if (proj.lastDist[j] < minD) { minD = proj.lastDist[j]; minIdx = j; }
    }
    if (cCount === 1) { out.push(a); continue; }
    const dst = clusterPool[cSlot++], rep = activeIdx >= 0 ? pool[activeIdx] : pool[minIdx];
    dst.x = sumX / cCount; dst.y = sumY / cCount; dst.color = rep.color;
    dst.offscreen = rep.offscreen; dst.active = activeIdx >= 0; dst.hideLabel = false;
    dst.clustered = true; dst.clusterCount = cCount; dst.dist = rep.dist;
    dst.label = `${activeIdx >= 0 ? rep.label : systemName} · ${rep.dist}`;
    out.push(dst);
  }
  let rc = 0;
  for (let i = 0; i < out.length; i++) {
    const it = out[i];
    if (it.active || it.clustered) { writeLabelRect(it, viewW, rects, rc * 4); rc++; }
  }
  for (let i = 0; i < out.length; i++) {
    const it = out[i];
    if (it.active || it.clustered || it.offscreen) continue;
    const o = rc * 4; writeLabelRect(it, viewW, rects, o);
    const x0 = rects[o], y0 = rects[o + 1], x1 = rects[o + 2], y1 = rects[o + 3];
    let hit = false;
    for (let k = 0; k < rc; k++) {
      const b = k * 4;
      if (x0 < rects[b + 2] && x1 > rects[b] && y0 < rects[b + 3] && y1 > rects[b + 1]) { hit = true; break; }
    }
    it.hideLabel = hit;
    if (!hit) rc++;
  }
}

export function projectPlanetPips(
  proj: PlanetPipProjector, system: StarSystem, simTime: number,
  camX: number, camY: number, camZ: number, camera: THREE.PerspectiveCamera,
  viewW: number, viewH: number, nearestName: string,
  warp?: RelativisticWarpState, interstellar?: InterstellarSnapshot, cruise?: InterstellarCruiseState
): PlanetPipItem[] {
  const halfH = Math.tan((camera.fov * Math.PI) / 360), halfW = halfH * Math.max(0.1, camera.aspect);
  const cx = viewW * 0.5, cy = viewH * 0.45, maxRx = Math.max(8, Math.min(cx - PIP_PAD_X, viewW - PIP_PAD_X - cx));
  const topR = Math.max(8, cy - PIP_PAD_TOP), botR = Math.max(8, viewH - (viewW < 640 ? PIP_PAD_BOTTOM_MOBILE : PIP_PAD_BOTTOM_WIDE) - cy);
  _invCamQuat.copy(camera.quaternion).invert();

  if (interstellar?.phase === 'interstellar_cruise') {
    const ox = cruise?.active ? cruise.originDir.x : -(warp ? warp.velDirX : 0);
    const oy = cruise?.active ? cruise.originDir.y : -(warp ? warp.velDirY : 0);
    const oz = cruise?.active ? cruise.originDir.z : -(warp ? warp.velDirZ : -1);
    const tx = cruise?.active ? cruise.targetDir.x : (warp ? warp.velDirX : 0);
    const ty = cruise?.active ? cruise.targetDir.y : (warp ? warp.velDirY : 0);
    const tz = cruise?.active ? cruise.targetDir.z : (warp ? warp.velDirZ : -1);
    const oItem = proj.pool[0], tItem = proj.pool[1];
    oItem.offscreen = projectDir(ox, oy, oz, halfW, halfH, viewW, viewH, cx, cy, maxRx, topR, botR);
    oItem.x = _xy[0]; oItem.y = _xy[1]; oItem.color = rgbCss(interstellar.receding.coreColor);
    oItem.label = interstellar.receding.name; oItem.dist = 'RECEDING';
    oItem.active = false; oItem.hideLabel = false; oItem.clustered = false; oItem.clusterCount = 1;
    tItem.offscreen = projectDir(tx, ty, tz, halfW, halfH, viewW, viewH, cx, cy, maxRx, topR, botR);
    tItem.x = _xy[0]; tItem.y = _xy[1]; tItem.color = rgbCss(interstellar.approaching.coreColor);
    tItem.label = interstellar.approaching.name; tItem.dist = interstellar.approaching.badge || 'AHEAD';
    tItem.active = true; tItem.hideLabel = false; tItem.clustered = false; tItem.clusterCount = 1;
    proj.lastSeed = null; proj.out.length = 0; proj.out.push(oItem, tItem);
    return proj.out;
  }

  const count = Math.min(MAX_PIPS, system.planets.length), ePos = interstellar ? interstellar.ePos : 1;
  if (proj.lastSeed !== system.seed) {
    proj.lastSeed = system.seed;
    for (let i = 0; i < count; i++) {
      const p = system.planets[i];
      proj.pool[i].color = rgbCss(p.primaryColor); proj.pool[i].label = p.name; proj.lastDist[i] = -1;
    }
  }
  const abOn = Boolean(warp && warp.betaVis > 0.001);
  for (let i = 0; i < count; i++) {
    const p = system.planets[i], item = proj.pool[i];
    p.getPosition(simTime, _pipWp);
    const dx = _pipWp.x * ePos - camX, dy = _pipWp.y * ePos - camY, dz = _pipWp.z * ePos - camZ;
    const dist = Math.hypot(_pipWp.x - camX, _pipWp.y - camY, _pipWp.z - camZ);
    let ux = 0, uy = 0, uz = -1;
    if (abOn && warp) { aberrateDirFwd(dx, dy, dz, warp, _abDir); ux = _abDir.x; uy = _abDir.y; uz = _abDir.z; }
    else { const d = Math.hypot(dx, dy, dz), inv = d > 1e-4 ? 1 / d : 1; ux = dx * inv; uy = dy * inv; uz = dz * inv; }
    item.offscreen = projectDir(ux, uy, uz, halfW, halfH, viewW, viewH, cx, cy, maxRx, topR, botR);
    item.x = _xy[0]; item.y = _xy[1]; item.active = p.name === nearestName;
    item.hideLabel = false; item.clustered = false; item.clusterCount = 1;
    if (proj.lastDist[i] < 0 || Math.abs(dist - proj.lastDist[i]) > Math.max(10, dist * 0.005)) {
      proj.lastDist[i] = dist; item.dist = formatPipDist(dist);
    }
  }
  clusterAndReject(proj, count, system.name, viewW);
  return proj.out;
}

export function updateRelativisticWarp(
  system: StarSystem, simTime: number, s: ShipState, scratchWp: Vec3d, out: RelativisticWarpState
): RelativisticWarpState {
  let bhDist = 0, bhRs = 0, bhDirX = 0, bhDirY = 0, bhDirZ = -1;
  if (system.blackHole) {
    system.blackHole.getPosition(simTime, scratchWp);
    const dx = scratchWp.x - s.posX, dy = scratchWp.y - s.posY, dz = scratchWp.z - s.posZ;
    bhDist = Math.hypot(dx, dy, dz); bhRs = system.blackHole.radius;
    if (bhDist > 1e-4) { bhDirX = dx / bhDist; bhDirY = dy / bhDist; bhDirZ = dz / bhDist; }
  }
  return computeRelativisticWarpState(s.velX, s.velY, s.velZ, s.speed, CRUISE_MAX, bhDist, bhRs, bhDirX, bhDirY, bhDirZ, out);
}

export function syncSurgeAttributes(state: ShipState, cache: SurgeDomCache): void {
  if (!cache.el || !cache.el.isConnected) {
    cache.el = document.querySelector<HTMLElement>('[data-surge-control="true"]');
    cache.lastArmed = ''; cache.lastLock = '';
  }
  const el = cache.el; if (!el) return;
  const armed = state.surgeArmed ? 'true' : 'false', lock = state.horizonLocked ? 'true' : 'false';
  if (armed !== cache.lastArmed) { el.setAttribute('data-surge-armed', armed); cache.lastArmed = armed; }
  if (lock !== cache.lastLock) { el.setAttribute('data-horizon-lock', lock); cache.lastLock = lock; }
}

export function applyCruisePinpoints(
  ir: InterstellarRenderState, snap: InterstellarSnapshot, vx: number, vy: number, vz: number, cruise?: InterstellarCruiseState
): boolean { return applyCruisePinpointsFromBearing(ir, snap, cruise, vx, vy, vz); }

export function writeTelemetryDataset(
  system: StarSystem, s: ShipState, warpPhase: string, glare: GlareState,
  landmarks: string[], starHR: number, interstellar?: InterstellarSnapshot, fx?: TelemetryFx, env?: TelemetryEnv
): void {
  const d = document.body.dataset;
  d.state = 'playing'; d.system = `${system.gx},${system.gy},${system.gz}`;
  d.systemName = system.name; d.archetype = system.archetype;
  d.engine = s.engineOn ? 'on' : 'off'; d.warp = warpPhase;
  d.speed = String(Math.round(s.speed)); d.nearest = s.nearestName; d.gravG = s.gravG.toFixed(2);
  d.soi = s.activeFrame.bodyId ?? ''; d.soiBlend = s.activeFrame.blend.toFixed(2);
  d.glare = glare.eGlare.toFixed(2); d.magLimit = glare.magLimit.toFixed(2);
  d.landmarks = landmarks.join(','); d.throttle = s.throttle.toFixed(2); d.beta = s.beta.toFixed(3);
  d.bhRatio = s.bhRadiusRatio.toFixed(3); d.horizonLocked = s.horizonLocked ? 'true' : 'false';
  d.surgeArmed = s.surgeArmed ? 'true' : 'false'; d.surgeActive = s.surgeTimer > 0 ? 'true' : 'false';
  d.starHR = starHR.toFixed(3);
  if (interstellar) {
    d.cruisePhase = interstellar.phase; d.approaching = interstellar.approaching.name;
    d.skipCount = String(interstellar.skipCount); d.expandU = interstellar.expandU.toFixed(2);
  }
  if (fx) {
    d.streaksVisible = fx.streaksVisible ? 'true' : 'false';
    d.rimVisible = fx.rimVisible ? 'true' : 'false'; d.shatterCount = String(fx.shatterCount);
  }
  if (env) {
    d.surfacePhase = s.surfacePhase; d.biomeName = s.biomeName;
    d.isLanded = s.isLanded ? 'true' : 'false'; d.altToSurface = String(Math.round(s.altToSurface));
    d.cdlodNodes = String(env.cdlodNodes); d.stormActive = env.stormActive ? 'true' : 'false'; d.dpr = env.dpr.toFixed(2);
    if (env.debrisCount !== undefined) d.debrisCount = String(env.debrisCount); if (env.debrisVisible !== undefined) d.debrisVisible = env.debrisVisible ? 'true' : 'false';
  }
}

export function scheduleAfterDraw(
  renderer: THREE.WebGLRenderer, isDisposed: () => boolean, setTimer: (id: number) => void, cb: () => void
): void {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (!gl || typeof gl.fenceSync !== 'function') { setTimer(window.setTimeout(cb, 80)); return; }
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  const poll = (): void => {
    if (isDisposed()) { if (sync) gl.deleteSync(sync); return; }
    const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
    if (status === gl.UNSIGNALED) setTimer(window.setTimeout(poll, 5));
    else { if (sync) gl.deleteSync(sync); setTimer(window.setTimeout(cb, 80)); }
  };
  setTimer(window.setTimeout(poll, 5));
}

export function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const info = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(info);
  } catch { return false; }
}

export function readInitialArchetypeOverride(): SystemArchetype | undefined {
  try {
    const p = new URLSearchParams(window.location.search).get('sys');
    if (p === 'single' || p === 'binary' || p === 'blackhole') return p;
  } catch { return undefined; }
  return undefined;
}

export function updateDominantGlare(
  system: StarSystem, simTime: number, shipX: number, shipY: number, shipZ: number,
  camFwd: THREE.Vector3, scratchWp: Vec3d, outStarDir: THREE.Vector3, outGlare: GlareState
): GlareState {
  if (system.stars.length === 0) {
    if (system.blackHole) {
      system.blackHole.getPosition(simTime, scratchWp);
      const dx = scratchWp.x - shipX, dy = scratchWp.y - shipY, dz = scratchWp.z - shipZ, d = Math.hypot(dx, dy, dz);
      if (d > 1e-4) outStarDir.set(dx / d, dy / d, dz / d); else outStarDir.set(0, 0, -1);
    } else outStarDir.set(0, 0, -1);
    return computeGlareState(1, 1, 0, 'BH', 0, outGlare);
  }
  let bestIdx = 0, bestScore = -1, bestDist = 1, bestDx = 0, bestDy = 0, bestDz = -1;
  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i]; st.getPosition(simTime, scratchWp);
    const dx = scratchWp.x - shipX, dy = scratchWp.y - shipY, dz = scratchWp.z - shipZ, d = Math.hypot(dx, dy, dz);
    const score = st.luminosity / Math.max(1, d * d);
    if (score > bestScore) { bestScore = score; bestIdx = i; bestDist = d; bestDx = dx; bestDy = dy; bestDz = dz; }
  }
  if (bestDist > 1e-4) outStarDir.set(bestDx / bestDist, bestDy / bestDist, bestDz / bestDist); else outStarDir.set(0, 0, -1);
  const dom = system.stars[bestIdx];
  return computeGlareState(bestDist, dom.radius, dom.luminosity, dom.cls, camFwd.dot(outStarDir), outGlare);
}
