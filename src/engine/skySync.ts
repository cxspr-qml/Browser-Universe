import * as THREE from 'three';
import type { GlareState } from '../render/glareState';
import type { RelativisticWarpState } from '../render/relativisticWarp';
import { DeepSkyLandmarks } from '../shaders/deepSkyLandmarks';
import { bakeMilkyWaySky, type BakedSky } from '../shaders/milkyWay';
import { InstancedStarfield } from '../shaders/starfield';
import type { GalacticSample, StarSystem } from '../types/space';

export class SkySync {
  readonly sky: BakedSky;
  readonly starfield: InstancedStarfield;
  readonly landmarks: DeepSkyLandmarks;
  private activeSeed: number;
  private activeSample: GalacticSample | undefined;

  constructor(
    renderer: THREE.WebGLRenderer,
    initialSeed: number,
    isHighEnd = false,
    isSoftwareGl = false,
    initialSample?: GalacticSample
  ) {
    this.activeSeed = initialSeed;
    this.activeSample = initialSample;
    this.sky = bakeMilkyWaySky(renderer, initialSeed, isHighEnd, isSoftwareGl);
    this.sky.mesh.rotation.set(0, 0, 0);
    if (initialSample) {
      this.sky.setGalacticSample(initialSample);
      this.sky.flushBake(renderer);
    }
    const galNormal = this.sky.getGalacticNormal();
    this.starfield = new InstancedStarfield(initialSeed, galNormal, initialSample);
    this.landmarks = new DeepSkyLandmarks(initialSeed, galNormal);
    if (initialSample) this.landmarks.setSample(initialSample);
  }

  setSample(sample: GalacticSample): void {
    this.activeSample = sample;
    this.sky.setGalacticSample(sample);
    this.landmarks.setSample(sample);
  }

  syncSystem(sys: StarSystem, sample?: GalacticSample, rebuildOverlays = true): void {
    const nextSample = sample ?? sys.galactic;
    this.activeSeed = sys.seed;
    this.activeSample = nextSample;
    if (nextSample) this.landmarks.setSample(nextSample);
    this.sky.triggerRebake(sys.seed, nextSample);
    this.sky.mesh.rotation.set(0, 0, 0);
    if (rebuildOverlays) {
      const galNormal = this.sky.getGalacticNormal();
      this.starfield.rebuild(sys.seed, galNormal, nextSample);
      this.landmarks.rebuild(sys.seed, galNormal);
      if (nextSample) this.landmarks.setSample(nextSample);
    }
  }

  update(
    renderer: THREE.WebGLRenderer,
    _dt: number,
    glare: GlareState,
    starDir: THREE.Vector3,
    warp: RelativisticWarpState,
    starWash: number,
    viewPxW: number,
    viewPxH: number,
    targetFov: number,
    dpr: number
  ): void {
    this.sky.updateBake(renderer);
    this.sky.setGlare(glare.eGlare, starDir, glare.exposure);
    this.sky.setStarWash(starWash);
    this.sky.setWarp(warp);
    this.starfield.setGlare(glare.magLimit, glare.exposure, viewPxW, viewPxH, targetFov, dpr);
    this.starfield.setStarWash(starWash);
    this.starfield.setWarp(warp);
    this.landmarks.setGlare(glare.eGlare, starDir, glare.exposure);
    this.landmarks.setStarWash(starWash);
    this.landmarks.setWarp(warp);
  }

  rebuildStarfield(seed?: number): void {
    this.starfield.rebuild(seed ?? this.activeSeed, this.sky.getGalacticNormal(), this.activeSample);
  }

  rebuildLandmarks(seed?: number): void {
    this.landmarks.rebuild(seed ?? this.activeSeed, this.sky.getGalacticNormal());
    if (this.activeSample) this.landmarks.setSample(this.activeSample);
  }

  flushBake(renderer: THREE.WebGLRenderer): void {
    this.sky.flushBake(renderer);
  }

  getActiveLandmarkTypes(): string[] {
    return this.landmarks.getActiveTypes();
  }

  getLandmarkDir(type?: string): readonly [number, number, number] | null {
    return this.landmarks.getActiveDir(type);
  }

  getGalacticNormal(): THREE.Vector3 {
    return this.sky.getGalacticNormal();
  }

  getCubeTexture(): THREE.CubeTexture {
    return this.sky.cubeTarget.texture;
  }

  dispose(): void {
    this.starfield.dispose();
    this.landmarks.dispose();
    this.sky.dispose();
  }
}
