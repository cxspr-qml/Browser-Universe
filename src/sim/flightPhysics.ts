import type { ControlInput, PlanetBody, ShipState, StarSystem, Vec3d } from '../types/space';
import {
  BH_LOCK_RATIO, CRUISE_MAX, SOI_BLEND_INNER, SOI_ORBIT_MULT, SOI_RADIUS_MULT,
  STAR_FLOOR_GIANT_U, STAR_FLOOR_U, SURGE_COOLDOWN_S, SURGE_DURATION_S, SURGE_IMPULSE_U,
  getBiomeCushionRatio,
} from './constants';
import {
  BH_INFALL_FLOOR_RATIO, BH_MU_SCALE, DRAG_ENGINE_OFF, MAX_BANK_RAD, MAX_GRAV_ACCEL, MAX_GRAV_G,
  MAX_LEAD_PITCH_RAD, MAX_LEAD_YAW_RAD, MAX_PITCH_RAD, ONE_G, PITCH_RATE, STAR_HEAT_BAND,
  STAR_MU_SCALE, YAW_RATE, applyPlanetCushion, clampFloor, computeAdaptiveCruiseSpeed,
  computeDragRate, computeTargetCruiseSpeed, createShipStateForSystem,
} from './flightMetrics';
import { rotateByInverseQuat, shapeRadialStick, smoothstep, stepSpring, writeHorizonQuaternion } from './math';

export {
  BH_INFALL_FLOOR_RATIO, BH_MU_SCALE, DRAG_ENGINE_OFF, MAX_BANK_RAD, MAX_GRAV_ACCEL, MAX_GRAV_G,
  MAX_LEAD_PITCH_RAD, MAX_LEAD_YAW_RAD, MAX_PITCH_RAD, ONE_G, PITCH_RATE, STAR_FLOOR_GIANT_U,
  STAR_FLOOR_U, STAR_HEAT_BAND, STAR_MU_SCALE, YAW_RATE, computeAdaptiveCruiseSpeed,
  computeDragRate, computeTargetCruiseSpeed, createShipStateForSystem,
};

const _stick = { x: 0, y: 0 };
const _spring = { value: 0, velocity: 0 };
const _local = { x: 0, y: 0, z: 0 };
const _bp: Vec3d = { x: 0, y: 0, z: 0 };
const _bv: Vec3d = { x: 0, y: 0, z: 0 };
const _curr: Vec3d = { x: 0, y: 0, z: 0 };
const _prev: Vec3d = { x: 0, y: 0, z: 0 };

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
  const targetSpd = computeTargetCruiseSpeed(alt, rawThrottle, state.engineOn, state.cushionActive);
  state.targetSpeed = targetSpd;
  const throttleGoal = surging ? 1 : (state.engineOn ? rawThrottle / 0.99 : 0);
  state.throttleBlend += (throttleGoal - state.throttleBlend) * (1 - Math.exp(-5.0 * dt));

  let tx = fwdX * targetSpd; let ty = fwdY * targetSpd; let tz = fwdZ * targetSpd;
  // Normal 0.99c drive cannot climb out once inside 1.0203 r_s without Escape Surge.
  if (horizonLocked && !surging) {
    const tOut = tx * bhOutX + ty * bhOutY + tz * bhOutZ;
    if (tOut > 0) { tx -= bhOutX * tOut; ty -= bhOutY * tOut; tz -= bhOutZ * tOut; }
  }

  const curSpd = Math.hypot(state.velX, state.velY, state.velZ);
  const dragRate = computeDragRate(state.engineOn, surging, targetSpd, curSpd);
  const damp = Math.exp(-dragRate * dt);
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

  // Non-penetrating photosphere floor scaled up for giants (no heat repulsion blast).
  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i];
    st.getPosition(simTime, _bp);
    const floorU = st.isGiant ? STAR_FLOOR_GIANT_U : STAR_FLOOR_U;
    const safeD = st.radius + floorU;
    if (clampFloor(state, _bp.x, _bp.y, _bp.z, safeD)) {
      cushionActive = true;
      if (floorU < nearestSurf) { nearestSurf = floorU; nearestDist = safeD; nearestName = st.name; }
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
    const minDist = pl.radius * getBiomeCushionRatio(pl.biome);
    if (applyPlanetCushion(state, _bp.x, _bp.y, _bp.z, minDist)) {
      cushionActive = true;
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
