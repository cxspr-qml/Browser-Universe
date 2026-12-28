import * as THREE from 'three';
import { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import type { PlanetPipsHandle } from '../components/PlanetPips';
import type { GlareState } from '../render/glareState';
import { createRelativisticWarpState } from '../render/relativisticWarp';
import { SystemRenderer } from '../render/systemRenderer';
import { WarpStreaks } from '../render/warpStreaks';
import { DeepSkyLandmarks } from '../shaders/deepSkyLandmarks';
import { bakeMilkyWaySky, type BakedSky } from '../shaders/milkyWay';
import { InstancedStarfield } from '../shaders/starfield';
import { SPACE_FAR, SPACE_NEAR } from '../sim/constants';
import { createShipStateForSystem, stepFlightPhysics } from '../sim/flightPhysics';
import { generateSystemFromCoords } from '../sim/systemGen';
import { WarpController } from '../sim/warpController';
import type { ShipState, StarSystem, Vec3d } from '../types/space';
import { AudioEngine } from './audioEngine';
import { CockpitRig } from './CockpitRig';
import {
  buildStarDustField, createPlanetPipProjector, detectSoftwareGl, projectPlanetPips,
  readInitialArchetypeOverride, scheduleAfterDraw, syncSurgeAttributes, updateDominantGlare,
  updateRelativisticWarp, writeTelemetryDataset, type StarDustField, type SurgeDomCache,
} from './engineHelpers';
import { InputController } from './InputController';

export class UniverseEngine {
  readonly input: InputController;
  private readonly canvas: HTMLCanvasElement;
  private readonly flashEl: HTMLDivElement | null;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean;
  private readonly isHighEnd: boolean;
  private readonly spaceScene: THREE.Scene;
  private readonly spaceCamera: THREE.PerspectiveCamera;
  private readonly sky: BakedSky;
  private readonly starfield: InstancedStarfield;
  private readonly landmarks: DeepSkyLandmarks;
  private readonly dust: StarDustField;
  private readonly sysRenderer: SystemRenderer;
  private readonly warpStreaks: WarpStreaks;
  private readonly warpCtrl = new WarpController();
  private readonly cockpit: CockpitRig;
  private readonly freeLook: CockpitFreeLook;
  private readonly audio = new AudioEngine();
  private pipsHandle: PlanetPipsHandle | null = null;
  private readonly pipProjector = createPlanetPipProjector();
  private readonly surgeDom: SurgeDomCache = { el: null, lastArmed: '', lastLock: '' };
  private system: StarSystem;
  private state: ShipState;
  private readonly unsubs: (() => void)[] = [];
  private readonly resizeObserver: ResizeObserver;

  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchLeadQuat = new THREE.Quaternion();
  private readonly scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scratchCamFwd = new THREE.Vector3(0, 0, -1);
  private readonly scratchStarDir = new THREE.Vector3(0, 0, -1);
  private readonly scratchWp: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly glareState: GlareState = { eGlare: 0, exposure: 1.0, magLimit: 6.5, veilStrength: 0 };
  private readonly warpState = createRelativisticWarpState();

  private rafId = 0; private timeoutId = 0; private disposed = false; private contextLost = false;
  private audioReady = false; private prevSurgeArmed = false;
  private lastTime = 0; private elapsed = 0; private simTime = 0; private datasetTimer = 0;
  private baseFov = 60; private viewCssW = 1; private viewCssH = 1;

  private readonly onContextLost = (e: Event): void => { e.preventDefault(); this.contextLost = true; };
  private readonly onContextRestored = (): void => { this.contextLost = false; this.lastTime = performance.now(); };
  private readonly onFirstGesture = (): void => { this.unlockAudio(); };

  constructor(canvas: HTMLCanvasElement, flashEl: HTMLDivElement | null = null) {
    this.canvas = canvas;
    this.flashEl = flashEl;
    this.isSoftwareGl = detectSoftwareGl();
    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.isHighEnd = !this.isSoftwareGl && window.innerWidth >= 1024 && (navigator.hardwareConcurrency || 4) >= 8;

    this.input = new InputController();
    this.freeLook = new CockpitFreeLook(canvas, (id) => this.input.isControlPointer(id));

    this.viewCssW = Math.max(1, canvas.clientWidth || window.innerWidth);
    this.viewCssH = Math.max(1, canvas.clientHeight || window.innerHeight);
    const aspect = this.viewCssW / this.viewCssH;
    this.baseFov = aspect < 0.75 ? 68 : 60;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isSoftwareGl, powerPreference: 'high-performance', alpha: false });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x0b0e24, 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.viewCssW, this.viewCssH, false);

    // Space stage uses float64 camera-relative positioning with logarithmic horizon compression.
    this.spaceScene = new THREE.Scene();
    this.spaceCamera = new THREE.PerspectiveCamera(this.baseFov, aspect, SPACE_NEAR, SPACE_FAR);
    this.spaceCamera.position.set(0, 0, 0);

    this.system = generateSystemFromCoords(14, -3, 8, readInitialArchetypeOverride() ?? 'single');
    this.state = createShipStateForSystem(this.system);

    this.sky = bakeMilkyWaySky(this.renderer, this.system.seed);
    this.sky.mesh.rotation.set(0, 0, 0);
    this.spaceScene.add(this.sky.mesh);
    const galNormal = this.sky.getGalacticNormal();
    this.starfield = new InstancedStarfield(this.system.seed, galNormal);
    this.spaceScene.add(this.starfield.mesh);
    this.landmarks = new DeepSkyLandmarks(this.system.seed, galNormal);
    this.spaceScene.add(this.landmarks.group);
    this.dust = buildStarDustField();
    this.spaceScene.add(this.dust.points);
    this.sysRenderer = new SystemRenderer();
    this.spaceScene.add(this.sysRenderer.analyticStar.mesh);
    this.spaceScene.add(this.sysRenderer.root);
    this.sysRenderer.loadSystem(this.system, this.isHighEnd);
    this.warpStreaks = new WarpStreaks();
    this.spaceScene.add(this.warpStreaks.lines);

    // Cockpit stage shares the baked Milky Way cubemap so reflections stay static-cost.
    this.cockpit = new CockpitRig(aspect, this.sky.cubeTarget.texture);

    this.unsubs.push(
      this.input.onWarpRequest(() => {
        if (this.warpCtrl.trigger(this.system.gx, this.system.gy, this.system.gz, this.state.yaw, this.state.pitch, this.baseFov)) {
          this.input.setEngineOn(false);
          this.freeLook.recenter();
          this.audio.playWarp();
        }
      }),
      this.input.onEngineChange((on) => { if (this.audioReady) this.audio.playClick(on); }),
      this.input.onThrottleChange((_v, idx) => { if (this.audioReady) this.audio.playDetent(idx); }),
      this.input.onSurgeRequest(() => {
        if (this.state.surgeArmed && this.state.surgeTimer <= 0) this.audio.playSurgeFire();
      }),
    );

    stepFlightPhysics(this.state, this.input.sample(), this.system, this.simTime, 0.016);
    this.syncScene(0.016, true);
    this.updateDataset();
    this.audioReady = true;

    canvas.addEventListener('pointerdown', this.onFirstGesture, { once: true, passive: true });
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    if (canvas.parentElement) this.resizeObserver.observe(canvas.parentElement);

    this.lastTime = performance.now();
    this.tick();
  }

  unlockAudio(): void { this.audio.unlock(); }
  setPipsHandle(handle: PlanetPipsHandle | null): void { this.pipsHandle = handle; }

  private swapToNewSystem(gx: number, gy: number, gz: number): void {
    this.sysRenderer.clearSystem();
    this.system = generateSystemFromCoords(gx, gy, gz);
    this.simTime = 0;
    this.state = createShipStateForSystem(this.system);
    this.prevSurgeArmed = false;
    this.sysRenderer.loadSystem(this.system, this.isHighEnd);
    this.sky.triggerRebake(this.system.seed);
    this.sky.mesh.rotation.set(0, 0, 0);
    const galNormal = this.sky.getGalacticNormal();
    this.starfield.rebuild(this.system.seed, galNormal);
    this.landmarks.rebuild(this.system.seed, galNormal);
    this.freeLook.resetOrientation();
    stepFlightPhysics(this.state, this.input.sample(), this.system, 0, 0.016);
  }

  private handleResize(): void {
    if (this.disposed) return;
    this.viewCssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    this.viewCssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = this.viewCssW / this.viewCssH;
    this.baseFov = aspect < 0.75 ? 68 : 60;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(this.viewCssW, this.viewCssH, false);
    this.spaceCamera.aspect = aspect;
    this.spaceCamera.updateProjectionMatrix();
    this.cockpit.setAspect(aspect);
  }

  private syncScene(dt: number, forceScreen = false): void {
    const warpTick = this.warpCtrl.update(dt, this.baseFov);
    if (warpTick.swapNow) {
      this.swapToNewSystem(warpTick.snapshot.targetGx, warpTick.snapshot.targetGy, warpTick.snapshot.targetGz);
      forceScreen = true;
    }

    // Amortize incoming cubemap bakes across 6 frames (1 face/frame) before space render.
    this.sky.updateBake(this.renderer);

    const w = warpTick.snapshot, s = this.state;
    this.freeLook.update(dt, this.input.isStickActive() || w.phase !== 'idle');
    updateRelativisticWarp(this.system, this.simTime, s, this.scratchWp, this.warpState);

    // Exterior-only FOV widen; cockpit camera FOV remains strictly locked.
    const targetFov = w.fov + (w.phase === 'idle' ? this.warpState.fovBoostDeg : 0);
    if (Math.abs(this.spaceCamera.fov - targetFov) > 0.05) {
      this.spaceCamera.fov = targetFov;
      this.spaceCamera.updateProjectionMatrix();
    }
    if (this.flashEl) this.flashEl.style.opacity = w.flashAlpha > 0.005 ? w.flashAlpha.toFixed(3) : '0';

    this.scratchQuat.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w);
    this.scratchEuler.set(s.leadPitch, s.leadYaw, 0, 'YXZ');
    this.scratchLeadQuat.setFromEuler(this.scratchEuler);
    this.spaceCamera.quaternion.copy(this.scratchQuat).multiply(this.freeLook.quat).multiply(this.scratchLeadQuat);
    this.scratchCamFwd.set(0, 0, -1).applyQuaternion(this.spaceCamera.quaternion);

    const g = updateDominantGlare(
      this.system, this.simTime, s.posX, s.posY, s.posZ,
      this.scratchCamFwd, this.scratchWp, this.scratchStarDir, this.glareState
    );
    const viewPxW = Math.max(1, this.renderer.domElement.width);
    const viewPxH = Math.max(1, this.renderer.domElement.height);

    this.sky.setGlare(g.eGlare, this.scratchStarDir, g.exposure);
    this.sky.setWarp(this.warpState);
    this.starfield.setGlare(g.magLimit, g.exposure, viewPxW, viewPxH, targetFov);
    this.starfield.setWarp(this.warpState);
    this.landmarks.setGlare(g.eGlare, this.scratchStarDir, g.exposure);
    this.landmarks.setWarp(this.warpState);
    this.sysRenderer.setExposure(g.exposure, g.veilStrength, g.magLimit);

    this.dust.mat.uniforms.uOffset.value.set(s.posX, s.posY, s.posZ);
    const speedFactor = Math.min(1.0, Math.log1p(Math.max(0, s.speed) / 300) / Math.log1p(2000));
    this.dust.mat.uniforms.uSpeedStretch.value = Math.min(1.0, speedFactor + w.streakStrength * 0.6);

    this.sysRenderer.update(
      s.posX, s.posY, s.posZ, this.spaceCamera.quaternion, this.simTime, this.elapsed, dt,
      viewPxH, targetFov, viewPxW / viewPxH
    );
    this.warpStreaks.update(w.streakStrength, this.spaceCamera.quaternion, this.elapsed);
    this.cockpit.updateEnvRotation(this.sky.mesh.quaternion, this.scratchQuat);
    this.cockpit.update(s, this.system, w, this.freeLook.quat, dt, forceScreen);

    if (this.audioReady && !this.prevSurgeArmed && s.surgeArmed) this.audio.playSurgeArm();
    this.prevSurgeArmed = s.surgeArmed;
    this.audio.update(s.throttle, s.engineOn, s.gravG, s.surgeTimer > 0);
    syncSurgeAttributes(s, this.surgeDom);

    if (this.pipsHandle) {
      const showPips = this.input.isPipsEnabled() && w.phase === 'idle';
      const items = showPips
        ? projectPlanetPips(this.pipProjector, this.system, this.simTime, s.posX, s.posY, s.posZ, this.spaceCamera, this.viewCssW, this.viewCssH, s.nearestName)
        : this.pipProjector.out;
      this.pipsHandle.update(items, showPips);
    }
  }

  private updateDataset(): void {
    writeTelemetryDataset(this.system, this.state, this.warpCtrl.getPhase(), this.glareState, this.landmarks.getActiveTypes(), this.sysRenderer.getNearestStarHR());
  }

  private render(): void {
    this.renderer.clear(true, true, true);
    this.renderer.render(this.spaceScene, this.spaceCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.cockpit.scene, this.cockpit.camera);
  }

  private readonly tick = (): void => {
    if (this.disposed) return;
    const now = performance.now(), rawDt = Math.min(Math.max((now - this.lastTime) * 0.001, 0), 0.05);
    this.lastTime = now; this.elapsed += rawDt;
    if (!this.contextLost) {
      if (!this.warpCtrl.isActive()) this.simTime += rawDt;
      stepFlightPhysics(this.state, this.input.sample(), this.system, this.simTime, rawDt, this.warpCtrl.isActive());
      this.syncScene(rawDt);
      this.render();
    }
    this.datasetTimer += rawDt;
    if (this.datasetTimer >= 0.15) { this.datasetTimer = 0; this.updateDataset(); }
    if (this.isSoftwareGl) scheduleAfterDraw(this.renderer, () => this.disposed, (id) => { this.timeoutId = id; }, this.tick);
    else this.rafId = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId); window.clearTimeout(this.timeoutId);
    for (let i = 0; i < this.unsubs.length; i++) this.unsubs[i]();
    this.unsubs.length = 0;
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onFirstGesture);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.pipsHandle = null; this.audio.dispose();
    this.freeLook.dispose(); this.input.dispose(); this.cockpit.dispose();
    this.sysRenderer.dispose(); this.warpStreaks.dispose();
    this.dust.geo.dispose(); this.dust.mat.dispose();
    this.starfield.dispose(); this.landmarks.dispose(); this.sky.dispose(); this.renderer.dispose();
  }
}
