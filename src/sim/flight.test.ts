import assert from 'node:assert/strict';
import test from 'node:test';
import { aberrateDirFwd, computeRelativisticWarpState, createRelativisticWarpState } from '../render/relativisticWarp';
import type { ControlInput, Vec3d } from '../types/space';
import {
  AU_TO_U, BH_LOCK_RATIO, CRUISE_BASE, CRUISE_MAX, CRUISE_SLOPE, EXPAND_DURATION_S,
  RIM_EXIT_MAX_AU, RIM_EXIT_MIN_AU, SKIP_INTERVAL_S, SOI_BLEND_INNER, SOI_ORBIT_MULT, SOI_RADIUS_MULT,
  SOLAR_AU_SLOTS, STAR_FLOOR_GIANT_U, STAR_FLOOR_U, SURFACE_CLEARANCE_U, SURGE_DURATION_S,
} from './constants';
import { evalBiomeHeight } from './biomeHeight';
import {
  BH_INFALL_FLOOR_RATIO, MAX_GRAV_G,
  computeAdaptiveCruiseSpeed, createShipStateForSystem, stepFlightPhysics,
} from './flightPhysics';
import { InterstellarController } from './interstellarController';
import { generateSystemFromCoords } from './systemGen';
import { WARP_DURATION, WARP_SWAP_TIME, WarpController } from './warpController';

const IDLE_INPUT: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };
const R_SOLAR_REF_U = 2800;

