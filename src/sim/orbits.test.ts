import assert from 'node:assert/strict';
import test from 'node:test';
import { computeGlareState } from '../render/glareState';
import { compressDistance, compressWorldToCamera } from '../render/horizonCompress';
import {
  AU_TO_U, BELT_CENTER_AU, BELT_MAX_DESKTOP, BINARY_CLEARANCE_FACTOR, BINARY_SEPARATION_U,
  HORIZON_D0, HORIZON_L, OMEGA_1AU_RAD_S, R_STAR_DEFAULT_U, SPACE_FAR, STAR_RADIUS_MAX_U, STAR_RADIUS_MIN_U,
} from './constants';
import { checkBeltCollision, type BeltHit, type BeltQuerySource } from './beltCollision';
import { computeOrbitalOmega, evalBinaryOrbitRadii, evalKeplerOrbit, evalKeplerVelocity, solveKepler2 } from './orbits';
import { getStarSpec } from './starCatalog';
import { generateSystem, generateSystemFromCoords, hashCoords } from './systemGen';

test('hashCoords and generateSystemFromCoords are deterministic', () => {
  const s1 = generateSystemFromCoords(14, -3, 8);
  const s2 = generateSystemFromCoords(14, -3, 8);
  assert.equal(s1.seed, s2.seed);
  assert.equal(s1.name, s2.name);
  assert.equal(s1.archetype, s2.archetype);
  assert.equal(s1.planets.length, s2.planets.length);
  assert.notEqual(hashCoords(14, -3, 8), hashCoords(14, -3, 9));
});

test('archetype distribution across 2000 seeds matches ~84.25% single, ~15% binary, ~0.75% blackhole', () => {
  const counts = { single: 0, binary: 0, blackhole: 0 };
  for (let i = 0; i < 2000; i++) counts[generateSystem(hashCoords(i, i * 3, -i)).archetype]++;
  assert.ok(counts.single > 1600 && counts.single < 1770, `single=${counts.single}`);
  assert.ok(counts.binary > 230 && counts.binary < 370, `binary=${counts.binary}`);
  assert.ok(counts.blackhole >= 6 && counts.blackhole <= 28, `blackhole=${counts.blackhole}`);
});

test('single star stays strictly at (0,0,0) with zero velocity over 600 simulated seconds', () => {
  const sys = generateSystem(42, 'single');
  assert.equal(sys.stars.length, 1);
  const st = sys.stars[0];
  const p = { x: 1, y: 1, z: 1 }, v = { x: 1, y: 1, z: 1 };
  for (let t = 0; t <= 600; t += 10) {
    st.getPosition(t, p);
    st.getVelocity(t, v);
    assert.equal(p.x, 0); assert.equal(p.y, 0); assert.equal(p.z, 0);
    assert.equal(v.x, 0); assert.equal(v.y, 0); assert.equal(v.z, 0);
  }
  assert.ok(st.spinSpeed > 0, 'single star should retain axial spin speed');
});

test('all planets stay on exact Keplerian ellipses with zero star collisions over 600s', () => {
  const p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 }, sp = { x: 0, y: 0, z: 0 };
  for (const seed of [7, 42, 1337, 98765]) {
    const sys = generateSystem(seed);
    assert.ok(sys.planets.length >= 3 && sys.planets.length <= 10, `count=${sys.planets.length}`);
    for (const pl of sys.planets) {
      assert.ok(pl.soiRadius >= 8 * pl.radius);
      assert.ok(pl.soiRadius >= 0.015 * pl.semiMajor - 1e-6);
      for (let t = 0; t <= 600; t += 30) {
        pl.getPosition(t, p);
        pl.getVelocity(t, v);
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
        assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
        const E = solveKepler2(pl.meanAnomaly0 + pl.omega * t, pl.eccentricity);
        const expectedR = pl.semiMajor * (1 - pl.eccentricity * Math.cos(E));
        const actualR = Math.hypot(p.x, p.y, p.z);
        assert.ok(Math.abs(actualR - expectedR) / expectedR < 1e-10, `r err=${Math.abs(actualR - expectedR)}`);
        for (const st of sys.stars) {
          st.getPosition(t, sp);
          assert.ok(Math.hypot(p.x - sp.x, p.y - sp.y, p.z - sp.z) > st.radius + pl.radius, 'planet must never collide with star');
        }
        if (sys.blackHole) assert.ok(actualR > sys.blackHole.radius + pl.radius, 'planet must never hit black hole');
      }
    }
  }
});

