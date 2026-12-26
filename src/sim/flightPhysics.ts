import type { ControlInput, PlanetBody, ShipState, StarSystem, Vec3d } from '../types/space';
import { CRUISE_BASE, CRUISE_MAX, CRUISE_SLOPE, SOI_BLEND_INNER, SOI_ORBIT_MULT, SOI_RADIUS_MULT } from './constants';
import { rotateByInverseQuat, shapeRadialStick, smoothstep, stepSpring, writeHorizonQuaternion } from './math';

export const ONE_G = 14.0;
export const MAX_GRAV_G = 2.8;
export const MAX_GRAV_ACCEL = ONE_G * MAX_GRAV_G;
export const CUSHION_RATIO = 1.12;
export const STAR_HEAT_BAND = 120;
export const STAR_MU_SCALE = 3.2e8;
export const BH_MU_SCALE = 6.0e7;
export const DRAG_ENGINE_ON = 1.45;
export const DRAG_ENGINE_OFF = 0.22;
export const MAX_PITCH_RAD = (78 * Math.PI) / 180;
export const MAX_BANK_RAD = (18 * Math.PI) / 180;
export const MAX_LEAD_YAW_RAD = (7.5 * Math.PI) / 180;
export const MAX_LEAD_PITCH_RAD = (5.0 * Math.PI) / 180;
export const YAW_RATE = 1.25;
export const PITCH_RATE = 1.05;

export function computeAdaptiveCruiseSpeed(targetDist: number): number {
  const d = Number.isFinite(targetDist) ? Math.max(0, targetDist) : 0;
  return Math.min(CRUISE_MAX, Math.max(CRUISE_BASE, CRUISE_BASE + CRUISE_SLOPE * d));
}

export function createShipStateForSystem(system: StarSystem): ShipState {
  const s: ShipState = {
    posX: system.spawnPos.x,
    posY: system.spawnPos.y,
    posZ: system.spawnPos.z,
    velX: 0, velY: 0, velZ: 0, relSpeed: 0,
    yaw: system.spawnYaw, pitch: system.spawnPitch,
    bankAngle: 0, bankVel: 0,
    leadYaw: 0, leadYawVel: 0,
    leadPitch: 0, leadPitchVel: 0,
    quat: { x: 0, y: 0, z: 0, w: 1 },
    speed: 0, targetSpeed: CRUISE_BASE, throttleBlend: 0,
    gravPullX: 0, gravPullY: 0, gravPullZ: 0,
    gravMag: 0, gravG: 0,
    gravLocalX: 0, gravLocalY: 0, gravLocalZ: 0,
    nearestName: system.planets[0]?.name ?? system.name,
    nearestDistance: 0, nearestSurfaceDist: 0,
    cushionActive: false, starHeat: 0, engineOn: false,
    activeFrame: { bodyId: null, blend: 0, velX: 0, velY: 0, velZ: 0 },
    starLightDirX: -0.4, starLightDirY: 0.2, starLightDirZ: -0.85,
    starLightR: 0.85, starLightG: 0.92, starLightB: 1.0,
    starClass: system.stars[0]?.cls ?? 'BH',
  };
  writeHorizonQuaternion(s.yaw, s.pitch, 0, s.quat);
  return s;
}

const _stick = { x: 0, y: 0 };
const _spring = { value: 0, velocity: 0 };
const _local = { x: 0, y: 0, z: 0 };
const _bp: Vec3d = { x: 0, y: 0, z: 0 };
const _bv: Vec3d = { x: 0, y: 0, z: 0 };
const _curr: Vec3d = { x: 0, y: 0, z: 0 };
const _prev: Vec3d = { x: 0, y: 0, z: 0 };

