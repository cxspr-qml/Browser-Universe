import * as THREE from 'three';
import type { LabEngineHost, Pass15PresetId } from '../lab/labTypes';
import {
  BH_SEEDS, BINARY_SEEDS, BIOME_SEEDS, DIVE_SEEDS, GALACTIC_SEEDS, LANDMARK_SEEDS, SCALE_SEEDS, STAR_SEEDS,
  type Coords3,
} from '../lab/seedBank';
import type { LandmarkType } from '../shaders/deepSkyLandmarks';
import { forceEnterBhInterior } from '../sim/bhPhysics';
import { AU_TO_U, CRUISE_MAX, STELLAR_SKIM_RATIO } from '../sim/constants';
import { getPlanetContactRadius, isGasPlanet } from '../sim/landingPhysics';
import type { BhVariant, PlanetBiome, PlanetBody, ShipState, StarSystem, Vec3d, WormholeSpec } from '../types/space';
import {
  registerLabShipHooks, resetHumanoidToPilot, tryApplyShipPreset,
  type LabShipHooks,
} from './labBridgeShip';
import { applySkyPreset } from './labBridgeSky';

export type { LabEngineHost, LabShipHooks, Pass15PresetId };
export { registerLabShipHooks };

export interface LabSkyHooks {
  setBhVariant: (variant: BhVariant) => void;
  ensureWormhole: () => WormholeSpec | null;
  getLandmarkDir?: (id: string) => readonly [number, number, number] | null;
}

const skyHooksMap = new WeakMap<LabEngineHost, LabSkyHooks>();
export function registerLabSkyHooks(host: LabEngineHost, hooks: LabSkyHooks | null): void {
  if (hooks) skyHooksMap.set(host, hooks);
  else skyHooksMap.delete(host);
}

const _wp: Vec3d = { x: 0, y: 0, z: 0 }, _sp: Vec3d = { x: 0, y: 0, z: 0 };
const _eye = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _origin = new THREE.Vector3(0, 0, 0);
const _lookMat = new THREE.Matrix4(), _tmpQ = new THREE.Quaternion(), _rearEuler = new THREE.Euler(0, Math.PI, 0, 'YXZ');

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

function placeAtStar(host: LabEngineHost, coords: Coords3, label: string, skim = false): string {
  const sys = host.installCoords(coords[0], coords[1], coords[2]), s = host.getState();
  stopShip(host, s);
  const st = sys.stars[0];
  if (st) {
    st.getPosition(host.getSimTime(), _sp);
    if (skim) {
      const r = st.radius * STELLAR_SKIM_RATIO;
      s.posX = _sp.x; s.posY = _sp.y + r; s.posZ = _sp.z;
      const pitch = (-2.0 * Math.PI) / 180;
      orientWithUp(s, 0, Math.sin(pitch), -Math.cos(pitch), 0, 1, 0);
    } else {
      // Outside LANDING_CAPTURE_RATIO (1.38R) so belly-down capture doesn't snap the star below floor.
      s.posX = _sp.x; s.posY = _sp.y; s.posZ = _sp.z + st.radius * 1.48;
      const pitch = (24 * Math.PI) / 180;
      orientWithUp(s, 0, Math.sin(pitch), -Math.cos(pitch), 0, 1, 0);
    }
  }
  host.syncAfterLabJump();
  return `${label} (${coords[0]},${coords[1]},${coords[2]})`;
}

function placeAtBinary(host: LabEngineHost, coords: Coords3, label: string): string {
  const sys = host.installCoords(coords[0], coords[1], coords[2]), s = host.getState();
  stopShip(host, s);
  const sep = sys.stars.length === 2 ? Math.max(sys.stars[0].orbitRadius + sys.stars[0].radius, sys.stars[1].orbitRadius + sys.stars[1].radius) : 120000;
  s.posX = 0; s.posY = sep * 0.6; s.posZ = sep * 3.1;
  orientWithUp(s, 0, -0.18, -1, 0, 1, 0);
  host.syncAfterLabJump();
  return `BIN ${label} (${coords[0]},${coords[1]},${coords[2]})`;
}

