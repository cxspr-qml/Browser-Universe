import type { ControlInput, OrbitalBody, ShipState, StarSystem, Vec3d } from '../types/space';
import { BH_LOCK_RATIO, CRUISE_MAX, LANDING_PARK_THROTTLE, SOI_BLEND_INNER, SOI_ORBIT_MULT, SOI_RADIUS_MULT, STAR_FLOOR_GIANT_U, STAR_FLOOR_U, SURFACE_CLEARANCE_U, SURGE_COOLDOWN_S, SURGE_DURATION_S, SURGE_IMPULSE_U } from './constants';
import { BH_INFALL_FLOOR_RATIO, BH_MU_SCALE, DRAG_ENGINE_OFF, MAX_BANK_RAD, MAX_GRAV_ACCEL, MAX_GRAV_G, MAX_LEAD_PITCH_RAD, MAX_LEAD_YAW_RAD, MAX_PITCH_RAD, ONE_G, PITCH_RATE, STAR_HEAT_BAND, STAR_MU_SCALE, YAW_RATE, clampFloor, computeAdaptiveCruiseSpeed, computeDragRate, computeTargetCruiseSpeed, createShipStateForSystem } from './flightMetrics';
import { CAPTURE_HOVER, CAPTURE_PARK, CAPTURE_VTOL, alignBellyDown, applyBellyDownIfCaptured, applyCaptureThrustModel, considerLandingCandidate, createLandingCandidate, extractForwardFromQuat, extractYawPitchFromQuat, getPlanetContactRadius, isGasPlanet, resetLandingCandidate, resolveInelasticContact, updateApproachLatch, updateSurfacePhaseState } from './landingPhysics';
import { SKIM_AVOID_PITCH_RAD, SKIM_MAX_BANK_RAD, SKIM_PITCH_MAX_RAD, SKIM_PITCH_MIN_RAD, STELLAR_CUSHION_H, applyLocalTangentYawPitch, buildTangentFrame, clampInwardStellarVel, computeSurfaceLeadGain } from './landingTangent';
import { rotateByInverseQuat, shapeRadialStick, smoothstep, stepSpring, writeHorizonQuaternion } from './math';

export {
  BH_INFALL_FLOOR_RATIO, BH_MU_SCALE, DRAG_ENGINE_OFF, MAX_BANK_RAD, MAX_GRAV_ACCEL, MAX_GRAV_G,
  MAX_LEAD_PITCH_RAD, MAX_LEAD_YAW_RAD, MAX_PITCH_RAD, ONE_G, PITCH_RATE, STAR_FLOOR_GIANT_U,
  STAR_FLOOR_U, STAR_HEAT_BAND, STAR_MU_SCALE, YAW_RATE, computeAdaptiveCruiseSpeed,
  computeDragRate, computeTargetCruiseSpeed, createShipStateForSystem,
};