export function stepFlightPhysics(
  state: ShipState,
  input: ControlInput,
  system: StarSystem,
  simTime: number,
  rawDt: number,
  freezeControls = false
): void {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (dt <= 0) return;

  if (freezeControls) {
    _stick.x = 0; _stick.y = 0;
  } else {
    shapeRadialStick(input.stickX, input.stickY, _stick);
  }
  state.engineOn = freezeControls ? false : input.engineOn;

  state.yaw -= _stick.x * YAW_RATE * dt;
  state.pitch = Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, state.pitch + _stick.y * PITCH_RATE * dt));

  stepSpring(state.bankAngle, state.bankVel, -_stick.x * MAX_BANK_RAD, 52, 11.5, dt, _spring);
  state.bankAngle = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, _spring.value));
  state.bankVel = _spring.velocity;

  stepSpring(state.leadYaw, state.leadYawVel, -_stick.x * MAX_LEAD_YAW_RAD, 44, 10.5, dt, _spring);
  state.leadYaw = _spring.value; state.leadYawVel = _spring.velocity;
  stepSpring(state.leadPitch, state.leadPitchVel, _stick.y * MAX_LEAD_PITCH_RAD, 44, 10.5, dt, _spring);
  state.leadPitch = _spring.value; state.leadPitchVel = _spring.velocity;

  writeHorizonQuaternion(state.yaw, state.pitch, state.bankAngle, state.quat);

  const cosPitch = Math.cos(state.pitch);
  const fwdX = -Math.sin(state.yaw) * cosPitch;
  const fwdY = Math.sin(state.pitch);
  const fwdZ = -Math.cos(state.yaw) * cosPitch;

  let gx = 0; let gy = 0; let gz = 0;
  let nearestName = system.name;
  let nearestDist = Number.POSITIVE_INFINITY;
  let nearestSurf = Number.POSITIVE_INFINITY;
  let nearestStarDist = Number.POSITIVE_INFINITY;
  let starHeat = 0;
  let cushionActive = false;

  let soiBody: PlanetBody | null = null;
  let soiBlend = 0;

  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i];
    st.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - st.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = st.name; }
    if (dist < nearestStarDist) {
      nearestStarDist = dist;
      const ok = dist > 1e-3;
      state.starLightDirX = ok ? dx / dist : 0; state.starLightDirY = ok ? dy / dist : 0; state.starLightDirZ = ok ? dz / dist : -1;
      state.starLightR = st.lightColor[0]; state.starLightG = st.lightColor[1]; state.starLightB = st.lightColor[2];
      state.starClass = st.cls;
    }
    if (dist > 1) {
      const accel = Math.min(MAX_GRAV_ACCEL, (STAR_MU_SCALE * st.mass) / (dist * dist + st.radius * st.radius * 0.25));
      const inv = 1 / dist;
      gx += dx * inv * accel; gy += dy * inv * accel; gz += dz * inv * accel;
    }
    if (surf < STAR_HEAT_BAND) {
      const h = Math.max(0, Math.min(1, 1 - surf / STAR_HEAT_BAND));
      starHeat = Math.max(starHeat, h);
      const ok = dist > 1e-3;
      const nx = ok ? dx / dist : 0; const ny = ok ? dy / dist : 0; const nz = ok ? dz / dist : 1;
      const push = (18 + h * 110) * h;
      gx -= nx * push; gy -= ny * push; gz -= nz * push;
      if (surf < 18) {
        cushionActive = true;
        const safeD = st.radius + 18;
        state.posX = _bp.x - nx * safeD; state.posY = _bp.y - ny * safeD; state.posZ = _bp.z - nz * safeD;
      }
    }
  }

  if (system.blackHole) {
    const bh = system.blackHole;
    bh.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - bh.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = bh.name; }
    if (system.stars.length === 0) {
      const ok = dist > 1e-3;
      state.starLightDirX = ok ? dx / dist : 0; state.starLightDirY = ok ? dy / dist : 0; state.starLightDirZ = ok ? dz / dist : -1;
    }
    state.starClass = 'BH';
    state.starLightR = 1.0; state.starLightG = 0.78; state.starLightB = 0.48;
    if (dist > 1) {
      const accel = Math.min(MAX_GRAV_ACCEL, (BH_MU_SCALE * bh.mass) / (dist * dist + bh.radius * bh.radius * 0.5));
      const inv = 1 / dist;
      gx += dx * inv * accel; gy += dy * inv * accel; gz += dz * inv * accel;
    }
    if (surf < 160) {
      cushionActive = true;
      const ok = dist > 1e-3;
      const nx = ok ? dx / dist : 0; const ny = ok ? dy / dist : 0; const nz = ok ? dz / dist : 1;
      const safeD = bh.radius + 160;
      state.posX = _bp.x - nx * safeD; state.posY = _bp.y - ny * safeD; state.posZ = _bp.z - nz * safeD;
    }
  }

  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i];
    pl.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - pl.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = pl.name; }

    const rSoi = Math.max(SOI_RADIUS_MULT * pl.radius, SOI_ORBIT_MULT * pl.semiMajor);
    if (dist < rSoi) {
      if (dist > 0.1) {
        const accel = Math.min(MAX_GRAV_ACCEL * 0.75, (pl.mass * 0.45) / (dist * dist + pl.radius * pl.radius * 0.3));
        const inv = 1 / dist;
        gx += dx * inv * accel; gy += dy * inv * accel; gz += dz * inv * accel;
      }
      const blend = 1 - smoothstep(SOI_BLEND_INNER * rSoi, rSoi, dist);
      if (blend > soiBlend) { soiBlend = blend; soiBody = pl; }
    }
  }

  const rawGMag = Math.hypot(gx, gy, gz);
  if (rawGMag > MAX_GRAV_ACCEL) {
    const s = MAX_GRAV_ACCEL / rawGMag;
    gx *= s; gy *= s; gz *= s;
  }

  // Exact analytic frame displacement eliminates Euler drift when orbiting near fast planets.
  const f = state.activeFrame;
  let dispX = 0; let dispY = 0; let dispZ = 0;
  if (soiBody && soiBlend > 0) {
    soiBody.getPosition(simTime, _curr);
    soiBody.getPosition(Math.max(0, simTime - dt), _prev);
    dispX = (_curr.x - _prev.x) * soiBlend; dispY = (_curr.y - _prev.y) * soiBlend; dispZ = (_curr.z - _prev.z) * soiBlend;
    soiBody.getVelocity(simTime, _bv);
    f.bodyId = soiBody.id; f.blend = soiBlend; f.velX = _bv.x; f.velY = _bv.y; f.velZ = _bv.z;
  } else {
    f.bodyId = null; f.blend = 0; f.velX = 0; f.velY = 0; f.velZ = 0;
  }

  const alt = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
  const targetSpd = computeAdaptiveCruiseSpeed(alt);
  state.targetSpeed = targetSpd;
  state.throttleBlend += ((state.engineOn ? 1 : 0) - state.throttleBlend) * (1 - Math.exp(-5.0 * dt));

  const damp = Math.exp(-(state.engineOn ? DRAG_ENGINE_ON : DRAG_ENGINE_OFF) * dt);
  const gain = state.engineOn ? 1 - damp : 0;
  state.velX = state.velX * damp + fwdX * targetSpd * gain + gx * dt;
  state.velY = state.velY * damp + fwdY * targetSpd * gain + gy * dt;
  state.velZ = state.velZ * damp + fwdZ * targetSpd * gain + gz * dt;

  state.posX += state.velX * dt + dispX;
  state.posY += state.velY * dt + dispY;
  state.posZ += state.velZ * dt + dispZ;

  // Non-lethal planetary hover cushion at 1.12 * R.
  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i];
    pl.getPosition(simTime, _bp);
    const minDist = pl.radius * CUSHION_RATIO;
    const rx = state.posX - _bp.x; const ry = state.posY - _bp.y; const rz = state.posZ - _bp.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < minDist) {
      cushionActive = true;
      const ok = dist > 1e-4;
      const nx = ok ? rx / dist : 0; const ny = ok ? ry / dist : 1; const nz = ok ? rz / dist : 0;
      state.posX = _bp.x + nx * minDist; state.posY = _bp.y + ny * minDist; state.posZ = _bp.z + nz * minDist;
      const vn = state.velX * nx + state.velY * ny + state.velZ * nz;
      if (vn < 0) { state.velX -= nx * vn * 1.18; state.velY -= ny * vn * 1.18; state.velZ -= nz * vn * 1.18; }
      if (minDist - pl.radius < nearestSurf) { nearestSurf = minDist - pl.radius; nearestDist = minDist; nearestName = pl.name; }
    }
  }

  state.starHeat = starHeat;
  state.cushionActive = cushionActive;
  state.gravPullX = gx; state.gravPullY = gy; state.gravPullZ = gz;
  state.gravMag = Math.hypot(gx, gy, gz);
  state.gravG = state.gravMag / ONE_G;
  rotateByInverseQuat(gx, gy, gz, state.quat, _local);
  state.gravLocalX = _local.x; state.gravLocalY = _local.y; state.gravLocalZ = _local.z;
  state.relSpeed = Math.hypot(state.velX, state.velY, state.velZ);
  state.speed = Math.hypot(state.velX + f.velX * f.blend, state.velY + f.velY * f.blend, state.velZ + f.velZ * f.blend);
  state.nearestName = nearestName;
  state.nearestDistance = Number.isFinite(nearestDist) ? nearestDist : 0;
  state.nearestSurfaceDist = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
}
