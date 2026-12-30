import assert from 'node:assert/strict';
import test from 'node:test';
import { type DiveBiomeId, resolveDiveBiome } from '../render/stormDiveBiomes';
import type { ControlInput, PlanetBody, Quat, StarSystem, Vec3d } from '../types/space';
import { evalBiomeHeight } from './biomeHeight';
import { LANDING_PARK_THROTTLE, SURFACE_CLEARANCE_U } from './constants';
import { createShipStateForSystem, stepFlightPhysics } from './flightPhysics';
import { alignBellyDown, extractForwardFromQuat, isGasPlanet } from './landingPhysics';
import {
  SKIM_MAX_BANK_RAD, SKIM_PITCH_MAX_RAD, SKIM_PITCH_MIN_RAD,
  applyLocalTangentYawPitch, applyTangentBank, buildTangentFrame,
  clampInwardStellarVel, computeStellarApproachMaxSpeed, computeSurfaceLeadGain,
} from './landingTangent';
import { generateSystem, generateSystemFromCoords, hashCoords } from './systemGen';

function shipUp(q: Quat): Vec3d {
  return {
    x: 2 * (q.x * q.y - q.w * q.z),
    y: 1 - 2 * (q.x * q.x + q.z * q.z),
    z: 2 * (q.y * q.z + q.w * q.x),
  };
}

function dot3(a: Vec3d, b: Vec3d): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function findSolidPlanet(sys: StarSystem): PlanetBody {
  const pl = sys.planets.find((p) => !isGasPlanet(p));
  assert.ok(pl, 'expected solid planet');
  return pl;
}

function assertHorizonLock(q: Quat, n: Vec3d, label: string): void {
  const up = shipUp(q);
  const fwd: Vec3d = { x: 0, y: 0, z: -1 };
  extractForwardFromQuat(q, fwd);
  const upDot = dot3(up, n);
  const fwdDot = Math.abs(dot3(fwd, n));
  assert.ok(upDot > 0.9999, `${label}: dot(up, n)=${upDot}`);
  assert.ok(fwdDot < 0.001, `${label}: |dot(fwd, n)|=${fwdDot}`);
}

test('tangent-plane landing sits squarely on horizon facing forward and 180 deg aft', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const pl = findSolidPlanet(sys);
  const p: Vec3d = { x: 0, y: 0, z: 0 };
  pl.getPosition(0, p);
  const n: Vec3d = { x: 0.36, y: 0.80, z: -0.48 };
  const surfR = pl.radius + evalBiomeHeight(pl, n.x, n.y, n.z) + SURFACE_CLEARANCE_U;

  // Forward landing with high stickY and bank input while parked.
  const fwdShip = createShipStateForSystem(sys);
  fwdShip.posX = p.x + n.x * surfR; fwdShip.posY = p.y + n.y * surfR; fwdShip.posZ = p.z + n.z * surfR;
  fwdShip.yaw = 0; fwdShip.pitch = 0.72; fwdShip.bankAngle = 0.3;
  fwdShip.isLanded = true; fwdShip.landedBodyId = pl.id; fwdShip.approachLatched = true;
  const parkStick: ControlInput = { stickX: 0.4, stickY: 0.95, engineOn: true, throttle: LANDING_PARK_THROTTLE, surgeTrigger: false };
  stepFlightPhysics(fwdShip, parkStick, sys, 0, 0.05);
  assertHorizonLock(fwdShip.quat, n, 'forward');
  assert.equal(fwdShip.bankAngle, 0);
  assert.equal(fwdShip.leadYaw, 0);
  assert.equal(fwdShip.leadPitch, 0);

  // Rotate 180 deg aft strictly around surfaceNormal and confirm horizon lock remains exact.
  const aftShip = createShipStateForSystem(sys);
  aftShip.posX = p.x + n.x * surfR; aftShip.posY = p.y + n.y * surfR; aftShip.posZ = p.z + n.z * surfR;
  aftShip.quat = { ...fwdShip.quat };
  aftShip.isLanded = true; aftShip.landedBodyId = pl.id; aftShip.approachLatched = true;
  applyLocalTangentYawPitch(aftShip.quat, n.x, n.y, n.z, Math.PI, 0, 0, 0);
  stepFlightPhysics(aftShip, parkStick, sys, 0.05, 0.05);
  assertHorizonLock(aftShip.quat, n, 'aft-180');
  const fA: Vec3d = { x: 0, y: 0, z: -1 }; const fB: Vec3d = { x: 0, y: 0, z: -1 };
  extractForwardFromQuat(fwdShip.quat, fA);
  extractForwardFromQuat(aftShip.quat, fB);
  assert.ok(dot3(fA, fB) < -0.95, `expected ~180 deg heading flip, dot=${dot3(fA, fB)}`);

  // VTOL lift-off re-enables local pitch cleanly.
  const vtol: ControlInput = { stickX: 0, stickY: 0.9, engineOn: true, throttle: 0.55, surgeTrigger: false };
  for (let i = 0; i < 6; i++) stepFlightPhysics(aftShip, vtol, sys, 0.1 + i * 0.05, 0.05);
  const fLift: Vec3d = { x: 0, y: 0, z: -1 };
  extractForwardFromQuat(aftShip.quat, fLift);
  assert.ok(dot3(fLift, n) > 0.05, `expected VTOL pitch-up, dot(fwd,n)=${dot3(fLift, n)}`);
});

