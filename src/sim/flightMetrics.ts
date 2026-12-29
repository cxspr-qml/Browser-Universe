import type { ShipState, StarSystem } from '../types/space';
import {
  ACCEL_RATE, CRUISE_BASE, CRUISE_MAX, CRUISE_SLOPE, DECEL_RATE_LOW, DECEL_REL_INERTIA,
  LANDING_PARK_THROTTLE, LEVER_T_MAX, LEVER_T_MID, LEVER_U_MID,
  STAR_FLOOR_GIANT_U, STAR_FLOOR_U, V_WELL_BASE, V_WELL_CAP, V_WELL_SLOPE,
} from './constants';
import { writeHorizonQuaternion } from './math';

export { STAR_FLOOR_GIANT_U, STAR_FLOOR_U };

export const ONE_G = 14.0;
export const MAX_GRAV_G = 18.0;
export const MAX_GRAV_ACCEL = ONE_G * MAX_GRAV_G;
export const STAR_HEAT_BAND = 120;
export const BH_INFALL_FLOOR_RATIO = 0.78;
export const STAR_MU_SCALE = 6.4e8;
export const BH_MU_SCALE = 6.0e7;
export const DRAG_ENGINE_OFF = 0.06;
export const MAX_PITCH_RAD = (78 * Math.PI) / 180;
export const MAX_BANK_RAD = (18 * Math.PI) / 180;
export const MAX_LEAD_YAW_RAD = (7.5 * Math.PI) / 180;
export const MAX_LEAD_PITCH_RAD = (5.0 * Math.PI) / 180;
export const YAW_RATE = 1.25;
export const PITCH_RATE = 1.05;

export function rawThrottleToU(rawThrottle: number): number {
  const c = Number.isFinite(rawThrottle) ? Math.max(0, Math.min(LEVER_T_MAX, rawThrottle)) : 0;
  if (c <= LEVER_T_MID) return (c / LEVER_T_MID) * LEVER_U_MID;
  return LEVER_U_MID + ((c - LEVER_T_MID) / (LEVER_T_MAX - LEVER_T_MID)) * (1 - LEVER_U_MID);
}

export function computeAdaptiveCruiseSpeed(targetDist: number): number {
  const d = Number.isFinite(targetDist) ? Math.max(0, targetDist) : 0;
  return Math.min(CRUISE_MAX, Math.max(CRUISE_BASE, CRUISE_BASE + CRUISE_SLOPE * d));
}

export function computeTargetCruiseSpeed(
  alt: number, rawThrottle: number, engineOn: boolean, _cushionActive?: boolean
): number {
  if (!engineOn || !Number.isFinite(rawThrottle) || rawThrottle <= LANDING_PARK_THROTTLE) return 0;
  const u = rawThrottleToU(rawThrottle);
  if (u <= 0.03) return 0;
  const safeAlt = Number.isFinite(alt) ? Math.max(0, alt) : 0;
  // Cap gravity-well speed near ~0.10c so the bottom 65% of lever travel stays altitude-aware.
  const vWell = Math.min(V_WELL_CAP, V_WELL_BASE + V_WELL_SLOPE * safeAlt);
  if (u <= LEVER_U_MID) {
    const s = (u - 0.03) / (LEVER_U_MID - 0.03);
    return vWell * s * s;
  }
  const r = (u - LEVER_U_MID) / (1 - LEVER_U_MID);
  return vWell + (CRUISE_MAX - vWell) * Math.pow(r, 1.8);
}

export function computeDragRate(
  engineOn: boolean, surging: boolean, targetSpd: number, curSpd: number
): number {
  if (surging) return ACCEL_RATE;
  if (!engineOn) return DRAG_ENGINE_OFF;
  if (targetSpd < curSpd * 0.985) {
    const curBeta = Math.min(0.99, (curSpd / CRUISE_MAX) * 0.99);
    // Relativistic momentum yields heavier braking at high beta without slowing launch.
    return DECEL_RATE_LOW / (1.0 + DECEL_REL_INERTIA * curBeta * curBeta);
  }
  return ACCEL_RATE;
}

export function clampFloor(
  state: ShipState, cx: number, cy: number, cz: number, safeD: number
): boolean {
  const dx = cx - state.posX; const dy = cy - state.posY; const dz = cz - state.posZ;
  const dist = Math.hypot(dx, dy, dz);
  if (dist >= safeD) return false;
  const ok = dist > 1e-3;
  const nx = ok ? dx / dist : 0; const ny = ok ? dy / dist : 0; const nz = ok ? dz / dist : 1;
  state.posX = cx - nx * safeD; state.posY = cy - ny * safeD; state.posZ = cz - nz * safeD;
  const vn = state.velX * nx + state.velY * ny + state.velZ * nz;
  if (vn > 0) { state.velX -= nx * vn; state.velY -= ny * vn; state.velZ -= nz * vn; }
  return true;
}

export function createShipStateForSystem(system: StarSystem): ShipState {
  const s: ShipState = {
    posX: system.spawnPos.x, posY: system.spawnPos.y, posZ: system.spawnPos.z,
    velX: 0, velY: 0, velZ: 0, relSpeed: 0,
    yaw: system.spawnYaw, pitch: system.spawnPitch,
    bankAngle: 0, bankVel: 0, leadYaw: 0, leadYawVel: 0, leadPitch: 0, leadPitchVel: 0,
    quat: { x: 0, y: 0, z: 0, w: 1 },
    speed: 0, targetSpeed: CRUISE_BASE, throttleBlend: 0, throttle: 0, beta: 0,
    surgeTimer: 0, surgeCooldown: 0, surgeArmed: false,
    horizonLocked: false, bhRadiusRatio: 999, infallDarkness: 0,
    gravPullX: 0, gravPullY: 0, gravPullZ: 0, gravMag: 0, gravG: 0,
    gravLocalX: 0, gravLocalY: 0, gravLocalZ: 0,
    nearestName: system.planets[0]?.name ?? system.name, nearestDistance: 0, nearestSurfaceDist: 0,
    cushionActive: false, starHeat: 0, engineOn: false,
    activeFrame: { bodyId: null, blend: 0, velX: 0, velY: 0, velZ: 0 },
    starLightDirX: -0.4, starLightDirY: 0.2, starLightDirZ: -0.85,
    starLightR: 0.85, starLightG: 0.92, starLightB: 1.0,
    starClass: system.stars[0]?.cls ?? 'BH',
    approachLatched: false,
    dropThrottleTo: -1,
    landedBodyId: null,
    isLanded: false,
    altToSurface: 0,
    surfacePhase: 'orbit',
    inAtmosphere: false,
    inStormDeck: false,
    biomeName: '',
  };
  writeHorizonQuaternion(s.yaw, s.pitch, 0, s.quat);
  return s;
}