function assertClose(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ? `${msg}: ` : ''}expected ${actual} within ${eps} of ${expected}`);
}

function integrateHopTime(totalDist: number, midpointSwitch = false, dt = 0.05): number {
  let traveled = 0; let t = 0;
  while (traveled < totalDist && t < 600) {
    const rem = totalDist - traveled;
    traveled += computeAdaptiveCruiseSpeed(midpointSwitch ? Math.min(traveled, rem) : rem) * dt;
    t += dt;
  }
  return t;
}

test('computeAdaptiveCruiseSpeed follows clamped linear curve and guards non-finite inputs', () => {
  assert.equal(computeAdaptiveCruiseSpeed(0), CRUISE_BASE);
  assert.equal(computeAdaptiveCruiseSpeed(-10), CRUISE_BASE);
  assert.equal(computeAdaptiveCruiseSpeed(Number.NaN), CRUISE_BASE);
  assert.equal(computeAdaptiveCruiseSpeed(Number.POSITIVE_INFINITY), CRUISE_BASE);
  assert.equal(computeAdaptiveCruiseSpeed(Number.NEGATIVE_INFINITY), CRUISE_BASE);
  assertClose(computeAdaptiveCruiseSpeed(10000), CRUISE_BASE + CRUISE_SLOPE * 10000, 1e-6);
  assertClose(computeAdaptiveCruiseSpeed(1000000), CRUISE_BASE + CRUISE_SLOPE * 1000000, 1e-6);
  assert.equal(computeAdaptiveCruiseSpeed(1e8), CRUISE_MAX);
});

test('adaptive supercruise yields authentic AU-scale hop times', () => {
  const [, venusAu, earthAu, marsAu, jupiterAu] = SOLAR_AU_SLOTS;
  const tVenusEarth = integrateHopTime((earthAu - venusAu) * AU_TO_U, false);
  const tEarthMars = integrateHopTime((marsAu - earthAu) * AU_TO_U, false);
  const tEarthStar = integrateHopTime(earthAu * AU_TO_U - R_SOLAR_REF_U, false);
  const tEarthJupiter = integrateHopTime((jupiterAu - earthAu) * AU_TO_U, false);
  assert.ok(tVenusEarth > 33 && tVenusEarth < 40, `Venus->Earth hop ${tVenusEarth.toFixed(2)}s`);
  assert.ok(tEarthMars > 40 && tEarthMars < 47, `Earth->Mars hop ${tEarthMars.toFixed(2)}s`);
  assert.ok(tEarthStar > 42 && tEarthStar < 55, `Earth->Star hop ${tEarthStar.toFixed(2)}s`);
  assert.ok(tEarthJupiter > 64 && tEarthJupiter < 74, `Earth->Jupiter hop ${tEarthJupiter.toFixed(2)}s`);
  const tVenusEarthSym = integrateHopTime((earthAu - venusAu) * AU_TO_U, true);
  assert.ok(tVenusEarthSym > 50 && tVenusEarthSym < 62, `symmetric Venus->Earth ${tVenusEarthSym.toFixed(2)}s`);
});

test('asymmetric accel reaches 0.90c under 2.5s and relativistic braking takes 3.5-5.5s', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const dt = 1 / 60;
  // Clear of cushion at moderate altitude so test also guards against low-altitude cap regression.
  const accelShip = createShipStateForSystem(sys);
  accelShip.posX = 0; accelShip.posY = 2e6; accelShip.posZ = 0;
  const full: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: false };
  let tTo90 = 0;
  while (accelShip.beta < 0.90 && tTo90 < 10) {
    stepFlightPhysics(accelShip, full, sys, tTo90, dt);
    tTo90 += dt;
  }
  assert.ok(accelShip.beta >= 0.90, `failed to reach 0.90c, got ${accelShip.beta}`);
  assert.ok(tTo90 < 2.5, `0->0.90c took ${tTo90.toFixed(2)}s`);

  const brakeShip = createShipStateForSystem(sys);
  brakeShip.posX = 0; brakeShip.posY = 1.2e7; brakeShip.posZ = 0;
  brakeShip.yaw = 0; brakeShip.pitch = 0;
  brakeShip.velX = 0; brakeShip.velY = 0; brakeShip.velZ = -CRUISE_MAX;
  brakeShip.speed = CRUISE_MAX; brakeShip.relSpeed = CRUISE_MAX; brakeShip.beta = 0.99;
  const slow: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.25, surgeTrigger: false };
  let tBrake = 0;
  while (brakeShip.beta > 0.05 && tBrake < 12) {
    stepFlightPhysics(brakeShip, slow, sys, tBrake, dt);
    tBrake += dt;
  }
  assert.ok(tBrake >= 3.5 && tBrake <= 5.5, `0.99c->0.05c braking took ${tBrake.toFixed(2)}s`);
  assert.ok(tBrake > tTo90, `braking ${tBrake.toFixed(2)}s should feel weightier than accel ${tTo90.toFixed(2)}s`);

  // Verify solid planet contact enforces biomeHeight + SURFACE_CLEARANCE_U without bounce.
  const pl = sys.planets.find((p) => p.biome !== 'gas' && p.biome !== 'icegiant' && p.kind !== 'gas') ?? sys.planets[0];
  const cp: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, cp);
  const surfR = pl.radius + evalBiomeHeight(pl, 1, 0, 0) + SURFACE_CLEARANCE_U;
  const cShip = createShipStateForSystem(sys);
  cShip.posX = cp.x + pl.radius * 0.99; cShip.posY = cp.y; cShip.posZ = cp.z;
  cShip.velX = -200;
  stepFlightPhysics(cShip, IDLE_INPUT, sys, 0, 0.05);
  assert.equal(cShip.cushionActive, true);
  assert.equal(cShip.isLanded, true);
  assert.ok(cShip.velX <= 1e-6);
  assertClose(Math.hypot(cShip.posX - cp.x, cShip.posY - cp.y, cShip.posZ - cp.z), surfR, 1e-3);
});

test('co-moving SOI applies exact analytic frame displacement across inner, mid, and outer zones', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = sys.planets[1];
  const rSoi = Math.max(SOI_RADIUS_MULT * pl.radius, SOI_ORBIT_MULT * pl.semiMajor);
  const simTime = 120; const dt = 0.05;
  const curr: Vec3d = { x: 0, y: 0, z: 0 };
  const prev: Vec3d = { x: 0, y: 0, z: 0 };
  const vel: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(simTime, curr); pl.getPosition(simTime - dt, prev); pl.getVelocity(simTime, vel);
  const dxA = curr.x - prev.x; const dyA = curr.y - prev.y; const dzA = curr.z - prev.z;
  const planetSpeed = Math.hypot(vel.x, vel.y, vel.z);

  const inner = createShipStateForSystem(sys), innerDist = rSoi * (SOI_BLEND_INNER - 0.15);
  inner.posX = curr.x + innerDist; inner.posY = curr.y; inner.posZ = curr.z;
  stepFlightPhysics(inner, IDLE_INPUT, sys, simTime, dt);
  assert.equal(inner.activeFrame.bodyId, pl.id); assertClose(inner.activeFrame.blend, 1.0, 1e-6);
  assertClose(inner.posX - (curr.x + innerDist) - inner.velX * dt, dxA, 1e-5);
  assertClose(inner.posY - curr.y - inner.velY * dt, dyA, 1e-5);
  assertClose(inner.posZ - curr.z - inner.velZ * dt, dzA, 1e-5);
  assert.ok(inner.speed > planetSpeed * 0.9);
  assert.ok(inner.relSpeed < inner.speed * 0.2);

  const mid = createShipStateForSystem(sys), midDist = rSoi * 0.875;
  mid.posX = curr.x + midDist; mid.posY = curr.y; mid.posZ = curr.z;
  stepFlightPhysics(mid, IDLE_INPUT, sys, simTime, dt);
  assert.equal(mid.activeFrame.bodyId, pl.id); assertClose(mid.activeFrame.blend, 0.5, 1e-6);
  assertClose(mid.posX - (curr.x + midDist) - mid.velX * dt, dxA * 0.5, 1e-5);
  assertClose(mid.posY - curr.y - mid.velY * dt, dyA * 0.5, 1e-5);
  assertClose(mid.posZ - curr.z - mid.velZ * dt, dzA * 0.5, 1e-5);

  const outer = createShipStateForSystem(sys), outerDist = rSoi * 1.15;
  outer.posX = curr.x + outerDist; outer.posY = curr.y; outer.posZ = curr.z;
  stepFlightPhysics(outer, IDLE_INPUT, sys, simTime, dt);
  assert.equal(outer.activeFrame.bodyId, null); assert.equal(outer.activeFrame.blend, 0);
  assertClose(outer.posX - (curr.x + outerDist) - outer.velX * dt, 0, 1e-6);
  assertClose(outer.speed, outer.relSpeed, 1e-6);
});

test('ship-only gravity accelerates ship while leaving stars and planets strictly analytic over 600s', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const star = sys.stars[0]; const pl = sys.planets[0];
  const floorU = star.isGiant ? STAR_FLOOR_GIANT_U : STAR_FLOOR_U;
  const state = createShipStateForSystem(sys);
  const plPosBefore: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(600, plPosBefore);
  state.posX = star.radius + 1000; state.posY = 0; state.posZ = 0;
  let fellFast = false;
  for (let i = 0; i < 600 / 0.05; i++) {
    stepFlightPhysics(state, IDLE_INPUT, sys, i * 0.05, 0.05);
    if (i === 40 && Math.hypot(state.velX, state.velY, state.velZ) > 0) fellFast = true;
  }
  const starPosAfter: Vec3d = { x: 0, y: 0, z: 0 };
  const plPosAfter: Vec3d = { x: 0, y: 0, z: 0 };
  star.getPosition(600, starPosAfter); pl.getPosition(600, plPosAfter);
  assert.equal(starPosAfter.x, 0); assert.equal(starPosAfter.y, 0); assert.equal(starPosAfter.z, 0);
  assert.equal(plPosAfter.x, plPosBefore.x); assert.equal(plPosAfter.y, plPosBefore.y); assert.equal(plPosAfter.z, plPosBefore.z);
  assert.ok(state.gravG > 0 && state.gravG <= MAX_GRAV_G + 1e-6);
  assert.ok(fellFast); assert.equal(state.cushionActive, true);
  assertClose(Math.hypot(state.posX, state.posY, state.posZ), star.radius + floorU, 1e-3);
  assert.ok(Number.isFinite(state.posX) && Number.isFinite(state.posY) && Number.isFinite(state.posZ));
});

test('black hole updates starLightDir toward origin and zero-distance heat push never produces NaN', () => {
  const bhSys = generateSystemFromCoords(14, -3, 8, 'blackhole');
  assert.ok(bhSys.blackHole !== null);
  const bh = bhSys.blackHole;
  const bhState = createShipStateForSystem(bhSys);
  bhState.posX = 5000; bhState.posY = 0; bhState.posZ = 0;
  stepFlightPhysics(bhState, IDLE_INPUT, bhSys, 0, 0.016);
  assertClose(bhState.starLightDirX, -1, 1e-5); assertClose(bhState.starLightDirY, 0, 1e-5); assertClose(bhState.starLightDirZ, 0, 1e-5);
  bhState.posX = 0; bhState.posY = 0; bhState.posZ = 0; bhState.velX = 0; bhState.velY = 0; bhState.velZ = 0;
  stepFlightPhysics(bhState, IDLE_INPUT, bhSys, 0, 0.016);
  assert.equal(bhState.cushionActive, true); assert.equal(bhState.horizonLocked, true); assert.equal(bhState.infallDarkness, 1.0);
  assertClose(Math.hypot(bhState.posX, bhState.posY, bhState.posZ), bh.radius * BH_INFALL_FLOOR_RATIO, 1e-4);
  assertClose(bhState.starLightDirX, 0, 1e-5); assertClose(bhState.starLightDirY, 0, 1e-5); assertClose(bhState.starLightDirZ, -1, 1e-5);

  const starSys = generateSystemFromCoords(14, -3, 8, 'single'), star = starSys.stars[0], starState = createShipStateForSystem(starSys);
  const floorU = star.isGiant ? STAR_FLOOR_GIANT_U : STAR_FLOOR_U;
  starState.posX = 0; starState.posY = 0; starState.posZ = 0;
  stepFlightPhysics(starState, IDLE_INPUT, starSys, 0, 0.016);
  assert.equal(starState.cushionActive, true);
  assert.ok(Number.isFinite(starState.posX) && Number.isFinite(starState.posY) && Number.isFinite(starState.posZ));
  assertClose(Math.hypot(starState.posX, starState.posY, starState.posZ), star.radius + floorU, 1e-4);
});

for (const baseFov of [60, 68]) {
  test(`WarpController transitions smoothly across 3.0s with zero FOV snap for baseFov=${baseFov}`, () => {
    const ctrl = new WarpController();
    assert.equal(ctrl.isActive(), false);
    assert.equal(ctrl.update(0.016, baseFov).snapshot.fov, baseFov);
    assert.equal(ctrl.trigger(14, -3, 8, 0, 0, baseFov), true);
    assert.equal(ctrl.snapshot.phase, 'spool'); assertClose(ctrl.snapshot.fov, baseFov, 1e-6);
    assert.equal(ctrl.trigger(14, -3, 8, 0, 0, baseFov), false);
    let prevFov = ctrl.snapshot.fov; let swapCount = 0; let swapElapsed = -1; const dt = 0.02;
    for (let step = 0; step < Math.ceil((WARP_DURATION + 0.5) / dt); step++) {
      const res = ctrl.update(dt, baseFov);
      if (res.swapNow) { swapCount += 1; swapElapsed = res.snapshot.elapsed; }
      assert.ok(Math.abs(res.snapshot.fov - prevFov) < 2.5);
      prevFov = res.snapshot.fov;
    }
    assert.equal(swapCount, 1);
    assert.ok(swapElapsed >= WARP_SWAP_TIME - 1e-6 && swapElapsed < WARP_SWAP_TIME + dt + 1e-6);
    assert.equal(ctrl.getPhase(), 'idle'); assertClose(ctrl.snapshot.fov, baseFov, 1e-6);
    assert.equal(ctrl.snapshot.warpPulse, 0); assert.equal(ctrl.snapshot.streakStrength, 0); assert.equal(ctrl.snapshot.flashAlpha, 0);
  });
}

test('WarpController is C0 continuous across tunnel->arrive boundary at t=2.2s and reuses tickOut', () => {
  const ctrl = new WarpController(); const baseFov = 60;
  const idleTick = ctrl.update(0.016, baseFov);
  assert.equal(ctrl.trigger(0, 0, 0, 0, 0, baseFov), true);
  for (let i = 0; i < 43; i++) ctrl.update(0.05, baseFov);
  ctrl.update(0.04, baseFov);
  const before = ctrl.update(0.009, baseFov);
  assert.equal(before, idleTick); assert.equal(before.snapshot.phase, 'tunnel'); assertClose(before.snapshot.elapsed, 2.199, 1e-6);
  const fovB = before.snapshot.fov, pB = before.snapshot.warpPulse, sB = before.snapshot.streakStrength, fB = before.snapshot.flashAlpha;
  const after = ctrl.update(0.002, baseFov);
  assert.equal(after, idleTick); assert.equal(after.snapshot.phase, 'arrive'); assertClose(after.snapshot.elapsed, 2.201, 1e-6);
  assertClose(after.snapshot.fov, fovB, 0.05); assertClose(after.snapshot.warpPulse, pB, 0.01);
  assertClose(after.snapshot.streakStrength, sB, 0.01); assertClose(after.snapshot.flashAlpha, fB, 0.01);
  assertClose(after.snapshot.flashAlpha, 0, 1e-6);
});

test('Citardauq ray-sphere term stays accurate at h/R = 1e-8 without cancellation', () => {
  for (const r of [2800, 10000]) {
    const hR = 1e-8, h = hR * r, cR = (h * (2 * r + h)) / (r * r), k = 1 + hR, bR = -k;
    const tNearR = cR / Math.max(1e-12, -bR + Math.sqrt(Math.max(0, bR * bR - cR)));
    assert.ok(Number.isFinite(tNearR) && Math.abs(tNearR - hR) / hR < 1e-6);
    assert.ok(-Math.sqrt(cR) / k - (-1) > 0);
  }
});

test('Paczynski-Wiita lockout traps 0.99c inside 1.0203 r_s and Escape Surge clears > 1.5 r_s', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'blackhole');
  assert.ok(sys.blackHole !== null);
  const bh = sys.blackHole;
  const locked = createShipStateForSystem(sys);
  locked.posX = 0; locked.posY = 0; locked.posZ = -(bh.radius * 0.95);
  locked.yaw = 0; locked.pitch = 0;
  const fullThrottle: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: false };
  for (let i = 0; i < 60; i++) stepFlightPhysics(locked, fullThrottle, sys, i * 0.05, 0.05);
  assert.equal(locked.horizonLocked, true);
  assert.ok(locked.bhRadiusRatio <= BH_LOCK_RATIO + 1e-6);
  assert.ok(locked.velZ >= -1e-6);

  const surgeFire: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: true };
  stepFlightPhysics(locked, surgeFire, sys, 3.0, 0.05);
  for (let i = 1; i < Math.ceil((SURGE_DURATION_S + 0.2) / 0.05); i++) {
    stepFlightPhysics(locked, fullThrottle, sys, 3.0 + i * 0.05, 0.05);
  }
  assert.equal(locked.horizonLocked, false);
  assert.ok(locked.bhRadiusRatio > 1.5, `post-surge ratio=${locked.bhRadiusRatio}`);
});

test('SR aberration beta=0.99, betaVis<=0.78, aberrateDirFwd, and GR cosSkyHalf', () => {
  const out = createRelativisticWarpState(), dir = { x: 0, y: 0, z: -1 };
  computeRelativisticWarpState(0, 0, -CRUISE_MAX, CRUISE_MAX, CRUISE_MAX, 20000, 1000, 0, 0, -1, out);
  assertClose(out.beta, 0.99, 1e-6); assertClose(out.invGamma, Math.sqrt(1 - 0.99 * 0.99), 1e-6);
  assertClose(out.fovBoostDeg, 16 * 0.99 * 0.99, 1e-6); assertClose(out.cosSkyHalf, -1.0, 1e-6);
  assert.ok(out.betaVis > 0.7 && out.betaVis <= 0.78);
  assert.ok(aberrateDirFwd(0, 0, -1, out, dir) > 2.0 && dir.z < -0.999);
  assert.ok(aberrateDirFwd(1, 0, 0, out, dir) > 1.0 && dir.z < -0.7 && Math.abs(Math.hypot(dir.x, dir.y, dir.z) - 1) < 1e-6);
  assert.ok(aberrateDirFwd(0, 0, 1, out, dir) < 0.5 && dir.z > 0.999);
  const cosAt = (r: number): number => (computeRelativisticWarpState(0, 0, 0, 0, CRUISE_MAX, r * 1000, 1000, 0, 0, -1, out), out.cosSkyHalf);
  const c20 = cosAt(20), c15 = cosAt(1.5), c10 = cosAt(1.0), c08 = cosAt(0.8);
  assertClose(c20, -1.0, 1e-6); assertClose(c15, 0.0, 0.02); assertClose(c10, 1.0, 1e-6); assertClose(c08, 1.0, 1e-6);
  assert.ok(c20 < c15 && c15 < c10 && c10 <= c08);
});

test('InterstellarController fades rimBlend to 0 in cruise and staggers system_expand rebuilds', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single'), ctrl = new InterstellarController();
  ctrl.reset(sys);
  assert.equal(ctrl.getPhase(), 'in_system');
  let s = ctrl.update(0.05, (RIM_EXIT_MIN_AU + 2) * AU_TO_U, 0.95, 0.99, 0, -1, sys);
  assert.equal(s.phase, 'rim_exit'); assert.ok(s.rimBlend > 0 && s.rimBlend < 1);
  s = ctrl.update(0.05, (RIM_EXIT_MAX_AU + 1) * AU_TO_U, 0.99, 0.99, 0, -1, sys);
  assert.equal(s.phase, 'interstellar_cruise'); assert.equal(s.skipCount, 0);
  const firstTarget = s.approaching.name;
  for (let t = 0; t < 3.0; t += 0.1) s = ctrl.update(0.1, (RIM_EXIT_MAX_AU + 2) * AU_TO_U, 0.99, 0.99, 0, -1, sys);
  assert.equal(s.rimBlend, 0, 'rimBlend must reach 0 during interstellar_cruise at 0.99c');
  for (let t = 0; t < SKIP_INTERVAL_S; t += 0.1) s = ctrl.update(0.1, (RIM_EXIT_MAX_AU + 2) * AU_TO_U, 0.99, 0.99, 0, -1, sys);
  assert.equal(s.skipCount, 1); assert.notEqual(s.approaching.name, firstTarget);
  assert.equal(s.rimBlend, 0);
  s = ctrl.update(0.05, (RIM_EXIT_MAX_AU + 2) * AU_TO_U, 0.80, 0.75, 0, -1, sys);
  assert.equal(s.phase, 'system_expand'); assert.equal(s.swapSystemNow, true);
  assert.equal(s.rebuildStarfieldNow, false); assert.equal(s.rebuildLandmarksNow, false);
  const f1 = ctrl.update(0.05, 1000, 0.5, 0.5, 0, -1, sys);
  assert.equal(f1.rebuildStarfieldNow, true); assert.equal(f1.rebuildLandmarksNow, false);
  const f2 = ctrl.update(0.05, 1000, 0.5, 0.5, 0, -1, sys);
  assert.equal(f2.rebuildStarfieldNow, false); assert.equal(f2.rebuildLandmarksNow, true);
  for (let t = 0; t < EXPAND_DURATION_S + 0.5; t += 0.1) s = ctrl.update(0.1, 1000, 0.5, 0.5, 0, -1, sys);
  assert.equal(s.phase, 'in_system'); assertClose(s.ePos, 1, 1e-6); assertClose(s.eScale, 1, 1e-6);
});
