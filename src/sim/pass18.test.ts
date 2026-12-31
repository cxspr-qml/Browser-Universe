import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';
import {
  CHARGING_1P_PITCH,
  CHARGING_TARGET_X,
  CHARGING_TARGET_Y,
  CHARGING_TARGET_Z,
  CHARGING_VIEW_PITCH,
  CHARGING_VIEW_YAW,
  registerLabShipHooks,
  resetHumanoidToPilot,
  tryApplyShipPreset,
  type LabHumanoidMode,
  type LabHumanoidView,
} from '../engine/labBridgeShip';
import type { LabEngineHost } from '../lab/labTypes';
import { FUTURE_BADGES, LAB_PRESETS } from '../lab/seedBank';
import type { ShipState } from '../types/space';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const HUMANOID_DIR = path.join(SRC_DIR, 'cockpit/humanoid');

const HUMANOID_STATES: readonly LabHumanoidMode[] = [
  'SEATED_PILOT',
  'GETTING_UP',
  'CHARGING_RECLINER',
  'HATCH_EGRESS',
  'EVA_TETHER',
];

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

function triCount(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  if (idx) return idx.count / 3;
  const pos = geo.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

async function loadHumanoidModule<T>(relFile: string): Promise<T> {
  const full = path.join(HUMANOID_DIR, relFile);
  assert.ok(fs.existsSync(full), `missing required Pass 18 module: src/cockpit/humanoid/${relFile}`);
  return (await import(pathToFileURL(full).href)) as T;
}

function makeMockHost(): {
  host: LabEngineHost;
  calls: string[];
  modes: Array<[LabHumanoidMode, LabHumanoidView]>;
  yawPitch: () => [number, number];
} {
  const calls: string[] = [];
  const modes: Array<[LabHumanoidMode, LabHumanoidView]> = [];
  let yaw = 0;
  let pitch = 0;
  const quat = new THREE.Quaternion();
  const state = { bhInterior: { active: true } } as unknown as ShipState;
  const host = {
    getSystem: () => ({} as never),
    getState: () => state,
    getSimTime: () => 0,
    getFreeLook: () => ({
      get yaw() { return yaw; },
      get pitch() { return pitch; },
      quat,
      setLookAngles(y: number, p: number) { yaw = y; pitch = p; },
      resetOrientation() { yaw = 0; pitch = 0; quat.identity(); },
    }),
    getInput: () => ({ setEngineOn() {}, setThrottle() {} }),
    installCoords: () => ({} as never),
    syncAfterLabJump: () => { calls.push('sync'); },
  } as unknown as LabEngineHost;

  registerLabShipHooks(host, {
    setHumanoidMode: (m, v) => { modes.push([m, v]); calls.push(`mode:${m}:${v}`); },
    resetShipView: () => { calls.push('resetView'); },
  });
  return { host, calls, modes, yawPitch: () => [yaw, pitch] };
}

test('FUTURE_BADGES is empty and all 4 Pass 18 android presets live under Ship tab', () => {
  assert.equal(FUTURE_BADGES.length, 0, 'FUTURE_BADGES must be empty after Pass 18 unlocks Android Pilot');
  const shipIds = new Set(LAB_PRESETS.filter((p) => p.tab === 'ship').map((p) => p.id));
  for (const id of [
    'rear-stickers',
    'android-pilot-1p',
    'android-charging',
    'android-charging-1p',
    'android-eva-tether',
  ] as const) {
    assert.ok(shipIds.has(id), `missing Ship tab preset ${id}`);
  }
});

test('tryApplyShipPreset routes all ship presets, aims charging 3P at recliner, and resets on non-ship', () => {
  const { host, calls, modes, yawPitch } = makeMockHost();
  const stopShip = (): void => { calls.push('stop'); };
  const exitBh = (): void => { calls.push('exitBh'); };
  const syncRear = (h: LabEngineHost): void => {
    h.getFreeLook().setLookAngles(Math.PI, 0);
    calls.push('rearLook');
  };

  assert.equal(tryApplyShipPreset(host, 'android-pilot-1p', stopShip, exitBh, syncRear), 'ANDROID 1P PILOT');
  assert.deepEqual(modes.at(-1), ['SEATED_PILOT', '1p']);
  assert.deepEqual(yawPitch(), [0, 0]);

  assert.equal(tryApplyShipPreset(host, 'android-charging', stopShip, exitBh, syncRear), 'ANDROID CHARGING 3P');
  assert.deepEqual(modes.at(-1), ['CHARGING_RECLINER', '3p']);
  const [cYaw, cPitch] = yawPitch();
  const fwd = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(cPitch, cYaw, 0, 'YXZ'));
  const target = new THREE.Vector3(CHARGING_TARGET_X, CHARGING_TARGET_Y, CHARGING_TARGET_Z).normalize();
  assert.ok(fwd.dot(target) > 0.9999, `charging 3P view misaligned: dot=${fwd.dot(target)}`);
  assert.equal(cYaw, CHARGING_VIEW_YAW);
  assert.equal(cPitch, CHARGING_VIEW_PITCH);

  assert.equal(tryApplyShipPreset(host, 'android-charging-1p', stopShip, exitBh, syncRear), 'ANDROID CHARGING 1P');
  assert.deepEqual(modes.at(-1), ['CHARGING_RECLINER', '1p']);
  assert.equal(yawPitch()[1], CHARGING_1P_PITCH);

  assert.equal(tryApplyShipPreset(host, 'android-eva-tether', stopShip, exitBh, syncRear), 'ANDROID EVA TETHER');
  assert.deepEqual(modes.at(-1), ['EVA_TETHER', '3p']);

  assert.equal(tryApplyShipPreset(host, 'rear-stickers', stopShip, exitBh, syncRear), 'REAR STICKERS');
  assert.deepEqual(modes.at(-1), ['SEATED_PILOT', '1p']);
  assert.equal(yawPitch()[0], Math.PI);
  assert.ok(calls.includes('rearLook') && calls.includes('resetView'));

  assert.equal(tryApplyShipPreset(host, 'star-G', stopShip, exitBh, syncRear), null);
  assert.equal(tryApplyShipPreset(host, 'bh-dormant', stopShip, exitBh, syncRear), null);

  resetHumanoidToPilot(host);
  assert.deepEqual(modes.at(-1), ['SEATED_PILOT', '1p']);
  registerLabShipHooks(host, null);
});