test('antipodal alignBellyDown (dot=-1) rotates cleanly without NaN and lands upright', () => {
  // Case 1: vertical flip (0, -1, 0) -> (0, +1, 0)
  const q1: Quat = { x: 1, y: 0, z: 0, w: 0 };
  alignBellyDown(q1, 0, 1, 0, 1.0);
  assert.ok(Number.isFinite(q1.x) && Number.isFinite(q1.y) && Number.isFinite(q1.z) && Number.isFinite(q1.w));
  assert.ok(dot3(shipUp(q1), { x: 0, y: 1, z: 0 }) > 0.9999);

  // Case 2: oblique |ux| >= 0.9 where legacy -uz * az typo broke orthogonality.
  const ux = 0.95, uy = Math.sqrt(1 - 0.95 * 0.95), uz = 0;
  const q2: Quat = { x: 0, y: 0, z: -1, w: 0 };
  // Rotate identity +Y to (ux, uy, uz) via explicit basis before inverting.
  applyLocalTangentYawPitch(q2, ux, uy, uz, 0, 0, 0, 0);
  const uStart = shipUp(q2);
  alignBellyDown(q2, -uStart.x, -uStart.y, -uStart.z, 1.0);
  assert.ok(Number.isFinite(q2.x) && Number.isFinite(q2.y) && Number.isFinite(q2.z) && Number.isFinite(q2.w));
  const uEnd = shipUp(q2);
  assert.ok(dot3(uEnd, { x: -uStart.x, y: -uStart.y, z: -uStart.z }) > 0.9999, `oblique dot=${dot3(uEnd, { x: -uStart.x, y: -uStart.y, z: -uStart.z })}`);
  assert.ok(Math.abs(Math.hypot(q2.x, q2.y, q2.z, q2.w) - 1) < 1e-6);

  // Pole tangent frame stays finite and orthonormal.
  const fOut: Vec3d = { x: 0, y: 0, z: 0 };
  const rOut: Vec3d = { x: 0, y: 0, z: 0 };
  buildTangentFrame({ x: 0.7071068, y: 0, z: 0, w: 0.7071068 }, 0, 1, 0, fOut, rOut);
  assert.ok(Math.abs(dot3(fOut, { x: 0, y: 1, z: 0 })) < 1e-6);
  assert.ok(Math.abs(dot3(rOut, fOut)) < 1e-6);
});

test('surface lead gain is 0 when landed/parked/crawling and 1.0 in orbital flight', () => {
  assert.equal(computeSurfaceLeadGain(0, 0, 0), 0);
  assert.equal(computeSurfaceLeadGain(3, 0, 0), 0);
  assert.equal(computeSurfaceLeadGain(500, 1, 1), 0);
  assert.equal(computeSurfaceLeadGain(500, 0, 1), 0);
  assert.ok(Math.abs(computeSurfaceLeadGain(200, 1, 0) - 0.25) < 1e-9);
  assert.equal(computeSurfaceLeadGain(120, 0, 0), 1.0);
  assert.equal(computeSurfaceLeadGain(Number.NaN, 0, 0), 0);

  // Skim pitch clamp and bank respect bounds.
  const q: Quat = { x: 0, y: 0, z: 0, w: 1 };
  const lo = applyLocalTangentYawPitch(q, 0, 1, 0, 0, -2, SKIM_PITCH_MIN_RAD, SKIM_PITCH_MAX_RAD);
  assert.ok(Math.abs(lo - SKIM_PITCH_MIN_RAD) < 1e-6);
  const hi = applyLocalTangentYawPitch(q, 0, 1, 0, 0, 2, SKIM_PITCH_MIN_RAD, SKIM_PITCH_MAX_RAD);
  assert.ok(Math.abs(hi - SKIM_PITCH_MAX_RAD) < 1e-6);
  applyTangentBank(q, 0, 1, 0, -SKIM_MAX_BANK_RAD);
  assert.ok(shipUp(q).x > 0.2);
});

