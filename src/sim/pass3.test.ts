import assert from 'node:assert/strict';
import test from 'node:test';
import { HORIZON_D0, HORIZON_L, compressDistance, compressWorldToCamera } from '../render/horizonCompress';
import {
  MAX_GRAV_G,
  V_DEEP,
  V_INTERPLANETARY,
  V_SURFACE,
  computeAdaptiveCruiseSpeed,
  createShipStateForSystem,
  stepFlightPhysics,
} from './flightPhysics';
import { evalBinaryOrbitRadii } from './orbits';
import { generateSystem, generateSystemFromCoords, hashCoords } from './systemGen';
import { WARP_SWAP_TIME, WarpController } from './warpController';

test('hashCoords and generateSystemFromCoords are deterministic', () => {
  const s1 = generateSystemFromCoords(14, -3, 8);
  const s2 = generateSystemFromCoords(14, -3, 8);
  assert.equal(s1.seed, s2.seed);
  assert.equal(s1.name, s2.name);
  assert.equal(s1.archetype, s2.archetype);
  assert.equal(s1.planets.length, s2.planets.length);
  assert.notEqual(hashCoords(14, -3, 8), hashCoords(14, -3, 9));
});

test('archetype distribution across 500 seeds matches ~78% single, ~14% binary, ~8% blackhole', () => {
  const counts = { single: 0, binary: 0, blackhole: 0 };
  for (let i = 0; i < 500; i++) {
    counts[generateSystem(hashCoords(i, i * 3, -i)).archetype]++;
  }
  assert.ok(counts.single > 340 && counts.single < 435, `single=${counts.single}`);
  assert.ok(counts.binary > 42 && counts.binary < 105, `binary=${counts.binary}`);
  assert.ok(counts.blackhole > 18 && counts.blackhole < 70, `blackhole=${counts.blackhole}`);
});

test('binary star system orbits shared barycenter and keeps circumbinary planets >= 32,000 u', () => {
  const sys = generateSystem(123456, 'binary');
  assert.equal(sys.stars.length, 2);
  const [a, b] = sys.stars;
  const { rA, rB } = evalBinaryOrbitRadii(14000, a.mass, b.mass);
  assert.ok(Math.abs(a.orbitRadius - rA) < 1e-4);
  assert.ok(Math.abs(b.orbitRadius - rB) < 1e-4);
  assert.ok(Math.abs(rA + rB - 14000) < 1e-4);

  const p0 = { x: 0, y: 0, z: 0 };
  const p1 = { x: 0, y: 0, z: 0 };
  a.getPosition(0, p0);
  a.getPosition(20, p1);
  assert.ok(Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) > 1, 'star A must move along orbit');
  assert.ok(sys.planets[0].semiMajor >= 32000, `expected >=32000, got ${sys.planets[0].semiMajor}`);
});

test('black hole remnant system has pure black R=850 core and 1400..4200 accretion disc', () => {
  const sys = generateSystem(987654, 'blackhole');
  assert.equal(sys.stars.length, 0);
  assert.ok(sys.blackHole);
  assert.equal(sys.blackHole.radius, 850);
  assert.equal(sys.blackHole.discInnerR, 1400);
  assert.equal(sys.blackHole.discOuterR, 4200);
});

test('C1 horizon compression preserves angular diameter and stays below far=45000', () => {
  assert.equal(compressDistance(2500), 2500);
  assert.equal(compressDistance(HORIZON_D0), HORIZON_D0);
  const dFar = 134000;
  const dc = compressDistance(dFar);
  assert.ok(dc > HORIZON_D0 && dc < HORIZON_D0 + HORIZON_L);
  assert.ok(dc < 45000);

  // Check exact C1 derivative continuity around D0 = 4000 (slope = 1.0)
  const eps = 1e-3;
  const slope = (compressDistance(HORIZON_D0 + eps) - compressDistance(HORIZON_D0)) / eps;
  assert.ok(Math.abs(slope - 1.0) < 1e-3, `expected slope ~1 at D0, got ${slope}`);

  const out = { rx: 0, ry: 0, rz: 0, trueDist: 0, renderDist: 0, scale: 0 };
  compressWorldToCamera(0, 0, -dFar, 0, 0, 0, out);
  const trueAng = 3400 / dFar;
  const compAng = (3400 * out.scale) / out.renderDist;
  assert.ok(Math.abs(trueAng - compAng) < 1e-12);
});

test('adaptive supercruise scales from 15 u/s near surface to 1900 interplanetary to 3800 deep', () => {
  assert.equal(computeAdaptiveCruiseSpeed(0, 15000), V_SURFACE);
  assert.ok(Math.abs(computeAdaptiveCruiseSpeed(5000, 30000) - V_INTERPLANETARY) < 1);
  assert.ok(Math.abs(computeAdaptiveCruiseSpeed(12000, 110000) - V_DEEP) < 1);
});

test('flight physics clamps gravity <= 2.8 G and blends into planetary SOI frame', () => {
  const sys = generateSystem(42, 'single');
  const state = createShipStateForSystem(sys);
  // Place close to star surface to verify <= 2.8 G cap and heat glow
  const st = sys.stars[0];
  state.posX = st.radius + 40;
  state.posY = 0;
  state.posZ = 0;
  stepFlightPhysics(state, { stickX: 0, stickY: 0, engineOn: false }, sys, 0, 0.05);
  assert.ok(state.gravG <= MAX_GRAV_G + 1e-5, `expected <= 2.8 G, got ${state.gravG}`);
  assert.ok(state.starHeat > 0.5);

  // Place inside hero planet SOI to confirm co-moving frame blending activates
  const hero = sys.planets[0];
  const hp = { x: 0, y: 0, z: 0 };
  hero.getPosition(0, hp);
  const s2 = createShipStateForSystem(sys);
  s2.posX = hp.x + hero.radius * 3;
  s2.posY = hp.y;
  s2.posZ = hp.z;
  for (let i = 0; i < 15; i++) {
    stepFlightPhysics(s2, { stickX: 0, stickY: 0, engineOn: false }, sys, i * 0.05, 0.05);
  }
  assert.equal(s2.activeFrame.bodyId, hero.id);
  assert.ok(s2.activeFrame.blend > 0.6);
});

test('warp controller steps through spool -> tunnel (swap at 1.6s) -> arrive -> idle', () => {
  const wc = new WarpController();
  assert.equal(wc.trigger(14, -3, 8, 0, 0), true);
  assert.equal(wc.getPhase(), 'spool');

  let swappedCount = 0;
  const phases = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const r = wc.update(0.05);
    phases.add(r.snapshot.phase);
    if (r.swapNow) {
      swappedCount++;
      assert.ok(Math.abs(r.snapshot.elapsed - WARP_SWAP_TIME) < 0.06);
    }
  }
  assert.equal(swappedCount, 1);
  assert.ok(phases.has('spool') && phases.has('tunnel') && phases.has('arrive') && phases.has('idle'));
  assert.equal(wc.getPhase(), 'idle');
});
