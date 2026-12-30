import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BH_SEEDS, BINARY_SEEDS, BIOME_SEEDS, DIVE_SEEDS, FUTURE_BADGES, GALACTIC_SEEDS,
  LAB_PRESETS, LANDMARK_SEEDS, SCALE_SEEDS, STAR_SEEDS,
} from '../lab/seedBank';
import { resolveDiveBiome } from '../render/stormDiveBiomes';
import type { LandmarkType } from '../shaders/deepSkyLandmarks';
import { AU_TO_U } from './constants';
import { sampleGalacticField } from './galacticField';
import { InterstellarController } from './interstellarController';
import {
  applyCruisePinpointsFromBearing, createInterstellarCruiseState,
  evalCruiseRimBell, evalCruiseTransitT, stepInterstellarCruise,
} from './interstellarCruise';
import { generateSystemFromCoords, previewSystemAt } from './systemGen';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LANDMARK_SPECS: readonly [LandmarkType, number][] = [
  ['spiral-galaxy', 0.050], ['globular-cluster', 0.040], ['ring-nebula', 0.025],
  ['horsehead-nebula', 0.015], ['pillars-of-creation', 0.013], ['crab-nebula', 0.012], ['einstein-ring', 0.010],
];
const TOTAL_PROB = LANDMARK_SPECS.reduce((s, x) => s + x[1], 0);
function pickSpec(rng: () => number, exclude?: LandmarkType): LandmarkType {
  let pool = 0; for (const [t, p] of LANDMARK_SPECS) if (t !== exclude) pool += p;
  let target = rng() * pool;
  for (const [t, p] of LANDMARK_SPECS) if (t !== exclude && (target -= p) <= 0) return t;
  return LANDMARK_SPECS[0][0];
}
function landmarksForSeed(seed: number): LandmarkType[] {
  const rng = mulberry32(seed ^ 0x517cc1b7);
  if (rng() >= TOTAL_PROB) return [];
  const f = pickSpec(rng);
  return rng() < 0.20 ? [f, pickSpec(rng, f)] : [f];
}

test('seedBank star, giant, binary, and black hole coordinates match badges exactly', () => {
  for (const [cls, c] of Object.entries(STAR_SEEDS)) {
    const p = previewSystemAt(c[0], c[1], c[2]);
    if (cls === 'giant') assert.ok(p.badge.endsWith('-GIANT'), `expected giant, got ${p.badge}`);
    else assert.equal(p.badge, `${cls}-STAR`);
  }
  for (const [pair, c] of Object.entries(BINARY_SEEDS)) {
    const sys = generateSystemFromCoords(c[0], c[1], c[2]);
    assert.equal(sys.archetype, 'binary');
    assert.equal(`${sys.stars[0].cls}${sys.stars[1].cls}`, pair);
  }
  assert.equal(previewSystemAt(...BH_SEEDS.dormant).badge, 'DORMANT BH');
  assert.equal(previewSystemAt(...BH_SEEDS.xray).badge, 'X-RAY BH');
});

