import * as THREE from 'three';
import { AU_TO_U, MAX_C_FRACTION } from '../sim/constants';
import { computeBodyScience } from '../sim/eclipseMath';
import { evalKeplerOrbit } from '../sim/orbits';
import { SpeedUnitFormatter, createSpeedReadout, type SpeedReadout } from '../sim/speedUnits';
import type { ShipState, StarSystem, Vec3d, WarpSnapshot } from '../types/space';
import {
  MFD_CX, MFD_CY, MFD_H, MFD_LOG_REF_U, MFD_RX, MFD_RY, MFD_TILT_Y, MFD_TILT_Z, MFD_W,
  clamp01, drawMfdBackdrop, drawMfdBodies, drawMfdChrome, drawMfdCruise, fmtMfdDist, fmtScienceLine,
  type CockpitCruiseOverlay, type MfdFrameContext,
} from './cockpitScreenDraw';

export type { CockpitCruiseOverlay };

const UPDATE_INTERVAL = 0.09;
const ORBIT_SAMPLES = 48;

interface DrawKey {
  seed: number; warpPhase: string; warpProgQ: number;
  cruisePhase: string; cruiseAppName: string; cruiseAppBadge: string; cruiseRecName: string; cruiseSkips: number; expandQ: number;
  valStr: string; unit: string; showGamma: boolean; gammaQ: number;
  nearestName: string; distText: string; flags: number; thrQ: number; gravQ: number; bhQ: number;
  orreryQ: number; shipX: number; shipY: number; yawQ: number; angleHash: number; scienceLine: string;
}

const makeBuf = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const cv = document.createElement('canvas'); cv.width = MFD_W; cv.height = MFD_H;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D context for CockpitScreen');
  return [cv, ctx];
};

const makeEmptyKey = (): DrawKey => ({
  seed: Number.NaN, warpPhase: '', warpProgQ: -1,
  cruisePhase: '', cruiseAppName: '', cruiseAppBadge: '', cruiseRecName: '', cruiseSkips: -1, expandQ: -1,
  valStr: '', unit: '', showGamma: false, gammaQ: -1, nearestName: '', distText: '', flags: -1,
  thrQ: -1, gravQ: -1, bhQ: -1, orreryQ: -1, shipX: -1, shipY: -1, yawQ: -1, angleHash: -1, scienceLine: '',
});

export class CockpitScreen {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cacheCanvas: HTMLCanvasElement;
  private readonly cacheCtx: CanvasRenderingContext2D;
  private readonly orbitCanvas: HTMLCanvasElement;
  private readonly orbitCtx: CanvasRenderingContext2D;
  private readonly speedFormatter = new SpeedUnitFormatter();
  private readonly speedOut: SpeedReadout = createSpeedReadout();
  private readonly tmpVec: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly tmpProj: [number, number] = [0, 0];
  private readonly prevKey: DrawKey = makeEmptyKey();
  private readonly nextKey: DrawKey = makeEmptyKey();
  private readonly frame: MfdFrameContext;
  private readonly boundProject: (x: number, y: number, z: number, out: [number, number], scale: number) => void;
  private accumulator = UPDATE_INTERVAL;
  private cachedSeed: number | null = null;
  private cachedScienceSeed: number | null = null;
  private cachedScienceName = '';
  private cachedScienceLine = '';
  private lastDistVal = -1;
  private lastDistText = '0 U';
  private logDenom = 1;
  private simTime = 0;
  private clockMs = 1000;

  constructor() {
    [this.canvas, this.ctx] = makeBuf();
    [this.cacheCanvas, this.cacheCtx] = makeBuf();
    [this.orbitCanvas, this.orbitCtx] = makeBuf();
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps = true;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.boundProject = (x, y, z, out, scale) => this.project(x, y, z, out, scale);
    this.frame = {
      state: null as unknown as ShipState, system: null as unknown as StarSystem, warp: null as unknown as WarpSnapshot,
      cruise: undefined, speed: this.speedOut, distText: '0 U', scienceLine: '', simTime: 0, orreryScale: 1,
      thrRatio: 0, isCruise: false, isExpand: false, isWarping: false, isSurge: false, isLocked: false, isArmed: false,
    };
  }

