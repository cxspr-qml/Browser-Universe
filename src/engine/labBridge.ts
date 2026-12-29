import * as THREE from 'three';
import type { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import { resolveDiveBiome, type DiveBiomeId } from '../render/stormDiveBiomes';
import { AU_TO_U } from '../sim/constants';
import { getPlanetContactRadius, isGasPlanet } from '../sim/landingPhysics';
import { generateSystemFromCoords, previewSystemAt } from '../sim/systemGen';
import type { PlanetBody, ShipState, StarSystem, Vec3d } from '../types/space';
import type { InputController } from './InputController';

export type Pass12PresetId =
  | 'star-G' | 'star-O' | 'star-M'
  | 'dive-diamond' | 'dive-lava' | 'dive-iron' | 'dive-mushball'
  | 'land-day' | 'land-night' | 'bh-dormant' | 'bh-xray' | 'rear-stickers';

export const PASS12_PRESETS: readonly { id: Pass12PresetId; label: string }[] = [
  { id: 'star-G', label: 'Star G' }, { id: 'star-O', label: 'Star O' }, { id: 'star-M', label: 'Star M' },
  { id: 'dive-diamond', label: 'Diamond Dive' }, { id: 'dive-lava', label: 'Lava Dive' },
  { id: 'dive-iron', label: 'Iron Dive' }, { id: 'dive-mushball', label: 'Mushball Dive' },
  { id: 'land-day', label: 'Land Day' }, { id: 'land-night', label: 'Land Night' },
  { id: 'bh-dormant', label: 'Dormant BH' }, { id: 'bh-xray', label: 'X-Ray BH' },
  { id: 'rear-stickers', label: 'Rear Stickers' },
];

export interface LabEngineHost {
  getSystem: () => StarSystem;
  getState: () => ShipState;
  getSimTime: () => number;
  getFreeLook: () => CockpitFreeLook;
  getInput: () => InputController;
  installCoords: (gx: number, gy: number, gz: number) => StarSystem;
  syncAfterLabJump: () => void;
}

const _wp: Vec3d = { x: 0, y: 0, z: 0 }, _sp: Vec3d = { x: 0, y: 0, z: 0 };
const _eye = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _origin = new THREE.Vector3(0, 0, 0);
const _lookMat = new THREE.Matrix4(), _tmpQ = new THREE.Quaternion(), _rearEuler = new THREE.Euler(0, Math.PI, 0, 'YXZ');
const _cache = new Map<string, [number, number, number]>();

function findBadgeCoords(badge: string): [number, number, number] {
  const hit = _cache.get(badge); if (hit) return hit;
  for (let i = 0; i < 6000; i++) {
    const gx = 10 + (i % 41), gy = -12 + (Math.floor(i / 41) % 25), gz = 4 + Math.floor(i / 1025);
    if (previewSystemAt(gx, gy, gz).badge === badge) { const c: [number, number, number] = [gx, gy, gz]; _cache.set(badge, c); return c; }
  }
  return [14, -3, 8];
}

function findPlanetCoords(key: string, limit: number, match: (sys: StarSystem, p: PlanetBody) => boolean): { coords: [number, number, number]; planetId: string } {
  const cached = _cache.get(key);
  if (cached) {
    const sys = generateSystemFromCoords(cached[0], cached[1], cached[2]);
    const hit = sys.planets.find((p) => match(sys, p));
    if (hit) return { coords: cached, planetId: hit.id };
  }
  for (let i = 0; i < limit; i++) {
    const coords: [number, number, number] = [14 + (i % 29), -6 + Math.floor(i / 29), 8 + (i % 7)];
    const sys = generateSystemFromCoords(coords[0], coords[1], coords[2]);
    const hit = sys.planets.find((p) => match(sys, p));
    if (hit) { _cache.set(key, coords); return { coords, planetId: hit.id }; }
  }
  const sys = generateSystemFromCoords(14, -3, 8);
  return { coords: [14, -3, 8], planetId: (sys.planets.find((p) => !isGasPlanet(p)) ?? sys.planets[0]).id };
}

function stopShip(host: LabEngineHost, s: ShipState): void {
  const input = host.getInput(); input.setEngineOn(false); input.setThrottle(0);
  s.engineOn = false; s.throttle = s.throttleBlend = 0;
  s.velX = s.velY = s.velZ = s.speed = s.relSpeed = s.targetSpeed = 0;
  s.bankAngle = s.bankVel = s.leadYaw = s.leadPitch = s.leadYawVel = s.leadPitchVel = 0;
  s.isLanded = false; s.landedBodyId = null; host.getFreeLook().resetOrientation();
}

function orientWithUp(s: ShipState, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): void {
  const fl = Math.max(1e-6, Math.hypot(fx, fy, fz));
  _eye.set(-fx / fl, -fy / fl, -fz / fl); _up.set(ux, uy, uz);
  _lookMat.lookAt(_eye, _origin, _up); _tmpQ.setFromRotationMatrix(_lookMat);
  s.quat.x = _tmpQ.x; s.quat.y = _tmpQ.y; s.quat.z = _tmpQ.z; s.quat.w = _tmpQ.w;
  s.yaw = Math.atan2(-fx / fl, -fz / fl); s.pitch = Math.asin(Math.max(-1, Math.min(1, fy / fl)));
}

function orientTangent(s: ShipState, nx: number, ny: number, nz: number, fx: number, fy: number, fz: number): void {
  const d = fx * nx + fy * ny + fz * nz;
  let tx = fx - nx * d, ty = fy - ny * d, tz = fz - nz * d;
  if (Math.hypot(tx, ty, tz) < 1e-4) {
    tx = Math.abs(nx) < 0.85 ? 1 - nx * nx : -nx * ny;
    ty = Math.abs(nx) < 0.85 ? -ny * nx : 1 - ny * ny;
    tz = Math.abs(nx) < 0.85 ? -nz * nx : -nz * ny;
  }
  orientWithUp(s, tx, ty, tz, nx, ny, nz);
}

function unitStarDir(sys: StarSystem, t: number, p: PlanetBody): [number, number, number] {
  p.getPosition(t, _wp);
  if (sys.stars[0]) sys.stars[0].getPosition(t, _sp); else { _sp.x = _sp.y = _sp.z = 0; }
  const dx = _sp.x - _wp.x, dy = _sp.y - _wp.y, dz = _sp.z - _wp.z, len = Math.max(1e-4, Math.hypot(dx, dy, dz));
  return [dx / len, dy / len, dz / len];
}

function pickStarPreset(host: LabEngineHost, badge: string): string {
  const [gx, gy, gz] = findBadgeCoords(badge), sys = host.installCoords(gx, gy, gz), s = host.getState();
  stopShip(host, s);
  if (sys.stars[0]) {
    sys.stars[0].getPosition(host.getSimTime(), _sp);
    // Stay outside LANDING_CAPTURE_RATIO (1.38R) so belly-down capture doesn't snap the star beneath the floor.
    s.posX = _sp.x; s.posY = _sp.y; s.posZ = _sp.z + sys.stars[0].radius * 1.48;
    const p = (24 * Math.PI) / 180; orientWithUp(s, 0, Math.sin(p), -Math.cos(p), 0, 1, 0);
  }
  host.syncAfterLabJump(); return `${badge} (${gx},${gy},${gz})`;
}

function pickDivePreset(host: LabEngineHost, biome: DiveBiomeId): string {
  const { coords, planetId } = findPlanetCoords(`dive:${biome}`, 400, (sys, p) => {
    const lum = sys.stars[0]?.luminosity ?? 1;
    const id = resolveDiveBiome(p.kind, p.biome, p.semiMajor / AU_TO_U, lum, p.seed);
    return id === biome || (biome === 'UHT_IRON' && p.biome === 'gas' && sys.stars.length > 0 && lum >= 0.8);
  });
  const sys = host.installCoords(coords[0], coords[1], coords[2]);
  const p = sys.planets.find((pl) => pl.id === planetId) ?? sys.planets[0];
  if (biome === 'UHT_IRON') p.semiMajor = 0.025 * AU_TO_U;
  const s = host.getState(); stopShip(host, s);
  const [sx, sy, sz] = unitStarDir(sys, host.getSimTime(), p);
  const rx = sx * 0.72, ry = 0.69, rz = sz * 0.72, rl = Math.hypot(rx, ry, rz);
  const nx = rx / rl, ny = ry / rl, nz = rz / rl;
  const d = isGasPlanet(p) ? p.radius * 1.08 : Math.max(getPlanetContactRadius(p, nx, ny, nz) + 18, p.radius * 1.05);
  s.posX = _wp.x + nx * d; s.posY = _wp.y + ny * d; s.posZ = _wp.z + nz * d;
  orientTangent(s, nx, ny, nz, sx, sy, sz);
  host.syncAfterLabJump(); return `${biome} @ ${p.name}`;
}

function pickLandPreset(host: LabEngineHost, isDay: boolean): string {
  const { coords, planetId } = findPlanetCoords('solid', 140, (sys, p) =>
    sys.stars.length > 0 && (p.biome === 'earthlike' || p.biome === 'desert' || p.biome === 'barren' || p.biome === 'ice'));
  const sys = host.installCoords(coords[0], coords[1], coords[2]);
  const p = sys.planets.find((pl) => pl.id === planetId) ?? sys.planets[0], s = host.getState();
  stopShip(host, s);
  const [sx, sy, sz] = unitStarDir(sys, host.getSimTime(), p);
  // Star sits ~31 deg above (day) or below (night) the flat tangent horizon.
  const ax = Math.abs(sy) < 0.85 ? 0 : 1, ay = Math.abs(sy) < 0.85 ? 1 : 0, dot = ax * sx + ay * sy;
  const px = ax - sx * dot, py = ay - sy * dot, pz = -sz * dot, pl = Math.max(1e-4, Math.hypot(px, py, pz));
  const wS = isDay ? 0.52 : -0.52, wP = Math.sqrt(1 - wS * wS);
  const nx = sx * wS + (px / pl) * wP, ny = sy * wS + (py / pl) * wP, nz = sz * wS + (pz / pl) * wP;
  const r = getPlanetContactRadius(p, nx, ny, nz);
  s.posX = _wp.x + nx * r; s.posY = _wp.y + ny * r; s.posZ = _wp.z + nz * r;
  orientTangent(s, nx, ny, nz, sx, sy, sz);
  s.isLanded = true; s.landedBodyId = p.id; s.surfacePhase = 'surface';
  s.inAtmosphere = p.atmoIntensity > 0.05; s.altToSurface = 0;
  host.syncAfterLabJump(); return `${isDay ? 'DAY' : 'NIGHT'} @ ${p.name}`;
}

export function applyPass12Preset(host: LabEngineHost, id: Pass12PresetId): string {
  switch (id) {
    case 'star-G': return pickStarPreset(host, 'G-STAR');
    case 'star-O': return pickStarPreset(host, 'O-STAR');
    case 'star-M': return pickStarPreset(host, 'M-STAR');
    case 'dive-diamond': return pickDivePreset(host, 'ICE_DIAMOND');
    case 'dive-lava': return pickDivePreset(host, 'LAVA_ROCK');
    case 'dive-iron': return pickDivePreset(host, 'UHT_IRON');
    case 'dive-mushball': return pickDivePreset(host, 'GAS_MUSHBALL');
    case 'land-day': return pickLandPreset(host, true);
    case 'land-night': return pickLandPreset(host, false);
    case 'bh-dormant': case 'bh-xray': {
      const badge = id === 'bh-dormant' ? 'DORMANT BH' : 'X-RAY BH';
      const [gx, gy, gz] = findBadgeCoords(badge), sys = host.installCoords(gx, gy, gz), s = host.getState();
      stopShip(host, s);
      if (sys.blackHole) {
        const d = sys.blackHole.radius * 8.5; s.posX = 0; s.posY = d * 0.24; s.posZ = d;
        orientWithUp(s, 0, -0.24, -1, 0, 1, 0);
      }
      host.syncAfterLabJump(); return `${badge} (${gx},${gy},${gz})`;
    }
    case 'rear-stickers': {
      stopShip(host, host.getState());
      const fl = host.getFreeLook(); fl.setLookAngles(Math.PI, 0); fl.quat.setFromEuler(_rearEuler);
      host.syncAfterLabJump(); return 'REAR STICKERS';
    }
  }
}
