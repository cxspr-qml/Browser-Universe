import type { BhInteriorLayer, BhInteriorState, BlackHoleBody, ShipState, Vec3d } from '../types/space';
import { BH_LOCK_RATIO, GRAV_SOI_STAR_MULT } from './constants';
import { BH_INFALL_FLOOR_RATIO, BH_MU_SCALE, MAX_GRAV_ACCEL, clampFloor } from './flightMetrics';

export const BH_INTERIOR_HOLD_SEC = 0.45;
export const BH_INTERIOR_RADIAL_THRESHOLD = -0.15;
export const BH_ARCHIVE_MAX_D = 0.38;
export const BH_FOLD_MAX_D = 0.72;
export const BH_EJECT_SAFE_RATIO = 3.25;
export const BH_EJECT_DURATION_SEC = 1.4;

const INTERIOR_OUTER_RATIO = 0.92;
const INTERIOR_SPAN_RATIO = 0.58;
const DEPTH_RATE_PER_SEC = 0.28;
const BLEND_IN_RATE = 2.2;
const BLEND_OUT_RATE = 2.5;
const HOLD_DECAY_RATE = 1.5;

const _bhPos: Vec3d = { x: 0, y: 0, z: 0 };

export interface BhFieldResult {
  bhRatio: number; outX: number; outY: number; outZ: number; horizonLocked: boolean;
  gx: number; gy: number; gz: number; accel: number; inGravSoi: boolean;
  nearestSurf: number; nearestDist: number; nearestName: string;
}

export interface BhFloorResult {
  bhRatio: number; clamped: boolean; horizonLocked: boolean;
}

export function createBhFieldResult(): BhFieldResult {
  return {
    bhRatio: 999, outX: 0, outY: 0, outZ: -1, horizonLocked: false,
    gx: 0, gy: 0, gz: 0, accel: 0, inGravSoi: false,
    nearestSurf: Number.POSITIVE_INFINITY, nearestDist: Number.POSITIVE_INFINITY, nearestName: '',
  };
}

export function createBhFloorResult(): BhFloorResult {
  return { bhRatio: 999, clamped: false, horizonLocked: false };
}

export function createBhInteriorState(): BhInteriorState {
  return {
    active: false, layer: 'none', depth01: 0, blend01: 0,
    holdSec: 0, ejecting: false, ejectStartR: 0, ejectProg: 0,
  };
}

export function layerForDepth(depth01: number): Exclude<BhInteriorLayer, 'none'> {
  if (depth01 < BH_ARCHIVE_MAX_D) return 'archive';
  if (depth01 < BH_FOLD_MAX_D) return 'dimensional_fold';
  return 'deep_core';
}

function interiorRadiusForDepth(rs: number, depth01: number): number {
  const d = Number.isFinite(depth01) ? Math.max(0, Math.min(1, depth01)) : 0;
  return Math.max(1e-3, rs * (INTERIOR_OUTER_RATIO - INTERIOR_SPAN_RATIO * d));
}

function ensureInterior(state: ShipState): BhInteriorState {
  if (!state.bhInterior) state.bhInterior = createBhInteriorState();
  return state.bhInterior;
}

function placeAtRadius(
  state: ShipState, cx: number, cy: number, cz: number,
  ox: number, oy: number, oz: number, r: number, rs: number
): void {
  state.posX = cx + ox * r; state.posY = cy + oy * r; state.posZ = cz + oz * r;
  state.velX = 0; state.velY = 0; state.velZ = 0;
  state.bhRadiusRatio = r / rs; state.horizonLocked = false; state.infallDarkness = 1;
}

export function isBhInteriorBlockingFloor(state: ShipState): boolean {
  const bi = state.bhInterior;
  return bi !== undefined && (bi.active || bi.ejecting);
}

