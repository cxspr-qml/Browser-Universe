import type { PlanetBody, Quat, ShipState } from '../types/space';
import { evalBiomeHeight, resolveSurfaceBiome } from './biomeHeight';
import {
  GAS_DIVE_FLOOR_RATIO, LANDING_APPROACH_THROTTLE, LANDING_CAPTURE_RATIO,
  LANDING_PARK_FRICTION, LANDING_PARK_THROTTLE, SURFACE_CLEARANCE_U,
} from './constants';
import { SKIM_PITCH_MAX_RAD, SKIM_PITCH_MIN_RAD, applyLocalTangentYawPitch, applyTangentBank } from './landingTangent';
import { smoothstep } from './math';
import { createPhaseResult, evalSurfacePhase } from './surfacePhase';

export const CAPTURE_NONE = 0;
export const CAPTURE_PARK = 1;
export const CAPTURE_HOVER = 2;
export const CAPTURE_VTOL = 4;

export interface LandingCandidate {
  kind: 'none' | 'planet' | 'moon' | 'star';
  id: string;
  name: string;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  dist: number;
  radius: number;
  surfR: number;
  alt: number;
  captureAlt: number;
  isGas: boolean;
  planet: PlanetBody | null;
  biomeName: string;
}

const _swing: Quat = { x: 0, y: 0, z: 0, w: 1 };
const _tgt: Quat = { x: 0, y: 0, z: 0, w: 1 };
const _yp = { yaw: 0, pitch: 0 };
const _phase = createPhaseResult();

export function createLandingCandidate(): LandingCandidate {
  return {
    kind: 'none', id: '', name: '', cx: 0, cy: 0, cz: 0, nx: 0, ny: 1, nz: 0,
    dist: Number.POSITIVE_INFINITY, radius: 1, surfR: 1, alt: Number.POSITIVE_INFINITY,
    captureAlt: 0, isGas: false, planet: null, biomeName: '',
  };
}
export function resetLandingCandidate(out: LandingCandidate): void {
  out.kind = 'none'; out.id = ''; out.name = '';
  out.dist = Number.POSITIVE_INFINITY; out.alt = Number.POSITIVE_INFINITY;
  out.captureAlt = 0; out.isGas = false; out.planet = null; out.biomeName = '';
}
export function isGasPlanet(planet: Pick<PlanetBody, 'biome' | 'kind'>): boolean {
  return planet.biome === 'gas' || planet.biome === 'icegiant' || planet.kind === 'gas';
}

export function getPlanetContactRadius(planet: PlanetBody, nx: number, ny: number, nz: number): number {
  if (isGasPlanet(planet)) return planet.radius * GAS_DIVE_FLOOR_RATIO;
  return planet.radius + evalBiomeHeight(planet, nx, ny, nz) + SURFACE_CLEARANCE_U;
}

export function considerLandingCandidate(
  out: LandingCandidate, kind: 'planet' | 'moon' | 'star', id: string, name: string,
  cx: number, cy: number, cz: number, nx: number, ny: number, nz: number,
  dist: number, radius: number, surfR: number, isGas: boolean, planet: PlanetBody | null
): void {
  const alt = dist - (isGas ? radius : surfR);
  if (alt >= out.alt) return;
  out.kind = kind; out.id = id; out.name = name;
  out.cx = cx; out.cy = cy; out.cz = cz; out.nx = nx; out.ny = ny; out.nz = nz;
  out.dist = dist; out.radius = radius; out.surfR = surfR; out.alt = alt;
  out.captureAlt = radius * LANDING_CAPTURE_RATIO;
  out.isGas = isGas; out.planet = planet;
  out.biomeName = planet ? resolveSurfaceBiome(planet) : (kind === 'moon' ? 'barren' : '');
}

function normalizeQuat(q: Quat): void {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len > 1e-8) { const inv = 1 / len; q.x *= inv; q.y *= inv; q.z *= inv; q.w *= inv; }
  else { q.x = 0; q.y = 0; q.z = 0; q.w = 1; }
}

/**
 * Shortest-arc slerp rotating local +Y onto outward normal n (belly -Y down)
 * while preserving pilot heading around n.
 */