test('seedBank planet biomes, tiered radii, moons, rings, dives, and landmarks verify cleanly', () => {
  for (const [biome, entry] of Object.entries(BIOME_SEEDS)) {
    const sys = generateSystemFromCoords(...entry.coords);
    const p = sys.planets.find((pl) => pl.id === entry.planetId);
    assert.ok(p && p.biome === biome, `missing biome ${biome} at ${entry.coords}`);
  }
  const sysL = generateSystemFromCoords(...SCALE_SEEDS.rockyLarge.coords);
  const pLarge = sysL.planets.find((pl) => pl.id === SCALE_SEEDS.rockyLarge.planetId)!;
  const pSmall = sysL.planets.find((pl) => pl.id === SCALE_SEEDS.rockySmall.planetId)!;
  assert.ok(pLarge.radius >= 680 && pLarge.radius <= 1065);
  assert.ok(pSmall.radius >= 116 && pSmall.radius <= 209);

  const sysR = generateSystemFromCoords(...SCALE_SEEDS.ringedGiant.coords);
  const pRing = sysR.planets.find((pl) => pl.id === SCALE_SEEDS.ringedGiant.planetId)!;
  assert.ok(pRing.ring !== undefined && (pRing.biome === 'gas' || pRing.biome === 'icegiant'));

  const mParent = sysL.planets.find((pl) => pl.id === SCALE_SEEDS.moonLarge.planetId)!;
  const mLarge = mParent.moons.find((m) => m.id === SCALE_SEEDS.moonLarge.moonId)!;
  const mSmall = mParent.moons.find((m) => m.id === SCALE_SEEDS.moonSmall.moonId)!;
  assert.ok(mLarge.radius >= 74 && mLarge.radius <= 142);
  assert.ok(mSmall.radius >= 17 && mSmall.radius <= 40);

  for (const meta of Object.values(DIVE_SEEDS)) {
    const sys = generateSystemFromCoords(...meta.coords);
    const p = sys.planets.find((pl) => pl.id === meta.planetId)!;
    const aAU = meta.overrideSemiMajorAU ?? p.semiMajor / AU_TO_U;
    assert.equal(resolveDiveBiome(p.kind, p.biome, aAU, sys.stars[0]?.luminosity ?? 1, p.seed), meta.biome);
  }
  for (const [lm, coords] of Object.entries(LANDMARK_SEEDS)) {
    const list = landmarksForSeed(previewSystemAt(...coords).seed);
    assert.ok(list.includes(lm as LandmarkType), `landmark ${lm} missing at ${coords}`);
  }
});

test('consecutive planet orbits never overlap across 120 procedural seeds', () => {
  for (let i = 0; i < 120; i++) {
    const sys = generateSystemFromCoords(10 + (i % 20), -8 + Math.floor(i / 20), 4);
    for (let j = 1; j < sys.planets.length; j++) {
      const prev = sys.planets[j - 1], curr = sys.planets[j];
      const clearOf = (pl: typeof prev): number => {
        const mOut = pl.moons.length ? pl.moons[pl.moons.length - 1].orbitRadius + pl.moons[pl.moons.length - 1].radius : 0;
        return Math.max(pl.radius * 1.5, pl.ring ? pl.radius * pl.ring.outerScale : 0, mOut);
      };
      const gap = curr.semiMajor * (1 - curr.eccentricity) - prev.semiMajor * (1 + prev.eccentricity);
      assert.ok(gap >= clearOf(prev) + clearOf(curr) - 1, `overlap at seed ${i} planets ${j - 1}/${j}: gap=${gap}`);
    }
  }
});

test('interstellarCruise bell fades to void mid-transit and latches fixed 3D bearings', () => {
  assert.equal(evalCruiseRimBell(0), 1);
  assert.equal(evalCruiseRimBell(0.5), 0);
  assert.equal(evalCruiseRimBell(1), 1);
  assert.ok(evalCruiseTransitT(0, 0.99) === 0);

  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const ctrl = new InterstellarController();
  ctrl.reset(sys);
  const st = createInterstellarCruiseState();
  ctrl.update(0.05, 45 * AU_TO_U, 0.95, 0.99, 0, -1, sys);
  const snap = ctrl.update(0.05, 52 * AU_TO_U, 0.99, 0.99, 0, -1, sys);
  stepInterstellarCruise(st, snap, 0, 0, -1, 590000, 0.05);
  assert.equal(st.active, true);
  assert.ok(st.targetDir.z < -0.99 && st.originDir.z > 0.99);

  // Changing heading after entry must NOT teleport latched world-space star bearings.
  stepInterstellarCruise(st, snap, 1, 0, 0, 590000, 0.05);
  assert.ok(st.targetDir.z < -0.99 && Math.abs(st.targetDir.x) < 1e-6);

  const ir = {
    hideSystem: false, expandPos: 1, expandScale: 1,
    cruiseOrigin: { rx: 0, ry: 0, rz: 0, r: 1, g: 1, b: 1 },
    cruiseTarget: { rx: 0, ry: 0, rz: 0, r: 1, g: 1, b: 1 },
  };
  applyCruisePinpointsFromBearing(ir, snap, st, 1, 0, 0);
  assert.ok(ir.cruiseTarget.rz < -20000 && ir.cruiseOrigin.rz > 20000);
});

