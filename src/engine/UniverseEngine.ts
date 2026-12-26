import * as THREE from 'three';
import { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import { SystemRenderer } from '../render/systemRenderer';
import { WarpStreaks } from '../render/warpStreaks';
import { bakeMilkyWaySky, type BakedSky } from '../shaders/milkyWay';
import { createShipStateForSystem, stepFlightPhysics } from '../sim/flightPhysics';
import { generateSystemFromCoords } from '../sim/systemGen';
import type { ShipState, StarSystem, SystemArchetype } from '../sim/types';
import { WarpController } from '../sim/warpController';
import { CockpitRig } from './CockpitRig';
import { InputController } from './InputController';
import { createStarDustMaterial } from './shaders/backdropShaders';

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const info = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(info);
  } catch {
    return false;
  }
}

function buildStarDustField(): { points: THREE.Points; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const count = 340;
  const box = 480;
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const col = new Float32Array(count * 3);
  let s = 1337;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rand() - 0.5) * box; pos[i * 3 + 1] = (rand() - 0.5) * box; pos[i * 3 + 2] = (rand() - 0.5) * box;
    size[i] = 1.1 + rand() * 2.3;
    const warm = rand() > 0.62;
    col[i * 3] = warm ? 1.0 : 0.72; col[i * 3 + 1] = warm ? 0.88 : 0.88; col[i * 3 + 2] = warm ? 0.68 : 1.0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const mat = createStarDustMaterial(box);
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, geo, mat };
}

function readInitialArchetypeOverride(): SystemArchetype | undefined {
  try {
    const p = new URLSearchParams(window.location.search).get('sys');
    if (p === 'single' || p === 'binary' || p === 'blackhole') return p;
  } catch { /* ignore */ }
  return undefined;
}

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
  private readonly dust: ReturnType<typeof buildStarDustField>;
  private readonly sysRenderer: SystemRenderer;
  private readonly warpStreaks: WarpStreaks;
  private readonly warpCtrl = new WarpController();
  private readonly cockpit: CockpitRig;
  private readonly freeLook: CockpitFreeLook;
  private system: StarSystem;
  private state: ShipState;
  private readonly unsubWarp: () => void;
  private readonly resizeObserver: ResizeObserver;

  private readonly sunDir = new THREE.Vector3(-0.4, 0.2, -0.85).normalize();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchLeadQuat = new THREE.Quaternion();
  private readonly scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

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

    // Pass 1: Space camera strictly near = 4.0, far = 45,000
    this.spaceScene = new THREE.Scene();
    this.spaceCamera = new THREE.PerspectiveCamera(this.baseFov, aspect, 4.0, 45000);
    this.spaceCamera.position.set(0, 0, 0);

    this.sky = bakeMilkyWaySky(this.renderer);
    this.spaceScene.add(this.sky.mesh);
    this.dust = buildStarDustField();
    this.spaceScene.add(this.dust.points);
    this.sysRenderer = new SystemRenderer();
    this.spaceScene.add(this.sysRenderer.root);
    this.warpStreaks = new WarpStreaks();
    this.spaceScene.add(this.warpStreaks.lines);

    // Start in a dramatic single-star system (or ?sys=binary|blackhole)
    const initialOverride = readInitialArchetypeOverride();
    this.system = generateSystemFromCoords(14, -3, 8, initialOverride ?? 'single');
    this.state = createShipStateForSystem(this.system);
    this.sysRenderer.loadSystem(this.system, this.isHighEnd);
    this.applySkyRotation(this.system.gx, this.system.gy, this.system.gz);

    // Pass 2: Single-piece watertight cockpit camera near = 0.08, far = 12.0
    this.cockpit = new CockpitRig(aspect);

    this.unsubWarp = this.input.onWarpRequest(() => {
      if (this.warpCtrl.trigger(this.system.gx, this.system.gy, this.system.gz, this.state.yaw, this.state.pitch)) {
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

  private applySkyRotation(gx: number, gy: number, gz: number): void {
    this.sky.mesh.rotation.set(gy * 0.24 + gz * 0.09, gx * 0.31 + gz * 0.14, gx * 0.06);
  }

  private swapToNewSystem(gx: number, gy: number, gz: number): void {
    this.sysRenderer.clearSystem();
    this.system = generateSystemFromCoords(gx, gy, gz);
    this.simTime = 0;
    this.state = createShipStateForSystem(this.system);
    this.sysRenderer.loadSystem(this.system, this.isHighEnd);
    this.applySkyRotation(gx, gy, gz);
    this.freeLook.setLookAngles(0, 0);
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

    const w = warpTick.snapshot;
    const s = this.state;
    this.freeLook.update(dt, this.input.isStickActive() || w.phase !== 'idle');
    this.sunDir.set(s.starLightDirX, s.starLightDirY, s.starLightDirZ).normalize();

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

    this.dust.mat.uniforms.uOffset.value.set(s.posX, s.posY, s.posZ);
    this.dust.mat.uniforms.uSpeedStretch.value = Math.min(1, s.speed / 1900 + w.streakStrength * 0.6);

    this.sysRenderer.update(s.posX, s.posY, s.posZ, this.spaceCamera.quaternion, this.simTime, this.elapsed, dt);
    this.warpStreaks.update(w.streakStrength, this.spaceCamera.quaternion, this.elapsed);
    this.cockpit.update(s, this.system, w, this.sunDir, this.freeLook.quat, this.elapsed, dt, forceScreen);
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
    this.sky.dispose();
    this.renderer.dispose();
  }
}