test('1 AU planet sweeps 42 deg in 4400s and 2.1 deg in 220s', () => {
  const omega = computeOrbitalOmega(AU_TO_U, 1.0);
  assert.ok(Math.abs(omega - OMEGA_1AU_RAD_S) < 1e-12);
  const el = {
    semiMajor: AU_TO_U, eccentricity: 0, inclination: 0, ascNode: 0, argPeriapsis: 0, meanAnomaly0: 0, omega,
  };
  const angleAt = (t: number): number => {
    const out = evalKeplerOrbit(el, t, { x: 0, y: 0, z: 0 });
    let deg = (Math.atan2(out.z, out.x) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  };
  assert.ok(Math.abs(angleAt(4400) - 42.0) < 0.1, `4400s=${angleAt(4400)}`);
  assert.ok(Math.abs(angleAt(220) - 2.1) < 0.05, `220s=${angleAt(220)}`);
  assert.ok(Math.abs(angleAt(120) - 1.145) < 0.05, `120s=${angleAt(120)}`);
});

test('binary stars orbit fixed barycenter on opposite phases with circumbinary clearance >= 3.5 * aBin', () => {
  const sys = generateSystem(123456, 'binary');
  assert.equal(sys.stars.length, 2);
  const [a, b] = sys.stars;
  const { rA, rB } = evalBinaryOrbitRadii(BINARY_SEPARATION_U, a.mass, b.mass);
  assert.ok(Math.abs(a.orbitRadius - rA) < 1e-6);
  assert.ok(Math.abs(b.orbitRadius - rB) < 1e-6);
  assert.ok(Math.abs(b.theta0 - a.theta0 - Math.PI) < 1e-12);
  assert.ok(a.orbitRadius + b.orbitRadius >= 2.4 * (a.radius + b.radius) - 1e-6, 'binary stars must not overlap');

  const pA = { x: 0, y: 0, z: 0 }, pB = { x: 0, y: 0, z: 0 };
  for (let t = 0; t <= 300; t += 25) {
    a.getPosition(t, pA);
    b.getPosition(t, pB);
    assert.ok(Math.hypot(a.mass * pA.x + b.mass * pB.x, a.mass * pA.y + b.mass * pB.y, a.mass * pA.z + b.mass * pB.z) < 1e-6);
  }
  const minAllowed = BINARY_CLEARANCE_FACTOR * BINARY_SEPARATION_U;
  for (const pl of sys.planets) assert.ok(pl.semiMajor >= minAllowed, `a=${pl.semiMajor} < ${minAllowed}`);
});

test('black hole stays strictly stationary at (0,0,0) with frost belt around 2.70 AU', () => {
  const sys = generateSystem(987654, 'blackhole');
  assert.equal(sys.stars.length, 0);
  assert.ok(sys.blackHole);
  const p = { x: 5, y: 5, z: 5 };
  sys.blackHole.getPosition(600, p);
  assert.equal(p.x, 0); assert.equal(p.y, 0); assert.equal(p.z, 0);
  assert.ok(Math.abs((sys.belt.innerR + sys.belt.outerR) * 0.5 - BELT_CENTER_AU * AU_TO_U) < 1);
  assert.ok(sys.belt.count <= BELT_MAX_DESKTOP);
});

test('moon getPosition returns caller out object and stays within parent orbital shell', () => {
  const sys = generateSystem(42, 'single');
  const host = sys.planets.find((pl) => pl.moons.length > 0);
  assert.ok(host, 'expected at least one planet with a moon');
  const moon = host.moons[0];
  const pPos = { x: 0, y: 0, z: 0 }, mPos = { x: 0, y: 0, z: 0 };
  assert.equal(moon.getPosition(120, mPos), mPos);
  host.getPosition(120, pPos);
  assert.ok(Math.abs(Math.hypot(mPos.x - pPos.x, mPos.y - pPos.y, mPos.z - pPos.z) - moon.orbitRadius) < 1e-6);
});

test('Logarithmic C1 horizon compression is continuous at D0=8000 and keeps 20M u inside SPACE_FAR=100000', () => {
  assert.equal(HORIZON_D0, 8000);
  assert.equal(HORIZON_L, 12000);
  assert.equal(SPACE_FAR, 100000);
  assert.equal(compressDistance(5000), 5000);
  assert.equal(compressDistance(HORIZON_D0), HORIZON_D0);
  const eps = 1e-3;
  const slope = (compressDistance(HORIZON_D0 + eps) - compressDistance(HORIZON_D0)) / eps;
  assert.ok(Math.abs(slope - 1.0) < 1e-3, `slope=${slope}`);
  const far20M = compressDistance(20_000_000);
  assert.ok(far20M > HORIZON_D0 && far20M < SPACE_FAR, `far20M=${far20M}`);

  const out = { rx: 0, ry: 0, rz: 0, trueDist: 0, renderDist: 0, scale: 0 };
  compressWorldToCamera(0, 0, -20_000_000, 0, 0, 0, out);
  assert.ok(Math.abs(R_STAR_DEFAULT_U / 20_000_000 - (R_STAR_DEFAULT_U * out.scale) / out.renderDist) < 1e-12);
});

test('star radii stay in [12000, 120000], G-star is ~27900 u, and 100 seeds have zero planet/binary collisions', () => {
  const gNominal = R_STAR_DEFAULT_U * getStarSpec('G').radiusScale;
  assert.equal(gNominal, 27900);
  const p = { x: 0, y: 0, z: 0 }, sp = { x: 0, y: 0, z: 0 }, spB = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < 100; i++) {
    const sys = generateSystem(hashCoords(i + 10, i * 5 - 3, 7 - i));
    for (const st of sys.stars) {
      assert.ok(st.radius >= STAR_RADIUS_MIN_U && st.radius <= STAR_RADIUS_MAX_U, `r=${st.radius}`);
    }
    if (sys.stars.length === 2) {
      sys.stars[0].getPosition(0, sp);
      sys.stars[1].getPosition(0, spB);
      const binSep = Math.hypot(sp.x - spB.x, sp.y - spB.y, sp.z - spB.z);
      assert.ok(binSep >= 2.4 * (sys.stars[0].radius + sys.stars[1].radius) - 1e-6, `binSep=${binSep}`);
    }
    for (const pl of sys.planets) {
      pl.getPosition(0, p);
      for (const st of sys.stars) {
        st.getPosition(0, sp);
        assert.ok(Math.hypot(p.x - sp.x, p.y - sp.y, p.z - sp.z) > st.radius + pl.radius, `seed ${i} collision`);
      }
      if (sys.blackHole) assert.ok(Math.hypot(p.x, p.y, p.z) > sys.blackHole.radius + pl.radius);
    }
  }
});