export function alignBellyDown(q: Quat, nx: number, ny: number, nz: number, alpha: number): void {
  if (alpha <= 0) return;
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const ux = 2 * (x * y - w * z), uy = 1 - 2 * (x * x + z * z), uz = 2 * (y * z + w * x);
  const dot = ux * nx + uy * ny + uz * nz;
  if (dot > 0.99999) return;
  if (dot < -0.99999) {
    const ax = Math.abs(ux) < 0.9 ? 1 : 0, az = 1 - ax;
    const cx = uy * az, cy = uz * ax - ux * az, cz = -uy * ax;
    const cl = Math.hypot(cx, cy, cz) || 1;
    _swing.x = cx / cl; _swing.y = cy / cl; _swing.z = cz / cl; _swing.w = 0;
  } else {
    _swing.x = uy * nz - uz * ny; _swing.y = uz * nx - ux * nz; _swing.z = ux * ny - uy * nx;
    _swing.w = 1 + dot; normalizeQuat(_swing);
  }
  _tgt.x = _swing.w * x + _swing.x * w + _swing.y * z - _swing.z * y;
  _tgt.y = _swing.w * y - _swing.x * z + _swing.y * w + _swing.z * x;
  _tgt.z = _swing.w * z + _swing.x * y - _swing.y * x + _swing.z * w;
  _tgt.w = _swing.w * w - _swing.x * x - _swing.y * y - _swing.z * z;
  normalizeQuat(_tgt);

  let cosT = x * _tgt.x + y * _tgt.y + z * _tgt.z + w * _tgt.w;
  let tx = _tgt.x, ty = _tgt.y, tz = _tgt.z, tw = _tgt.w;
  if (cosT < 0) { cosT = -cosT; tx = -tx; ty = -ty; tz = -tz; tw = -tw; }
  const t = Math.min(1, alpha);
  if (cosT > 0.9995) {
    q.x = x + (tx - x) * t; q.y = y + (ty - y) * t; q.z = z + (tz - z) * t; q.w = w + (tw - w) * t;
  } else {
    const theta0 = Math.acos(Math.min(1, cosT)), sin0 = Math.sin(theta0);
    const s0 = Math.sin((1 - t) * theta0) / sin0, s1 = Math.sin(t * theta0) / sin0;
    q.x = x * s0 + tx * s1; q.y = y * s0 + ty * s1; q.z = z * s0 + tz * s1; q.w = w * s0 + tw * s1;
  }
  normalizeQuat(q);
}

export function extractForwardFromQuat(q: Quat, out: { x: number; y: number; z: number }): void {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  out.x = -2 * (x * z + w * y); out.y = -2 * (y * z - w * x); out.z = -(1 - 2 * (x * x + y * y));
}

export function extractYawPitchFromQuat(q: Quat, out: { yaw: number; pitch: number }): void {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y));
  out.pitch = Math.asin(Math.max(-1, Math.min(1, fy)));
  if (Math.hypot(fx, fz) > 1e-4) out.yaw = Math.atan2(-fx, -fz);
}

export function updateApproachLatch(
  state: ShipState, cand: LandingCandidate, rawThrottle: number, surging: boolean
): boolean {
  if (cand.kind === 'none' || cand.isGas) { state.approachLatched = false; return false; }
  if (cand.alt > cand.captureAlt * 1.15) { state.approachLatched = false; return false; }
  const inCapture = cand.alt <= cand.captureAlt;
  if (inCapture && !state.approachLatched && !surging && rawThrottle > LANDING_APPROACH_THROTTLE) {
    state.approachLatched = true;
    state.dropThrottleTo = LANDING_APPROACH_THROTTLE;
  }
  return inCapture;
}

export function applyLocalYawPitchQuat(q: Quat, dYaw: number, dPitch: number): void {
  if (dYaw !== 0) {
    const hy = dYaw * 0.5, sy = Math.sin(hy), cy = Math.cos(hy);
    const x = q.x, y = q.y, z = q.z, w = q.w;
    q.x = x * cy - z * sy; q.y = y * cy + w * sy; q.z = z * cy + x * sy; q.w = w * cy - y * sy;
  }
  if (dPitch !== 0) {
    const hp = dPitch * 0.5, sp = Math.sin(hp), cp = Math.cos(hp);
    const x = q.x, y = q.y, z = q.z, w = q.w;
    q.x = x * cp + w * sp; q.y = y * cp + z * sp; q.z = z * cp - y * sp; q.w = w * cp - x * sp;
  }
  normalizeQuat(q);
}

export function applyBellyDownIfCaptured(
  state: ShipState, cand: LandingCandidate, inCapture: boolean, prevQ: Quat,
  dYaw: number, dPitch: number, _stickY: number, surging: boolean, _dt: number,
  isLanded = false, parkActive = false, vtolActive = false,
  pitchMinRad = SKIM_PITCH_MIN_RAD, pitchMaxRad = SKIM_PITCH_MAX_RAD, bankRad = 0
): void {
  if (!inCapture || cand.isGas || cand.kind === 'none' || surging) return;
  state.quat.x = prevQ.x; state.quat.y = prevQ.y; state.quat.z = prevQ.z; state.quat.w = prevQ.w;
  const touchLocked = (isLanded || parkActive) && !vtolActive;
  if (touchLocked) {
    applyLocalTangentYawPitch(state.quat, cand.nx, cand.ny, cand.nz, dYaw * 0.65, 0, 0, 0);
    alignBellyDown(state.quat, cand.nx, cand.ny, cand.nz, 1.0);
  } else {
    applyLocalTangentYawPitch(state.quat, cand.nx, cand.ny, cand.nz, dYaw, dPitch, pitchMinRad, pitchMaxRad);
    applyTangentBank(state.quat, cand.nx, cand.ny, cand.nz, bankRad);
  }
  extractYawPitchFromQuat(state.quat, _yp);
  state.yaw = _yp.yaw; state.pitch = _yp.pitch;
}

/**
 * Returns CAPTURE_PARK | CAPTURE_HOVER | CAPTURE_VTOL bitmask (zero allocations).
 */