  setAnisotropy(maxAnisotropy: number): void {
    const clamped = Math.max(1, Math.min(4, Number.isFinite(maxAnisotropy) ? maxAnisotropy : 1));
    if (this.texture.anisotropy === clamped) return;
    this.texture.anisotropy = clamped;
    this.texture.needsUpdate = true;
  }

  update(state: ShipState, system: StarSystem, warp: WarpSnapshot, dt: number, force = false, cruise?: CockpitCruiseOverlay): void {
    const safeDt = Math.max(0, Math.min(0.25, dt));
    this.clockMs += safeDt * 1000;
    if (this.cachedSeed !== system.seed) {
      this.simTime = 0; this.speedFormatter.reset(); this.rebuildStaticCache(system);
      this.cachedSeed = system.seed; this.lastDistVal = -1; force = true;
    } else if (warp.phase === 'idle') {
      this.simTime += safeDt;
    }
    this.accumulator += safeDt;
    if (!force && this.accumulator < UPDATE_INTERVAL) return;
    this.accumulator = 0;

    const showSpd = state.activeFrame.blend > 0.2 ? state.relSpeed : state.speed;
    this.speedFormatter.format(Math.max(0, showSpd), this.clockMs, this.speedOut);
    this.syncScienceCache(system, state.nearestName);
    if (this.lastDistVal < 0 || Math.abs(state.nearestSurfaceDist - this.lastDistVal) > Math.max(1, state.nearestSurfaceDist * 0.005)) {
      this.lastDistVal = state.nearestSurfaceDist;
      this.lastDistText = fmtMfdDist(state.nearestSurfaceDist);
    }

    const isCruise = cruise?.phase === 'interstellar_cruise';
    const isExpand = cruise?.phase === 'system_expand';
    const isWarping = warp.phase !== 'idle';
    const isSurge = state.surgeTimer > 0;
    const isLocked = state.horizonLocked;
    const isArmed = state.surgeArmed || state.throttle >= 0.985;
    const beta = Math.max(0, Math.min(0.99, this.speedOut.beta));
    const expandScale = isExpand ? clamp01(cruise?.expandPos ?? 1) : 1;
    const orreryScale = (1.0 - 0.68 * beta * beta) * expandScale;
    const thrRatio = clamp01((state.engineOn ? state.throttle : 0) / MAX_C_FRACTION);

    this.project(state.posX, state.posY, state.posZ, this.tmpProj, orreryScale);
    const k = this.nextKey;
    k.seed = system.seed; k.warpPhase = warp.phase; k.warpProgQ = isWarping ? Math.round(warp.progress * 50) : -1;
    k.cruisePhase = cruise?.phase ?? ''; k.cruiseAppName = cruise?.approachingName ?? '';
    k.cruiseAppBadge = cruise?.approachingBadge ?? ''; k.cruiseRecName = cruise?.recedingName ?? '';
    k.cruiseSkips = cruise?.skipCount ?? 0; k.expandQ = isExpand ? Math.round(expandScale * 40) : 40;
    k.valStr = this.speedOut.valueStr; k.unit = this.speedOut.unit;
    k.showGamma = this.speedOut.showGamma; k.gammaQ = this.speedOut.showGamma ? Math.round(this.speedOut.gamma * 100) : 0;
    k.nearestName = state.nearestName; k.distText = this.lastDistText;
    k.flags = (state.engineOn ? 1 : 0) | (isSurge ? 2 : 0) | (isLocked ? 4 : 0) | (isArmed ? 8 : 0)
      | (state.starHeat > 0.08 ? 16 : 0) | (state.cushionActive ? 32 : 0) | (state.activeFrame.blend > 0.2 ? 64 : 0);
    k.thrQ = Math.round(thrRatio * 40); k.gravQ = Math.round(state.gravG * 10);
    k.bhQ = state.bhRadiusRatio < 50 ? Math.round(state.bhRadiusRatio * 20) : -1;
    k.orreryQ = Math.round(orreryScale * 60); k.shipX = Math.round(this.tmpProj[0]); k.shipY = Math.round(this.tmpProj[1]);
    k.yawQ = Math.round(state.yaw * 24); k.angleHash = this.computeAngleHash(system); k.scienceLine = this.cachedScienceLine;
    if (!force && this.keysEqual(this.prevKey, k)) return;
    Object.assign(this.prevKey, k);

    const f = this.frame;
    f.state = state; f.system = system; f.warp = warp; f.cruise = cruise;
    f.distText = this.lastDistText; f.scienceLine = this.cachedScienceLine; f.simTime = this.simTime;
    f.orreryScale = orreryScale; f.thrRatio = thrRatio; f.isCruise = isCruise; f.isExpand = isExpand;
    f.isWarping = isWarping; f.isSurge = isSurge; f.isLocked = isLocked; f.isArmed = isArmed;

    this.ctx.drawImage(this.cacheCanvas, 0, 0);
    if (isCruise && cruise) {
      drawMfdCruise(this.ctx, cruise);
    } else {
      if (orreryScale > 0.01) {
        this.ctx.save(); this.ctx.translate(MFD_CX, MFD_CY); this.ctx.scale(orreryScale, orreryScale);
        this.ctx.drawImage(this.orbitCanvas, -MFD_CX, -MFD_CY); this.ctx.restore();
      }
      drawMfdBodies(this.ctx, f, this.boundProject, this.tmpVec, this.tmpProj);
    }
    drawMfdChrome(this.ctx, f);
    this.texture.needsUpdate = true;
  }