test('checkBeltCollision handles hits, misses, ignoreIndex, spin rotation, and non-finite inputs', () => {
  const positions = new Float32Array([600000, 0, 0, 620000, 50, 0]);
  const scales = new Float32Array([100, 0]);
  const src: BeltQuerySource = {
    innerR: 550000, outerR: 650000, thickness: 8000, spinSpeed: 0.25, count: 2, positions, scales,
  };
  const hit: BeltHit = { index: -1, wx: 0, wy: 0, wz: 0, nx: 0, ny: 0, nz: 0, radius: 0 };
  assert.equal(checkBeltCollision(src, 0, 0, 0, 0, 20, hit), false);
  assert.equal(checkBeltCollision(src, 0, 600000, 10000, 0, 20, hit), false);
  assert.equal(checkBeltCollision(src, 0, 620000, 50, 0, 20, hit), false); // scale=0 skipped
  assert.equal(checkBeltCollision(src, 0, Number.NaN, 0, 0, 20, hit), false);

  const t = 1.2, cs = Math.cos(t * src.spinSpeed), sn = Math.sin(t * src.spinSpeed);
  const wx = 600000 * cs, wz = 600000 * sn;
  assert.equal(checkBeltCollision(src, t, wx, 0, wz + 60, 50, hit), true);
  assert.equal(hit.index, 0);
  assert.equal(hit.radius, 100);
  assert.ok(Math.abs(hit.wx - wx) < 1e-3 && Math.abs(hit.wz - wz) < 1e-3);
  assert.ok(Number.isFinite(hit.nx) && Number.isFinite(hit.ny) && Number.isFinite(hit.nz));
  assert.ok(Math.abs(Math.hypot(hit.nx, hit.ny, hit.nz) - 1) < 1e-6);
  assert.equal(checkBeltCollision(src, t, wx, 0, wz + 60, 50, hit, 0), false);
});

