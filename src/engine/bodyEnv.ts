import * as THREE from 'three';
import { CdlodTerrain } from '../render/cdlodTerrain';
import { compressWorldToCamera, type CompressedPoint } from '../render/horizonCompress';
import { createRockySkyDome, type RockySkyDomeRig } from '../render/rockySkyDome';
import { StormDiveRenderer } from '../render/stormDive';
import { computeEclipseDimming } from '../sim/eclipseMath';
import { createPhaseResult, evalSurfacePhase, type PhaseResult } from '../sim/surfacePhase';
import type { PlanetBody, StarSystem, SurfacePhase, Vec3d } from '../types/space';

const BH_LIGHT_FALLBACK: [number, number, number] = [1.0, 0.78, 0.48];
const SOLID_TERRAIN_ALT_RATIO = 0.85;

export class BodyEnv {
  readonly stormDive: StormDiveRenderer;
  readonly terrain: CdlodTerrain;
  readonly rockySkyDome: RockySkyDomeRig;

  private readonly phase: PhaseResult = createPhaseResult();
  private readonly wpBody: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly wpStar: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly cp: CompressedPoint = { rx: 0, ry: 0, rz: 0, trueDist: 1, renderDist: 1, scale: 1 };
  private readonly upDir = new THREE.Vector3(0, 1, 0);
  private readonly sunDir = new THREE.Vector3(0, 0, -1);
  private readonly effStarCol: [number, number, number] = [1, 1, 1];
  private readonly skySunDir: [number, number, number] = [0, 0, -1];
  private readonly skyUpDir: [number, number, number] = [0, 1, 0];
  private readonly skyAtmoCol: [number, number, number] = [0.32, 0.56, 0.96];
  private nearestBody: PlanetBody | null = null;
  private disposed = false;

  constructor(isMobile: boolean) {
    this.stormDive = new StormDiveRenderer(isMobile);
    this.terrain = new CdlodTerrain(isMobile);
    this.rockySkyDome = createRockySkyDome();
  }

  private hide(dt: number, elapsed: number, camQuat: THREE.Quaternion, starDir: THREE.Vector3, starCol: [number, number, number]): void {
    this.nearestBody = null;
    this.phase.phase = 'orbit';
    this.phase.depth01 = 0;
    this.phase.atmo01 = 0;
    this.phase.storm01 = 0;
    this.phase.core01 = 0;
    this.phase.isGasDive = false;
    this.stormDive.update(dt, elapsed, this.phase, null, camQuat, starDir, this.upDir);
    this.rockySkyDome.update(elapsed, 1, 99, this.skySunDir, this.skyUpDir, this.skyAtmoCol, starCol);
    this.terrain.update(null, 0, 0, 0, 0, 0, 0, 1, starDir, starCol, elapsed, undefined, false);
  }

