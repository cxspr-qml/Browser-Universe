import assert from 'node:assert/strict';
import test from 'node:test';
import { computeGlareState } from '../render/glareState';
import { compressDistance, compressWorldToCamera } from '../render/horizonCompress';
import {
  AU_TO_U,
  BELT_CENTER_AU,
  BELT_MAX_DESKTOP,
  BINARY_CLEARANCE_FACTOR,
  BINARY_SEPARATION_U,
  HORIZON_D0,
  OMEGA_1AU_RAD_S,
  SPACE_FAR,
} from './constants';
import {
  computeOrbitalOmega,
  evalBinaryOrbitRadii,
  evalKeplerOrbit,
  evalKeplerVelocity,
  solveKepler2,
} from './orbits';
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

test('archetype distribution across 500 seeds matches ~78% single, ~14% binary, ~8% blackhole', () => {
  const counts = { single: 0, binary: 0, blackhole: 0 };
  for (let i = 0; i < 500; i++) {
    counts[generateSystem(hashCoords(i, i * 3, -i)).archetype]++;
  }
  assert.ok(counts.single > 340 && counts.single < 435, `single=${counts.single}`);
  assert.ok(counts.binary > 42 && counts.binary < 105, `binary=${counts.binary}`);
  assert.ok(counts.blackhole > 18 && counts.blackhole < 70, `blackhole=${counts.blackhole}`);
});

test('single star stays strictly at (0,0,0) with zero velocity over 600 simulated seconds', () => {
  const sys = generateSystem(42, 'single');
  assert.equal(sys.stars.length, 1);
  const st = sys.stars[0];
  const p = { x: 1, y: 1, z: 1 };
  const v = { x: 1, y: 1, z: 1 };
  for (let t = 0; t <= 600; t += 10) {
    st.getPosition(t, p);
    st.getVelocity(t, v);
    assert.equal(p.x, 0);
    assert.equal(p.y, 0);
    assert.equal(p.z, 0);
    assert.equal(v.x, 0);
    assert.equal(v.y, 0);
    assert.equal(v.z, 0);
  }
  assert.ok(st.spinSpeed > 0, 'single star should retain axial spin speed');
});

test('all planets stay on exact Keplerian ellipses with zero star collisions over 600s', () => {
  const p = { x: 0, y: 0, z: 0 };
  const v = { x: 0, y: 0, z: 0 };
  const sp = { x: 0, y: 0, z: 0 };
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
          const sep = Math.hypot(p.x - sp.x, p.y - sp.y, p.z - sp.z);
          assert.ok(sep > st.radius + pl.radius, 'planet must never collide with star');
        }
        if (sys.blackHole) {
          assert.ok(actualR > sys.blackHole.radius + pl.radius, 'planet must never hit black hole');
        }
      }
    }
  }
});