test('inward stellar approach clamp throttles radial dive while preserving tangential strafe and surge exit', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const st = sys.stars[0];
  const s = createShipStateForSystem(sys);
  const h = 0.05;
  const vTest: Vec3d = { x: -50000, y: 8000, z: 0 };
  clampInwardStellarVel(vTest, st.radius * (1 + h), 0, 0, st.radius, 40);
  const maxIn = computeStellarApproachMaxSpeed(st.radius, h);
  assert.ok(-vTest.x <= maxIn + 1e-3, `inward speed ${-vTest.x} exceeded clamp ${maxIn}`);
  assert.ok(vTest.y > 7900, `tangential strafe should remain un-clamped, got ${vTest.y}`);

  s.posX = st.radius * (1 + h); s.posY = 0; s.posZ = 0;
  s.velX = -5000; s.velY = 8000; s.velZ = 0;
  const idle: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };
  stepFlightPhysics(s, idle, sys, 0, 0.016);
  assert.ok(s.starHeat > 0, 'thermal glow expected below h=0.15');

  // Outbound surge bypasses the ~700 u/s stellar clamp immediately and climbs over surge ticks.
  s.posX = st.radius * 1.1; s.posY = 0; s.posZ = 0;
  s.velX = 25000; s.velY = 0; s.velZ = 0;
  s.yaw = -Math.PI * 0.5; s.pitch = 0; s.quat = { x: 0, y: -Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
  const surgeIn: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: 0.99, surgeTrigger: true };
  stepFlightPhysics(s, surgeIn, sys, 0.1, 0.016);
  const clampAt110 = computeStellarApproachMaxSpeed(st.radius, 0.1);
  assert.ok(s.velX > clampAt110 * 20 && s.velX > 25000, `outbound surge should bypass clamp ${clampAt110}, got ${s.velX}`);
  for (let i = 1; i <= 10; i++) stepFlightPhysics(s, surgeIn, sys, 0.1 + i * 0.016, 0.016);
  assert.ok(s.velX > 30000, `outbound surge should accelerate away from star, got ${s.velX}`);
});

test('resolveDiveBiome deterministically covers all 7 dive biomes across classes and temperatures', () => {
  const found = new Set<DiveBiomeId>([
    resolveDiveBiome('ice', 'icegiant', 18.0, 1.0, 11),
    resolveDiveBiome('gas', 'gas', 5.2, 1.0, 12),
    resolveDiveBiome('gas', 'gas', 0.08, 1.0, 13),
    resolveDiveBiome('gas', 'gas', 0.06, 4.0, 14),
    resolveDiveBiome('lava', 'scorched', 0.35, 1.0, 15),
    resolveDiveBiome('rocky', 'desert', 0.40, 1.0, 16),
    resolveDiveBiome('ice', 'ice', 4.5, 1.0, 17),
  ]);
  const expected: DiveBiomeId[] = [
    'ICE_DIAMOND', 'GAS_MUSHBALL', 'HOT_SILICATE', 'UHT_IRON',
    'LAVA_ROCK', 'SUPER_VENUS', 'CRYO_TITAN',
  ];
  for (const id of expected) assert.ok(found.has(id), `missing dive biome ${id}`);
  assert.equal(found.size, 7);
  // Determinism check.
  assert.equal(
    resolveDiveBiome('rocky', 'barren', 1.5, 1.0, 999),
    resolveDiveBiome('rocky', 'barren', 1.5, 1.0, 999)
  );
});

test('4000-seed sweep confirms rare BH frequency (~0.50% dormant, ~0.25% x-ray, ~84.25% single, ~15% binary)', () => {
  const n = 4000;
  let single = 0, binary = 0, dormant = 0, xray = 0;
  for (let i = 0; i < n; i++) {
    const sys = generateSystem(hashCoords(i * 7 + 1, i * 3 - 11, -i * 5 + 3));
    if (sys.archetype === 'single') single++;
    else if (sys.archetype === 'binary') binary++;
    else if (sys.badge === 'DORMANT BH') dormant++;
    else if (sys.badge === 'X-RAY BH') xray++;
    else assert.fail(`unexpected BH badge=${sys.badge}`);
  }
  const bhTotal = dormant + xray;
  const bhPct = (bhTotal / n) * 100;
  const dormantPct = (dormant / n) * 100;
  const xrayPct = (xray / n) * 100;
  assert.ok(bhPct >= 0.35 && bhPct <= 1.35, `bhPct=${bhPct.toFixed(3)}% (dormant=${dormant}, xray=${xray})`);
  assert.ok(dormantPct >= 0.20 && dormantPct <= 1.00, `dormantPct=${dormantPct.toFixed(3)}%`);
  assert.ok(xrayPct >= 0.05 && xrayPct <= 0.65, `xrayPct=${xrayPct.toFixed(3)}%`);
  assert.ok(single > 3220 && single < 3520, `single=${single}`);
  assert.ok(binary > 480 && binary < 720, `binary=${binary}`);
});