function placeAtPlanet(host: LabEngineHost, coords: Coords3, planetId: string, label: string, mult = 3.2): string {
  const sys = host.installCoords(coords[0], coords[1], coords[2]), s = host.getState();
  const p = sys.planets.find((pl) => pl.id === planetId) ?? sys.planets[0];
  stopShip(host, s);
  const [sx, , sz] = unitStarDir(sys, host.getSimTime(), p);
  const px = sx * 0.65 + 0.55, py = 0.24, pz = sz * 0.65 + 0.45, len = Math.max(1e-4, Math.hypot(px, py, pz));
  const dist = p.ring ? p.radius * (p.ring.outerScale + 1.8) : p.radius * mult;
  s.posX = _wp.x + (px / len) * dist; s.posY = _wp.y + (py / len) * dist; s.posZ = _wp.z + (pz / len) * dist;
  orientWithUp(s, -px / len, -py / len, -pz / len, 0, 1, 0);
  host.syncAfterLabJump();
  return `${label} @ ${p.name} (R=${Math.round(p.radius)})`;
}

function placeAtMoon(host: LabEngineHost, coords: Coords3, planetId: string, moonId: string, label: string): string {
  const sys = host.installCoords(coords[0], coords[1], coords[2]), s = host.getState();
  const p = sys.planets.find((pl) => pl.id === planetId) ?? sys.planets[0];
  const m = p.moons.find((mn) => mn.id === moonId) ?? p.moons[0];
  stopShip(host, s);
  if (m) {
    m.getPosition(host.getSimTime(), _wp);
    const d = m.radius * 3.8;
    s.posX = _wp.x + d * 0.72; s.posY = _wp.y + d * 0.22; s.posZ = _wp.z + d * 0.66;
    orientWithUp(s, -0.72, -0.22, -0.66, 0, 1, 0);
  }
  host.syncAfterLabJump();
  return `${label} @ ${m ? m.name : p.name}`;
}

function placeAtDive(host: LabEngineHost, biomeKey: string): string {
  const meta = DIVE_SEEDS[biomeKey] ?? DIVE_SEEDS.GAS_MUSHBALL;
  const sys = host.installCoords(meta.coords[0], meta.coords[1], meta.coords[2]);
  const p = sys.planets.find((pl) => pl.id === meta.planetId) ?? sys.planets[0];
  if (meta.overrideSemiMajorAU !== undefined) p.semiMajor = meta.overrideSemiMajorAU * AU_TO_U;
  const s = host.getState(); stopShip(host, s);
  const [sx, sy, sz] = unitStarDir(sys, host.getSimTime(), p);
  const rx = sx * 0.72, ry = 0.69, rz = sz * 0.72, rl = Math.hypot(rx, ry, rz);
  const nx = rx / rl, ny = ry / rl, nz = rz / rl;
  const d = isGasPlanet(p) ? p.radius * 0.45 : Math.max(getPlanetContactRadius(p, nx, ny, nz) + 18, p.radius * 1.05);
  s.posX = _wp.x + nx * d; s.posY = _wp.y + ny * d; s.posZ = _wp.z + nz * d;
  orientTangent(s, nx, ny, nz, sx, sy, sz);
  host.syncAfterLabJump();
  return `${meta.biome} @ ${p.name}`;
}

