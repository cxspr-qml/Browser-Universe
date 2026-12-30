import { BH_SEEDS, BIOME_SEEDS, LANDMARK_SEEDS, type Coords3 } from '../lab/seedBank';
import type { LandmarkType } from '../shaders/deepSkyLandmarks';
import type { BhInteriorLayer, BhVariant, WormholeSpec } from '../types/cosmic';
import type { StarSystem } from '../types/space';

export interface SkyPresetContext {
  getSystem(): StarSystem | null;
  jumpToCoords(gx: number, gy: number, gz: number): void;
  setShipPose(x: number, y: number, z: number, yaw: number, pitch: number): void;
  setBhVariant?(variant: BhVariant): void;
  enterBhInterior?(layer: Exclude<BhInteriorLayer, 'none'>): void;
  exitBhInterior?(): void;
  ensureWormhole?(): WormholeSpec | null;
  placeAtRockySunset?(): void;
  placeAtLandmark?(id?: string): void;
}

/** Non-frozen galactic coordinate used when jumping directly to an Ellis wormhole preset. */
export const WORMHOLE_PRESET_COORDS: Coords3 = [14, -3, 8];

const INTERIOR_DEPTH_RATIO: Record<Exclude<BhInteriorLayer, 'none'>, number> = {
  archive: 0.84,
  dimensional_fold: 0.45,
  deep_core: 0.18,
};

function lookAngles(dx: number, dy: number, dz: number): readonly [number, number] {
  const len = Math.max(1e-6, Math.hypot(dx, dy, dz));
  const nx = dx / len;
  const ny = dy / len;
  const nz = dz / len;
  return [Math.atan2(-nx, -nz), Math.asin(Math.max(-1, Math.min(1, ny)))];
}

function poseAtBlackHole(
  ctx: SkyPresetContext,
  coords: Coords3,
  distMult: number,
  elevRatio: number,
  variant?: BhVariant,
): void {
  ctx.exitBhInterior?.();
  ctx.jumpToCoords(coords[0], coords[1], coords[2]);
  if (variant) ctx.setBhVariant?.(variant);
  const bh = ctx.getSystem()?.blackHole;
  if (!bh) return;
  const d = bh.radius * distMult;
  const [yaw, pitch] = lookAngles(0, -elevRatio, -1);
  ctx.setShipPose(0, d * elevRatio, d, yaw, pitch);
}

function poseInBhInterior(
  ctx: SkyPresetContext,
  layer: Exclude<BhInteriorLayer, 'none'>,
): void {
  const existing = ctx.getSystem();
  if (!existing?.blackHole) {
    ctx.jumpToCoords(BH_SEEDS.xray[0], BH_SEEDS.xray[1], BH_SEEDS.xray[2]);
  }
  const bh = ctx.getSystem()?.blackHole;
  const r = bh ? bh.radius * INTERIOR_DEPTH_RATIO[layer] : 20;
  ctx.enterBhInterior?.(layer);
  const [yaw, pitch] = lookAngles(0, 0, -1);
  ctx.setShipPose(0, 0, r, yaw, pitch);
}

function poseAtWormhole(ctx: SkyPresetContext): void {
  ctx.exitBhInterior?.();
  const current = ctx.getSystem();
  if (!current?.wormhole) {
    ctx.jumpToCoords(WORMHOLE_PRESET_COORDS[0], WORMHOLE_PRESET_COORDS[1], WORMHOLE_PRESET_COORDS[2]);
  }
  const wh = ctx.ensureWormhole?.() ?? ctx.getSystem()?.wormhole ?? null;
  if (!wh) {
    const [yaw, pitch] = lookAngles(0, 0, -1);
    ctx.setShipPose(0, 0, 900, yaw, pitch);
    return;
  }
  const axLen = Math.max(1e-6, Math.hypot(wh.axis.x, wh.axis.y, wh.axis.z));
  const ax = wh.axis.x / axLen;
  const ay = wh.axis.y / axLen;
  const az = wh.axis.z / axLen;
  const standOff = wh.b0 * 2.15;
  const px = wh.throatPos.x + ax * standOff;
  const py = wh.throatPos.y + ay * standOff;
  const pz = wh.throatPos.z + az * standOff;
  const [yaw, pitch] = lookAngles(wh.throatPos.x - px, wh.throatPos.y - py, wh.throatPos.z - pz);
  ctx.setShipPose(px, py, pz, yaw, pitch);
}

function poseAtRockySunset(ctx: SkyPresetContext): void {
  ctx.exitBhInterior?.();
  if (ctx.placeAtRockySunset) {
    ctx.placeAtRockySunset();
    return;
  }
  const c = BIOME_SEEDS.earthlike.coords;
  ctx.jumpToCoords(c[0], c[1], c[2]);
  const sys = ctx.getSystem();
  const planet = sys?.planets.find((p) => p.id === BIOME_SEEDS.earthlike.planetId) ?? sys?.planets[0];
  if (!planet) return;
  const p = planet.getPosition(0, { x: 0, y: 0, z: 0 });
  const r = planet.radius * 1.06;
  const [yaw, pitch] = lookAngles(-1, 0.04, 0);
  ctx.setShipPose(p.x, p.y + r, p.z, yaw, pitch);
}

function poseAtLandmark(ctx: SkyPresetContext, id: LandmarkType): void {
  ctx.exitBhInterior?.();
  if (ctx.placeAtLandmark) {
    ctx.placeAtLandmark(id);
    return;
  }
  const c = LANDMARK_SEEDS[id];
  ctx.jumpToCoords(c[0], c[1], c[2]);
}

function isLandmarkId(id: string): id is LandmarkType {
  return Object.prototype.hasOwnProperty.call(LANDMARK_SEEDS, id);
}

/** Handles all `?lab=1` Tab 5 (`BH/Sky`) preset placements. Returns `false` for other tabs. */
export function applySkyPreset(presetId: string, ctx: SkyPresetContext): boolean {
  switch (presetId) {
    case 'bh-dormant':
      poseAtBlackHole(ctx, BH_SEEDS.dormant, 8.5, 0.24, 'dormant');
      return true;
    case 'bh-gargantua':
      poseAtBlackHole(ctx, BH_SEEDS.xray, 8.0, 0.14, 'gargantua');
      return true;
    case 'bh-agn':
      poseAtBlackHole(ctx, BH_SEEDS.xray, 11.5, 0.18, 'agn_torus');
      return true;
    case 'bh-xray':
      poseAtBlackHole(ctx, BH_SEEDS.xray, 8.5, 0.24);
      return true;
    case 'bh-int-archive':
      poseInBhInterior(ctx, 'archive');
      return true;
    case 'bh-int-fold':
      poseInBhInterior(ctx, 'dimensional_fold');
      return true;
    case 'bh-int-core':
      poseInBhInterior(ctx, 'deep_core');
      return true;
    case 'ellis-wormhole':
      poseAtWormhole(ctx);
      return true;
    case 'rocky-sky-sunset':
      poseAtRockySunset(ctx);
      return true;
    case 'hero-landmarks':
      poseAtLandmark(ctx, 'spiral-galaxy');
      return true;
    default: {
      if (presetId.startsWith('lm-')) {
        const lmId = presetId.slice(3);
        if (isLandmarkId(lmId)) {
          poseAtLandmark(ctx, lmId);
          return true;
        }
      }
      return false;
    }
  }
}
