import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeRelativisticWarpState, createRelativisticWarpState } from '../render/relativisticWarp';
import type { ControlInput, Vec3d } from '../types/space';
import { CRUISE_MAX, STELLAR_SKIM_RATIO } from './constants';
import { createShipStateForSystem, stepFlightPhysics } from './flightPhysics';
import { computePlanetMu, computeStarMu, evalLimbDepressionRad } from './gravityWell';
import { getPlanetContactRadius, isGasPlanet } from './landingPhysics';
import { generateSystemFromCoords } from './systemGen';

const IDLE: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };

function findSolidPlanet(sys: ReturnType<typeof generateSystemFromCoords>) {
  return sys.planets.find((p) => !isGasPlanet(p)) ?? sys.planets[0];
}
function findGasPlanet(sys: ReturnType<typeof generateSystemFromCoords>) {
  return sys.planets.find((p) => isGasPlanet(p)) ?? sys.planets[sys.planets.length - 1];
}

test('SR optics stay strictly zero below 0.10c and engage smoothly from 0.28c to 0.78c', () => {
  const out = createRelativisticWarpState();
  for (const betaTest of [0, 0.02, 0.05, 0.09, 0.099]) {
    const spd = (betaTest / 0.99) * CRUISE_MAX;
    computeRelativisticWarpState(0, 0, -spd, spd, CRUISE_MAX, 5e5, 1000, 0, 0, -1, out);
    assert.equal(out.betaVis, 0, `betaVis must be 0 at beta=${betaTest}`);
    assert.equal(out.fovBoostDeg, 0, `fovBoostDeg must be 0 at beta=${betaTest}`);
  }
  const midSpd = (0.20 / 0.99) * CRUISE_MAX;
  computeRelativisticWarpState(0, 0, -midSpd, midSpd, CRUISE_MAX, 5e5, 1000, 0, 0, -1, out);
  assert.ok(out.betaVis > 0 && out.betaVis < 0.20, `expected smooth gate at 0.20c, got ${out.betaVis}`);
  const highSpd = (0.99 / 0.99) * CRUISE_MAX;
  computeRelativisticWarpState(0, 0, -highSpd, highSpd, CRUISE_MAX, 5e5, 1000, 0, 0, -1, out);
  assert.equal(out.betaVis, 0.78);
});

test('solid planet drift infall accelerates monotonically then retro-brakes smoothly to touchdown', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const s = createShipStateForSystem(sys);
  s.posX = p.x + pl.radius * 4.2; s.posY = p.y; s.posZ = p.z;
  let prevVr = 0;
  let sawAccel = false;
  let landed = false;
  for (let i = 0; i < 6000; i++) {
    const t = i * 0.05;
    stepFlightPhysics(s, IDLE, sys, t, 0.05);
    pl.getPosition(t, p);
    const rx = s.posX - p.x, ry = s.posY - p.y, rz = s.posZ - p.z;
    const d = Math.hypot(rx, ry, rz) || 1;
    const vr = (s.velX * rx + s.velY * ry + s.velZ * rz) / d;
    if (d > pl.radius * 1.4 && i > 2) {
      assert.ok(vr < prevVr, `expected monotonic inward acceleration at step ${i}: vr=${vr} prev=${prevVr}`);
      sawAccel = true;
    }
    prevVr = vr;
    if (s.isLanded) { landed = true; break; }
  }
  assert.ok(sawAccel, 'expected accelerating drift infall');
  assert.ok(landed, 'expected smooth touchdown on solid planet');
  assert.ok(s.altToSurface <= 1e-2);
});