export function forceEnterBhInterior(
  state: ShipState, layer: Exclude<BhInteriorLayer, 'none'>, bh?: BlackHoleBody
): void {
  const bi = ensureInterior(state);
  const depth = layer === 'archive' ? 0.19 : layer === 'dimensional_fold' ? 0.55 : 0.86;
  bi.active = true; bi.layer = layer; bi.depth01 = depth; bi.blend01 = 1;
  bi.holdSec = BH_INTERIOR_HOLD_SEC; bi.ejecting = false; bi.ejectStartR = 0; bi.ejectProg = 0;
  state.horizonLocked = false; state.infallDarkness = 1;
  if (!bh) return;
  bh.getPosition(0, _bhPos);
  const rs = Math.max(1e-3, bh.radius);
  const dx = state.posX - _bhPos.x, dy = state.posY - _bhPos.y, dz = state.posZ - _bhPos.z;
  const dist = Math.hypot(dx, dy, dz), ok = Number.isFinite(dist) && dist > 1e-3;
  const ox = ok ? dx / dist : 0, oy = ok ? dy / dist : 0, oz = ok ? dz / dist : 1;
  placeAtRadius(state, _bhPos.x, _bhPos.y, _bhPos.z, ox, oy, oz, interiorRadiusForDepth(rs, depth), rs);
}

export function triggerBhEject(state: ShipState, rs: number): void {
  const bi = ensureInterior(state);
  const safeRs = Number.isFinite(rs) && rs > 1e-3 ? rs : 1;
  const rawR = Math.hypot(state.posX, state.posY, state.posZ);
  const ratioR = Number.isFinite(state.bhRadiusRatio) && state.bhRadiusRatio > 0 && state.bhRadiusRatio < BH_EJECT_SAFE_RATIO
    ? state.bhRadiusRatio * safeRs : rawR;
  const startR = Number.isFinite(ratioR) && ratioR > 1e-3 ? ratioR : safeRs * 0.5;
  bi.ejecting = true; bi.ejectProg = 0;
  bi.ejectStartR = Math.min(startR, safeRs * BH_EJECT_SAFE_RATIO);
  state.horizonLocked = false;
}

export function stepBhInterior(
  state: ShipState, bh: BlackHoleBody, radialThrottle: number, triggerEscape: boolean, dt: number
): void {
  const bi = ensureInterior(state);
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
  const rs = Math.max(1e-3, bh.radius);
  bh.getPosition(0, _bhPos);
  const dx = state.posX - _bhPos.x, dy = state.posY - _bhPos.y, dz = state.posZ - _bhPos.z;
  const dist = Math.hypot(dx, dy, dz), ok = Number.isFinite(dist) && dist > 1e-3;
  const ox = ok ? dx / dist : 0, oy = ok ? dy / dist : 0, oz = ok ? dz / dist : 1;
  const ratio = Number.isFinite(dist) ? dist / rs : 999;
  const radT = Number.isFinite(radialThrottle) ? radialThrottle : 0;

  if (bi.ejecting) {
    bi.ejectProg = Math.min(1, bi.ejectProg + safeDt / BH_EJECT_DURATION_SEC);
    const inv = 1 - bi.ejectProg, ease = 1 - inv * inv * inv;
    const targetR = BH_EJECT_SAFE_RATIO * rs;
    const startR = Number.isFinite(bi.ejectStartR) && bi.ejectStartR > 1e-3 ? bi.ejectStartR : Math.min(dist, rs);
    const rNow = startR + (targetR - startR) * ease;
    state.posX = _bhPos.x + ox * rNow; state.posY = _bhPos.y + oy * rNow; state.posZ = _bhPos.z + oz * rNow;
    const vOut = 120 * inv;
    state.velX = ox * vOut; state.velY = oy * vOut; state.velZ = oz * vOut;
    state.bhRadiusRatio = rNow / rs; state.horizonLocked = false;
    bi.blend01 = Math.max(0, 1 - bi.ejectProg * 1.35);
    if (bi.ejectProg >= 1) {
      bi.ejecting = false; bi.active = false; bi.layer = 'none'; bi.depth01 = 0;
      bi.blend01 = 0; bi.holdSec = 0; bi.ejectProg = 0;
      state.infallDarkness = 0; state.velX = 0; state.velY = 0; state.velZ = 0;
    }
    return;
  }

  if (bi.active) {
    if (triggerEscape) {
      triggerBhEject(state, rs);
      bi.ejectStartR = Number.isFinite(dist) && dist > 1e-3 ? dist : interiorRadiusForDepth(rs, bi.depth01);
      return;
    }
    const nextDepth = bi.depth01 + (-radT) * DEPTH_RATE_PER_SEC * safeDt;
    bi.depth01 = Math.max(0, Math.min(1, Number.isFinite(nextDepth) ? nextDepth : bi.depth01));
    bi.layer = layerForDepth(bi.depth01);
    bi.blend01 = Math.min(1, bi.blend01 + safeDt * BLEND_IN_RATE);
    placeAtRadius(state, _bhPos.x, _bhPos.y, _bhPos.z, ox, oy, oz, interiorRadiusForDepth(rs, bi.depth01), rs);
    return;
  }

  if (triggerEscape) { bi.holdSec = 0; bi.blend01 = Math.max(0, bi.blend01 - safeDt * BLEND_OUT_RATE); return; }
  if (ratio <= BH_LOCK_RATIO + 1e-4 && radT < BH_INTERIOR_RADIAL_THRESHOLD) {
    bi.holdSec += safeDt;
    if (bi.holdSec >= BH_INTERIOR_HOLD_SEC) {
      bi.active = true; bi.ejecting = false; bi.ejectProg = 0; bi.depth01 = 0.05;
      bi.layer = layerForDepth(bi.depth01); bi.blend01 = Math.min(1, Math.max(bi.blend01, 0.25));
      placeAtRadius(state, _bhPos.x, _bhPos.y, _bhPos.z, ox, oy, oz, interiorRadiusForDepth(rs, bi.depth01), rs);
    }
    return;
  }
  bi.holdSec = Math.max(0, bi.holdSec - safeDt * HOLD_DECAY_RATE);
  bi.blend01 = Math.max(0, bi.blend01 - safeDt * BLEND_OUT_RATE);
}

