import type { BlackHoleBody, CoreClusterSpec, SStarSpec, StarClass } from '../types/space';
import { SOI_RADIUS_MULT } from './constants';
import { computeOrbitalOmega } from './orbits';
import { getStarSpec } from './starCatalog';
import { isFrozenSeedBankBox, rollBhVariant } from './wormholeGen';

export const EXTREME_CORE_RATE = 0.01;
export const DENSE_CORE_RATE = 0.045;

const S_STAR_CLASSES: readonly StarClass[] = ['O', 'B', 'B', 'A', 'B', 'O', 'A'];

export function buildDenseCoreCluster(seed: number, rng: () => number): CoreClusterSpec {
  return {
    kind: 'dense',
    starCount: 150 + Math.floor(rng() * 90),
    seed: (seed ^ 0x4b1d9c3f) >>> 0,
    sStars: [],
  };
}

export function buildExtremeCoreBundle(
  seed: number,
  sysName: string,
  rng: () => number
): { blackHole: BlackHoleBody; coreCluster: CoreClusterSpec; massScale: number } {
  const bhRadius = 2600 + Math.round(rng() * 900);
  const blackHole: BlackHoleBody = {
    id: 'bh-sgra',
    name: `${sysName} SGR A*`,
    radius: bhRadius,
    soiRadius: Math.max(SOI_RADIUS_MULT * bhRadius, 24000),
    mass: 85.0,
    discInnerR: Math.round(bhRadius * 1.65),
    discOuterR: Math.round(bhRadius * 5.2),
    tiltX: 0.34,
    tiltZ: -0.22,
    colorA: [1.0, 0.88, 0.62],
    colorB: [0.98, 0.42, 0.14],
    seed: rng() * 100,
    getPosition: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
    getVelocity: (_t, out) => ((out.x = 0), (out.y = 0), (out.z = 0), out),
  };

  // Six to twelve high-eccentricity S-stars sweeping close around Sgr A* via solveKeplerHighE.
  const sCount = 6 + Math.floor(rng() * 7);
  const sStars: SStarSpec[] = [];
  for (let i = 0; i < sCount; i++) {
    const cls = S_STAR_CLASSES[Math.floor(rng() * S_STAR_CLASSES.length)];
    const spec = getStarSpec(cls);
    const e = 0.65 + rng() * 0.27;
    const periMin = bhRadius * (6.2 + rng() * 4.5);
    const semiMajor = periMin / (1 - e);
    const omega = computeOrbitalOmega(semiMajor, 8.5) * 6.5;
    sStars.push({
      id: `s-${i}`,
      name: `S${i + 1}`,
      cls,
      radius: 420 + rng() * 480,
      color: [spec.coreRgb[0], spec.coreRgb[1], spec.coreRgb[2]],
      elements: {
        semiMajor,
        eccentricity: e,
        inclination: ((rng() - 0.5) * 140 * Math.PI) / 180,
        ascNode: rng() * Math.PI * 2,
        argPeriapsis: rng() * Math.PI * 2,
        meanAnomaly0: rng() * Math.PI * 2,
        omega,
      },
    });
  }

  return {
    blackHole,
    massScale: 2.2,
    coreCluster: {
      kind: 'extreme',
      starCount: 240 + Math.floor(rng() * 80),
      seed: (seed ^ 0x7f4a7c15) >>> 0,
      sStars,
    },
  };
}

export function applyGalacticModulation(
  sys: import('../types/space').StarSystem,
  galactic: import('../types/space').GalacticSample,
  rng: () => number,
  rStarDefault: number,
  rMin: number,
  rMax: number
): void {
  const roll = rng();
  if (galactic.region === 'extreme_core' && roll < EXTREME_CORE_RATE) {
    const ext = buildExtremeCoreBundle(sys.seed, sys.name, rng);
    if (!isFrozenSeedBankBox(sys.gx, sys.gy, sys.gz)) {
      ext.blackHole.variant = rollBhVariant(sys.gx, sys.gy, sys.gz, sys.seed);
    }
    sys.archetype = 'blackhole'; sys.badge = 'SGR A* CORE';
    sys.stars = []; sys.blackHole = ext.blackHole; sys.coreCluster = ext.coreCluster;
    const d = ext.blackHole.radius * 9.5;
    sys.spawnPos = { x: 0, y: d * 0.24, z: d };
    sys.spawnYaw = 0; sys.spawnPitch = -0.235;
  } else if ((galactic.region === 'dense_core' || galactic.region === 'bulge') && roll < DENSE_CORE_RATE) {
    sys.coreCluster = buildDenseCoreCluster(sys.seed, rng);
    sys.badge = 'DENSE CORE';
  } else if (galactic.region === 'arm' && sys.archetype === 'single' && sys.stars.length === 1 && rng() < 0.22) {
    const ob = getStarSpec(rng() < 0.35 ? 'O' : 'B');
    const st = sys.stars[0];
    st.cls = ob.cls; st.luminosity = ob.luminosity; st.coreColor = ob.coreRgb;
    st.coronaColor = ob.coronaRgb; st.lightColor = ob.lightRgb;
    st.radius = Math.max(rMin, Math.min(rMax, rStarDefault * ob.radiusScale * 0.96));
    st.soiRadius = st.radius * 4.5;
    sys.badge = `${ob.cls}-STAR`;
    if (!isFrozenSeedBankBox(sys.gx, sys.gy, sys.gz)) {
      const minR = 10.2 * st.radius, curR = Math.hypot(sys.spawnPos.x, sys.spawnPos.y, sys.spawnPos.z);
      if (curR < minR) {
        const s = curR > 1e-4 ? minR / curR : 0;
        sys.spawnPos = s > 0 ? { x: sys.spawnPos.x * s, y: sys.spawnPos.y * s, z: sys.spawnPos.z * s } : { x: 0, y: minR * 0.18, z: minR };
      }
    }
  } else if (galactic.region === 'halo' && sys.archetype === 'single' && sys.stars.length === 1 && rng() < 0.35) {
    const old = getStarSpec(rng() < 0.5 ? 'K' : 'M');
    const st = sys.stars[0];
    st.cls = old.cls; st.luminosity = old.luminosity; st.coreColor = old.coreRgb;
    st.coronaColor = old.coronaRgb; st.lightColor = old.lightRgb;
    sys.badge = `${old.cls}-STAR`;
  } else if (galactic.region === 'void' && sys.planets.length > 4) {
    sys.planets = sys.planets.slice(0, 3);
    if (!sys.planets.some((p) => p.id === sys.heroPlanetId)) sys.heroPlanetId = sys.planets[0].id;
  }
}
