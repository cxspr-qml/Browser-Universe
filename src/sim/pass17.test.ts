import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applySkyPreset, type SkyPresetContext } from '../engine/labBridgeSky';
import {
  BH_SEEDS, BINARY_SEEDS, BIOME_SEEDS, DIVE_SEEDS, FUTURE_BADGES,
  LAB_PRESETS, LANDMARK_SEEDS, SCALE_SEEDS, STAR_SEEDS,
} from '../lab/seedBank';
import type { BhInteriorLayer, BhVariant, WormholeSpec } from '../types/cosmic';
import type { BlackHoleBody } from '../types/space';
import {
  BH_EJECT_SAFE_RATIO, BH_INTERIOR_HOLD_SEC, createBhInteriorState,
  forceEnterBhInterior, layerForDepth, stepBhInterior, triggerBhEject,
} from './bhPhysics';
import { createShipStateForSystem } from './flightMetrics';
import { generateSystem, generateSystemFromCoords, previewSystemAt } from './systemGen';
import {
  detectWormholeCrossing, isFrozenSeedBankBox, pairWormholeCoords,
  rollBhVariant, rollWormholeForCoords, WORMHOLE_SPAWN_RATE,
} from './wormholeGen';

const SAMPLE_COUNT = 20_000;

function sampleCoord(i: number): [number, number, number] {
  const gx = -120 + (i % 200);
  const gy = -40 + (Math.floor(i / 200) % 80);
  const gz = 20 + Math.floor(i / 16_000);
  return [gx, gy, gz];
}

function makeMockBh(radius = 4000): BlackHoleBody {
  return {
    id: 'bh-test',
    name: 'Test BH',
    radius,
    soiRadius: radius * 12,
    mass: 1e7,
    discInnerR: radius * 1.65,
    discOuterR: radius * 4.95,
    tiltX: 0.2,
    tiltZ: 0.1,
    colorA: [1, 0.7, 0.3],
    colorB: [0.3, 0.5, 1],
    seed: 42,
    getPosition: (_t, out) => { out.x = 0; out.y = 0; out.z = 0; return out; },
    getVelocity: (_t, out) => { out.x = 0; out.y = 0; out.z = 0; return out; },
  };
}

test('Ellis wormhole spawn rate matches +3.00% outside frozen seedBank box', () => {
  assert.equal(WORMHOLE_SPAWN_RATE, 0.03);
  let hits = 0;
  let checked = 0;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const [gx, gy, gz] = sampleCoord(i);
    if (isFrozenSeedBankBox(gx, gy, gz)) continue;
    checked++;
    if (rollWormholeForCoords(gx, gy, gz) !== null) hits++;
  }
  const rate = hits / Math.max(1, checked);
  assert.ok(rate >= 0.024 && rate <= 0.036, `expected wormhole rate near 0.03, got ${rate.toFixed(4)} (${hits}/${checked})`);
});

test('pairWormholeCoords is a fixed-point-free involution with bidirectional existence', () => {
  let checked = 0;
  let wormholesFound = 0;
  for (let i = 0; i < 4000; i++) {
    const gx = 80 + (i % 64);
    const gy = -30 + Math.floor(i / 64);
    const gz = 12 + (i % 7);
    assert.equal(isFrozenSeedBankBox(gx, gy, gz), false);
    const [px, py, pz] = pairWormholeCoords(gx, gy, gz);
    assert.ok(px !== gx || py !== gy || pz !== gz, `fixed point at (${gx},${gy},${gz})`);
    const [bx, by, bz] = pairWormholeCoords(px, py, pz);
    assert.deepEqual([bx, by, bz], [gx, gy, gz], `involution failed for (${gx},${gy},${gz})`);

    const a = rollWormholeForCoords(gx, gy, gz);
    const b = rollWormholeForCoords(px, py, pz);
    assert.equal(a !== null, b !== null, `asymmetric wormhole existence between (${gx},${gy},${gz}) and (${px},${py},${pz})`);
    if (a && b) {
      wormholesFound++;
      assert.deepEqual(a.dstCoords, [px, py, pz]);
      assert.deepEqual(b.dstCoords, [gx, gy, gz]);
    }
    checked++;
  }
  assert.ok(checked === 4000 && wormholesFound > 50, `expected >50 paired wormholes, got ${wormholesFound}`);
});

