import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSHION_RATIO,
  D_CEILING,
  D_MAX,
  MAX_BANK_RAD,
  MAX_GRAV_ACCEL,
  MAX_PITCH_RAD,
  SECTOR_SIZE,
  SHIP_RADIUS,
  TAKEOFF_FLOOR,
  V_CRUISE,
  V_SURFACE,
  compressPlacement,
  computeSectorCoords,
  computeTargetCruiseSpeed,
  createInitialShipState,
  shapeRadialStick,
  stepShipPhysics,
} from './Physics';
import { STAR_CATALOG } from '../world/starCatalog';
import { generateSector } from '../world/sectorStreamer';

test('STAR_CATALOG CDF weights sum to exactly 100%', () => {
  const sum = STAR_CATALOG.reduce((acc, s) => acc + s.weight, 0);
  assert.ok(Math.abs(sum - 100) < 1e-9, `expected 100%, got ${sum}`);
});

test('starter sector has Vespera surface at ~1300 u and zero black holes', () => {
  const s0 = generateSector(0, 0, 0);
  assert.equal(s0.blackHoles.length, 0);
  const vespera = s0.planets.find((p) => p.name === 'VESPERA');
  assert.ok(vespera, 'VESPERA must exist in starter sector');
  const dist = Math.hypot(vespera.position.x, vespera.position.y, vespera.position.z);
  assert.ok(Math.abs(dist - vespera.radius - 1300) < 1, `expected surface at 1300 u, got ${dist - vespera.radius}`);
  assert.equal(s0.rogueAsteroids.length, 48);

  const forward = generateSector(0, 0, -1);
  assert.ok(forward.blackHoles.length >= 1, 'adjacent sector (0,0,-1) should expose distant black hole');
});

test('shapeRadialStick applies 0.12 deadzone and 1.8 curve', () => {
  const out = { x: 0, y: 0 };
  shapeRadialStick(0.08, 0.05, out);
  assert.equal(out.x, 0);
  assert.equal(out.y, 0);
  shapeRadialStick(1, 0, out);
  assert.ok(Math.abs(out.x - 1) < 1e-6);
  const mid = 0.56;
  shapeRadialStick(mid, 0, out);
  assert.ok(Math.abs(out.x - Math.pow((mid - 0.12) / 0.88, 1.8)) < 1e-6);
});

test('altitude-ramped cruise accelerates from v_surface=12 to v_cruise=64 and tracks travel', () => {
  assert.equal(computeTargetCruiseSpeed(0), V_SURFACE);
  assert.equal(computeTargetCruiseSpeed(160), V_CRUISE);
  assert.ok(computeTargetCruiseSpeed(80) > V_SURFACE && computeTargetCruiseSpeed(80) < V_CRUISE);

  const state = createInitialShipState();
  for (let i = 0; i < 400; i++) {
    stepShipPhysics(state, { stickX: 0, stickY: 0, engineOn: true }, [], [], [], [], 0.05);
  }
  assert.ok(Math.abs(state.speed - V_CRUISE) < 0.6, `expected speed ~${V_CRUISE}, got ${state.speed}`);
  assert.ok(state.totalTravel > 900, 'totalTravel should accumulate float64 travel distance');

  const before = state.speed;
  stepShipPhysics(state, { stickX: 0, stickY: 0, engineOn: false }, [], [], [], [], 0.05);
  assert.ok(state.speed < before && state.speed > before * 0.98);
});

test('pitch clamped to ±78 deg and cosmetic banking stays within ±18 deg', () => {
  const state = createInitialShipState();
  for (let i = 0; i < 200; i++) {
    stepShipPhysics(state, { stickX: 1, stickY: 1, engineOn: false }, [], [], [], [], 0.05);
  }
  assert.ok(Math.abs(state.pitch - MAX_PITCH_RAD) < 1e-5);
  assert.ok(Math.abs(state.bankAngle) <= MAX_BANK_RAD + 1e-5);
  assert.ok(state.bankAngle < -0.1);
});

test('soft-capped gravity stays <= 14 u/s² and takeoff floor prevents stalling', () => {
  const giant = generateSector(0, 0, 0).planets.find((p) => p.kind === 'gas')!;
  const state = createInitialShipState();
  state.posX = giant.position.x;
  state.posY = giant.position.y;
  state.posZ = giant.position.z + giant.radius * 1.4;
  state.velZ = 0;

  stepShipPhysics(state, { stickX: 0, stickY: 0, engineOn: true }, [giant], [], [], [], 0.05);
  assert.ok(state.gravMag <= MAX_GRAV_ACCEL + 1e-6);
  // Facing -Z directly into the gas giant, forward speed floor must stay >= TAKEOFF_FLOOR
  assert.ok(-state.velZ >= TAKEOFF_FLOOR - 1e-4, `expected forward speed >= ${TAKEOFF_FLOOR}, got ${-state.velZ}`);
});

test('hover cushion keeps ship at 1.12 * R without penetrating planet', () => {
  const planet = generateSector(0, 0, 0).planets[0];
  const state = createInitialShipState();
  state.posX = planet.position.x;
  state.posY = planet.position.y;
  state.posZ = planet.position.z + planet.radius * 0.8;
  state.velZ = -40;

  stepShipPhysics(state, { stickX: 0, stickY: 0, engineOn: false }, [planet], [], [], [], 0.016);
  const dist = Math.hypot(state.posX - planet.position.x, state.posY - planet.position.y, state.posZ - planet.position.z);
  assert.equal(state.cushionActive, true);
  assert.ok(Math.abs(dist - planet.radius * CUSHION_RATIO) < 1e-4);
  assert.ok(state.velZ > 0);
});

test('rogue asteroid collision bounces with 0.35 restitution and 0.25s micro-jolt', () => {
  const rock = { x: 0, y: 0, z: -4, radius: 3, spinAxisX: 0, spinAxisY: 1, spinAxisZ: 0, spinSpeed: 0.1, colorHex: 0x6d6660, phase: 0 };
  const state = createInitialShipState();
  state.posX = 0;
  state.posY = 0;
  state.posZ = 0;
  state.velZ = -20;

  stepShipPhysics(state, { stickX: 0, stickY: 0, engineOn: false }, [], [], [], [rock], 0.016);
  assert.ok(Math.abs(state.posZ - (rock.z + rock.radius + SHIP_RADIUS)) < 1e-4);
  assert.ok(Math.abs(state.velZ - 7) < 0.05, `expected ~7 bounce velocity (20 * 0.35), got ${state.velZ}`);
  assert.equal(state.joltTime, 0.25);
});

test('distance compression preserves angular diameter beyond D_comp = 1800', () => {
  const out = { relX: 0, relY: 0, relZ: 0, renderRadius: 0, trueDistance: 0, renderDistance: 0 };
  compressPlacement(0, 0, -5000, 120, 0, 0, 0, out);
  assert.equal(out.trueDistance, 5000);
  assert.ok(out.renderDistance > D_MAX && out.renderDistance < D_CEILING);
  assert.ok(Math.abs(120 / 5000 - out.renderRadius / out.renderDistance) < 1e-9);
});

test('sector coordinates floor canonical float64 position into 4000-unit sectors', () => {
  assert.equal(SECTOR_SIZE, 4000);
  assert.deepEqual(computeSectorCoords(-250, 4200, -4050), { sx: -1, sy: 1, sz: -2 });
});