function placeAtLand(host: LabEngineHost, isDay: boolean): string {
  const seed = BIOME_SEEDS.earthlike;
  const sys = host.installCoords(seed.coords[0], seed.coords[1], seed.coords[2]);
  const p = sys.planets.find((pl) => pl.id === seed.planetId) ?? sys.planets.find((pl) => !isGasPlanet(pl)) ?? sys.planets[0];
  const s = host.getState(); stopShip(host, s);
  const [sx, sy, sz] = unitStarDir(sys, host.getSimTime(), p);
  const ax = Math.abs(sy) < 0.85 ? 0 : 1, ay = Math.abs(sy) < 0.85 ? 1 : 0, dot = ax * sx + ay * sy;
  const px = ax - sx * dot, py = ay - sy * dot, pz = -sz * dot, pl = Math.max(1e-4, Math.hypot(px, py, pz));
  const wS = isDay ? 0.52 : -0.52, wP = Math.sqrt(1 - wS * wS);
  const nx = sx * wS + (px / pl) * wP, ny = sy * wS + (py / pl) * wP, nz = sz * wS + (pz / pl) * wP;
  const r = getPlanetContactRadius(p, nx, ny, nz);
  s.posX = _wp.x + nx * r; s.posY = _wp.y + ny * r; s.posZ = _wp.z + nz * r;
  orientTangent(s, nx, ny, nz, sx, sy, sz);
  s.isLanded = true; s.landedBodyId = p.id; s.surfacePhase = 'surface';
  s.inAtmosphere = p.atmoIntensity > 0.05; s.altToSurface = 0;
  host.syncAfterLabJump();
  return `${isDay ? 'DAY' : 'NIGHT'} @ ${p.name}`;
}

function placeAtOptics(host: LabEngineHost, beta: number): string {
  const c = STAR_SEEDS.G;
  host.installCoords(c[0], c[1], c[2]);
  const s = host.getState(); stopShip(host, s);
  const spd = (beta / 0.99) * CRUISE_MAX;
  s.posX = AU_TO_U * 2.2; s.posY = AU_TO_U * 0.25; s.posZ = AU_TO_U * 6.5;
  orientWithUp(s, 0, 0, -1, 0, 1, 0);
  const input = host.getInput(); input.setEngineOn(true); input.setThrottle(beta);
  s.engineOn = true; s.throttle = beta; s.throttleBlend = beta / 0.99;
  s.velX = 0; s.velY = 0; s.velZ = -spd; s.speed = spd; s.relSpeed = spd; s.targetSpeed = spd; s.beta = beta;
  host.syncAfterLabJump();
  return `SR ${beta.toFixed(2)}c`;
}

function placeAtLandmark(host: LabEngineHost, type: LandmarkType): string {
  const c = LANDMARK_SEEDS[type];
  host.installCoords(c[0], c[1], c[2]);
  const s = host.getState(); stopShip(host, s);
  const d = skyHooksMap.get(host)?.getLandmarkDir?.(type);
  if (d) { s.posX = d[0] * AU_TO_U * 1.5; s.posY = d[1] * AU_TO_U * 1.5; s.posZ = d[2] * AU_TO_U * 1.5; orientWithUp(s, d[0], d[1], d[2], Math.abs(d[1]) > 0.92 ? 1 : 0, Math.abs(d[1]) > 0.92 ? 0 : 1, 0); }
  return `${type} (${c[0]},${c[1]},${c[2]})`;
}

function placeAtGalactic(host: LabEngineHost, coords: Coords3, label: string, lookMode: 'core' | 'disc' | 'default'): string {
  const sys = host.installCoords(coords[0], coords[1], coords[2]), s = host.getState();
  stopShip(host, s);
  const g = sys.galactic;
  if (sys.coreCluster?.kind === 'extreme' && sys.blackHole) {
    const d = sys.blackHole.radius * 9.5;
    s.posX = 0; s.posY = d * 0.24; s.posZ = d;
    orientWithUp(s, 0, -0.24, -1, 0, 1, 0);
  } else if (lookMode === 'core' && g) {
    orientWithUp(s, g.coreDir.x, g.coreDir.y, g.coreDir.z, 0, 1, 0);
  } else if (lookMode === 'disc' && g) {
    orientWithUp(s, g.coreDir.x, g.coreDir.y - 0.12, g.coreDir.z, 0, 1, 0);
  }
  host.syncAfterLabJump();
  const sCount = sys.coreCluster?.sStars.length ?? 0;
  return `${label} (${coords[0]},${coords[1]},${coords[2]})${sCount > 0 ? ` · ${sCount} S-STARS` : ''}`;
}

