import assert from 'node:assert/strict';
import test from 'node:test';
import type { ControlInput, Vec3d } from '../types/space';
import {
  AU_TO_U,
  CRUISE_BASE,
  CRUISE_MAX,
  CRUISE_SLOPE,
  R_STAR_DEFAULT_U,
  SOI_BLEND_INNER,
  SOI_ORBIT_MULT,
  SOI_RADIUS_MULT,
  SOLAR_AU_SLOTS,
} from './constants';
import {
  MAX_GRAV_G,
  computeAdaptiveCruiseSpeed,
  createShipStateForSystem,
  stepFlightPhysics,
} from './flightPhysics';
import { generateSystemFromCoords } from './systemGen';
import {
  WARP_DURATION,
  WARP_SWAP_TIME,
  WarpController,
} from './warpController';

const IDLE_INPUT: ControlInput = { stickX: 0, stickY: 0, engineOn: false };

function assertClose(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ? `${msg}: ` : ''}expected ${actual} to be within ${eps} of ${expected}`
  );
}

function integrateHopTime(totalDist: number, midpointSwitch = false, dt = 0.05): number {
  let traveled = 0;
  let t = 0;
  while (traveled < totalDist && t < 600) {
    const rem = totalDist - traveled;
    const d = midpointSwitch ? Math.min(traveled, rem) : rem;
    traveled += computeAdaptiveCruiseSpeed(d) * dt;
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
  const tEarthStar = integrateHopTime(earthAu * AU_TO_U - R_STAR_DEFAULT_U, false);
  const tEarthJupiter = integrateHopTime((jupiterAu - earthAu) * AU_TO_U, false);

  assert.ok(tVenusEarth > 33 && tVenusEarth < 40, `Venus->Earth hop ${tVenusEarth.toFixed(2)}s`);
  assert.ok(tEarthMars > 40 && tEarthMars < 47, `Earth->Mars hop ${tEarthMars.toFixed(2)}s`);
  assert.ok(tEarthStar > 42 && tEarthStar < 55, `Earth->Star hop ${tEarthStar.toFixed(2)}s`);
  assert.ok(tEarthJupiter > 64 && tEarthJupiter < 74, `Earth->Jupiter hop ${tEarthJupiter.toFixed(2)}s`);

  const tVenusEarthSym = integrateHopTime((earthAu - venusAu) * AU_TO_U, true);
  assert.ok(tVenusEarthSym > 50 && tVenusEarthSym < 62, `symmetric Venus->Earth ${tVenusEarthSym.toFixed(2)}s`);
});

test('co-moving SOI applies exact analytic frame displacement across inner, mid, and outer zones', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = sys.planets[1];
  const rSoi = Math.max(SOI_RADIUS_MULT * pl.radius, SOI_ORBIT_MULT * pl.semiMajor);
  const simTime = 120;
  const dt = 0.05;
  const curr: Vec3d = { x: 0, y: 0, z: 0 };
  const prev: Vec3d = { x: 0, y: 0, z: 0 };
  const vel: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(simTime, curr);
  pl.getPosition(simTime - dt, prev);
  pl.getVelocity(simTime, vel);
  const dxAnalytic = curr.x - prev.x;
  const dyAnalytic = curr.y - prev.y;
  const dzAnalytic = curr.z - prev.z;
  const planetSpeed = Math.hypot(vel.x, vel.y, vel.z);

  // Full carry strictly inside 0.75 * r_SOI.
  const inner = createShipStateForSystem(sys);
  const innerDist = rSoi * (SOI_BLEND_INNER - 0.15);
  inner.posX = curr.x + innerDist;
  inner.posY = curr.y;
  inner.posZ = curr.z;
  stepFlightPhysics(inner, IDLE_INPUT, sys, simTime, dt);
  assert.equal(inner.activeFrame.bodyId, pl.id);
  assertClose(inner.activeFrame.blend, 1.0, 1e-6);
  assertClose(inner.posX - (curr.x + innerDist) - inner.velX * dt, dxAnalytic, 1e-5);
  assertClose(inner.posY - curr.y - inner.velY * dt, dyAnalytic, 1e-5);
  assertClose(inner.posZ - curr.z - inner.velZ * dt, dzAnalytic, 1e-5);
  assert.ok(inner.speed > planetSpeed * 0.9, 'total speed reflects orbital frame carry');
  assert.ok(inner.relSpeed < inner.speed * 0.2, 'relative speed excludes orbital frame carry');

  // Exact halfway blend at 0.875 * r_SOI.
  const mid = createShipStateForSystem(sys);
  const midDist = rSoi * 0.875;
  mid.posX = curr.x + midDist;
  mid.posY = curr.y;
  mid.posZ = curr.z;
  stepFlightPhysics(mid, IDLE_INPUT, sys, simTime, dt);
  assert.equal(mid.activeFrame.bodyId, pl.id);
  assertClose(mid.activeFrame.blend, 0.5, 1e-6);
  assertClose(mid.posX - (curr.x + midDist) - mid.velX * dt, dxAnalytic * 0.5, 1e-5);
  assertClose(mid.posY - curr.y - mid.velY * dt, dyAnalytic * 0.5, 1e-5);
  assertClose(mid.posZ - curr.z - mid.velZ * dt, dzAnalytic * 0.5, 1e-5);

  // Zero carry outside r_SOI.
  const outer = createShipStateForSystem(sys);
  const outerDist = rSoi * 1.15;
  outer.posX = curr.x + outerDist;
  outer.posY = curr.y;
  outer.posZ = curr.z;
  stepFlightPhysics(outer, IDLE_INPUT, sys, simTime, dt);
  assert.equal(outer.activeFrame.bodyId, null);
  assert.equal(outer.activeFrame.blend, 0);
  assertClose(outer.posX - (curr.x + outerDist) - outer.velX * dt, 0, 1e-6);
  assertClose(outer.speed, outer.relSpeed, 1e-6);
});

test('ship-only gravity accelerates ship while leaving stars and planets strictly analytic over 600s', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const star = sys.stars[0];
  const pl = sys.planets[0];
  const state = createShipStateForSystem(sys);

  const plPosBefore: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(600, plPosBefore);

  state.posX = star.radius * 1.8;
  state.posY = 0;
  state.posZ = 0;
  for (let i = 0; i < 600 / 0.05; i++) {
    stepFlightPhysics(state, IDLE_INPUT, sys, i * 0.05, 0.05);
  }

  const starPosAfter: Vec3d = { x: 0, y: 0, z: 0 };
  const plPosAfter: Vec3d = { x: 0, y: 0, z: 0 };
  star.getPosition(600, starPosAfter);
  pl.getPosition(600, plPosAfter);

  assert.equal(starPosAfter.x, 0);
  assert.equal(starPosAfter.y, 0);
  assert.equal(starPosAfter.z, 0);
  assert.equal(plPosAfter.x, plPosBefore.x);
  assert.equal(plPosAfter.y, plPosBefore.y);
  assert.equal(plPosAfter.z, plPosBefore.z);
  assert.ok(state.gravG > 0, 'ship feels positive gravity');
  assert.ok(state.gravG <= MAX_GRAV_G + 1e-6, 'gravity clamped to MAX_GRAV_G');
  assert.ok(Math.hypot(state.velX, state.velY, state.velZ) > 0, 'ship velocity changed under gravity');
  assert.ok(Number.isFinite(state.posX) && Number.isFinite(state.posY) && Number.isFinite(state.posZ));
});

test('black hole updates starLightDir toward origin and zero-distance heat push never produces NaN', () => {
  const bhSys = generateSystemFromCoords(14, -3, 8, 'blackhole');
  assert.ok(bhSys.blackHole !== null);
  const bh = bhSys.blackHole;
  const bhState = createShipStateForSystem(bhSys);

  bhState.posX = 5000;
  bhState.posY = 0;
  bhState.posZ = 0;
  stepFlightPhysics(bhState, IDLE_INPUT, bhSys, 0, 0.016);
  assertClose(bhState.starLightDirX, -1, 1e-5);
  assertClose(bhState.starLightDirY, 0, 1e-5);
  assertClose(bhState.starLightDirZ, 0, 1e-5);

  bhState.posX = 0;
  bhState.posY = 0;
  bhState.posZ = 0;
  stepFlightPhysics(bhState, IDLE_INPUT, bhSys, 0, 0.016);
  assert.equal(bhState.cushionActive, true);
  assert.ok(Number.isFinite(bhState.posX) && Number.isFinite(bhState.posY) && Number.isFinite(bhState.posZ));
  assert.ok(bhState.posZ < -(bh.radius + 100));
  assertClose(bhState.starLightDirX, 0, 1e-5);
  assertClose(bhState.starLightDirY, 0, 1e-5);
  assertClose(bhState.starLightDirZ, -1, 1e-5);

  const starSys = generateSystemFromCoords(14, -3, 8, 'single');
  const star = starSys.stars[0];
  const starState = createShipStateForSystem(starSys);
  starState.posX = 0;
  starState.posY = 0;
  starState.posZ = 0;
  stepFlightPhysics(starState, IDLE_INPUT, starSys, 0, 0.016);
  assert.equal(starState.cushionActive, true);
  assert.ok(Number.isFinite(starState.posX) && Number.isFinite(starState.posY) && Number.isFinite(starState.posZ));
  assert.ok(starState.posZ < -star.radius);
});

for (const baseFov of [60, 68]) {
  test(`WarpController transitions smoothly across 3.0s with zero FOV snap for baseFov=${baseFov}`, () => {
    const ctrl = new WarpController();
    assert.equal(ctrl.isActive(), false);
    assert.equal(ctrl.update(0.016, baseFov).snapshot.fov, baseFov);

    assert.equal(ctrl.trigger(14, -3, 8, 0, 0, baseFov), true);
    assert.equal(ctrl.snapshot.phase, 'spool');
    assertClose(ctrl.snapshot.fov, baseFov, 1e-6);
    assert.equal(ctrl.trigger(14, -3, 8, 0, 0, baseFov), false);

    let prevFov = ctrl.snapshot.fov;
    let swapCount = 0;
    let swapElapsed = -1;
    const dt = 0.02;

    for (let step = 0; step < Math.ceil((WARP_DURATION + 0.5) / dt); step++) {
      const res = ctrl.update(dt, baseFov);
      if (res.swapNow) {
        swapCount += 1;
        swapElapsed = res.snapshot.elapsed;
      }
      assert.ok(
        Math.abs(res.snapshot.fov - prevFov) < 2.5,
        `FOV jumped from ${prevFov} to ${res.snapshot.fov} at t=${res.snapshot.elapsed}`
      );
      prevFov = res.snapshot.fov;
    }

    assert.equal(swapCount, 1);
    assert.ok(swapElapsed >= WARP_SWAP_TIME - 1e-6);
    assert.ok(swapElapsed < WARP_SWAP_TIME + dt + 1e-6);
    assert.equal(ctrl.getPhase(), 'idle');
    assertClose(ctrl.snapshot.fov, baseFov, 1e-6);
    assert.equal(ctrl.snapshot.warpPulse, 0);
    assert.equal(ctrl.snapshot.streakStrength, 0);
    assert.equal(ctrl.snapshot.flashAlpha, 0);
  });
}

test('WarpController is C0 continuous across tunnel->arrive boundary at t=2.2s and reuses tickOut', () => {
  const ctrl = new WarpController();
  const baseFov = 60;
  const idleTick = ctrl.update(0.016, baseFov);
  assert.equal(ctrl.trigger(0, 0, 0, 0, 0, baseFov), true);

  for (let i = 0; i < 43; i++) ctrl.update(0.05, baseFov);
  ctrl.update(0.04, baseFov);
  const before = ctrl.update(0.009, baseFov);
  assert.equal(before, idleTick, 'update() must reuse tickOut wrapper');
  assert.equal(before.snapshot.phase, 'tunnel');
  assertClose(before.snapshot.elapsed, 2.199, 1e-6);
  const fovBefore = before.snapshot.fov;
  const pulseBefore = before.snapshot.warpPulse;
  const streakBefore = before.snapshot.streakStrength;
  const flashBefore = before.snapshot.flashAlpha;

  const after = ctrl.update(0.002, baseFov);
  assert.equal(after, idleTick, 'update() must reuse tickOut wrapper');
  assert.equal(after.snapshot.phase, 'arrive');
  assertClose(after.snapshot.elapsed, 2.201, 1e-6);
  assertClose(after.snapshot.fov, fovBefore, 0.05, 'fov continuity at 2.2s');
  assertClose(after.snapshot.warpPulse, pulseBefore, 0.01, 'warpPulse continuity at 2.2s');
  assertClose(after.snapshot.streakStrength, streakBefore, 0.01, 'streakStrength continuity at 2.2s');
  assertClose(after.snapshot.flashAlpha, flashBefore, 0.01, 'flashAlpha continuity at 2.2s');
  assertClose(after.snapshot.flashAlpha, 0, 1e-6, 'flashAlpha stays zero after tunnel');
});