test('1 AU planet sweeps 42 deg in 220s, 22.9 deg in 120s, and 28.6 deg in 150s', () => {
  const omega = computeOrbitalOmega(AU_TO_U, 1.0);
  assert.ok(Math.abs(omega - OMEGA_1AU_RAD_S) < 1e-12);
  const el = {
    semiMajor: AU_TO_U,
    eccentricity: 0,
    inclination: 0,
    ascNode: 0,
    argPeriapsis: 0,
    meanAnomaly0: 0,
    omega,
  };
  const angleAt = (t: number): number => {
    const out = evalKeplerOrbit(el, t, { x: 0, y: 0, z: 0 });
    let deg = (Math.atan2(out.z, out.x) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  };
  assert.ok(Math.abs(angleAt(220) - 42.0) < 0.1, `220s=${angleAt(220)}`);
  assert.ok(Math.abs(angleAt(120) - 22.91) < 0.1, `120s=${angleAt(120)}`);
  assert.ok(Math.abs(angleAt(150) - 28.64) < 0.1, `150s=${angleAt(150)}`);
});

test('binary stars orbit fixed barycenter on opposite phases with circumbinary clearance >= 3.5 * aBin', () => {
  const sys = generateSystem(123456, 'binary');
  assert.equal(sys.stars.length, 2);
  const [a, b] = sys.stars;
  const { rA, rB } = evalBinaryOrbitRadii(BINARY_SEPARATION_U, a.mass, b.mass);
  assert.ok(Math.abs(a.orbitRadius - rA) < 1e-6);
  assert.ok(Math.abs(b.orbitRadius - rB) < 1e-6);
  assert.ok(Math.abs(b.theta0 - a.theta0 - Math.PI) < 1e-12);

  const pA = { x: 0, y: 0, z: 0 };
  const pB = { x: 0, y: 0, z: 0 };
  for (let t = 0; t <= 300; t += 25) {
    a.getPosition(t, pA);
    b.getPosition(t, pB);
    const comX = a.mass * pA.x + b.mass * pB.x;
    const comY = a.mass * pA.y + b.mass * pB.y;
    const comZ = a.mass * pA.z + b.mass * pB.z;
    assert.ok(Math.hypot(comX, comY, comZ) < 1e-6, 'barycenter must stay fixed at origin');
  }
  const minAllowed = BINARY_CLEARANCE_FACTOR * BINARY_SEPARATION_U;
  for (const pl of sys.planets) {
    assert.ok(pl.semiMajor >= minAllowed, `a=${pl.semiMajor} < ${minAllowed}`);
  }
});

test('black hole stays strictly stationary at (0,0,0) with frost belt around 2.70 AU', () => {
  const sys = generateSystem(987654, 'blackhole');
  assert.equal(sys.stars.length, 0);
  assert.ok(sys.blackHole);
  const p = { x: 5, y: 5, z: 5 };
  sys.blackHole.getPosition(600, p);
  assert.equal(p.x, 0);
  assert.equal(p.y, 0);
  assert.equal(p.z, 0);
  const midBelt = (sys.belt.innerR + sys.belt.outerR) * 0.5;
  assert.ok(Math.abs(midBelt - BELT_CENTER_AU * AU_TO_U) < 1);
  assert.ok(sys.belt.count <= BELT_MAX_DESKTOP);
});

test('moon getPosition returns caller out object and stays within parent orbital shell', () => {
  const sys = generateSystem(42, 'single');
  const host = sys.planets.find((pl) => pl.moons.length > 0);
  assert.ok(host, 'expected at least one planet with a moon');
  const moon = host.moons[0];
  const pPos = { x: 0, y: 0, z: 0 };
  const mPos = { x: 0, y: 0, z: 0 };
  const ret = moon.getPosition(120, mPos);
  assert.equal(ret, mPos);
  host.getPosition(120, pPos);
  const dist = Math.hypot(mPos.x - pPos.x, mPos.y - pPos.y, mPos.z - pPos.z);
  assert.ok(Math.abs(dist - moon.orbitRadius) < 1e-6);
});

test('Logarithmic C1 horizon compression is continuous at D0=4000 and keeps 20M u inside SPACE_FAR', () => {
  assert.equal(compressDistance(2500), 2500);
  assert.equal(compressDistance(HORIZON_D0), HORIZON_D0);
  const eps = 1e-3;
  const slope = (compressDistance(HORIZON_D0 + eps) - compressDistance(HORIZON_D0)) / eps;
  assert.ok(Math.abs(slope - 1.0) < 1e-3, `slope=${slope}`);
  const far20M = compressDistance(20_000_000);
  assert.ok(far20M > HORIZON_D0 && far20M < SPACE_FAR, `far20M=${far20M}`);

  const out = { rx: 0, ry: 0, rz: 0, trueDist: 0, renderDist: 0, scale: 0 };
  compressWorldToCamera(0, 0, -20_000_000, 0, 0, 0, out);
  const trueAng = 2800 / 20_000_000;
  const compAng = (2800 * out.scale) / out.renderDist;
  assert.ok(Math.abs(trueAng - compAng) < 1e-12);
});

test('zero-NaN edge cases: r=0, e=0, d=0, i=PI/2', () => {
  const out = { rx: 0, ry: 0, rz: 0, trueDist: 0, renderDist: 0, scale: 0 };
  compressWorldToCamera(10, 20, 30, 10, 20, 30, out);
  assert.equal(out.scale, 1);
  assert.equal(out.renderDist, 0);
  assert.ok(Number.isFinite(out.rx) && Number.isFinite(out.ry) && Number.isFinite(out.rz));

  assert.equal(compressDistance(0), 0);
  assert.equal(compressDistance(Number.NaN), 0);
  assert.equal(solveKepler2(1.23, 0), 1.23);

  const elPolar = {
    semiMajor: AU_TO_U,
    eccentricity: 0.1,
    inclination: Math.PI * 0.5,
    ascNode: 0.4,
    argPeriapsis: 1.1,
    meanAnomaly0: 0.7,
    omega: OMEGA_1AU_RAD_S,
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
  assert.equal(out.eGlare, 0);
  assert.equal(out.exposure, 1);
  assert.equal(out.magLimit, 6.5);
  assert.equal(out.veilStrength, 0);

  const gNear = computeGlareState(9000, 3000, 1.0, 'G', 1, { ...out });
  const oNear = computeGlareState(9000, 3000, 11.0, 'O', 1, { ...out });
  const gFar = computeGlareState(AU_TO_U * 5.2, 3000, 1.0, 'G', 1, { ...out });
  assert.ok(oNear.magLimit < gNear.magLimit && gNear.magLimit < gFar.magLimit);
  assert.ok(oNear.exposure >= 0.38 && oNear.exposure <= 1.0);
  assert.ok(oNear.eGlare > gNear.eGlare && gFar.eGlare < 0.05);

  const validBiomes = new Set(['scorched', 'barren', 'desert', 'earthlike', 'ice', 'gas', 'icegiant']);
  for (let i = 0; i < 40; i++) {
    const sys = generateSystem(hashCoords(i + 1, i * 2, -i));
    for (const pl of sys.planets) {
      assert.ok(validBiomes.has(pl.biome), `invalid biome=${pl.biome}`);
    }
  }
});