test('all source files under src/ stay strictly below 300 lines', () => {
  const files = walkFiles(SRC_DIR, ['.ts', '.tsx']);
  assert.ok(files.length > 0);
  const offenders: string[] = [];
  for (const file of files) {
    const n = countLines(file);
    if (n >= 300) offenders.push(`${path.relative(ROOT_DIR, file)}: ${n} lines`);
  }
  assert.equal(offenders.length, 0, `files >= 300 lines:\n${offenders.join('\n')}`);
});

test('src/cockpit/humanoid contains zero banned GPU patterns', () => {
  assert.ok(fs.existsSync(HUMANOID_DIR), 'missing src/cockpit/humanoid directory');
  const files = walkFiles(HUMANOID_DIR, ['.ts']);
  assert.ok(files.length > 0, 'no TypeScript files in src/cockpit/humanoid');
  const banned: readonly RegExp[] = [
    /\bMeshStandardMaterial\b/,
    /\bMeshPhysicalMaterial\b/,
    /\bGLTFLoader\b/,
    /\bWebGLRenderTarget\b/,
    /\bdiscard\s*;/,
    /\bgl_FragDepth\b/,
  ];
  const hits: string[] = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const re of banned) {
      if (re.test(text)) hits.push(`${path.relative(ROOT_DIR, file)} matched ${re}`);
    }
  }
  assert.equal(hits.length, 0, `banned patterns found:\n${hits.join('\n')}`);
});