function placeAtRockySunset(host: LabEngineHost): string {
  const seed = BIOME_SEEDS.earthlike;
  const sys = host.installCoords(seed.coords[0], seed.coords[1], seed.coords[2]);
  const p = sys.planets.find((pl) => pl.id === seed.planetId) ?? sys.planets.find((pl) => !isGasPlanet(pl)) ?? sys.planets[0];
  const s = host.getState(); stopShip(host, s);
  const [sx, sy, sz] = unitStarDir(sys, host.getSimTime(), p);
  const ax = Math.abs(sy) < 0.85 ? 0 : 1, ay = Math.abs(sy) < 0.85 ? 1 : 0, dot = ax * sx + ay * sy;
  const px = ax - sx * dot, py = ay - sy * dot, pz = -sz * dot, pl = Math.max(1e-4, Math.hypot(px, py, pz));
  // Place ship just past the terminator (sun ~1.5 deg above horizon) to showcase Rayleigh/Mie sunset glow.
  const wS = 0.026, wP = Math.sqrt(1 - wS * wS);
  const nx = sx * wS + (px / pl) * wP, ny = sy * wS + (py / pl) * wP, nz = sz * wS + (pz / pl) * wP;
  const r = Math.max(getPlanetContactRadius(p, nx, ny, nz) + 40, p.radius * 1.04);
  s.posX = _wp.x + nx * r; s.posY = _wp.y + ny * r; s.posZ = _wp.z + nz * r;
  orientTangent(s, nx, ny, nz, sx, sy, sz);
  s.inAtmosphere = p.atmoIntensity > 0.05; s.surfacePhase = 'upperAtmo';
  return `ROCKY SUNSET @ ${p.name}`;
}
function exitBhInteriorState(s: ShipState): void {
  const bi = s.bhInterior; if (!bi) return;
  bi.active = false; bi.ejecting = false; bi.layer = 'none'; bi.blend01 = 0; bi.depth01 = 0; bi.holdSec = 0; bi.ejectProg = 0; s.infallDarkness = 0;
}

const SKY_LABELS: Partial<Record<Pass15PresetId, string>> = {
  'bh-dormant': `DORMANT BH (${BH_SEEDS.dormant.join(',')})`,
  'bh-gargantua': `GARGANTUA BH (${BH_SEEDS.xray.join(',')})`,
  'bh-agn': `AGN TORUS (${BH_SEEDS.xray.join(',')})`,
  'bh-xray': `X-RAY BH (${BH_SEEDS.xray.join(',')})`,
};

function tryApplySkyTab(host: LabEngineHost, id: Pass15PresetId): string | null {
  const hooks = skyHooksMap.get(host); let label = '';
  const handled = applySkyPreset(id, {
    getSystem: () => host.getSystem(),
    jumpToCoords: (gx, gy, gz) => { host.installCoords(gx, gy, gz); },
    setShipPose: (x, y, z, yaw, pitch) => {
      const s = host.getState(); stopShip(host, s); s.posX = x; s.posY = y; s.posZ = z;
      const cp = Math.cos(pitch); orientWithUp(s, -Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp, 0, 1, 0);
    },
    setBhVariant: (v) => hooks?.setBhVariant(v),
    enterBhInterior: (layer) => { forceEnterBhInterior(host.getState(), layer, host.getSystem().blackHole ?? undefined); label = `BH INTERIOR: ${layer.toUpperCase()}`; },
    exitBhInterior: () => exitBhInteriorState(host.getState()),
    ensureWormhole: () => hooks?.ensureWormhole() ?? host.getSystem().wormhole ?? null,
    placeAtRockySunset: () => { label = placeAtRockySunset(host); },
    placeAtLandmark: (lmId) => { label = placeAtLandmark(host, (lmId ?? 'spiral-galaxy') as LandmarkType); },
  });
  if (!handled) return null;
  host.syncAfterLabJump();
  if (label) return label;
  const wh = id === 'ellis-wormhole' ? host.getSystem().wormhole : null;
  return id === 'ellis-wormhole'
    ? (wh ? `ELLIS WORMHOLE → (${wh.dstCoords[0]},${wh.dstCoords[1]},${wh.dstCoords[2]})` : 'ELLIS WORMHOLE')
    : (SKY_LABELS[id] ?? id.toUpperCase());
}