test('seedBank GALACTIC_SEEDS match expected cosmic regions, badges, and clusters', () => {
  assert.equal(sampleGalacticField(...GALACTIC_SEEDS.home).region, 'arm');

  const armOBG = sampleGalacticField(...GALACTIC_SEEDS.armOB);
  const armOBS = generateSystemFromCoords(...GALACTIC_SEEDS.armOB);
  assert.equal(armOBG.region, 'arm');
  assert.ok(armOBS.badge === 'O-STAR' || armOBS.badge === 'B-STAR', `got ${armOBS.badge}`);

  const denseG = sampleGalacticField(...GALACTIC_SEEDS.denseCore);
  const denseS = generateSystemFromCoords(...GALACTIC_SEEDS.denseCore);
  assert.equal(denseG.region, 'dense_core');
  assert.equal(denseS.badge, 'DENSE CORE');
  assert.equal(denseS.coreCluster?.kind, 'dense');

  const extG = sampleGalacticField(...GALACTIC_SEEDS.extremeCore);
  const extS = generateSystemFromCoords(...GALACTIC_SEEDS.extremeCore);
  assert.equal(extG.region, 'extreme_core');
  assert.equal(extS.badge, 'SGR A* CORE');
  assert.equal(extS.coreCluster?.kind, 'extreme');
  assert.ok(extS.coreCluster.sStars.length >= 6 && extS.coreCluster.sStars.length <= 12);

  assert.equal(sampleGalacticField(...GALACTIC_SEEDS.halo).region, 'halo');
  const voidG = sampleGalacticField(...GALACTIC_SEEDS.void);
  assert.equal(voidG.region, 'void');
  assert.ok(voidG.voidFactor > 0.9 && voidG.neighbors.length > 0);
});

test('Tab 5 BH/Sky presets are unlocked and only Android Pilot remains scheduled for Pass 18', () => {
  const skyIds = new Set(LAB_PRESETS.filter((p) => p.tab === 'sky').map((p) => p.id));
  const required = [
    'bh-dormant', 'bh-gargantua', 'bh-agn', 'bh-xray',
    'bh-int-archive', 'bh-int-fold', 'bh-int-core',
    'ellis-wormhole', 'rocky-sky-sunset', 'hero-landmarks',
    'lm-spiral-galaxy', 'lm-globular-cluster', 'lm-ring-nebula',
    'lm-horsehead-nebula', 'lm-pillars-of-creation', 'lm-crab-nebula', 'lm-einstein-ring',
  ];
  for (const id of required) assert.ok(skyIds.has(id as typeof LAB_PRESETS[number]['id']), `missing Tab 5 preset ${id}`);

  assert.equal(FUTURE_BADGES.length, 1);
  assert.equal(FUTURE_BADGES[0].label, 'Android Pilot');
  assert.equal(FUTURE_BADGES[0].note, 'Scheduled: Pass 18');
  assert.ok(!FUTURE_BADGES.some((b) => b.label === 'Wormhole Transit' || b.label === '3-Layer BH Interior'));

  const inBox = (c: readonly [number, number, number]): boolean =>
    c[0] >= 10 && c[0] <= 44 && c[1] >= -12 && c[1] <= -8 && c[2] === 4;
  for (const c of Object.values(STAR_SEEDS)) assert.ok(inBox(c), `STAR_SEEDS outside box: ${c}`);
  for (const c of Object.values(BINARY_SEEDS)) assert.ok(inBox(c), `BINARY_SEEDS outside box: ${c}`);
  for (const e of Object.values(BIOME_SEEDS)) assert.ok(inBox(e.coords), `BIOME_SEEDS outside box: ${e.coords}`);
  for (const c of Object.values(LANDMARK_SEEDS)) assert.ok(inBox(c), `LANDMARK_SEEDS outside box: ${c}`);
  assert.ok(inBox(BH_SEEDS.dormant), `BH_SEEDS.dormant outside box: ${BH_SEEDS.dormant}`);
});