export function evalBlackHoleField(
  bh: BlackHoleBody, state: ShipState, simTime: number, hasStars: boolean, out: BhFieldResult
): void {
  bh.getPosition(simTime, _bhPos);
  const dx = _bhPos.x - state.posX, dy = _bhPos.y - state.posY, dz = _bhPos.z - state.posZ;
  const dist = Math.hypot(dx, dy, dz), rs = bh.radius, ok = dist > 1e-3;
  const nx = ok ? dx / dist : 0, ny = ok ? dy / dist : 0, nz = ok ? dz / dist : 1;
  out.outX = -nx; out.outY = -ny; out.outZ = -nz;
  out.nearestSurf = dist - rs; out.nearestDist = dist; out.nearestName = bh.name;
  if (!hasStars) { state.starLightDirX = ok ? nx : 0; state.starLightDirY = ok ? ny : 0; state.starLightDirZ = ok ? nz : -1; }
  state.starClass = 'BH'; state.starLightR = 1.0; state.starLightG = 0.78; state.starLightB = 0.48;
  out.bhRatio = dist / rs;
  out.horizonLocked = !isBhInteriorBlockingFloor(state) && out.bhRatio <= BH_LOCK_RATIO;
  const eff = Math.max(dist - rs, rs * 0.025);
  const accel = Math.min(MAX_GRAV_ACCEL, (BH_MU_SCALE * bh.mass) / (eff * eff));
  out.inGravSoi = dist < Math.max(GRAV_SOI_STAR_MULT * rs, bh.soiRadius);
  out.gx = nx * accel; out.gy = ny * accel; out.gz = nz * accel; out.accel = accel;
}

export function resolveBlackHoleFloor(
  bh: BlackHoleBody, state: ShipState, simTime: number, out: BhFloorResult
): void {
  bh.getPosition(simTime, _bhPos);
  if (isBhInteriorBlockingFloor(state)) {
    out.clamped = false; out.horizonLocked = false;
    out.bhRatio = Math.hypot(_bhPos.x - state.posX, _bhPos.y - state.posY, _bhPos.z - state.posZ) / bh.radius;
    return;
  }
  if (clampFloor(state, _bhPos.x, _bhPos.y, _bhPos.z, bh.radius * BH_INFALL_FLOOR_RATIO)) {
    out.clamped = true; out.bhRatio = BH_INFALL_FLOOR_RATIO;
  } else {
    out.clamped = false;
    out.bhRatio = Math.hypot(_bhPos.x - state.posX, _bhPos.y - state.posY, _bhPos.z - state.posZ) / bh.radius;
  }
  out.horizonLocked = out.bhRatio <= BH_LOCK_RATIO;
}

export function computeBhRadialThrottle(
  state: ShipState, freezeControls: boolean,
  fwdX: number, fwdY: number, fwdZ: number,
  outX: number, outY: number, outZ: number, effThrottle: number
): number {
  return state.engineOn && !freezeControls
    ? (fwdX * outX + fwdY * outY + fwdZ * outZ) * (effThrottle / 0.99)
    : 0;
}