test('detectWormholeCrossing enforces b0*1.15 aperture, hysteresis, and inverted exitL', () => {
  const b0 = 320;

  // Grazing trajectory outside aperture (b0 * 1.15 = 368) must not trigger.
  const grazing = detectWormholeCrossing(50, -50, 400, b0);
  assert.equal(grazing.crossed, false);

  // Sub-threshold jitter around l = 0 must not trigger crossing hysteresis.
  const jitter = detectWormholeCrossing(4e-5, -4e-5, 0, b0);
  assert.equal(jitter.crossed, false);

  // Same-side approach must not trigger.
  const sameSide = detectWormholeCrossing(80, 12, 50, b0);
  assert.equal(sameSide.crossed, false);

  // True sign flip across throat returns exitL = -currL * 1.15.
  const currL = -40;
  const hit = detectWormholeCrossing(45, currL, 120, b0);
  assert.equal(hit.crossed, true);
  assert.ok(Math.abs(hit.exitL - (-currL * 1.15)) < 1e-4, `expected exitL=${-currL * 1.15}, got ${hit.exitL}`);

  // Non-finite inputs are rejected cleanly.
  assert.equal(detectWormholeCrossing(Number.NaN, -10, 0, b0).crossed, false);
});

test('rollBhVariant matches 35% dormant / 45% gargantua / 20% agn_torus distribution', () => {
  const counts: Record<BhVariant, number> = { dormant: 0, gargantua: 0, agn_torus: 0 };
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const [gx, gy, gz] = sampleCoord(i);
    counts[rollBhVariant(gx, gy, gz, (i * 2654435761 + 17) >>> 0)]++;
  }
  const fDormant = counts.dormant / SAMPLE_COUNT;
  const fGarg = counts.gargantua / SAMPLE_COUNT;
  const fAgn = counts.agn_torus / SAMPLE_COUNT;
  assert.ok(fDormant >= 0.32 && fDormant <= 0.38, `dormant ratio=${fDormant.toFixed(4)}`);
  assert.ok(fGarg >= 0.42 && fGarg <= 0.48, `gargantua ratio=${fGarg.toFixed(4)}`);
  assert.ok(fAgn >= 0.17 && fAgn <= 0.23, `agn_torus ratio=${fAgn.toFixed(4)}`);
});

test('3-layer BH interior state machine enters on hold, maps layers, and ejects cleanly past 3*rs', () => {
  assert.equal(BH_INTERIOR_HOLD_SEC, 0.45);
  assert.equal(BH_EJECT_SAFE_RATIO, 3.25);

  assert.equal(layerForDepth(0.0), 'archive');
  assert.equal(layerForDepth(0.37), 'archive');
  assert.equal(layerForDepth(0.38), 'dimensional_fold');
  assert.equal(layerForDepth(0.71), 'dimensional_fold');
  assert.equal(layerForDepth(0.72), 'deep_core');
  assert.equal(layerForDepth(1.0), 'deep_core');

  const init = createBhInteriorState();
  assert.equal(init.active, false);
  assert.equal(init.layer, 'none');

  const sys = generateSystemFromCoords(...BH_SEEDS.dormant);
  const bh = sys.blackHole ?? makeMockBh(4000);
  const rs = bh.radius;
  const ship = createShipStateForSystem(sys);
  ship.posX = 0;
  ship.posY = 0;
  ship.posZ = rs * 1.01;
  ship.bhRadiusRatio = 1.01;

  // Holding inward thrust below BH_INTERIOR_HOLD_SEC (0.45s) stays outside.
  for (let i = 0; i < 6; i++) stepBhInterior(ship, bh, -0.5, false, 0.05);
  assert.equal(ship.bhInterior?.active ?? false, false, 'should stay outside before hold threshold');

  // Continuing inward thrust past 0.45s enters Archive layer.
  for (let i = 0; i < 5; i++) stepBhInterior(ship, bh, -0.5, false, 0.05);
  assert.equal(ship.bhInterior?.active, true, 'should enter interior after hold threshold');
  assert.equal(ship.bhInterior?.layer, 'archive');

  // Deep core transition and NaN-free ESCAPE/SURGE ejection to > 3.0 * rs.
  forceEnterBhInterior(ship, 'deep_core', bh);
  assert.equal(ship.bhInterior?.active, true);
  assert.equal(ship.bhInterior?.layer, 'deep_core');
  assert.ok((ship.bhInterior?.depth01 ?? 0) >= 0.72 && (ship.bhInterior?.depth01 ?? 0) <= 1.0);

  triggerBhEject(ship, rs);
  assert.equal(ship.bhInterior?.ejecting, true);
  for (let i = 0; i < 120; i++) {
    stepBhInterior(ship, bh, 0, false, 0.02);
    const bi = ship.bhInterior!;
    assert.ok(Number.isFinite(ship.posX) && Number.isFinite(ship.posY) && Number.isFinite(ship.posZ));
    assert.ok(Number.isFinite(bi.blend01) && Number.isFinite(bi.depth01) && Number.isFinite(bi.ejectProg));
    if (!bi.ejecting && !bi.active) break;
  }
  const finalR = Math.hypot(ship.posX, ship.posY, ship.posZ);
  assert.equal(ship.bhInterior?.active, false);
  assert.equal(ship.bhInterior?.ejecting, false);
  assert.ok(finalR > 3.0 * rs, `expected safe ejection > 3*rs (${3 * rs}), got ${finalR}`);
});

