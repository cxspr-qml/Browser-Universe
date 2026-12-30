import assert from 'node:assert/strict';
import test from 'node:test';
import type { ControlInput, PlanetBody, StarSystem, Vec3d } from '../types/space';
import { evalBiomeHeight, resolveSurfaceBiome } from './biomeHeight';
import {
  AU_TO_U, GAS_DIVE_FLOOR_RATIO, LANDING_APPROACH_THROTTLE, LANDING_CAPTURE_RATIO,
  LANDING_PARK_FRICTION, SURFACE_CLEARANCE_U,
} from './constants';
import { computeTargetCruiseSpeed, createShipStateForSystem, stepFlightPhysics } from './flightPhysics';
import { isGasPlanet } from './landingPhysics';
import { generateSystemFromCoords } from './systemGen';

function assertClose(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ? `${msg}: ` : ''}expected ${actual} within ${eps} of ${expected}`);
}

function findSolidPlanet(sys: StarSystem): PlanetBody {
  const pl = sys.planets.find((p) => !isGasPlanet(p));
  assert.ok(pl, 'expected at least one solid planet');
  return pl;
}

function findGasPlanet(): { sys: StarSystem; pl: PlanetBody } {
  for (let gx = 10; gx < 30; gx++) {
    const sys = generateSystemFromCoords(gx, -3, 8, 'single');
    const pl = sys.planets.find((p) => isGasPlanet(p));
    if (pl) return { sys, pl };
  }
  throw new Error('no gas giant found');
}

function findPlanetWithMoon(): { sys: StarSystem; pl: PlanetBody } {
  for (let gx = 10; gx < 30; gx++) {
    const sys = generateSystemFromCoords(gx, -3, 8, 'single');
    const pl = sys.planets.find((p) => p.moons.length > 0);
    if (pl) return { sys, pl };
  }
  throw new Error('no moon found');
}

test('cliff-free speed curve holds zero on 0..0.03, increases strictly above 0.03, and keeps 0.75/0.50 < 4x at 1.73 AU', () => {
  assert.equal(computeTargetCruiseSpeed(1.73 * AU_TO_U, 0, true, false), 0);
  assert.equal(computeTargetCruiseSpeed(1.73 * AU_TO_U, 0.03, true, false), 0);
  let prev = 0;
  for (let i = 4; i <= 99; i++) {
    const v = computeTargetCruiseSpeed(1.73 * AU_TO_U, i / 100, true, false);
    assert.ok(v > prev, `not monotonic at ${i / 100}: ${prev} -> ${v}`);
    prev = v;
  }
  const v50 = computeTargetCruiseSpeed(1.73 * AU_TO_U, 0.5, true, false);
  const v75 = computeTargetCruiseSpeed(1.73 * AU_TO_U, 0.75, true, false);
  const ratio = v75 / v50;
  assert.ok(ratio > 1.5 && ratio < 4.0, `ratio 0.75/0.50 at 1.73 AU = ${ratio.toFixed(3)}`);
  assertClose(computeTargetCruiseSpeed(500, 0.5, false, false), 0, 1e-9);
});

test('inelastic solid planet contact has zero outward bounce and matches biomeHeight + SURFACE_CLEARANCE_U', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const expectedR = pl.radius + evalBiomeHeight(pl, 1, 0, 0) + SURFACE_CLEARANCE_U;

  const s = createShipStateForSystem(sys);
  s.posX = p.x + expectedR - 2; s.posY = p.y; s.posZ = p.z;
  s.velX = -950; s.velY = 0; s.velZ = 0;
  const idle: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };
  stepFlightPhysics(s, idle, sys, 0, 0.016);

  assert.equal(s.cushionActive, true);
  assert.equal(s.isLanded, true);
  assert.equal(s.landedBodyId, pl.id);
  assert.equal(s.biomeName, resolveSurfaceBiome(pl));
  assert.equal(s.surfacePhase, 'surface');
  assertClose(Math.hypot(s.posX - p.x, s.posY - p.y, s.posZ - p.z), expectedR, 1e-3);
  assert.ok(s.velX <= 1e-6, `unexpected bounce velocity velX=${s.velX}`);
  assertClose(s.altToSurface, 0, 1e-3);
});

test('park throttle (0.00) decays tangential velocity by exp(-LANDING_PARK_FRICTION * dt)', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const surfR = pl.radius + evalBiomeHeight(pl, 1, 0, 0) + SURFACE_CLEARANCE_U;

  const s = createShipStateForSystem(sys);
  s.posX = p.x + surfR - 0.5; s.posY = p.y; s.posZ = p.z;
  s.velX = -10; s.velY = 120; s.velZ = 0;
  const dt = 0.05;
  const parkInput: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0, surgeTrigger: false };
  stepFlightPhysics(s, parkInput, sys, 0, dt);

  assert.equal(s.isLanded, true);
  const after1 = s.velY;
  assert.ok(after1 < 120 * Math.exp(-LANDING_PARK_FRICTION * dt) * 1.02, `expected friction decay, got ${after1}`);
  for (let i = 0; i < 40; i++) stepFlightPhysics(s, parkInput, sys, i * dt, dt);
  assert.ok(Math.abs(s.velY) < 0.05, `expected parked dead-still, got velY=${s.velY}`);
});

test('hover throttle (0.25) compensates gravity without crashing or rocketing away', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const surfR = pl.radius + evalBiomeHeight(pl, 1, 0, 0) + SURFACE_CLEARANCE_U;
  const startAlt = pl.radius * 0.12;

  const s = createShipStateForSystem(sys);
  s.posX = p.x + surfR + startAlt; s.posY = p.y; s.posZ = p.z;
  s.yaw = 0; s.pitch = 0; s.approachLatched = true;
  const hover: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: LANDING_APPROACH_THROTTLE, surgeTrigger: false };
  for (let i = 0; i < 60; i++) stepFlightPhysics(s, hover, sys, i * 0.05, 0.05);

  assert.equal(s.isLanded, false);
  assert.ok(s.altToSurface > startAlt * 0.5 && s.altToSurface < startAlt * 1.8, `hover drifted to alt=${s.altToSurface} vs ${startAlt}`);
  // Belly-down auto-level aligns ship local +Y toward local outward surface normal.
  pl.getPosition(59 * 0.05, p);
  const rx = s.posX - p.x, ry = s.posY - p.y, rz = s.posZ - p.z;
  const rd = Math.hypot(rx, ry, rz);
  const q = s.quat;
  const ux = 2 * (q.x * q.y - q.w * q.z);
  const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
  const uz = 2 * (q.y * q.z + q.w * q.x);
  const dot = (ux * rx + uy * ry + uz * rz) / rd;
  assert.ok(dot > 0.82, `expected belly-down dot(up, n) > 0.82, got ${dot}`);
});

test('VTOL liftoff (> 0.25) clears isLanded and climbs cleanly off solid planet', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const surfR = pl.radius + evalBiomeHeight(pl, 1, 0, 0) + SURFACE_CLEARANCE_U;

  const s = createShipStateForSystem(sys);
  s.posX = p.x + surfR; s.posY = p.y; s.posZ = p.z;
  s.isLanded = true; s.landedBodyId = pl.id; s.approachLatched = true;
  const liftoff: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.5, surgeTrigger: false };
  stepFlightPhysics(s, liftoff, sys, 0, 0.05);
  assert.equal(s.isLanded, false);
  assert.equal(s.landedBodyId, null);
  for (let i = 1; i < 30; i++) stepFlightPhysics(s, liftoff, sys, i * 0.05, 0.05);
  assert.ok(s.altToSurface > 40, `expected VTOL climb, got alt=${s.altToSurface}`);
});

test('moon contact, SOI frame-lock, and one-shot dropThrottleTo latch reset work cleanly', () => {
  const { sys, pl } = findPlanetWithMoon();
  const mn = pl.moons[0];
  const mp: Vec3d = { x: 0, y: 0, z: 0 };
  mn.getPosition(10, mp);
  const capAlt = mn.radius * LANDING_CAPTURE_RATIO;

  const s = createShipStateForSystem(sys);
  s.posX = mp.x + mn.radius + SURFACE_CLEARANCE_U + capAlt * 0.5;
  s.posY = mp.y; s.posZ = mp.z;
  const fast: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.75, surgeTrigger: false };
  stepFlightPhysics(s, fast, sys, 10, 0.016);
  assert.equal(s.activeFrame.bodyId, mn.id);
  assert.equal(s.approachLatched, true);
  assert.equal(s.dropThrottleTo, LANDING_APPROACH_THROTTLE);

  // Consume one-shot drop and ensure latch prevents re-trigger inside capture zone.
  s.dropThrottleTo = -1;
  stepFlightPhysics(s, fast, sys, 10.016, 0.016);
  assert.equal(s.dropThrottleTo, -1);

  // Leave beyond 1.15 * captureAlt to reset latch.
  s.posX = mp.x + mn.radius + SURFACE_CLEARANCE_U + capAlt * 1.4;
  stepFlightPhysics(s, fast, sys, 10.032, 0.016);
  assert.equal(s.approachLatched, false);

  // Land on moon with zero bounce.
  mn.getPosition(10.05, mp);
  s.posX = mp.x + mn.radius + SURFACE_CLEARANCE_U - 1;
  s.posY = mp.y; s.posZ = mp.z;
  s.velX = -300; s.velY = 0; s.velZ = 0;
  const idle: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };
  stepFlightPhysics(s, idle, sys, 10.05, 0.016);
  assert.equal(s.isLanded, true);
  assert.equal(s.landedBodyId, mn.id);
  assert.ok(s.velX <= 1e-6);
  assertClose(Math.hypot(s.posX - mp.x, s.posY - mp.y, s.posZ - mp.z), mn.radius + SURFACE_CLEARANCE_U, 1e-3);
});

test('gas giant skips solid surface contact and transitions into stormDeck and deepCore', () => {
  const { sys, pl } = findGasPlanet();
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const idle: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };

  const s = createShipStateForSystem(sys);
  s.posX = p.x + pl.radius * 1.05; s.posY = p.y; s.posZ = p.z;
  stepFlightPhysics(s, idle, sys, 0, 0.016);
  assert.equal(s.surfacePhase, 'entry');
  assert.equal(s.inAtmosphere, true);
  assert.equal(s.isLanded, false);

  // Dive inside upper cloud deck into stormDeck.
  pl.getPosition(0.016, p);
  s.posX = p.x + pl.radius * 0.50; s.posY = p.y; s.posZ = p.z; s.velX = -500;
  stepFlightPhysics(s, idle, sys, 0.016, 0.016);
  assert.equal(s.surfacePhase, 'stormDeck');
  assert.equal(s.inStormDeck, true);
  assert.equal(s.isLanded, false);

  // Dive well inside radius into deepCore: no solid stop until GAS_DIVE_FLOOR_RATIO.
  pl.getPosition(0.032, p);
  s.posX = p.x + pl.radius * 0.15; s.posY = p.y; s.posZ = p.z; s.velX = -500;
  stepFlightPhysics(s, idle, sys, 0.032, 0.016);
  assert.equal(s.surfacePhase, 'deepCore');
  assert.equal(s.inStormDeck, true);
  assert.equal(s.isLanded, false);
  assert.ok(Math.hypot(s.posX - p.x, s.posY - p.y, s.posZ - p.z) < pl.radius * 0.25);

  // Deep core floor prevents clipping the center.
  pl.getPosition(0.048, p);
  s.posX = p.x + pl.radius * 0.01; s.posY = p.y; s.posZ = p.z;
  stepFlightPhysics(s, idle, sys, 0.048, 0.016);
  assert.equal(s.isLanded, false);
  assertClose(Math.hypot(s.posX - p.x, s.posY - p.y, s.posZ - p.z), pl.radius * GAS_DIVE_FLOOR_RATIO, 1e-3);
});