test('zero-NaN edge cases: r=0, e=0, d=0, i=PI/2', () => {
  const out = { rx: 0, ry: 0, rz: 0, trueDist: 0, renderDist: 0, scale: 0 };
  compressWorldToCamera(10, 20, 30, 10, 20, 30, out);
  assert.equal(out.scale, 1); assert.equal(out.renderDist, 0);
  assert.ok(Number.isFinite(out.rx) && Number.isFinite(out.ry) && Number.isFinite(out.rz));
  assert.equal(compressDistance(0), 0);
  assert.equal(compressDistance(Number.NaN), 0);
  assert.equal(solveKepler2(1.23, 0), 1.23);

  const elPolar = {
    semiMajor: AU_TO_U, eccentricity: 0.1, inclination: Math.PI * 0.5,
    ascNode: 0.4, argPeriapsis: 1.1, meanAnomaly0: 0.7, omega: OMEGA_1AU_RAD_S,
  };
  const pos = evalKeplerOrbit(elPolar, 90, { x: 0, y: 0, z: 0 });
  const vel = evalKeplerVelocity(elPolar, 90, { x: 0, y: 0, z: 0 });
  assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z));
  assert.ok(Number.isFinite(vel.x) && Number.isFinite(vel.y) && Number.isFinite(vel.z));
  assert.ok(Math.abs(Math.hypot(pos.x, pos.y, pos.z) - AU_TO_U * (1 - 0.1 * Math.cos(solveKepler2(0.7 + OMEGA_1AU_RAD_S * 90, 0.1)))) < 1e-6);
});

test('glare adaptation clamps cleanly and generated planets carry valid biomes', () => {
  const out = { eGlare: -1, exposure: -1, magLimit: -1, veilStrength: -1 };
  computeGlareState(1, 1, 0, 'BH', 1, out);
  assert.equal(out.eGlare, 0); assert.equal(out.exposure, 1); assert.equal(out.magLimit, 6.5); assert.equal(out.veilStrength, 0);
  const gNear = computeGlareState(9000, 3000, 1.0, 'G', 1, { ...out });
  const oNear = computeGlareState(9000, 3000, 11.0, 'O', 1, { ...out });
  const gFar = computeGlareState(AU_TO_U * 5.2, 3000, 1.0, 'G', 1, { ...out });
  assert.ok(oNear.magLimit < gNear.magLimit && gNear.magLimit < gFar.magLimit);
  assert.ok(oNear.exposure >= 0.38 && oNear.exposure <= 1.0);
  assert.ok(oNear.eGlare > gNear.eGlare && gFar.eGlare < 0.05);

  const validBiomes = new Set(['scorched', 'barren', 'desert', 'earthlike', 'ice', 'gas', 'icegiant']);
  for (let i = 0; i < 40; i++) {
    const sys = generateSystem(hashCoords(i + 1, i * 2, -i));
    for (const pl of sys.planets) assert.ok(validBiomes.has(pl.biome), `invalid biome=${pl.biome}`);
  }
});