  update(
    dt: number,
    elapsed: number,
    camX: number,
    camY: number,
    camZ: number,
    camQuat: THREE.Quaternion,
    sys: StarSystem,
    simTime: number,
    starDir: THREE.Vector3,
    starCol: [number, number, number],
    isCruise: boolean,
    warpIdle: boolean,
    onThunder?: (delayS: number, intensity: number) => void,
    exposure = 1.0,
    hideAll = false
  ): void {
    if (this.disposed) return;
    if (hideAll || isCruise || !warpIdle || sys.planets.length === 0) {
      this.hide(dt, elapsed, camQuat, starDir, starCol);
      return;
    }

    let nearest: PlanetBody | null = null;
    let bestAlt = Infinity;
    let bestBx = 0;
    let bestBy = 0;
    let bestBz = 0;
    let bestDist = 1;

    for (let i = 0; i < sys.planets.length; i++) {
      const p = sys.planets[i];
      p.getPosition(simTime, this.wpBody);
      const dist = Math.hypot(camX - this.wpBody.x, camY - this.wpBody.y, camZ - this.wpBody.z);
      const alt = dist - p.radius;
      if (alt < bestAlt) {
        bestAlt = alt;
        nearest = p;
        bestBx = this.wpBody.x;
        bestBy = this.wpBody.y;
        bestBz = this.wpBody.z;
        bestDist = dist;
      }
    }

    if (!nearest) {
      this.hide(dt, elapsed, camQuat, starDir, starCol);
      return;
    }

    this.nearestBody = nearest;
    const altClamped = Math.max(0, bestAlt);
    evalSurfacePhase(nearest.kind, nearest.biome, bestAlt, nearest.radius, this.phase);

    const invD = 1 / Math.max(1e-4, bestDist);
    this.upDir.set((camX - bestBx) * invD, (camY - bestBy) * invD, (camZ - bestBz) * invD);

    // Derive body-to-star direction so terrain/storm lighting matches SystemRenderer's terminator.
    let effCol = starCol;
    let hasStarPos = false;
    if (sys.stars.length > 0) {
      sys.stars[0].getPosition(simTime, this.wpStar);
      effCol = sys.stars[0].lightColor;
      hasStarPos = true;
      const sx = this.wpStar.x - bestBx;
      const sy = this.wpStar.y - bestBy;
      const sz = this.wpStar.z - bestBz;
      const sd = Math.hypot(sx, sy, sz);
      if (sd > 1e-4) this.sunDir.set(sx / sd, sy / sd, sz / sd);
      else this.sunDir.copy(starDir);
    } else if (sys.blackHole) {
      sys.blackHole.getPosition(simTime, this.wpStar);
      effCol = BH_LIGHT_FALLBACK;
      hasStarPos = true;
      const sx = this.wpStar.x - bestBx;
      const sy = this.wpStar.y - bestBy;
      const sz = this.wpStar.z - bestBz;
      const sd = Math.hypot(sx, sy, sz);
      if (sd > 1e-4) this.sunDir.set(sx / sd, sy / sd, sz / sd);
      else this.sunDir.copy(starDir);
    } else {
      this.sunDir.copy(starDir);
    }

    // Disable CDLOD completely during gas/ice giant dives to eliminate seam lines and save vertices.
    const terrainEnabled = !this.phase.isGasDive;
    let eclipseMul = 1;
    if (terrainEnabled && hasStarPos && nearest.moons.length > 0 && altClamped < nearest.radius * SOLID_TERRAIN_ALT_RATIO) {
      eclipseMul = computeEclipseDimming(
        camX,
        camY,
        camZ,
        this.wpStar.x,
        this.wpStar.y,
        this.wpStar.z,
        nearest.moons,
        simTime
      );
    }
    this.effStarCol[0] = effCol[0] * eclipseMul;
    this.effStarCol[1] = effCol[1] * eclipseMul;
    this.effStarCol[2] = effCol[2] * eclipseMul;

    compressWorldToCamera(bestBx, bestBy, bestBz, camX, camY, camZ, this.cp);
    const starLum = sys.stars[0]?.luminosity ?? 0.01;
    this.stormDive.update(dt, elapsed, this.phase, nearest, camQuat, this.sunDir, this.upDir, onThunder, starLum, camX, camY, camZ);
    // Rocky sky dome expects altitude above surface in R units (0 at surface, hidden at >= 2.2R).
    const rockyAltRatio = terrainEnabled && nearest.atmoIntensity > 0.05 ? altClamped / Math.max(1, nearest.radius) : 99;
    this.skySunDir[0] = this.sunDir.x; this.skySunDir[1] = this.sunDir.y; this.skySunDir[2] = this.sunDir.z;
    this.skyUpDir[0] = this.upDir.x; this.skyUpDir[1] = this.upDir.y; this.skyUpDir[2] = this.upDir.z;
    this.skyAtmoCol[0] = nearest.atmoColor[0]; this.skyAtmoCol[1] = nearest.atmoColor[1]; this.skyAtmoCol[2] = nearest.atmoColor[2];
    this.rockySkyDome.update(elapsed, exposure, rockyAltRatio, this.skySunDir, this.skyUpDir, this.skyAtmoCol, this.effStarCol);
    this.terrain.update(
      nearest,
      camX,
      camY,
      camZ,
      bestBx,
      bestBy,
      bestBz,
      this.cp.scale,
      this.sunDir,
      this.effStarCol,
      elapsed,
      this.stormDive.flashVecs,
      terrainEnabled
    );
  }

  getNearestBody(): PlanetBody | null {
    return this.nearestBody;
  }

  getActiveNodes(): number {
    return this.terrain.getActiveNodeCount();
  }

  getPhase(): SurfacePhase {
    return this.phase.phase;
  }

  isStormActive(): boolean {
    return this.stormDive.isActive();
  }

  getCockpitFlash(): number {
    return this.stormDive.getCockpitFlash();
  }

  getRedLampIntensity(): number {
    return this.stormDive.getRedLampIntensity();
  }

  getDiveBiomeId(): string {
    return this.stormDive.getDiveBiomeId();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.nearestBody = null;
    this.stormDive.dispose();
    this.rockySkyDome.dispose();
    this.terrain.dispose();
  }
}
