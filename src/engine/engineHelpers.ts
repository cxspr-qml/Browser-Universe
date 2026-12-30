import * as THREE from 'three';
import { computeGlareState, type GlareState } from '../render/glareState';
import { computeRelativisticWarpState, type RelativisticWarpState } from '../render/relativisticWarp';
import type { InterstellarRenderState } from '../render/systemRenderer';
import { CRUISE_MAX } from '../sim/constants';
import type { InterstellarSnapshot } from '../sim/interstellarController';
import { applyCruisePinpointsFromBearing, type InterstellarCruiseState } from '../sim/interstellarCruise';
import { detectWormholeCrossing, pairWormholeCoords, WORMHOLE_B0_MIN, type WormholeCrossing } from '../sim/wormholeGen';
import type { ShipState, StarSystem, SystemArchetype, Vec3d, WormholeSpec } from '../types/space';

export { createPlanetPipProjector, projectPlanetPips, type PlanetPipProjector } from './pipProjector';

export interface TelemetryFx { streaksVisible: boolean; rimVisible: boolean; shatterCount: number; }
export interface TelemetryEnv { cdlodNodes: number; stormActive: boolean; dpr: number; debrisCount?: number; debrisVisible?: boolean; }
export interface SurgeDomCache { el: HTMLElement | null; lastArmed: string; lastLock: string; }
export interface WormholeTracker { lastId: string; prevL: number; cross: WormholeCrossing; }

export function createWormholeTracker(): WormholeTracker {
  return { lastId: '', prevL: 0, cross: { crossed: false, exitL: 0 } };
}

export function ensureSystemWormhole(sys: StarSystem): WormholeSpec {
  if (sys.wormhole) return sys.wormhole;
  const dst = pairWormholeCoords(sys.gx, sys.gy, sys.gz);
  const spec: WormholeSpec = {
    id: `wh-lab-${sys.gx}-${sys.gy}-${sys.gz}`,
    b0: WORMHOLE_B0_MIN + 80,
    throatPos: { x: 0, y: 12000, z: -180000 },
    axis: { x: 0, y: 0, z: 1 },
    dstCoords: [dst[0], dst[1], dst[2]] as const,
    seed: sys.seed >>> 0,
    tintA: [0.34, 0.88, 1.0],
    tintB: [0.76, 0.44, 1.0],
  };
  sys.wormhole = spec;
  return spec;
}

export function stepWormholeCrossing(
  tracker: WormholeTracker, wh: WormholeSpec | null | undefined, posX: number, posY: number, posZ: number
): WormholeCrossing | null {
  if (!wh) { tracker.lastId = ''; tracker.prevL = 0; return null; }
  const axLen = Math.max(1e-6, Math.hypot(wh.axis.x, wh.axis.y, wh.axis.z));
  const ax = wh.axis.x / axLen, ay = wh.axis.y / axLen, az = wh.axis.z / axLen;
  const rx = posX - wh.throatPos.x, ry = posY - wh.throatPos.y, rz = posZ - wh.throatPos.z;
  const currL = rx * ax + ry * ay + rz * az;
  if (tracker.lastId !== wh.id) {
    tracker.lastId = wh.id; tracker.prevL = currL;
    return null;
  }
  const radDist = Math.hypot(rx - ax * currL, ry - ay * currL, rz - az * currL);
  detectWormholeCrossing(tracker.prevL, currL, radDist, wh.b0, tracker.cross);
  tracker.prevL = currL;
  return tracker.cross.crossed ? tracker.cross : null;
}

export function placeAtWormholeExit(s: ShipState, wh: WormholeSpec, exitL: number): void {
  const axLen = Math.max(1e-6, Math.hypot(wh.axis.x, wh.axis.y, wh.axis.z));
  const ax = wh.axis.x / axLen, ay = wh.axis.y / axLen, az = wh.axis.z / axLen;
  const safeL = Math.abs(exitL) > 1 ? exitL : wh.b0 * 2.15;
  s.posX = wh.throatPos.x + ax * safeL;
  s.posY = wh.throatPos.y + ay * safeL;
  s.posZ = wh.throatPos.z + az * safeL;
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