function syncRearLook(host: LabEngineHost): void {
  const fl = host.getFreeLook(); fl.setLookAngles(Math.PI, 0); fl.quat.setFromEuler(_rearEuler);
}

export function applyPass15Preset(host: LabEngineHost, id: Pass15PresetId): string {
  const shipLabel = tryApplyShipPreset(host, id, stopShip, exitBhInteriorState, syncRearLook);
  if (shipLabel !== null) return shipLabel;
  resetHumanoidToPilot(host);
  const skyLabel = tryApplySkyTab(host, id);
  if (skyLabel !== null) return skyLabel;
  exitBhInteriorState(host.getState());
  if (id === 'gal-home') return placeAtGalactic(host, GALACTIC_SEEDS.home, 'HOME DISK', 'default');
  if (id === 'gal-arm-ob') return placeAtGalactic(host, GALACTIC_SEEDS.armOB, 'ARM OB', 'default');
  if (id === 'gal-dense-core') return placeAtGalactic(host, GALACTIC_SEEDS.denseCore, 'DENSE CORE', 'core');
  if (id === 'gal-extreme-core') return placeAtGalactic(host, GALACTIC_SEEDS.extremeCore, 'SGR A* CORE', 'core');
  if (id === 'gal-halo') return placeAtGalactic(host, GALACTIC_SEEDS.halo, 'GALACTIC HALO', 'disc');
  if (id === 'gal-void') return placeAtGalactic(host, GALACTIC_SEEDS.void, 'VOID', 'core');
  if (id === 'star-skim') return placeAtStar(host, STAR_SEEDS.G, '1.001R SKIM', true);
  if (id === 'star-giant') return placeAtStar(host, STAR_SEEDS.giant, 'GIANT');
  if (id.startsWith('star-')) return placeAtStar(host, STAR_SEEDS[id.slice(5) as 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M'], `${id.slice(5)}-STAR`);
  if (id.startsWith('bin-')) return placeAtBinary(host, BINARY_SEEDS[id.slice(4) as 'BK' | 'AM' | 'OG' | 'FK'], id.slice(4));
  if (id.startsWith('biome-')) { const b = id.slice(6) as PlanetBiome; return placeAtPlanet(host, BIOME_SEEDS[b].coords, BIOME_SEEDS[b].planetId, b.toUpperCase()); }
  if (id === 'rocky-large') return placeAtPlanet(host, SCALE_SEEDS.rockyLarge.coords, SCALE_SEEDS.rockyLarge.planetId, 'LARGE ROCKY', 2.8);
  if (id === 'rocky-small') return placeAtPlanet(host, SCALE_SEEDS.rockySmall.coords, SCALE_SEEDS.rockySmall.planetId, 'SMALL ROCKY', 3.4);
  if (id === 'ringed-giant') return placeAtPlanet(host, SCALE_SEEDS.ringedGiant.coords, SCALE_SEEDS.ringedGiant.planetId, 'RINGED GIANT');
  if (id === 'moon-large') return placeAtMoon(host, SCALE_SEEDS.moonLarge.coords, SCALE_SEEDS.moonLarge.planetId, SCALE_SEEDS.moonLarge.moonId, 'LARGE MOON');
  if (id === 'moon-small') return placeAtMoon(host, SCALE_SEEDS.moonSmall.coords, SCALE_SEEDS.moonSmall.planetId, SCALE_SEEDS.moonSmall.moonId, 'SMALL MOON');
  if (id === 'land-day') return placeAtLand(host, true);
  if (id === 'land-night') return placeAtLand(host, false);
  if (id.startsWith('dive-')) return placeAtDive(host, id.slice(5));
  if (id === 'opt-009c') return placeAtOptics(host, 0.09);
  if (id === 'opt-020c') return placeAtOptics(host, 0.20);
  return placeAtOptics(host, 0.95);
}
export const applyPass12Preset = applyPass15Preset;
