import * as THREE from 'three';
import { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import type { GlareState } from '../render/glareState';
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
import { CockpitRig } from './CockpitRig';
import {
  buildStarDustField,
  detectSoftwareGl,
  readInitialArchetypeOverride,
  updateDominantGlare,
  type StarDustField,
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
  private system: StarSystem;
  private state: ShipState;
  private readonly unsubWarp: () => void;
  private readonly resizeObserver: ResizeObserver;

  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchLeadQuat = new THREE.Quaternion();
  private readonly scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scratchCamFwd = new THREE.Vector3(0, 0, -1);
  private readonly scratchStarDir = new THREE.Vector3(0, 0, -1);
  private readonly scratchWp: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly glareState: GlareState = { eGlare: 0, exposure: 1.0, magLimit: 6.5, veilStrength: 0 };

  private rafId = 0;
  private timeoutId = 0;
  private disposed = false;
  private contextLost = false;
  private lastTime = 0;
  private elapsed = 0;
  private simTime = 0;
  private datasetTimer = 0;
  private baseFov = 60;

  private readonly onContextLost = (e: Event): void => { e.preventDefault(); this.contextLost = true; };
  private readonly onContextRestored = (): void => { this.contextLost = false; this.lastTime = performance.now(); };

  constructor(canvas: HTMLCanvasElement, flashEl: HTMLDivElement | null = null) {
    this.canvas = canvas;
    this.flashEl = flashEl;
    this.isSoftwareGl = detectSoftwareGl();
    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.isHighEnd = !this.isSoftwareGl && window.innerWidth >= 1024 && (navigator.hardwareConcurrency || 4) >= 8;

    this.input = new InputController();
    this.freeLook = new CockpitFreeLook(canvas, (id) => this.input.isControlPointer(id));

    const width = Math.max(1, canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight);
    const aspect = width / height;
    this.baseFov = aspect < 0.75 ? 68 : 60;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isSoftwareGl, powerPreference: 'high-performance', alpha: false });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x0b0e24, 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);

    // Space stage uses float64 camera-relative positioning with logarithmic horizon compression.
    this.spaceScene = new THREE.Scene();
    this.spaceCamera = new THREE.PerspectiveCamera(this.baseFov, aspect, SPACE_NEAR, SPACE_FAR);
    this.spaceCamera.position.set(0, 0, 0);

    const initialOverride = readInitialArchetypeOverride();
    this.system = generateSystemFromCoords(14, -3, 8, initialOverride ?? 'single');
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
    this.spaceScene.add(this.sysRenderer.root);
    this.sysRenderer.loadSystem(this.system, this.isHighEnd);
    this.warpStreaks = new WarpStreaks();
    this.spaceScene.add(this.warpStreaks.lines);

    // Cockpit stage shares the baked Milky Way cubemap so reflections stay static-cost.
    this.cockpit = new CockpitRig(aspect, this.sky.cubeTarget.texture);

    this.unsubWarp = this.input.onWarpRequest(() => {
      if (this.warpCtrl.trigger(this.system.gx, this.system.gy, this.system.gz, this.state.yaw, this.state.pitch, this.baseFov)) {
        this.input.setEngineOn(false);
        this.freeLook.recenter();
      }
    });

    stepFlightPhysics(this.state, this.input.sample(), this.system, this.simTime, 0.016);
    this.syncScene(0.016, true);
    this.updateDataset();

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    if (canvas.parentElement) this.resizeObserver.observe(canvas.parentElement);

    this.lastTime = performance.now();
    this.tick();
  }

  private swapToNewSystem(gx: number, gy: number, gz: number): void {
    this.sysRenderer.clearSystem();
    this.system = generateSystemFromCoords(gx, gy, gz);
    this.simTime = 0;
    this.state = createShipStateForSystem(this.system);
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
    const width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = width / height;
    this.baseFov = aspect < 0.75 ? 68 : 60;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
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

    const w = warpTick.snapshot;
    const s = this.state;
    this.freeLook.update(dt, this.input.isStickActive() || w.phase !== 'idle');

    if (Math.abs(this.spaceCamera.fov - w.fov) > 0.05) {
      this.spaceCamera.fov = w.fov;
      this.spaceCamera.updateProjectionMatrix();
    }

    if (this.flashEl) {
      this.flashEl.style.opacity = w.flashAlpha > 0.005 ? w.flashAlpha.toFixed(3) : '0';
    }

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
    this.starfield.setGlare(g.magLimit, g.exposure, viewPxW, viewPxH, w.fov);
    this.landmarks.setGlare(g.eGlare, this.scratchStarDir, g.exposure);
    this.sysRenderer.setExposure(g.exposure, g.veilStrength, g.magLimit);

    this.dust.mat.uniforms.uOffset.value.set(s.posX, s.posY, s.posZ);
    const speedFactor = Math.min(1.0, Math.log1p(Math.max(0, s.speed) / 300) / Math.log1p(2000));
    this.dust.mat.uniforms.uSpeedStretch.value = Math.min(1.0, speedFactor + w.streakStrength * 0.6);

    this.sysRenderer.update(s.posX, s.posY, s.posZ, this.spaceCamera.quaternion, this.simTime, this.elapsed, dt, viewPxH, w.fov);
    this.warpStreaks.update(w.streakStrength, this.spaceCamera.quaternion, this.elapsed);
    this.cockpit.updateEnvRotation(this.sky.mesh.quaternion, this.scratchQuat);
    this.cockpit.update(s, this.system, w, this.freeLook.quat, dt, forceScreen);
  }

  private updateDataset(): void {
    const d = document.body.dataset;
    d.state = 'playing';
    d.system = `${this.system.gx},${this.system.gy},${this.system.gz}`;
    d.systemName = this.system.name;
    d.archetype = this.system.archetype;
    d.engine = this.state.engineOn ? 'on' : 'off';
    d.warp = this.warpCtrl.getPhase();
    d.speed = String(Math.round(this.state.speed));
    d.nearest = this.state.nearestName;
    d.gravG = this.state.gravG.toFixed(2);
    d.soi = this.state.activeFrame.bodyId ?? '';
    d.glare = this.glareState.eGlare.toFixed(2);
    d.magLimit = this.glareState.magLimit.toFixed(2);
    d.landmarks = this.landmarks.getActiveTypes().join(',');
  }

  private render(): void {
    this.renderer.clear(true, true, true);
    this.renderer.render(this.spaceScene, this.spaceCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.cockpit.scene, this.cockpit.camera);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') { this.timeoutId = window.setTimeout(cb, 80); return; }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = (): void => {
      if (this.disposed) { if (sync) gl.deleteSync(sync); return; }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) this.timeoutId = window.setTimeout(poll, 5);
      else { if (sync) gl.deleteSync(sync); this.timeoutId = window.setTimeout(cb, 80); }
    };
    this.timeoutId = window.setTimeout(poll, 5);
  }

  private readonly tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.min(Math.max((now - this.lastTime) * 0.001, 0), 0.05);
    this.lastTime = now;
    this.elapsed += rawDt;

    if (!this.contextLost) {
      if (!this.warpCtrl.isActive()) this.simTime += rawDt;
      stepFlightPhysics(this.state, this.input.sample(), this.system, this.simTime, rawDt, this.warpCtrl.isActive());
      this.syncScene(rawDt);
      this.render();
    }

    this.datasetTimer += rawDt;
    if (this.datasetTimer >= 0.15) { this.datasetTimer = 0; this.updateDataset(); }
    if (this.isSoftwareGl) this.afterDraw(this.tick);
    else this.rafId = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.timeoutId);
    this.unsubWarp();
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.freeLook.dispose();
    this.input.dispose();
    this.cockpit.dispose();
    this.sysRenderer.dispose();
    this.warpStreaks.dispose();
    this.dust.geo.dispose();
    this.dust.mat.dispose();
    this.starfield.dispose();
    this.landmarks.dispose();
    this.sky.dispose();
    this.renderer.dispose();
  }
}