  private syncScienceCache(system: StarSystem, targetName: string): void {
    if (this.cachedScienceSeed === system.seed && this.cachedScienceName === targetName) return;
    this.cachedScienceSeed = system.seed; this.cachedScienceName = targetName;
    const star = system.stars.length > 0 ? system.stars[0] : null;
    const body = system.planets.find((p) => p.name === targetName)
      ?? system.stars.find((s) => s.name === targetName)
      ?? (system.blackHole && system.blackHole.name === targetName ? system.blackHole : null);
    this.cachedScienceLine = body ? fmtScienceLine(computeBodyScience(body, star)) : '';
  }

  private computeAngleHash(system: StarSystem): number {
    let h = 0;
    for (let i = 0; i < system.stars.length; i++) h = (h * 31 + Math.round((system.stars[i].theta0 + system.stars[i].omega * this.simTime) * 180)) | 0;
    for (let i = 0; i < system.planets.length; i++) h = (h * 31 + Math.round((system.planets[i].meanAnomaly0 + system.planets[i].omega * this.simTime) * 180)) | 0;
    return h;
  }

  private keysEqual(a: DrawKey, b: DrawKey): boolean {
    return a.seed === b.seed && a.warpPhase === b.warpPhase && a.warpProgQ === b.warpProgQ
      && a.cruisePhase === b.cruisePhase && a.cruiseAppName === b.cruiseAppName && a.cruiseAppBadge === b.cruiseAppBadge
      && a.cruiseRecName === b.cruiseRecName && a.cruiseSkips === b.cruiseSkips && a.expandQ === b.expandQ
      && a.valStr === b.valStr && a.unit === b.unit && a.showGamma === b.showGamma && a.gammaQ === b.gammaQ
      && a.nearestName === b.nearestName && a.distText === b.distText && a.flags === b.flags
      && a.thrQ === b.thrQ && a.gravQ === b.gravQ && a.bhQ === b.bhQ && a.orreryQ === b.orreryQ
      && a.shipX === b.shipX && a.shipY === b.shipY && a.yawQ === b.yawQ && a.angleHash === b.angleHash && a.scienceLine === b.scienceLine;
  }