export function applyCaptureThrustModel(
  cand: LandingCandidate, engineOn: boolean, rawThrottle: number, surging: boolean, stickY: number,
  gx: number, gy: number, gz: number, vel: { x: number; y: number; z: number }, dt: number,
  outG: { x: number; y: number; z: number }
): number {
  outG.x = gx; outG.y = gy; outG.z = gz;
  if (cand.kind === 'none' || cand.isGas) return CAPTURE_NONE;
  const nx = cand.nx, ny = cand.ny, nz = cand.nz;
  const gravN = gx * nx + gy * ny + gz * nz;
  if (!surging && (!engineOn || rawThrottle <= LANDING_PARK_THROTTLE)) return CAPTURE_PARK;

  const isStar = cand.kind === 'star';
  const vtolThreshold = isStar ? 0.495 : LANDING_APPROACH_THROTTLE;
  if (!surging && rawThrottle <= vtolThreshold) {
    const comp = 1 - smoothstep(cand.captureAlt * 0.85, cand.captureAlt, Math.max(0, cand.alt));
    if (gravN < 0) {
      outG.x = gx - nx * gravN * comp; outG.y = gy - ny * gravN * comp; outG.z = gz - nz * gravN * comp;
    }
    const vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if ((vn < 0 && cand.alt < cand.captureAlt * 0.5) || (vn > 0 && stickY <= 0.15)) {
      const damp = 1 - Math.exp(-6.0 * dt);
      vel.x -= nx * vn * damp; vel.y -= ny * vn * damp; vel.z -= nz * vn * damp;
    }
    return CAPTURE_HOVER;
  }

  const liftFrac = surging ? 1.0
    : isStar ? Math.max(0.25, (rawThrottle - 0.45) / 0.54)
      : Math.max(0.15, (rawThrottle - LANDING_APPROACH_THROTTLE) / (0.99 - LANDING_APPROACH_THROTTLE));
  if (gravN < 0) { outG.x = gx - nx * gravN; outG.y = gy - ny * gravN; outG.z = gz - nz * gravN; }
  const liftAccel = Math.max(Math.abs(gravN) * 0.65, 220) * (0.45 + 1.2 * liftFrac);
  vel.x += nx * liftAccel * dt; vel.y += ny * liftAccel * dt; vel.z += nz * liftAccel * dt;
  return CAPTURE_VTOL;
}

export function resolveInelasticContact(
  state: ShipState, cx: number, cy: number, cz: number, minDist: number, parkActive: boolean, dt: number
): boolean {
  const rx = state.posX - cx, ry = state.posY - cy, rz = state.posZ - cz;
  const dist = Math.hypot(rx, ry, rz);
  if (dist >= minDist) return false;
  const ok = dist > 1e-4;
  const nx = ok ? rx / dist : 0, ny = ok ? ry / dist : 1, nz = ok ? rz / dist : 0;
  state.posX = cx + nx * minDist; state.posY = cy + ny * minDist; state.posZ = cz + nz * minDist;
  const vn = state.velX * nx + state.velY * ny + state.velZ * nz;
  if (vn < 0) { state.velX -= nx * vn; state.velY -= ny * vn; state.velZ -= nz * vn; }
  if (parkActive) {
    const f = Math.exp(-LANDING_PARK_FRICTION * dt);
    const vRad = state.velX * nx + state.velY * ny + state.velZ * nz;
    const tx = state.velX - nx * vRad, ty = state.velY - ny * vRad, tz = state.velZ - nz * vRad;
    state.velX = nx * vRad + tx * f; state.velY = ny * vRad + ty * f; state.velZ = nz * vRad + tz * f;
  }
  return true;
}

export function updateSurfacePhaseState(state: ShipState, cand: LandingCandidate, nearestSurf: number): void {
  state.altToSurface = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
  if (cand.kind === 'planet' && cand.planet) {
    const d = Math.hypot(state.posX - cand.cx, state.posY - cand.cy, state.posZ - cand.cz);
    const pAlt = Math.max(0, d - (cand.isGas ? cand.radius : cand.surfR));
    evalSurfacePhase(cand.planet.kind, cand.planet.biome, pAlt, cand.planet.radius, _phase);
    state.surfacePhase = _phase.phase;
    state.inAtmosphere = _phase.atmo01 > 0.01;
    state.inStormDeck = _phase.storm01 > 0.01 || _phase.phase === 'stormDeck' || _phase.phase === 'deepCore';
    state.biomeName = cand.biomeName;
    if (!cand.isGas) state.altToSurface = pAlt;
  } else if (cand.kind === 'moon') {
    const d = Math.hypot(state.posX - cand.cx, state.posY - cand.cy, state.posZ - cand.cz);
    const mAlt = Math.max(0, d - cand.surfR);
    state.surfacePhase = mAlt <= cand.radius * 0.16 ? 'surface' : 'orbit';
    state.inAtmosphere = false; state.inStormDeck = false; state.biomeName = 'barren';
    state.altToSurface = mAlt;
  } else {
    state.surfacePhase = 'orbit'; state.inAtmosphere = false; state.inStormDeck = false; state.biomeName = '';
  }
}
