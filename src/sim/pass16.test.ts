import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GALACTIC_SEEDS, STAR_SEEDS } from '../lab/seedBank';
import { R_STAR_DEFAULT_U, STAR_RADIUS_MAX_U, STAR_RADIUS_MIN_U } from './constants';
import { applyGalacticModulation, DENSE_CORE_RATE, EXTREME_CORE_RATE } from './coreGen';
import { HOME_CENTER_G, HOME_GALAXY_ID, sampleGalacticField } from './galacticField';
import { solveKeplerHighE } from './orbits';
import { createRng } from './systemData';
import { generateSystem, generateSystemFromCoords } from './systemGen';

test('sampleGalacticField is deterministic across core, arm, halo, void, and neighbor galaxies', () => {
  const probes: readonly (readonly [number, number, number])[] = [
    [HOME_CENTER_G.x, HOME_CENTER_G.y, HOME_CENTER_G.z],
    GALACTIC_SEEDS.denseCore,
    GALACTIC_SEEDS.home,
    GALACTIC_SEEDS.halo,
    GALACTIC_SEEDS.void,
  ];
  for (const [gx, gy, gz] of probes) {
    const a = sampleGalacticField(gx, gy, gz);
    const b = sampleGalacticField(gx, gy, gz);
    assert.deepEqual(a, b);
    assert.ok(a.neighbors.length > 0 && a.neighbors.length <= 4, `expected 1..4 neighbors at ${gx},${gy},${gz}`);
    for (const n of a.neighbors) {
      const len = Math.hypot(n.dirX, n.dirY, n.dirZ);
      assert.ok(Math.abs(len - 1) < 1e-6, `neighbor dir not unit length: ${len}`);
      assert.ok(n.angRadius > 0 && n.brightness > 0);
    }
  }

  assert.equal(sampleGalacticField(...GALACTIC_SEEDS.home).galaxyId, HOME_GALAXY_ID);
  assert.equal(sampleGalacticField(...GALACTIC_SEEDS.home).region, 'arm');
  assert.equal(sampleGalacticField(...GALACTIC_SEEDS.halo).region, 'halo');
  assert.equal(sampleGalacticField(...GALACTIC_SEEDS.void).region, 'void');

  const vNear = sampleGalacticField(0, 0, -400 + 800).voidFactor;
  const vMid = sampleGalacticField(0, 0, -400 + 1250).voidFactor;
  const vFar = sampleGalacticField(0, 0, -400 + 1800).voidFactor;
  assert.ok(vNear < vMid && vMid < vFar, `expected rising voidFactor: ${vNear}, ${vMid}, ${vFar}`);
  assert.equal(vNear, 0);
  assert.ok(vFar > 0.99);
});

test('solveKeplerHighE achieves < 1e-6 rad residual for e in [0.65, 0.92]', () => {
  const eccentricities = [0.65, 0.72, 0.79, 0.80, 0.84, 0.88, 0.92];
  for (const e of eccentricities) {
    for (let i = 0; i < 20; i++) {
      const m = -Math.PI + (i / 19) * Math.PI * 2;
      const E = solveKeplerHighE(m, e);
      const residual = Math.abs(E - e * Math.sin(E) - m);
      assert.ok(residual < 1e-6, `residual ${residual} too large at e=${e}, M=${m}`);
    }
  }
});

test('spatial densities decline core > arm > halo > void and core modulation rates match spec', () => {
  const core = sampleGalacticField(HOME_CENTER_G.x, HOME_CENTER_G.y, HOME_CENTER_G.z);
  const arm = sampleGalacticField(...GALACTIC_SEEDS.home);
  const halo = sampleGalacticField(...GALACTIC_SEEDS.halo);
  const deepVoid = sampleGalacticField(...GALACTIC_SEEDS.void);

  assert.ok(core.coreDensity > arm.diskDensity, `core=${core.coreDensity} arm=${arm.diskDensity}`);
  assert.ok(arm.diskDensity > halo.diskDensity, `arm=${arm.diskDensity} halo=${halo.diskDensity}`);
  assert.ok(halo.coreDensity > deepVoid.coreDensity, `halo=${halo.coreDensity} void=${deepVoid.coreDensity}`);
  assert.equal(deepVoid.diskDensity, 0);
  assert.ok(deepVoid.coreDensity < 1e-6, `deepVoid.coreDensity=${deepVoid.coreDensity}`);

  let denseTotal = 0;
  let denseHits = 0;
  for (let i = 0; i < 1200; i++) {
    const gx = (i % 40) - 20;
    const gz = HOME_CENTER_G.z - 30 + Math.floor(i / 40) * 2;
    const gy = (i % 5) - 2;
    const g = sampleGalacticField(gx, gy, gz);
    if (g.region !== 'dense_core' && g.region !== 'bulge') continue;
    denseTotal++;
    if (generateSystemFromCoords(gx, gy, gz).coreCluster?.kind === 'dense') denseHits++;
  }
  const denseRate = denseHits / denseTotal;
  assert.ok(denseRate > DENSE_CORE_RATE * 0.5 && denseRate < DENSE_CORE_RATE * 1.6, `denseRate=${denseRate}`);

  const extSample = sampleGalacticField(...GALACTIC_SEEDS.extremeCore);
  assert.ok(extSample.rCore < 4 && extSample.region === 'extreme_core');
  let extHits = 0;
  const trials = 3000;
  const rng = createRng(0x16c0de);
  for (let i = 0; i < trials; i++) {
    const sys = generateSystem(i + 1);
    applyGalacticModulation(sys, extSample, rng, R_STAR_DEFAULT_U, STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
    if (sys.coreCluster?.kind === 'extreme') {
      extHits++;
      const sStars = sys.coreCluster.sStars;
      assert.ok(sStars.length >= 6 && sStars.length <= 12, `sStars=${sStars.length}`);
      for (const s of sStars) {
        assert.ok(s.elements.eccentricity >= 0.65 && s.elements.eccentricity <= 0.92);
      }
    }
  }
  const extRate = extHits / trials;
  assert.ok(extRate > EXTREME_CORE_RATE * 0.45 && extRate < EXTREME_CORE_RATE * 1.8, `extRate=${extRate}`);
});

test('legacy seedBank home disk coordinates remain deterministic and unmodulated', () => {
  for (const [cls, coords] of Object.entries(STAR_SEEDS)) {
    const a = generateSystemFromCoords(...coords);
    const b = generateSystemFromCoords(...coords);
    assert.equal(a.seed, b.seed);
    assert.equal(a.badge, b.badge);
    assert.equal(a.coreCluster, undefined);
    if (cls === 'giant') assert.ok(a.badge.endsWith('-GIANT'));
    else assert.equal(a.badge, `${cls}-STAR`);
  }
});