test('frozen seedBank box blocks wormholes and legacy generateSystem keeps badges untouched', () => {
  const legacyCoords: readonly (readonly [number, number, number])[] = [
    ...Object.values(STAR_SEEDS),
    ...Object.values(BINARY_SEEDS),
    ...Object.values(BIOME_SEEDS).map((e) => e.coords),
    ...Object.values(SCALE_SEEDS).map((e) => e.coords),
    ...Object.values(DIVE_SEEDS).map((e) => e.coords),
    ...Object.values(LANDMARK_SEEDS),
    BH_SEEDS.dormant,
  ];
  for (const [gx, gy, gz] of legacyCoords) {
    assert.equal(isFrozenSeedBankBox(gx, gy, gz), true, `expected frozen box for (${gx},${gy},${gz})`);
    assert.equal(rollWormholeForCoords(gx, gy, gz), null, `unexpected wormhole in frozen box (${gx},${gy},${gz})`);
    const sys = generateSystemFromCoords(gx, gy, gz);
    assert.ok(!sys.wormhole, `system inside frozen box must have no wormhole at (${gx},${gy},${gz})`);
  }

  const dormantSeed = previewSystemAt(...BH_SEEDS.dormant).seed;
  const legacyDormant = generateSystem(dormantSeed);
  assert.equal(legacyDormant.badge, 'DORMANT BH');

  const xraySeed = previewSystemAt(...BH_SEEDS.xray).seed;
  const legacyXray = generateSystem(xraySeed);
  assert.equal(legacyXray.badge, 'X-RAY BH');
});

test('applySkyPreset handles all Tab 5 presets and leaves other tabs unhandled', () => {
  const calls: string[] = [];
  const wh: WormholeSpec = {
    id: 'wh-lab', b0: 300, throatPos: { x: 100, y: 0, z: -200 },
    axis: { x: 0, y: 0, z: 1 }, dstCoords: [42, 18, 9], seed: 7,
    tintA: [0.3, 0.7, 1], tintB: [1, 0.6, 0.3],
  };
  let lastPose: readonly [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let enteredLayer: BhInteriorLayer = 'none';
  const mockSys = generateSystemFromCoords(...BH_SEEDS.xray);
  const ctx: SkyPresetContext = {
    getSystem: () => ({ ...mockSys, wormhole: wh }),
    jumpToCoords: (gx, gy, gz) => { calls.push(`jump:${gx},${gy},${gz}`); },
    setShipPose: (x, y, z, yaw, pitch) => { lastPose = [x, y, z, yaw, pitch]; calls.push('pose'); },
    setBhVariant: (v) => { calls.push(`bh:${v}`); },
    enterBhInterior: (l) => { enteredLayer = l; calls.push(`enter:${l}`); },
    exitBhInterior: () => { enteredLayer = 'none'; calls.push('exit'); },
    ensureWormhole: () => wh,
    placeAtRockySunset: () => { calls.push('sunset'); },
    placeAtLandmark: (id) => { calls.push(`lm:${id}`); },
  };

  for (const p of LAB_PRESETS.filter((item) => item.tab === 'sky')) {
    assert.equal(applySkyPreset(p.id, ctx), true, `expected applySkyPreset to handle ${p.id}`);
  }
  assert.equal(applySkyPreset('star-G', ctx), false);
  assert.equal(applySkyPreset('rear-stickers', ctx), false);
  assert.ok(calls.includes('bh:gargantua') && calls.includes('bh:agn_torus'));
  assert.ok(calls.includes('enter:archive') && calls.includes('enter:dimensional_fold') && calls.includes('enter:deep_core'));
  assert.ok(calls.includes('sunset') && calls.includes('lm:spiral-galaxy'));
  assert.equal(enteredLayer, 'none');

  // Verify wormhole pose stands off along axis looking straight at throatPos.
  assert.equal(applySkyPreset('ellis-wormhole', ctx), true);
  assert.ok(lastPose[2] > wh.throatPos.z + wh.b0, `expected standoff outside throat, got z=${lastPose[2]}`);
  assert.ok(Math.abs(lastPose[3]) < 1e-4 && Math.abs(lastPose[4]) < 1e-4, `expected look straight down -Z, got yaw=${lastPose[3]} pitch=${lastPose[4]}`);

  assert.equal(FUTURE_BADGES.length, 1);
  assert.equal(FUTURE_BADGES[0].note, 'Scheduled: Pass 18');
});
