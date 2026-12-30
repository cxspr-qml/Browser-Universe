import type { InterstellarRenderState } from '../render/systemNodes';
import type { GalacticSample } from '../types/space';
import { SKIP_INTERVAL_S } from './constants';
import type { InterstellarSnapshot } from './interstellarController';
import { smoothstep } from './math';

export interface CruiseBearing3D {
  x: number;
  y: number;
  z: number;
}

export interface InterstellarCruiseState {
  originDir: CruiseBearing3D;
  targetDir: CruiseBearing3D;
  cruisePos: CruiseBearing3D;
  lastKey: string;
  active: boolean;
}

const PINPOINT_DIST = 24000;
const CRUISE_POS_WRAP = 102400; // Multiple of outerRimField BOX_SIZE (3200) for seamless Float64 modulo wrap.
const VOID_EXIT_END = 0.24;
const VOID_ENTRY_START = 0.76;

export function createInterstellarCruiseState(): InterstellarCruiseState {
  return {
    originDir: { x: 0, y: 0, z: 1 },
    targetDir: { x: 0, y: 0, z: -1 },
    cruisePos: { x: 0, y: 0, z: 0 },
    lastKey: '',
    active: false,
  };
}

export function resetInterstellarCruise(state: InterstellarCruiseState): void {
  state.originDir.x = 0; state.originDir.y = 0; state.originDir.z = 1;
  state.targetDir.x = 0; state.targetDir.y = 0; state.targetDir.z = -1;
  state.cruisePos.x = 0; state.cruisePos.y = 0; state.cruisePos.z = 0;
  state.lastKey = '';
  state.active = false;
}

/**
 * Symmetric exit -> interstellar void -> entry density bell for 0.9c rim asteroids.
 * Returns 1 near System A exit (0) and System B entry (1), fading to 0 across mid-transit void.
 */
export function evalCruiseRimBell(transitT: number, galactic?: GalacticSample): number {
  const t = Number.isFinite(transitT) ? Math.max(0, Math.min(1, transitT)) : 0;
  const exitW = 1 - smoothstep(0.0, VOID_EXIT_END, t);
  const entryW = smoothstep(VOID_ENTRY_START, 1.0, t);
  const bell = Math.max(exitW, entryW);
  if (!galactic) return bell;
  const densityScale = Math.max(0.05, 1 - 0.85 * galactic.voidFactor + 0.35 * galactic.coreDensity);
  return bell * densityScale;
}

/**
 * Computes transit progress in [0, 1] from cruise elapsed time and skip interval.
 */
export function evalCruiseTransitT(cruiseElapsed: number, beta: number): number {
  const safeBeta = Math.max(0.5, Number.isFinite(beta) ? beta : 0.99);
  const interval = Math.max(1, SKIP_INTERVAL_S * (0.99 / safeBeta));
  const m = cruiseElapsed % interval;
  return Math.max(0, Math.min(1, m / interval));
}

function wrapSigned(v: number, period: number): number {
  const r = v % period;
  return r < 0 ? r + period : r;
}

/**
 * Updates fixed 3D origin/target bearings on cruise entry or system skip and integrates Float64 cruisePos.
 */
export function stepInterstellarCruise(
  state: InterstellarCruiseState,
  snap: InterstellarSnapshot,
  vx: number,
  vy: number,
  vz: number,
  speed: number,
  dt: number,
  galactic?: GalacticSample
): number {
  const isRimOrCruise = snap.phase === 'rim_exit' || snap.phase === 'interstellar_cruise';
  if (!isRimOrCruise) {
    state.active = false;
    state.lastKey = '';
    return snap.rimBlend;
  }

  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
  const safeSpd = Math.max(0, Number.isFinite(speed) ? speed : 0);
  // Integrate local displacement in Float64 modulo-wrapped to avoid AU-scale Float32 quantization.
  const stepDist = safeSpd * safeDt * 0.008;
  state.cruisePos.x = wrapSigned(state.cruisePos.x + vx * stepDist, CRUISE_POS_WRAP);
  state.cruisePos.y = wrapSigned(state.cruisePos.y + vy * stepDist, CRUISE_POS_WRAP);
  state.cruisePos.z = wrapSigned(state.cruisePos.z + vz * stepDist, CRUISE_POS_WRAP);

  if (snap.phase === 'rim_exit') {
    state.active = false;
    state.lastKey = '';
    return snap.rimBlend;
  }

  const key = `${snap.receding.seed}:${snap.approaching.seed}:${snap.skipCount}`;
  if (!state.active || key !== state.lastKey) {
    state.active = true;
    state.lastKey = key;
    const len = Math.hypot(vx, vy, vz);
    const nx = len > 1e-4 ? vx / len : 0;
    const ny = len > 1e-4 ? vy / len : 0;
    const nz = len > 1e-4 ? vz / len : -1;
    // Latch fixed world-space bearings so free-look/steering turns naturally across the corridor.
    state.targetDir.x = nx;
    state.targetDir.y = ny;
    state.targetDir.z = nz;
    state.originDir.x = -nx;
    state.originDir.y = -ny;
    state.originDir.z = -nz;
  }

  return evalCruiseRimBell(evalCruiseTransitT(snap.cruiseElapsed, safeSpd / 600000), galactic);
}

export function applyCruisePinpointsFromBearing(
  ir: InterstellarRenderState,
  snap: InterstellarSnapshot,
  cruise: InterstellarCruiseState | undefined,
  fallbackVx: number,
  fallbackVy: number,
  fallbackVz: number
): boolean {
  const isCruise = snap.phase === 'interstellar_cruise';
  ir.hideSystem = isCruise;
  ir.expandPos = snap.ePos;
  ir.expandScale = snap.eScale;
  if (isCruise && ir.cruiseOrigin && ir.cruiseTarget) {
    const ox = cruise?.active ? cruise.originDir.x : -fallbackVx;
    const oy = cruise?.active ? cruise.originDir.y : -fallbackVy;
    const oz = cruise?.active ? cruise.originDir.z : -fallbackVz;
    const tx = cruise?.active ? cruise.targetDir.x : fallbackVx;
    const ty = cruise?.active ? cruise.targetDir.y : fallbackVy;
    const tz = cruise?.active ? cruise.targetDir.z : fallbackVz;
    const rc = snap.receding.coreColor;
    const ac = snap.approaching.coreColor;
    ir.cruiseOrigin.rx = ox * PINPOINT_DIST;
    ir.cruiseOrigin.ry = oy * PINPOINT_DIST;
    ir.cruiseOrigin.rz = oz * PINPOINT_DIST;
    ir.cruiseOrigin.r = rc[0]; ir.cruiseOrigin.g = rc[1]; ir.cruiseOrigin.b = rc[2];
    ir.cruiseTarget.rx = tx * PINPOINT_DIST;
    ir.cruiseTarget.ry = ty * PINPOINT_DIST;
    ir.cruiseTarget.rz = tz * PINPOINT_DIST;
    ir.cruiseTarget.r = ac[0]; ir.cruiseTarget.g = ac[1]; ir.cruiseTarget.b = ac[2];
  }
  return isCruise;
}