const _stick = { x: 0, y: 0 }, _spring = { value: 0, velocity: 0 }, _local = { x: 0, y: 0, z: 0 }, _yp = { yaw: 0, pitch: 0 };
const _fwd = { x: 0, y: 0, z: -1 }, _adjG = { x: 0, y: 0, z: 0 }, _velTmp = { x: 0, y: 0, z: 0 }, _prevQ = { x: 0, y: 0, z: 0, w: 1 };
const _bp: Vec3d = { x: 0, y: 0, z: 0 }, _mp: Vec3d = { x: 0, y: 0, z: 0 }, _bv: Vec3d = { x: 0, y: 0, z: 0 };
const _curr: Vec3d = { x: 0, y: 0, z: 0 }, _prev: Vec3d = { x: 0, y: 0, z: 0 }, _tanFwd: Vec3d = { x: 0, y: 0, z: -1 }, _tanRight: Vec3d = { x: 1, y: 0, z: 0 };
const _cand = createLandingCandidate();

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

  _prevQ.x = state.quat.x; _prevQ.y = state.quat.y; _prevQ.z = state.quat.z; _prevQ.w = state.quat.w;
  const dYaw = -_stick.x * YAW_RATE * dt, dPitch = _stick.y * PITCH_RATE * dt;
  const cosP = Math.cos(state.pitch);
  let fwdX = -Math.sin(state.yaw) * cosP, fwdY = Math.sin(state.pitch), fwdZ = -Math.cos(state.yaw) * cosP;
  let gx = 0, gy = 0, gz = 0, domAccel = 0, domOutX = fwdX, domOutY = fwdY, domOutZ = fwdZ;
  let nearestName = system.name, nearestDist = Number.POSITIVE_INFINITY, nearestSurf = Number.POSITIVE_INFINITY;
  let nearestStarDist = Number.POSITIVE_INFINITY, starHeat = 0, stellarRumbleW = 0, cushionActive = false;
  let bhRatio = 999, bhOutX = 0, bhOutY = 0, bhOutZ = -1, horizonLocked = false;
  let soiBody: OrbitalBody | null = null, soiBodyId: string | null = null, soiBlend = 0, soiDist = Number.POSITIVE_INFINITY;
  resetLandingCandidate(_cand);

  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i]; st.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX, dy = _bp.y - state.posY, dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz), surf = dist - st.radius, safeD = st.radius + (st.isGiant ? STAR_FLOOR_GIANT_U : STAR_FLOOR_U);
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = st.name; }
    const ok = dist > 1e-3, nx = ok ? dx / dist : 0, ny = ok ? dy / dist : 0, nz = ok ? dz / dist : 1;
    if (dist < nearestStarDist) {
      nearestStarDist = dist;
      state.starLightDirX = ok ? nx : 0; state.starLightDirY = ok ? ny : 0; state.starLightDirZ = ok ? nz : -1;
      state.starLightR = st.lightColor[0]; state.starLightG = st.lightColor[1]; state.starLightB = st.lightColor[2]; state.starClass = st.cls;
    }
    if (dist > 1) {
      const accel = Math.min(MAX_GRAV_ACCEL, (STAR_MU_SCALE * st.mass) / (dist * dist + st.radius * st.radius * 0.25));
      gx += nx * accel; gy += ny * accel; gz += nz * accel;
      if (accel > domAccel) { domAccel = accel; domOutX = -nx; domOutY = -ny; domOutZ = -nz; }
    }
    if (surf < STAR_HEAT_BAND) starHeat = Math.max(starHeat, Math.max(0, Math.min(1, 1 - surf / STAR_HEAT_BAND)));
    const hStar = surf / st.radius;
    if (hStar < STELLAR_CUSHION_H) { const rw = 1 - smoothstep(0, STELLAR_CUSHION_H, Math.max(0, hStar)); if (rw > stellarRumbleW) stellarRumbleW = rw; }
    considerLandingCandidate(_cand, 'star', st.id, st.name, _bp.x, _bp.y, _bp.z, -nx, -ny, -nz, dist, st.radius, safeD, false, null);
  }
  if (stellarRumbleW > 0) starHeat = Math.max(starHeat, stellarRumbleW * 0.65);

  if (system.blackHole) {
    const bh = system.blackHole; bh.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX, dy = _bp.y - state.posY, dz = _bp.z - state.posZ;
    const dist = Math.hypot(dx, dy, dz), rs = bh.radius, surf = dist - rs;
    const ok = dist > 1e-3, nx = ok ? dx / dist : 0, ny = ok ? dy / dist : 0, nz = ok ? dz / dist : 1;
    bhOutX = -nx; bhOutY = -ny; bhOutZ = -nz;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = bh.name; }
    if (system.stars.length === 0) { state.starLightDirX = ok ? nx : 0; state.starLightDirY = ok ? ny : 0; state.starLightDirZ = ok ? nz : -1; }
    state.starClass = 'BH'; state.starLightR = 1.0; state.starLightG = 0.78; state.starLightB = 0.48;
    bhRatio = dist / rs; horizonLocked = bhRatio <= BH_LOCK_RATIO;
    const eff = Math.max(dist - rs, rs * 0.025), accel = Math.min(MAX_GRAV_ACCEL, (BH_MU_SCALE * bh.mass) / (eff * eff));
    gx += nx * accel; gy += ny * accel; gz += nz * accel;
    if (accel > domAccel) { domAccel = accel; domOutX = bhOutX; domOutY = bhOutY; domOutZ = bhOutZ; }
  }

  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i]; pl.getPosition(simTime, _bp);
    const dx = _bp.x - state.posX, dy = _bp.y - state.posY, dz = _bp.z - state.posZ, dist = Math.hypot(dx, dy, dz), ok = dist > 1e-4;
    const onx = ok ? -dx / dist : 0, ony = ok ? -dy / dist : 1, onz = ok ? -dz / dist : 0;
    const isGas = isGasPlanet(pl), surfR = getPlanetContactRadius(pl, onx, ony, onz), surf = isGas ? dist - pl.radius : dist - surfR;
    if (surf < nearestSurf) { nearestSurf = surf; nearestDist = dist; nearestName = pl.name; }
    const rSoi = Math.max(SOI_RADIUS_MULT * pl.radius, SOI_ORBIT_MULT * pl.semiMajor);
    if (dist < rSoi) {
      if (dist > 0.1) {
        const accel = Math.min(MAX_GRAV_ACCEL * 0.75, (pl.mass * 0.45) / (dist * dist + pl.radius * pl.radius * 0.3));
        gx += -onx * accel; gy += -ony * accel; gz += -onz * accel;
        if (accel > domAccel) { domAccel = accel; domOutX = onx; domOutY = ony; domOutZ = onz; }
      }
      const blend = 1 - smoothstep(SOI_BLEND_INNER * rSoi, rSoi, dist);
      if (blend > 0 && (soiBody === null || dist < soiDist)) { soiBlend = blend; soiBody = pl; soiBodyId = pl.id; soiDist = dist; }
    }
    considerLandingCandidate(_cand, 'planet', pl.id, pl.name, _bp.x, _bp.y, _bp.z, onx, ony, onz, dist, pl.radius, surfR, isGas, pl);
    for (let m = 0; m < pl.moons.length; m++) {
      const mn = pl.moons[m]; mn.getPosition(simTime, _mp);
      const mdx = _mp.x - state.posX, mdy = _mp.y - state.posY, mdz = _mp.z - state.posZ, mDist = Math.hypot(mdx, mdy, mdz), mOk = mDist > 1e-4;
      const mnx = mOk ? -mdx / mDist : 0, mny = mOk ? -mdy / mDist : 1, mnz = mOk ? -mdz / mDist : 0;
      const mSurfR = mn.radius + SURFACE_CLEARANCE_U, mSurf = mDist - mSurfR;
      if (mSurf < nearestSurf) { nearestSurf = mSurf; nearestDist = mDist; nearestName = mn.name; }
      const mSoi = Math.min(mn.orbitRadius * 0.45, Math.max(mn.soiRadius, SOI_RADIUS_MULT * mn.radius));
      if (mDist < mSoi) {
        if (mDist > 0.1) {
          const mMass = pl.mass * Math.pow(mn.radius / Math.max(1, pl.radius), 3);
          const accel = Math.min(MAX_GRAV_ACCEL * 0.55, (mMass * 0.45) / (mDist * mDist + mn.radius * mn.radius * 0.3));
          gx += -mnx * accel; gy += -mny * accel; gz += -mnz * accel;
          if (accel > domAccel) { domAccel = accel; domOutX = mnx; domOutY = mny; domOutZ = mnz; }
        }
        const mBlend = 1 - smoothstep(SOI_BLEND_INNER * mSoi, mSoi, mDist);
        if (mBlend > 0 && (soiBody === null || mDist < soiDist)) { soiBlend = mBlend; soiBody = mn; soiBodyId = mn.id; soiDist = mDist; }
      }
      considerLandingCandidate(_cand, 'moon', mn.id, mn.name, _mp.x, _mp.y, _mp.z, mnx, mny, mnz, mDist, mn.radius, mSurfR, false, null);
    }
  }

  const rawGMag = Math.hypot(gx, gy, gz);
  if (rawGMag > MAX_GRAV_ACCEL) { const s = MAX_GRAV_ACCEL / rawGMag; gx *= s; gy *= s; gz *= s; }

  state.surgeArmed = (rawThrottle >= 0.985 || horizonLocked) && state.surgeCooldown <= 0;
  if (!freezeControls && input.surgeTrigger && state.surgeArmed && state.surgeTimer <= 0) {
    state.surgeTimer = SURGE_DURATION_S; state.surgeCooldown = SURGE_COOLDOWN_S; state.surgeArmed = false;
  }
  const surging = state.surgeTimer > 0;

  const f = state.activeFrame; let dispX = 0, dispY = 0, dispZ = 0;
  if (soiBody && soiBlend > 0) {
    soiBody.getPosition(simTime, _curr); soiBody.getPosition(Math.max(0, simTime - dt), _prev);
    dispX = (_curr.x - _prev.x) * soiBlend; dispY = (_curr.y - _prev.y) * soiBlend; dispZ = (_curr.z - _prev.z) * soiBlend;
    soiBody.getVelocity(simTime, _bv);
    f.bodyId = soiBodyId; f.blend = soiBlend; f.velX = _bv.x; f.velY = _bv.y; f.velZ = _bv.z;
  } else { f.bodyId = null; f.blend = 0; f.velX = 0; f.velY = 0; f.velZ = 0; }

  const inCapture = updateApproachLatch(state, _cand, rawThrottle, surging);
  _velTmp.x = state.velX; _velTmp.y = state.velY; _velTmp.z = state.velZ;
  const capFlags = inCapture ? applyCaptureThrustModel(_cand, state.engineOn, rawThrottle, surging, _stick.y, gx, gy, gz, _velTmp, dt, _adjG) : 0;
  const parkActive = (capFlags & CAPTURE_PARK) !== 0, hoverActive = (capFlags & CAPTURE_HOVER) !== 0, vtolActive = (capFlags & CAPTURE_VTOL) !== 0;
  const solidCap = inCapture && !_cand.isGas && _cand.kind !== 'none' && !surging;
  const touchLocked = solidCap && (state.isLanded || parkActive) && !vtolActive;
  const curSpd = Math.hypot(state.velX, state.velY, state.velZ);
  const wSkim = solidCap ? 1 - smoothstep(0.08 * _cand.radius, _cand.captureAlt, Math.max(0, _cand.alt)) : 0;
  const leadGain = computeSurfaceLeadGain(curSpd, wSkim, touchLocked ? 1 : 0);
  if (touchLocked) {
    state.bankAngle = 0; state.bankVel = 0; state.leadYaw = 0; state.leadYawVel = 0; state.leadPitch = 0; state.leadPitchVel = 0;
  } else {
    const bankLim = solidCap ? SKIM_MAX_BANK_RAD * smoothstep(5, 80, curSpd) : MAX_BANK_RAD;
    stepSpring(state.bankAngle, state.bankVel, -_stick.x * bankLim, 52, 11.5, dt, _spring);
    state.bankAngle = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, _spring.value)); state.bankVel = _spring.velocity;
    const rY = stellarRumbleW > 0 ? Math.cos(simTime * 11.62) * 0.0012 * stellarRumbleW : 0, rP = stellarRumbleW > 0 ? Math.sin(simTime * 9.11) * 0.0018 * stellarRumbleW : 0;
    stepSpring(state.leadYaw, state.leadYawVel, -_stick.x * MAX_LEAD_YAW_RAD * leadGain + rY, 44, 10.5, dt, _spring);
    state.leadYaw = _spring.value; state.leadYawVel = _spring.velocity;
    stepSpring(state.leadPitch, state.leadPitchVel, _stick.y * MAX_LEAD_PITCH_RAD * leadGain + rP, 44, 10.5, dt, _spring);
    state.leadPitch = _spring.value; state.leadPitchVel = _spring.velocity;
  }
  if (solidCap) {
    let pMin = SKIM_PITCH_MIN_RAD;
    if (_cand.kind === 'planet' && _cand.planet && !touchLocked) {
      buildTangentFrame(_prevQ, _cand.nx, _cand.ny, _cand.nz, _tanFwd, _tanRight);
      const lk = Math.max(8, Math.min(_cand.radius * 0.12, curSpd * 1.4));
      const ax = state.posX - _cand.cx + _tanFwd.x * lk, ay = state.posY - _cand.cy + _tanFwd.y * lk, az = state.posZ - _cand.cz + _tanFwd.z * lk;
      const al = Math.hypot(ax, ay, az) || 1;
      pMin += (SKIM_AVOID_PITCH_RAD - SKIM_PITCH_MIN_RAD) * (1 - smoothstep(0, Math.max(30, _cand.radius * 0.08), _cand.dist - getPlanetContactRadius(_cand.planet, ax / al, ay / al, az / al)));
    }
    applyBellyDownIfCaptured(state, _cand, inCapture, _prevQ, dYaw, dPitch, _stick.y, surging, dt, state.isLanded, parkActive, vtolActive, pMin, SKIM_PITCH_MAX_RAD, state.bankAngle);
    extractForwardFromQuat(state.quat, _fwd); fwdX = _fwd.x; fwdY = _fwd.y; fwdZ = _fwd.z;
  } else {
    state.yaw += dYaw; state.pitch = Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, state.pitch + dPitch));
    writeHorizonQuaternion(state.yaw, state.pitch, state.bankAngle, state.quat);
    const cp = Math.cos(state.pitch); fwdX = -Math.sin(state.yaw) * cp; fwdY = Math.sin(state.pitch); fwdZ = -Math.cos(state.yaw) * cp;
  }
  const alt = Number.isFinite(nearestSurf) ? Math.max(0, nearestSurf) : 0;
  const targetSpd = computeTargetCruiseSpeed(alt, rawThrottle, state.engineOn, state.cushionActive || inCapture);
  const zeroHold = state.engineOn && !surging && rawThrottle <= LANDING_PARK_THROTTLE;
  state.targetSpeed = targetSpd;
  state.throttleBlend += ((surging ? 1 : (state.engineOn && !zeroHold ? rawThrottle / 0.99 : 0)) - state.throttleBlend) * (1 - Math.exp(-5.0 * dt));
  let tx = fwdX * targetSpd, ty = fwdY * targetSpd, tz = fwdZ * targetSpd;
  if (horizonLocked && !surging) { const tO = tx * bhOutX + ty * bhOutY + tz * bhOutZ; if (tO > 0) { tx -= bhOutX * tO; ty -= bhOutY * tO; tz -= bhOutZ * tO; } }
  if (parkActive || zeroHold) { tx = 0; ty = 0; tz = 0; }
  const effGx = inCapture ? _adjG.x : gx, effGy = inCapture ? _adjG.y : gy, effGz = inCapture ? _adjG.z : gz;
  const baseDrag = computeDragRate(state.engineOn && !parkActive, surging, targetSpd, Math.hypot(_velTmp.x, _velTmp.y, _velTmp.z));
  const damp = Math.exp(-(zeroHold ? Math.max(baseDrag, 2.8) : baseDrag) * dt), gain = (state.engineOn && !parkActive) ? 1 - damp : 0, gS = surging ? 0.15 : 1.0;
  state.velX = _velTmp.x * damp + tx * gain + effGx * gS * dt; state.velY = _velTmp.y * damp + ty * gain + effGy * gS * dt; state.velZ = _velTmp.z * damp + tz * gain + effGz * gS * dt;
  if (surging) {
    const dv = (SURGE_IMPULSE_U / SURGE_DURATION_S) * Math.max(0.28, Math.sin(Math.PI * (state.surgeTimer / SURGE_DURATION_S))) * dt;
    state.velX += domOutX * dv; state.velY += domOutY * dv; state.velZ += domOutZ * dv;
  } else {
    if (horizonLocked) { const vO = state.velX * bhOutX + state.velY * bhOutY + state.velZ * bhOutZ; if (vO > 0) { state.velX -= bhOutX * vO; state.velY -= bhOutY * vO; state.velZ -= bhOutZ * vO; } }
    for (let i = 0; i < system.stars.length; i++) {
      const st = system.stars[i]; st.getPosition(simTime, _bp);
      _velTmp.x = state.velX; _velTmp.y = state.velY; _velTmp.z = state.velZ;
      clampInwardStellarVel(_velTmp, state.posX - _bp.x, state.posY - _bp.y, state.posZ - _bp.z, st.radius, st.isGiant ? STAR_FLOOR_GIANT_U : STAR_FLOOR_U);
      state.velX = _velTmp.x; state.velY = _velTmp.y; state.velZ = _velTmp.z;
    }
  }
  state.posX += state.velX * dt + dispX; state.posY += state.velY * dt + dispY; state.posZ += state.velZ * dt + dispZ;

  let isLanded = false, landedBodyId: string | null = null, lnx = 0, lny = 1, lnz = 0;
  for (let i = 0; i < system.stars.length; i++) {
    const st = system.stars[i]; st.getPosition(simTime, _bp);
    const floorU = st.isGiant ? STAR_FLOOR_GIANT_U : STAR_FLOOR_U, safeD = st.radius + floorU, parkHere = parkActive && _cand.id === st.id;
    if (resolveInelasticContact(state, _bp.x, _bp.y, _bp.z, safeD, parkHere, dt)) {
      cushionActive = true; if (floorU < nearestSurf) { nearestSurf = floorU; nearestDist = safeD; nearestName = st.name; }
      if (parkHere || (!vtolActive && !hoverActive)) { isLanded = true; landedBodyId = st.id; lnx = (state.posX - _bp.x) / safeD; lny = (state.posY - _bp.y) / safeD; lnz = (state.posZ - _bp.z) / safeD; }
    }
  }
  if (system.blackHole) {
    const bh = system.blackHole; bh.getPosition(simTime, _bp);
    if (clampFloor(state, _bp.x, _bp.y, _bp.z, bh.radius * BH_INFALL_FLOOR_RATIO)) { cushionActive = true; bhRatio = BH_INFALL_FLOOR_RATIO; }
    else bhRatio = Math.hypot(_bp.x - state.posX, _bp.y - state.posY, _bp.z - state.posZ) / bh.radius;
    horizonLocked = bhRatio <= BH_LOCK_RATIO;
  }
  for (let i = 0; i < system.planets.length; i++) {
    const pl = system.planets[i]; pl.getPosition(simTime, _bp);
    const rx = state.posX - _bp.x, ry = state.posY - _bp.y, rz = state.posZ - _bp.z, d = Math.hypot(rx, ry, rz), ok = d > 1e-4;
    const isGas = isGasPlanet(pl), surfR = getPlanetContactRadius(pl, ok ? rx / d : 0, ok ? ry / d : 1, ok ? rz / d : 0), parkHere = !isGas && parkActive && _cand.id === pl.id;
    if (resolveInelasticContact(state, _bp.x, _bp.y, _bp.z, surfR, parkHere, dt)) {
      cushionActive = true; if (!isGas && 0 < nearestSurf) { nearestSurf = 0; nearestDist = surfR; nearestName = pl.name; }
      if (!isGas && (parkHere || (!vtolActive && !hoverActive))) { isLanded = true; landedBodyId = pl.id; lnx = (state.posX - _bp.x) / surfR; lny = (state.posY - _bp.y) / surfR; lnz = (state.posZ - _bp.z) / surfR; }
    }
    for (let m = 0; m < pl.moons.length; m++) {
      const mn = pl.moons[m]; mn.getPosition(simTime, _mp);
      const mSafe = mn.radius + SURFACE_CLEARANCE_U, mPark = parkActive && _cand.id === mn.id;
      if (resolveInelasticContact(state, _mp.x, _mp.y, _mp.z, mSafe, mPark, dt)) {
        cushionActive = true; if (0 < nearestSurf) { nearestSurf = 0; nearestDist = mSafe; nearestName = mn.name; }
        if (mPark || (!vtolActive && !hoverActive)) { isLanded = true; landedBodyId = mn.id; lnx = (state.posX - _mp.x) / mSafe; lny = (state.posY - _mp.y) / mSafe; lnz = (state.posZ - _mp.z) / mSafe; }
      }
    }
  }
  if (isLanded && !vtolActive && !surging) {
    applyLocalTangentYawPitch(state.quat, lnx, lny, lnz, 0, 0, 0, 0); alignBellyDown(state.quat, lnx, lny, lnz, 1.0);
    state.bankAngle = 0; state.bankVel = 0; state.leadYaw = 0; state.leadYawVel = 0; state.leadPitch = 0; state.leadPitchVel = 0;
    extractYawPitchFromQuat(state.quat, _yp); state.yaw = _yp.yaw; state.pitch = _yp.pitch;
  }
  state.isLanded = isLanded; state.landedBodyId = landedBodyId; updateSurfacePhaseState(state, _cand, nearestSurf);
  state.starHeat = starHeat; state.cushionActive = cushionActive; state.horizonLocked = horizonLocked; state.bhRadiusRatio = bhRatio;
  state.infallDarkness = system.blackHole ? 1 - smoothstep(0.92, 1.55, bhRatio) : 0;
  state.gravPullX = gx; state.gravPullY = gy; state.gravPullZ = gz; state.gravMag = Math.hypot(gx, gy, gz); state.gravG = state.gravMag / ONE_G;
  rotateByInverseQuat(gx, gy, gz, state.quat, _local); state.gravLocalX = _local.x; state.gravLocalY = _local.y; state.gravLocalZ = _local.z;
  state.relSpeed = Math.hypot(state.velX, state.velY, state.velZ);
  state.speed = Math.hypot(state.velX + f.velX * f.blend, state.velY + f.velY * f.blend, state.velZ + f.velZ * f.blend);
  state.beta = Math.min(0.99, ((f.blend > 0.5 ? state.relSpeed : state.speed) / CRUISE_MAX) * 0.99);
  state.nearestName = nearestName; state.nearestDistance = Number.isFinite(nearestDist) ? nearestDist : 0; state.nearestSurfaceDist = state.altToSurface;
}
