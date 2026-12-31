import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ControlInput, StarSystem, Vec3d } from '../types/space';
import { applyGalacticModulation } from './coreGen';
import { R_STAR_DEFAULT_U, SOI_BLEND_INNER, STAR_RADIUS_MAX_U, STAR_RADIUS_MIN_U, STELLAR_SKIM_RATIO } from './constants';
import { sampleGalacticField } from './galacticField';
import { createShipStateForSystem, stepFlightPhysics } from './flightPhysics';
import { computeStarMu } from './gravityWell';
import { generateSystem, generateSystemFromCoords, hashCoords } from './systemGen';
import { createRng } from './systemData';
import { WARP_DURATION, WARP_SPOOL_END, WARP_TUNNEL_END, evalWarpGravitySuppress } from './warpController';
import { isFrozenSeedBankBox } from './wormholeGen';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const HUMANOID_DIR = path.join(SRC_DIR, 'cockpit/humanoid');
const IRIS_FILE = path.join(SRC_DIR, 'cockpit/aether/bellyIrisHatch.ts');

const IDLE_INPUT: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };

function assertClose(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ? `${msg}: ` : ''}expected ${actual} within ${eps} of ${expected}`);
}

function walkFiles(dir: string, exts: readonly string[], out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

function countLines(filePath: string): number {
  const raw = fs.readFileSync(filePath, 'utf8');
  if (raw.length === 0) return 0;
  return raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

test('evalWarpGravitySuppress matches idle/spool/tunnel/arrive endpoints and monotonicity', () => {
  assert.equal(evalWarpGravitySuppress('idle', 0), 0.0);
  assert.equal(evalWarpGravitySuppress('idle', 1.5), 0.0);
  assert.equal(evalWarpGravitySuppress('spool', 0), 1.0);
  assert.equal(evalWarpGravitySuppress('spool', WARP_SPOOL_END), 1.0);
  assert.equal(evalWarpGravitySuppress('tunnel', WARP_SPOOL_END), 1.0);
  assert.equal(evalWarpGravitySuppress('tunnel', WARP_TUNNEL_END), 1.0);
  assertClose(evalWarpGravitySuppress('arrive', WARP_TUNNEL_END), 1.0, 1e-12);
  assertClose(evalWarpGravitySuppress('arrive', 2.6), 0.5, 1e-12);
  assertClose(evalWarpGravitySuppress('arrive', WARP_DURATION), 0.0, 1e-12);
  assert.equal(evalWarpGravitySuppress('arrive', WARP_DURATION + 1.0), 0.0);
  assert.equal(evalWarpGravitySuppress('arrive', Number.NaN), 1.0);

  let prev = 1.0;
  for (let t = WARP_TUNNEL_END; t <= WARP_DURATION + 1e-9; t += 0.05) {
    const val = evalWarpGravitySuppress('arrive', t);
    assert.ok(val >= 0 && val <= 1, `out of [0,1] at t=${t}: ${val}`);
    assert.ok(val <= prev + 1e-12, `non-monotonic at t=${t}: ${val} > ${prev}`);
    prev = val;
  }
});

test('warp departure from r=1.001*R_star plunging at -0.35*v_esc clears safely with 0 NaN/Inf', () => {
  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const st = sys.stars[0];
  const rStart = STELLAR_SKIM_RATIO * st.radius;
  const mu = computeStarMu(st.mass, st.radius);
  const vEsc = Math.sqrt((2 * mu) / rStart);

  const ship = createShipStateForSystem(sys);
  ship.posX = rStart; ship.posY = 0; ship.posZ = 0;
  ship.velX = -0.35 * vEsc; ship.velY = 0; ship.velZ = 0;
  ship.yaw = Math.PI / 2; ship.pitch = 0;

  let prevR = rStart;
  for (let i = 0; i < 40; i++) {
    const t = i * 0.02;
    const phase = t < WARP_SPOOL_END ? 'spool' : 'tunnel';
    stepFlightPhysics(ship, IDLE_INPUT, sys, t, 0.02, true, { phase, elapsed: t });
    assert.ok(Number.isFinite(ship.posX) && Number.isFinite(ship.posY) && Number.isFinite(ship.posZ));
    assert.ok(Number.isFinite(ship.velX) && Number.isFinite(ship.velY) && Number.isFinite(ship.velZ));
    assert.equal(ship.gravMag, 0, 'gravity must be fully suppressed in spool/tunnel');
    assert.equal(ship.starHeat, 0, 'starHeat must be suppressed in spool/tunnel');
    assert.equal(ship.cushionActive, false, 'sweepSphereBarrier clamping must be skipped in warp lock');
    assert.equal(ship.approachLatched, false, 'approach latch must be skipped in warp lock');
    const r = Math.hypot(ship.posX, ship.posY, ship.posZ);
    assert.ok(r >= rStart, `dropped inside start radius: ${r} < ${rStart}`);
    assert.ok(r >= prevR - 1e-6, `radial clearance regressed: ${r} < ${prevR}`);
    prevR = r;
  }
  assert.ok(prevR > st.radius * 1.08, `expected outward clearance toward 1.15R, got ${prevR / st.radius}R`);

  const baseShip = createShipStateForSystem(sys);
  baseShip.posX = st.radius * 4.0; baseShip.posY = 0; baseShip.posZ = 0;
  const midShip = createShipStateForSystem(sys);
  midShip.posX = st.radius * 4.0; midShip.posY = 0; midShip.posZ = 0;
  stepFlightPhysics(baseShip, IDLE_INPUT, sys, 0, 0.02, false, { phase: 'idle', elapsed: 0 });
  stepFlightPhysics(midShip, IDLE_INPUT, sys, 0, 0.02, true, { phase: 'arrive', elapsed: 2.6 });
  assertClose(midShip.gravMag, baseShip.gravMag * 0.5, baseShip.gravMag * 1e-6, 'arrive midpoint 50% gravity');
});

test('60s hands-off post-warp survival achieves 0% solar infall across all target classes', () => {
  const buckets = new Map<string, StarSystem>();
  const matchBucket = (sys: StarSystem): string | null => {
    if (sys.archetype === 'blackhole') return 'BH';
    if (sys.archetype === 'binary') return 'BINARY';
    const st = sys.stars[0];
    if (st.cls === 'M' && !st.isGiant) return 'M-DWARF';
    if (st.cls === 'G' && !st.isGiant) return 'G-STAR';
    if (st.cls === 'O' || st.cls === 'B') return 'OB';
    if (st.isGiant && (st.cls === 'M' || st.cls === 'K')) return 'RED-GIANT';
    return null;
  };
  for (let gx = -60; gx <= 60 && buckets.size < 6; gx += 4) {
    for (let gy = -6; gy <= 6 && buckets.size < 6; gy += 6) {
      for (let gz = -60; gz <= 60 && buckets.size < 6; gz += 5) {
        if (isFrozenSeedBankBox(gx, gy, gz)) continue;
        const sys = generateSystemFromCoords(gx, gy, gz);
        const key = matchBucket(sys);
        if (key && !buckets.has(key)) buckets.set(key, sys);
      }
    }
  }
  const required = ['M-DWARF', 'G-STAR', 'OB', 'RED-GIANT', 'BINARY', 'BH'] as const;
  for (const key of required) {
    const sys = buckets.get(key);
    assert.ok(sys !== undefined, `failed to sample system for class ${key}`);
    const ship = createShipStateForSystem(sys);
    const bp: Vec3d = { x: 0, y: 0, z: 0 };
    let minRatio = Infinity;
    for (let i = 0; i < 60 / 0.05; i++) {
      const t = i * 0.05;
      stepFlightPhysics(ship, IDLE_INPUT, sys, t, 0.05);
      for (const st of sys.stars) {
        st.getPosition(t, bp);
        minRatio = Math.min(minRatio, Math.hypot(ship.posX - bp.x, ship.posY - bp.y, ship.posZ - bp.z) / st.radius);
      }
      if (sys.blackHole) {
        minRatio = Math.min(minRatio, Math.hypot(ship.posX, ship.posY, ship.posZ) / sys.blackHole.radius);
      }
    }
    assert.ok(minRatio > 1.8, `${key} (${sys.badge}) min(r)/R=${minRatio.toFixed(3)} <= 1.8`);
  }
});

test('coreGen arm O/B upgrade updates soiRadius and spawn clearance outside frozen seedBank box', () => {
  let upgraded = 0;
  for (let i = 0; i < 600 && upgraded < 5; i++) {
    const seed = hashCoords(100 + i, 0, -50 - i);
    const sys = generateSystem(seed, 'single');
    sys.gx = 100 + i; sys.gy = 0; sys.gz = -50 - i;
    sys.spawnPos = { x: sys.stars[0].radius * 3.0, y: 0, z: 0 };
    const arm = { ...sampleGalacticField(sys.gx, sys.gy, sys.gz), region: 'arm' as const };
    const prevR = sys.stars[0].radius;
    applyGalacticModulation(sys, arm, createRng((seed ^ 0xa511e9b3) >>> 0), R_STAR_DEFAULT_U, STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
    if ((sys.stars[0].cls === 'O' || sys.stars[0].cls === 'B') && sys.stars[0].radius !== prevR) {
      upgraded++;
      assertClose(sys.stars[0].soiRadius, sys.stars[0].radius * 4.5, 1e-6);
      assert.ok(Math.hypot(sys.spawnPos.x, sys.spawnPos.y, sys.spawnPos.z) >= 10.2 * sys.stars[0].radius - 1e-6);
    }
  }
  assert.ok(upgraded >= 1, 'expected at least one arm O/B upgrade sample');

  const frozenSeed = hashCoords(14, -10, 4);
  const frozenSys = generateSystem(frozenSeed, 'single');
  frozenSys.gx = 14; frozenSys.gy = -10; frozenSys.gz = 4;
  frozenSys.spawnPos = { x: frozenSys.stars[0].radius * 3.0, y: 0, z: 0 };
  const origSpawnX = frozenSys.spawnPos.x;
  const arm = { ...sampleGalacticField(14, -10, 4), region: 'arm' as const };
  applyGalacticModulation(frozenSys, arm, createRng((frozenSeed ^ 0xa511e9b3) >>> 0), R_STAR_DEFAULT_U, STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U);
  assert.equal(frozenSys.spawnPos.x, origSpawnX, 'frozen seedBank box spawnPos must remain untouched');
});

test('hero planet spawns stay inside 0.72*soiRadius so soiBlend equals 1.0 on arrival', () => {
  const pos: Vec3d = { x: 0, y: 0, z: 0 };
  let heroChecked = 0;
  for (let i = 0; i < 120; i++) {
    const sys = generateSystemFromCoords(50 + i, 2, -20 + (i % 7));
    const hero = sys.planets.find((p) => p.id === sys.heroPlanetId);
    if (!hero) continue;
    hero.getPosition(0, pos);
    const dHero = Math.hypot(sys.spawnPos.x - pos.x, sys.spawnPos.y - pos.y, sys.spawnPos.z - pos.z);
    if (dHero <= 0.75 * hero.soiRadius) {
      heroChecked++;
      assert.ok(dHero <= 0.72 * hero.soiRadius + 1e-4, `hero spawn d=${dHero} > 0.72*soi=${0.72 * hero.soiRadius}`);
      const ship = createShipStateForSystem(sys);
      stepFlightPhysics(ship, IDLE_INPUT, sys, 0, 0.016);
      assert.ok(SOI_BLEND_INNER >= 0.75 && ship.activeFrame.blend === 1.0, `expected blend=1.0, got ${ship.activeFrame.blend}`);
    }
  }
  assert.ok(heroChecked >= 30, `expected >=30 hero spawns, got ${heroChecked}`);
});

test('all src/**/*.ts(x) stay strictly < 300 lines with zero banned GPU patterns in humanoid/iris', () => {
  const files = walkFiles(SRC_DIR, ['.ts', '.tsx']);
  const offenders: string[] = [];
  for (const file of files) {
    const n = countLines(file);
    if (n >= 300) offenders.push(`${path.relative(ROOT_DIR, file)}: ${n} lines`);
  }
  assert.equal(offenders.length, 0, `files >= 300 lines:\n${offenders.join('\n')}`);

  const targets: string[] = [];
  if (fs.existsSync(HUMANOID_DIR)) walkFiles(HUMANOID_DIR, ['.ts'], targets);
  if (fs.existsSync(IRIS_FILE)) targets.push(IRIS_FILE);
  const banned: readonly RegExp[] = [
    /\bdiscard\b/,
    /\bWebGLRenderTarget\b/,
    /\bMeshStandardMaterial\b/,
    /\bMeshPhysicalMaterial\b/,
    /\bGLTFLoader\b/,
    /\bgl_FragDepth\b/,
  ];
  const hits: string[] = [];
  for (const file of targets) {
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    for (const re of banned) {
      if (re.test(code)) hits.push(`${path.relative(ROOT_DIR, file)} matched ${re}`);
    }
  }
  assert.equal(hits.length, 0, `banned GPU patterns found:\n${hits.join('\n')}`);
});
