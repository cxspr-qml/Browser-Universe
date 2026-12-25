import * as THREE from 'three';
import { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import { bakeMilkyWaySky, type BakedSky } from '../shaders/milkyWay';
import { createAsteroidGeometry, createAsteroidMaterial } from '../world/asteroidField';
import {
  buildSectorVisual,
  buildStarDustField,
  disposeSectorVisual,
  type SectorVisual,
  type SharedGeoKit,
} from '../world/sectorRenderer';
import { SectorStreamer } from '../world/sectorStreamer';
import { syncSectorVisuals } from '../world/sectorSync';
import { CockpitRig } from './CockpitRig';
import { InputController } from './InputController';
import { computeSectorCoords, createInitialShipState, stepShipPhysics } from './Physics';
import type { BlackHoleDef, PlanetDef, RogueAsteroidDef, ShipState, StarDef } from './types';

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

export class UniverseEngine {
  readonly input: InputController;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean;
  private readonly universeScene: THREE.Scene;
  private readonly universeCamera: THREE.PerspectiveCamera;
  private readonly sky: BakedSky;
  private readonly dust: ReturnType<typeof buildStarDustField>;
  private readonly geoKit: SharedGeoKit;
  private readonly streamer = new SectorStreamer();
  private readonly sectorVisuals = new Map<string, SectorVisual>();
  private readonly cockpit: CockpitRig;
  private readonly freeLook: CockpitFreeLook;
  private readonly state: ShipState;
  private readonly sunDir = new THREE.Vector3(-0.46, 0.25, -0.85).normalize();
  private readonly resizeObserver: ResizeObserver;

  private activePlanets: PlanetDef[] = [];
  private activeStars: StarDef[] = [];
  private activeBlackHoles: BlackHoleDef[] = [];
  private activeRogues: RogueAsteroidDef[] = [];

  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchLeadQuat = new THREE.Quaternion();
  private readonly scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private rafId = 0;
  private timeoutId = 0;
  private disposed = false;
  private contextLost = false;
  private lastTime = 0;
  private elapsed = 0;
  private datasetTimer = 0;

  private readonly onContextLost = (e: Event): void => { e.preventDefault(); this.contextLost = true; };
  private readonly onContextRestored = (): void => { this.contextLost = false; this.lastTime = performance.now(); };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.isSoftwareGl = detectSoftwareGl();
    this.input = new InputController();
    this.state = createInitialShipState();
    this.freeLook = new CockpitFreeLook(canvas, (id) => this.input.isControlPointer(id));

    const width = Math.max(1, canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight);
    const aspect = width / height;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isSoftwareGl, powerPreference: 'high-performance', alpha: false });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x0b0e24, 1);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);

    // Pass 1: Universe scene with baked 512x512 Milky Way cubemap
    this.universeScene = new THREE.Scene();
    this.universeCamera = new THREE.PerspectiveCamera(aspect < 0.75 ? 72 : 62, aspect, 0.5, 10000);
    this.universeCamera.position.set(0, 0, 0);
    this.sky = bakeMilkyWaySky(this.renderer);
    this.universeScene.add(this.sky.mesh);
    this.dust = buildStarDustField();
    this.universeScene.add(this.dust.points);

    this.geoKit = {
      sphereGeo: new THREE.SphereGeometry(1, 32, 24),
      quadGeo: new THREE.PlaneGeometry(2, 2),
      asteroidGeo: createAsteroidGeometry(),
      asteroidMat: createAsteroidMaterial(this.sunDir),
    };

    // Pass 2: Transparent cockpit, rear glass stickers & 512x256 console
    this.cockpit = new CockpitRig(aspect);

    this.syncSectors(true);
    stepShipPhysics(this.state, this.input.sample(), this.activePlanets, this.activeStars, this.activeBlackHoles, this.activeRogues, 0.016);
    this.syncScene(0.016, true);
    this.updateDataset();

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    if (canvas.parentElement) this.resizeObserver.observe(canvas.parentElement);

    this.lastTime = performance.now();
    this.tick();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = width / height;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.universeCamera.aspect = aspect;
    this.universeCamera.fov = aspect < 0.75 ? 72 : 62;
    this.universeCamera.updateProjectionMatrix();
    this.cockpit.setAspect(aspect);
  }

  private syncSectors(force = false): void {
    if (!this.streamer.update(this.state.posX, this.state.posY, this.state.posZ) && !force) return;
    const keep = new Set<string>();
    const planets: PlanetDef[] = [];
    const stars: StarDef[] = [];
    const bhs: BlackHoleDef[] = [];
    const rogues: RogueAsteroidDef[] = [];

    for (let i = 0; i < this.streamer.activeSectors.length; i++) {
      const sec = this.streamer.activeSectors[i];
      keep.add(sec.key);
      if (!this.sectorVisuals.has(sec.key)) {
        const visual = buildSectorVisual(sec, this.geoKit, this.sunDir);
        this.sectorVisuals.set(sec.key, visual);
        this.universeScene.add(visual.root);
      }
      planets.push(...sec.planets);
      stars.push(...sec.stars);
      bhs.push(...sec.blackHoles);
      rogues.push(...sec.rogueAsteroids);
    }

    for (const [key, visual] of this.sectorVisuals.entries()) {
      if (!keep.has(key)) {
        this.universeScene.remove(visual.root);
        disposeSectorVisual(visual);
        this.sectorVisuals.delete(key);
      }
    }
    this.activePlanets = planets;
    this.activeStars = stars;
    this.activeBlackHoles = bhs;
    this.activeRogues = rogues;
  }

  private syncScene(dt: number, forceScreen = false): void {
    const s = this.state;
    this.freeLook.update(dt, this.input.isStickActive());
    this.sunDir.set(s.starLightDirX, s.starLightDirY, s.starLightDirZ).normalize();

    this.scratchQuat.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w);
    const jolt = s.joltTime > 0 ? Math.sin(this.elapsed * 58) * s.joltAmp * 0.028 * (s.joltTime / 0.25) : 0;
    this.scratchEuler.set(s.leadPitch + jolt, s.leadYaw + jolt * 0.6, 0, 'YXZ');
    this.scratchLeadQuat.setFromEuler(this.scratchEuler);
    this.universeCamera.quaternion.copy(this.scratchQuat).multiply(this.freeLook.quat).multiply(this.scratchLeadQuat);

    this.sky.mesh.rotation.y = s.totalTravel * 1.5e-5;
    this.sky.mesh.rotation.x = s.totalTravel * 0.4e-5;
    this.dust.mat.uniforms.uOffset.value.set(s.posX, s.posY, s.posZ);
    this.dust.mat.uniforms.uSpeedStretch.value = Math.min(1, s.speed / 64);
    this.geoKit.asteroidMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.geoKit.asteroidMat.uniforms.uLightColor.value.setRGB(s.starLightR, s.starLightG, s.starLightB);

    syncSectorVisuals(this.sectorVisuals, s, this.sunDir, this.universeCamera.quaternion, this.elapsed, dt);
    this.cockpit.update(s, this.sunDir, this.freeLook.quat, this.elapsed, dt, forceScreen);
  }

  private updateDataset(): void {
    const sec = computeSectorCoords(this.state.posX, this.state.posY, this.state.posZ);
    const d = document.body.dataset;
    d.state = 'playing';
    d.engine = this.state.engineOn ? 'on' : 'off';
    d.speed = String(Math.round(this.state.speed));
    d.nearest = this.state.nearestName;
    d.cushion = this.state.cushionActive ? '1' : '0';
    d.sector = `${sec.sx},${sec.sy},${sec.sz}`;
    d.lookYaw = String(Math.round((this.freeLook.yaw * 180) / Math.PI));
  }

  private render(): void {
    this.renderer.clear(true, true, true);
    this.renderer.render(this.universeScene, this.universeCamera);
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
      this.syncSectors();
      stepShipPhysics(this.state, this.input.sample(), this.activePlanets, this.activeStars, this.activeBlackHoles, this.activeRogues, rawDt);
      this.syncScene(rawDt);
      this.render();
    }

    this.datasetTimer += rawDt;
    if (this.datasetTimer >= 0.2) { this.datasetTimer = 0; this.updateDataset(); }
    if (this.isSoftwareGl) this.afterDraw(this.tick);
    else this.rafId = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.timeoutId);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.freeLook.dispose();
    this.input.dispose();
    this.cockpit.dispose();
    for (const v of this.sectorVisuals.values()) disposeSectorVisual(v);
    this.sectorVisuals.clear();
    this.geoKit.sphereGeo.dispose();
    this.geoKit.quadGeo.dispose();
    this.geoKit.asteroidGeo.dispose();
    this.geoKit.asteroidMat.dispose();
    this.dust.geo.dispose();
    this.dust.mat.dispose();
    this.sky.dispose();
    this.renderer.dispose();
  }
}