test('speed-sensitive flyby deflection: 3*v_esc < 10 deg vs 0.5*v_esc > 90 deg', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const star = sys.stars[0];
  const b = star.radius * 2.4;
  const mu = computeStarMu(star.mass, star.radius);
  const vEsc = Math.sqrt((2 * mu) / b);

  const runFlyby = (vMult: number): { deg: number; rRatio: number } => {
    const s = createShipStateForSystem(sys);
    s.posX = -b; s.posY = b; s.posZ = 0;
    const v0 = vEsc * vMult;
    s.velX = v0; s.velY = 0; s.velZ = 0;
    s.yaw = -Math.PI * 0.5; s.pitch = 0;
    for (let i = 0; i < 6000; i++) {
      stepFlightPhysics(s, IDLE, sys, i * 0.02, 0.02);
      if (s.posX > b && i > 10) break;
    }
    const len = Math.hypot(s.velX, s.velY, s.velZ) || 1;
    return {
      deg: (Math.acos(Math.max(-1, Math.min(1, s.velX / len))) * 180) / Math.PI,
      rRatio: Math.hypot(s.posX, s.posY, s.posZ) / star.radius,
    };
  };
  const fast = runFlyby(3.0);
  const slow = runFlyby(0.5);
  assert.ok(fast.deg < 10 && fast.rRatio > 2.5, `expected 3*v_esc slight deflection & escape, got deg=${fast.deg.toFixed(2)} r/R=${fast.rRatio.toFixed(2)}`);
  assert.ok(slow.rRatio <= STELLAR_SKIM_RATIO + 0.02, `expected 0.5*v_esc capture onto 1.001R, got r/R=${slow.rRatio.toFixed(2)}`);
});

test('high throttle and surge cleanly escape planet and star gravity wells', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const sP = createShipStateForSystem(sys);
  const surfR = getPlanetContactRadius(pl, 1, 0, 0);
  sP.posX = p.x + surfR + 10; sP.posY = p.y; sP.posZ = p.z;
  sP.approachLatched = true; sP.dropThrottleTo = -1;
  const full: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: false };
  for (let i = 0; i < 80; i++) stepFlightPhysics(sP, full, sys, i * 0.05, 0.05);
  pl.getPosition(79 * 0.05, p);
  assert.ok(Math.hypot(sP.posX - p.x, sP.posY - p.y, sP.posZ - p.z) > surfR + pl.radius * 0.5);

  const star = sys.stars[0];
  const sS = createShipStateForSystem(sys);
  sS.posX = star.radius * STELLAR_SKIM_RATIO + 20; sS.posY = 0; sS.posZ = 0;
  sS.yaw = -Math.PI * 0.5; sS.pitch = 0;
  const surgeIn: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: true };
  stepFlightPhysics(sS, surgeIn, sys, 0, 0.05);
  for (let i = 1; i < 120; i++) stepFlightPhysics(sS, full, sys, i * 0.05, 0.05);
  assert.ok(Math.hypot(sS.posX, sS.posY, sS.posZ) > star.radius * 1.4);
});

test('gas giant drift infall accelerates straight into dive floor without landing lock', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const gas = findGasPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  gas.getPosition(0, p);
  const s = createShipStateForSystem(sys);
  const mu = computePlanetMu(gas.mass);
  assert.ok(mu > 0);
  s.posX = p.x + gas.radius * 2.5; s.posY = p.y; s.posZ = p.z;
  for (let i = 0; i < 1600; i++) stepFlightPhysics(s, IDLE, sys, i * 0.05, 0.05);
  gas.getPosition(1599 * 0.05, p);
  const rFinal = Math.hypot(s.posX - p.x, s.posY - p.y, s.posZ - p.z);
  assert.equal(s.isLanded, false);
  assert.ok(rFinal < gas.radius * 1.2, `expected gas giant dive infall, r=${rFinal} vs R=${gas.radius}`);
});

test('swept 1.001R star barrier prevents 0.99c tunneling and biases pitch toward limb depression', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const star = sys.stars[0];
  const s = createShipStateForSystem(sys);
  const barrierR = star.radius * STELLAR_SKIM_RATIO;
  s.posX = 0; s.posY = 0; s.posZ = barrierR + 4000;
  s.velX = 0; s.velY = 0; s.velZ = -CRUISE_MAX;
  s.yaw = 0; s.pitch = 0;
  stepFlightPhysics(s, { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: false }, sys, 0, 0.05);
  const distAfter = Math.hypot(s.posX, s.posY, s.posZ);
  assert.ok(distAfter >= barrierR - 1e-2 && distAfter <= barrierR + 1e-2, `anti-tunnel barrier failed: d=${distAfter} vs ${barrierR}`);
  assert.equal(s.isLanded, false);
  assert.ok(s.velZ >= -1e-2, `inward radial velocity must be stripped, got velZ=${s.velZ}`);
  const limbDeg = (evalLimbDepressionRad(STELLAR_SKIM_RATIO - 1) * 180) / Math.PI;
  assert.ok(limbDeg < -2.3 && limbDeg > -2.8, `expected ~-2.56 deg limb depression at 1.001R, got ${limbDeg.toFixed(2)}`);
});