  private project(x: number, y: number, z: number, out: [number, number], scale = 1): void {
    const r = Math.hypot(x, y, z);
    if (r < 1e-3 || scale <= 0) { out[0] = MFD_CX; out[1] = MFD_CY; return; }
    const norm = Math.min(0.98, Math.log1p(r / MFD_LOG_REF_U) / this.logDenom) * scale;
    const inv = 1 / Math.max(1e-3, Math.hypot(x, z));
    out[0] = MFD_CX + x * inv * norm * MFD_RX;
    out[1] = MFD_CY + (z * inv * MFD_TILT_Z - (y / r) * MFD_TILT_Y) * norm * MFD_RY * 1.48;
  }

  private rebuildStaticCache(system: StarSystem): void {
    let maxR = Math.max(AU_TO_U * 4, system.belt.outerR * 1.15);
    for (let i = 0; i < system.planets.length; i++) maxR = Math.max(maxR, system.planets[i].semiMajor * (1 + system.planets[i].eccentricity));
    this.logDenom = Math.log1p((maxR * 1.08) / MFD_LOG_REF_U);
    drawMfdBackdrop(this.cacheCtx);
    const octx = this.orbitCtx;
    octx.clearRect(0, 0, MFD_W, MFD_H); octx.strokeStyle = 'rgba(125,211,252,0.22)'; octx.lineWidth = 1.25;
    for (const f of [0.33, 0.66, 0.96]) { octx.beginPath(); octx.ellipse(MFD_CX, MFD_CY, MFD_RX * f, MFD_RY * f, 0, 0, Math.PI * 2); octx.stroke(); }
    const beltMid = (system.belt.innerR + system.belt.outerR) * 0.5, beltSpan = (system.belt.outerR - system.belt.innerR) * 0.6;
    octx.fillStyle = 'rgba(186,230,253,0.42)';
    for (let i = 0; i < 42; i++) {
      const a = (i / 42) * Math.PI * 2, br = beltMid + ((((i * 37) % 11) / 10) - 0.5) * beltSpan;
      this.project(Math.cos(a) * br, 0, Math.sin(a) * br, this.tmpProj); octx.fillRect(this.tmpProj[0], this.tmpProj[1], 1.8, 1.8);
    }
    const el = { semiMajor: 0, eccentricity: 0, inclination: 0, ascNode: 0, argPeriapsis: 0, meanAnomaly0: 0, omega: 1 };
    for (let i = 0; i < system.planets.length; i++) {
      const p = system.planets[i];
      el.semiMajor = p.semiMajor; el.eccentricity = p.eccentricity; el.inclination = p.inclination; el.ascNode = p.ascNode; el.argPeriapsis = p.argPeriapsis;
      octx.strokeStyle = p.id === system.heroPlanetId ? 'rgba(103,232,249,0.72)' : 'rgba(148,210,235,0.42)';
      octx.lineWidth = p.id === system.heroPlanetId ? 1.8 : 1.25; octx.beginPath();
      for (let s = 0; s <= ORBIT_SAMPLES; s++) {
        evalKeplerOrbit(el, (s / ORBIT_SAMPLES) * Math.PI * 2, this.tmpVec);
        this.project(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, this.tmpProj);
        if (s === 0) octx.moveTo(this.tmpProj[0], this.tmpProj[1]); else octx.lineTo(this.tmpProj[0], this.tmpProj[1]);
      }
      octx.stroke();
    }
  }

  dispose(): void {
    this.cachedSeed = null; this.cachedScienceSeed = null;
    this.cacheCanvas.width = 0; this.cacheCanvas.height = 0;
    this.orbitCanvas.width = 0; this.orbitCanvas.height = 0; this.texture.dispose();
  }
}