test('humanoid palette and body geometry satisfy wireCount, attrs, and triangle budgets', async () => {
  const palette = await loadHumanoidModule<{ HUMANOID_WIRE_COUNT: number }>('humanoidPalette.ts');
  const body = await loadHumanoidModule<{
    buildHumanoidGeometries: () => {
      hands1P: THREE.BufferGeometry;
      legs1P: THREE.BufferGeometry;
      fullOpaque: THREE.BufferGeometry;
      glassShell: THREE.BufferGeometry;
      wireCount: number;
    };
  }>('humanoidBody.ts');

  assert.equal(palette.HUMANOID_WIRE_COUNT, 27);
  const geos = body.buildHumanoidGeometries();
  try {
    assert.equal(geos.wireCount, 27, 'exact sub-brain wire count must be 27');
    const handsTris = triCount(geos.hands1P);
    const legsTris = triCount(geos.legs1P);
    const fullTris = triCount(geos.fullOpaque) + triCount(geos.glassShell);
    assert.ok(handsTris > 0 && handsTris < 1800, `hands1P tris=${handsTris} out of (0, 1800)`);
    assert.ok(legsTris > 0 && legsTris < 2000, `legs1P tris=${legsTris} out of (0, 2000)`);
    assert.ok(fullTris >= 4500 && fullTris <= 14500, `full body tris=${fullTris} out of [4500, 14500]`);

    for (const [name, g] of [
      ['hands1P', geos.hands1P],
      ['legs1P', geos.legs1P],
      ['fullOpaque', geos.fullOpaque],
      ['glassShell', geos.glassShell],
    ] as const) {
      for (const attr of ['position', 'normal', 'aColor', 'aMatProps', 'aObjPos']) {
        assert.ok(g.getAttribute(attr) !== undefined, `${name} missing attribute ${attr}`);
      }
    }
  } finally {
    geos.hands1P.dispose();
    geos.legs1P.dispose();
    geos.fullOpaque.dispose();
    geos.glassShell.dispose();
  }
});

test('spaceTether exposes 1-draw mesh with visibility toggling and idempotent dispose', async () => {
  const mod = await loadHumanoidModule<{
    createSpaceTether: () => {
      mesh: THREE.Mesh;
      update: (a: THREE.Vector3, b: THREE.Vector3, sag: number, elapsed: number, visible: boolean) => void;
      dispose: () => void;
    };
  }>('spaceTether.ts');

  const tether = mod.createSpaceTether();
  assert.ok(tether.mesh instanceof THREE.Mesh);
  const a = new THREE.Vector3(0, -0.965, 0);
  const b = new THREE.Vector3(0.4, -1.8, 0.25);

  tether.update(a, b, 0.12, 1.0, false);
  assert.equal(tether.mesh.visible, false);
  tether.update(a, b, 0.12, 1.5, true);
  assert.equal(tether.mesh.visible, true);

  tether.dispose();
  tether.dispose();
});

test('humanoidRig covers all 5 states, SEATED_PILOT <= 1 draw, and EVA tether visibility', async () => {
  const mod = await loadHumanoidModule<{
    createHumanoidRig: (skyCube: THREE.CubeTexture | null) => {
      group: THREE.Group;
      setState: (s: LabHumanoidMode, instant?: boolean) => void;
      getState: () => LabHumanoidMode;
      setCameraPreset: (p: LabHumanoidView) => void;
      update: (opts: Record<string, unknown>) => void;
      getDrawCount: () => number;
      dispose: () => void;
    };
  }>('humanoidRig.ts');

  const rig = mod.createHumanoidRig(null);
  assert.equal(rig.getState(), 'SEATED_PILOT');
  rig.setCameraPreset('1p');
  assert.ok(rig.getDrawCount() <= 1, `SEATED_PILOT 1P draw budget exceeded: ${rig.getDrawCount()}`);

  const findTetherMesh = (): THREE.Object3D | null => {
    let found: THREE.Object3D | null = null;
    rig.group.traverse((obj) => {
      if (!found && /tether/i.test(obj.name)) found = obj;
    });
    return found;
  };

  for (const state of HUMANOID_STATES) {
    rig.setState(state, true);
    assert.equal(rig.getState(), state);
    if (state === 'EVA_TETHER') {
      rig.setCameraPreset('3p');
      const tether = findTetherMesh();
      if (tether) assert.equal(tether.visible, true, 'tether must be visible in EVA_TETHER');
    } else if (state === 'SEATED_PILOT') {
      rig.setCameraPreset('1p');
      assert.ok(rig.getDrawCount() <= 1, `SEATED_PILOT draw count=${rig.getDrawCount()}`);
      const tether = findTetherMesh();
      if (tether) assert.equal(tether.visible, false, 'tether must be hidden in SEATED_PILOT');
    }
  }

  rig.dispose();
  rig.dispose();
});
