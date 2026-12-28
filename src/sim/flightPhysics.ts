import type { ControlInput, PlanetBody, ShipState, StarSystem, Vec3d } from '../types/space';
import { BH_LOCK_RATIO, CRUISE_BASE, CRUISE_MAX, CRUISE_SLOPE, SOI_BLEND_INNER, SOI_ORBIT_MULT, SOI_RADIUS_MULT, SURGE_COOLDOWN_S, SURGE_DURATION_S, SURGE_IMPULSE_U } from './constants';
import { rotateByInverseQuat, shapeRadialStick, smoothstep, stepSpring, writeHorizonQuaternion } from './math';

export const ONE_G = 14.0;
export const MAX_GRAV_G = 18.0;
export const MAX_GRAV_ACCEL = ONE_G * MAX_GRAV_G;
export const CUSHION_RATIO = 1.12;
export const STAR_HEAT_BAND = 120;
export const STAR_FLOOR_U = 18;
export const BH_INFALL_FLOOR_RATIO = 0.78;
export const STAR_MU_SCALE = 6.4e8;
export const BH_MU_SCALE = 6.0e7;
export const DRAG_ENGINE_ON = 1.2;
export const DRAG_ENGINE_OFF = 0.06;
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

function clampFloor(state: ShipState, cx: number, cy: number, cz: number, safeD: number): boolean {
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

export function stepFlightPhysics(
  state: ShipState, input: ControlInput, system: StarSystem, simTime: number, rawDt: number, freezeControls = false
): void {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (dt <= 0) return;

  if (freezeControls) { _stick.x = 0; _stick.y = 0; } else { shapeRadialStick(input.stickX, input.stickY, _stick); }
  state.engineOn = freezeControls ? false : input.engineOn;

  const rawThrottle = Number.isFinite(input.throttle) ? Math.max(0, Math.min(0.99, input.throttle)) : (state.engineOn ? 0.25 : 0);
  state.throttle = rawThrottle;
  state.surgeCooldown = Math.max(0, state.surgeCooldown - dt);
  state.surgeTimer = Math.max(0, state.surgeTimer - dt);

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
  const fwdX = -Math.sin(state.yaw) * cosPitch; const fwdY = Math.sin(state.pitch); const fwdZ = -Math.cos(state.yaw) * cosPitch;
  let gx = 0; let gy = 0; let gz = 0; let domAccel = 0;
  let domOutX = fwdX; let domOutY = fwdY; let domOutZ = fwdZ;
  let nearestName = system.name; let nearestDist = Number.POSITIVE_INFINITY;
  let nearestSurf = Number.POSITIVE_INFINITY; let nearestStarDist = Number.POSITIVE_INFINITY;
  let starHeat = 0; let cushionActive = false;
  let bhRatio = 999; let bhOutX = 0; let bhOutY = 0; let bhOutZ = -1; let horizonLocked = false;
  let soiBody: PlanetBody | null = null; let soiBlend = 0;

  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i];
    st.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const surf = dist - st.radius;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = st.name; }
    const ok = dist > 1e-3;
    const nx = ok ? dx / dist : 0; const ny = ok ? dy / dist : 0; const nz = ok ? dz / dist : 1;
    if (dist < nearestStarDist) {
      nearestStarDist = dist;
      state.starLightDirX = ok ? nx : 0; state.starLightDirY = ok ? ny : 0; state.starLightDirZ = ok ? nz : -1;
      state.starLightR = st.lightColor[0]; state.starLightG = st.lightColor[1]; state.starLightB = st.lightColor[2];
      state.starClass = st.cls;
    }
    if (dist > 1) {
      const accel = Math.min(MAX_GRAV_ACCEL, (STAR_MU_SCALE * st.mass) / (dist * dist + st.radius * st.radius * 0.25));
      gx += nx * accel; gy += ny * accel; gz += nz * accel;
      if (accel > domAccel) { domAccel = accel; domOutX = -nx; domOutY = -ny; domOutZ = -nz; }
    }
    if (surf < STAR_HEAT_BAND) {
      starHeat = Math.max(starHeat, Math.max(0, Math.min(1, 1 - surf / STAR_HEAT_BAND)));
    }
  }

  if (system.blackHole) {
    const bh = system.blackHole;
    bh.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX; const dy = _bp.y - state.posY; const dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz);
    const rs = bh.radius;
    const surf = dist - rs;
    const ok = dist > 1e-3;
    const nx = ok ? dx / dist : 0; const ny = ok ? dy / dist : 0; const nz = ok ? dz / dist : 1;
    bhOutX = -nx; bhOutY = -ny; bhOutZ = -nz;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = bh.name; }
    if (system.stars.length === 0) {
      state.starLightDirX = ok ? nx : 0; state.starLightDirY = ok ? ny : 0; state.starLightDirZ = ok ? nz : -1;
    }
    state.starClass = 'BH'; state.starLightR = 1.0; state.starLightG = 0.78; state.starLightB = 0.48;
    bhRatio = dist / rs;
    horizonLocked = bhRatio <= BH_LOCK_RATIO;
    // Paczynski-Wiita pseudo-Newtonian potential diverges toward r_s.
    const eff = Math.max(dist - rs, rs * 0.025);
    const accel = Math.min(MAX_GRAV_ACCEL, (BH_MU_SCALE * bh.mass) / (eff * eff));
    gx += nx * accel; gy += ny * accel; gz += nz * accel;
    if (accel > domAccel) { domAccel = accel; domOutX = bhOutX; domOutY = bhOutY; domOutZ = bhOutZ; }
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
        if (accel > domAccel) { domAccel = accel; domOutX = -dx * inv; domOutY = -dy * inv; domOutZ = -dz * inv; }
      }
      const blend = 1 - smoothstep(SOI_BLEND_INNER * rSoi, rSoi, dist);
      if (blend > soiBlend) { soiBlend = blend; soiBody = pl; }
    }
  }

  const rawGMag = Math.hypot(gx, gy, gz);
  if (rawGMag > MAX_GRAV_ACCEL) { const s = MAX_GRAV_ACCEL / rawGMag; gx *= s; gy *= s; gz *= s; }

  state.surgeArmed = (rawThrottle >= 0.985 || horizonLocked) && state.surgeCooldown <= 0;
  if (!freezeControls && input.surgeTrigger && state.surgeArmed && state.surgeTimer <= 0) {
    state.surgeTimer = SURGE_DURATION_S;
    state.surgeCooldown = SURGE_COOLDOWN_S;
    state.surgeArmed = false;
  }
  const surging = state.surgeTimer > 0;

  // Exact analytic frame displacement eliminates Euler drift near fast planets.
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
  const targetSpd = state.engineOn ? computeAdaptiveCruiseSpeed(alt) * (rawThrottle / 0.99) : 0;
  state.targetSpeed = targetSpd;
  const throttleGoal = surging ? 1 : (state.engineOn ? rawThrottle / 0.99 : 0);
  state.throttleBlend += (throttleGoal - state.throttleBlend) * (1 - Math.exp(-5.0 * dt));

  let tx = fwdX * targetSpd; let ty = fwdY * targetSpd; let tz = fwdZ * targetSpd;
  // Normal 0.99c drive cannot climb out once inside 1.0203 r_s without Escape Surge.
  if (horizonLocked && !surging) {
    const tOut = tx * bhOutX + ty * bhOutY + tz * bhOutZ;
    if (tOut > 0) { tx -= bhOutX * tOut; ty -= bhOutY * tOut; tz -= bhOutZ * tOut; }
  }

  const damp = Math.exp(-(state.engineOn || surging ? DRAG_ENGINE_ON : DRAG_ENGINE_OFF) * dt);
  const gain = state.engineOn ? 1 - damp : 0;
  const gScale = surging ? 0.15 : 1.0;
  state.velX = state.velX * damp + tx * gain + gx * gScale * dt;
  state.velY = state.velY * damp + ty * gain + gy * gScale * dt;
  state.velZ = state.velZ * damp + tz * gain + gz * gScale * dt;

  if (surging) {
    const env = Math.max(0.28, Math.sin(Math.PI * (state.surgeTimer / SURGE_DURATION_S)));
    const dv = (SURGE_IMPULSE_U / SURGE_DURATION_S) * env * dt;
    state.velX += domOutX * dv; state.velY += domOutY * dv; state.velZ += domOutZ * dv;
  } else if (horizonLocked) {
    const vOut = state.velX * bhOutX + state.velY * bhOutY + state.velZ * bhOutZ;
    if (vOut > 0) { state.velX -= bhOutX * vOut; state.velY -= bhOutY * vOut; state.velZ -= bhOutZ * vOut; }
  }

  state.posX += state.velX * dt + dispX;
  state.posY += state.velY * dt + dispY;
  state.posZ += state.velZ * dt + dispZ;

  // Non-penetrating star photosphere floor strictly at surf = 18 u (no heat repulsion blast).
  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i];
    st.getPosition(simTime, _bp);
    const safeD = st.radius + STAR_FLOOR_U;
    if (clampFloor(state, _bp.x, _bp.y, _bp.z, safeD)) {
      cushionActive = true;
      if (STAR_FLOOR_U < nearestSurf) { nearestSurf = STAR_FLOOR_U; nearestDist = safeD; nearestName = st.name; }
    }
  }

  // Allow infall down to 0.78 r_s so darkness engulfs the canopy before stopping cleanly.
  if (system.blackHole) {
    const bh = system.blackHole;
    bh.getPosition(simTime, _bp);
    const safeD = bh.radius * BH_INFALL_FLOOR_RATIO;
    if (clampFloor(state, _bp.x, _bp.y, _bp.z, safeD)) {
      cushionActive = true;
      bhRatio = BH_INFALL_FLOOR_RATIO;
    } else {
      bhRatio = Math.hypot(_bp.x - state.posX, _bp.y - state.posY, _bp.z - state.posZ) / bh.radius;
    }
    horizonLocked = bhRatio <= BH_LOCK_RATIO;
  }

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

  state.starHeat = starHeat; state.cushionActive = cushionActive;
  state.horizonLocked = horizonLocked; state.bhRadiusRatio = bhRatio;
  state.infallDarkness = system.blackHole ? 1 - smoothstep(0.92, 1.55, bhRatio) : 0;
  state.gravPullX = gx; state.gravPullY = gy; state.gravPullZ = gz;
  state.gravMag = Math.hypot(gx, gy, gz); state.gravG = state.gravMag / ONE_G;
  rotateByInverseQuat(gx, gy, gz, state.quat, _local);
  state.gravLocalX = _local.x; state.gravLocalY = _local.y; state.gravLocalZ = _local.z;
  state.relSpeed = Math.hypot(state.velX, state.velY, state.velZ);
  state.speed = Math.hypot(state.velX + f.velX * f.blend, state.velY + f.velY * f.blend, state.velZ + f.velZ * f.blend);
  state.beta = Math.min(0.99, ((f.blend > 0.5 ? state.relSpeed : state.speed) / CRUISE_MAX) * 0.99);
  state.nearestName = nearestName;
  state.nearestDistance = Number.isFinite(nearestDist) ? nearestDist : 0;
  state.nearestSurfaceDist = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
}
