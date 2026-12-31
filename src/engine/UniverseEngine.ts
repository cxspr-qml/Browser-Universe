import * as THREE from 'three';
import { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import type { ShipZone, ZoneViewMode } from '../cockpit/humanoid/zoneChoreography';
import type { PlanetPipsHandle } from '../components/PlanetPips';
import type { ThrustLeverHandle } from '../components/ThrustLever';
import { StarStreakField } from '../render/dustShader';
import type { GlareState } from '../render/glareState';
import { OrbitalDebris } from '../render/orbitalDebris';
import { OuterRimField } from '../render/outerRimField';
import { createRelativisticWarpState } from '../render/relativisticWarp';
import { SystemRenderer, type InterstellarRenderState } from '../render/systemRenderer';
import { WarpStreaks } from '../render/warpStreaks';
import { triggerBhEject } from '../sim/bhPhysics';
import { CRUISE_MAX, LANDING_PARK_THROTTLE, SPACE_FAR, SPACE_NEAR } from '../sim/constants';
import { createShipStateForSystem, stepFlightPhysics } from '../sim/flightPhysics';
import { InterstellarController } from '../sim/interstellarController';
import { createInterstellarCruiseState, resetInterstellarCruise, stepInterstellarCruise } from '../sim/interstellarCruise';
import { formatSpeedInstant } from '../sim/speedUnits';
import { generateSystemFromCoords } from '../sim/systemGen';
import { WarpController } from '../sim/warpController';
import type { LabEngineHost } from '../lab/labTypes';
import type { ShipState, StarSystem, Vec3d } from '../types/space';
import { AudioEngine } from './audioEngine';
import { BodyEnv } from './bodyEnv';
import { CockpitRig } from './CockpitRig';
import type { CockpitCruiseOverlay } from './CockpitScreen';
import { DynamicDprScaler } from './dynamicDpr';
import {
  applyCruisePinpoints, createPlanetPipProjector, createWormholeTracker, detectSoftwareGl, ensureSystemWormhole, placeAtWormholeExit, projectPlanetPips, readInitialArchetypeOverride,
  scheduleAfterDraw, stepWormholeCrossing, syncSurgeAttributes, updateDominantGlare, updateRelativisticWarp, writeTelemetryDataset, type SurgeDomCache, type TelemetryEnv, type TelemetryFx,
} from './engineHelpers';
import { ImpactFx } from './impactFx';
import { InputController } from './InputController';
import { registerLabShipHooks, registerLabSkyHooks } from './labBridge';
import { SkySync } from './skySync';

export class UniverseEngine {
  readonly input: InputController;
  private readonly canvas: HTMLCanvasElement; private readonly flashEl: HTMLDivElement | null;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean; private readonly isHighEnd: boolean; private readonly dprScaler: DynamicDprScaler;
  private readonly skyScene: THREE.Scene; private readonly spaceScene: THREE.Scene;
  private readonly spaceCamera: THREE.PerspectiveCamera;
  private readonly skySync: SkySync; private readonly streaks: StarStreakField; private readonly impactFx = new ImpactFx();
  private readonly sysRenderer: SystemRenderer; private readonly bodyEnv: BodyEnv; private readonly outerRimField: OuterRimField;
  private readonly orbitalDebris = new OrbitalDebris(); private readonly warpStreaks: WarpStreaks; private readonly warpCtrl = new WarpController();
  private readonly interstellar = new InterstellarController(); private readonly cruiseState = createInterstellarCruiseState();
  private readonly cockpit: CockpitRig; private readonly freeLook: CockpitFreeLook; private readonly audio = new AudioEngine();
  private pipsHandle: PlanetPipsHandle | null = null; private leverHandle: ThrustLeverHandle | null = null; private labHandle: { dispose: () => void } | null = null; private labHost: LabEngineHost | null = null;
  private zoneUiCb: ((z: ShipZone, busy: boolean, view: ZoneViewMode, warp: boolean) => void) | null = null; private lastZ = ''; private lastZB = false; private lastZV = ''; private lastZW = false;
  private readonly pipProjector = createPlanetPipProjector(); private readonly whTracker = createWormholeTracker(); private readonly surgeDom: SurgeDomCache = { el: null, lastArmed: '', lastLock: '' };
  private readonly telemetryFx: TelemetryFx = { streaksVisible: false, rimVisible: false, shatterCount: 0 };
  private readonly telemetryEnv: TelemetryEnv = { cdlodNodes: 0, stormActive: false, dpr: 1, debrisCount: 0, debrisVisible: false };
  private system: StarSystem; private state: ShipState;
  private readonly unsubs: (() => void)[] = []; private readonly resizeObserver: ResizeObserver;

  private readonly scratchQuat = new THREE.Quaternion(); private readonly scratchLeadQuat = new THREE.Quaternion();
  private readonly scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scratchCamFwd = new THREE.Vector3(0, 0, -1); private readonly scratchStarDir = new THREE.Vector3(0, 0, -1);
  private readonly scratchStarCol: [number, number, number] = [1, 1, 1]; private readonly scratchWp: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly glareState: GlareState = { eGlare: 0, exposure: 1.0, magLimit: 6.5, veilStrength: 0 };
  private readonly warpState = createRelativisticWarpState();
  private readonly interstellarRender: InterstellarRenderState = {
    hideSystem: false, expandPos: 1, expandScale: 1, cruiseOrigin: { rx: 0, ry: 0, rz: 0, r: 1, g: 1, b: 1 }, cruiseTarget: { rx: 0, ry: 0, rz: 0, r: 1, g: 1, b: 1 },
  };
  private readonly cruiseOverlay: CockpitCruiseOverlay = { phase: 'in_system' };

  private rafId = 0; private timeoutId = 0; private disposed = false; private contextLost = false;
  private audioReady = false; private prevSurgeArmed = false; private prevCruisePhase = 'in_system';
  private lastTime = 0; private elapsed = 0; private simTime = 0; private datasetTimer = 0; private lastFrameMs = 16.6;
  private cruiseScreenAcc = 0; private cmdSpeedAcc = 0.09; private lastCmdSpeedText = '';
  private baseFov = 60; private viewCssW = 1; private viewCssH = 1; private cockpitDraws = 0; private spaceDraws = 0;

  private readonly onContextLost = (e: Event): void => { e.preventDefault(); this.contextLost = true; }; private readonly onContextRestored = (): void => { this.contextLost = false; this.lastTime = performance.now(); };
  private readonly onFirstGesture = (): void => { this.unlockAudio(); }; private readonly onMicroImpact = (): void => { if (this.audioReady) this.audio.playMicroImpact(); };
  private readonly onThunder = (delayS: number, intensity: number): void => { if (this.audioReady) this.audio.playThunder(delayS, intensity); }; private readonly onBeltImpact = (strength: number): void => { this.cockpit.addImpactImpulse(strength); if (this.audioReady) this.audio.playAsteroidImpact(); };

  constructor(canvas: HTMLCanvasElement, flashEl: HTMLDivElement | null = null) {
    this.canvas = canvas; this.flashEl = flashEl; this.isSoftwareGl = detectSoftwareGl();
    const maxDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.dprScaler = new DynamicDprScaler(maxDpr, this.isSoftwareGl);
    this.isHighEnd = !this.isSoftwareGl && window.innerWidth >= 1024 && (navigator.hardwareConcurrency || 4) >= 8;
    this.input = new InputController(); this.freeLook = new CockpitFreeLook(canvas, (id) => this.input.isControlPointer(id));
    this.viewCssW = Math.max(1, canvas.clientWidth || window.innerWidth); this.viewCssH = Math.max(1, canvas.clientHeight || window.innerHeight);
    const aspect = this.viewCssW / this.viewCssH; this.baseFov = aspect < 0.75 ? 68 : 60;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isSoftwareGl, powerPreference: 'high-performance', alpha: false });
    this.renderer.autoClear = false; this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x0b0e24, 1); this.renderer.setPixelRatio(this.dprScaler.getCurrent()); this.renderer.setSize(this.viewCssW, this.viewCssH, false);

    // Separate skyScene so opaque spaceScene bodies always occlude stars, landmarks, analytic star, and translucent storm sky/clouds.
    this.skyScene = new THREE.Scene(); this.spaceScene = new THREE.Scene();
    this.spaceCamera = new THREE.PerspectiveCamera(this.baseFov, aspect, SPACE_NEAR, SPACE_FAR); this.spaceCamera.position.set(0, 0, 0);
    this.system = generateSystemFromCoords(14, -3, 8, readInitialArchetypeOverride() ?? 'single');
    this.state = createShipStateForSystem(this.system); this.interstellar.reset(this.system);
    this.skySync = new SkySync(this.renderer, this.system.seed, this.isHighEnd, this.isSoftwareGl, this.system.galactic);
    this.sysRenderer = new SystemRenderer(); this.bodyEnv = new BodyEnv(!this.isHighEnd);
    this.skyScene.add(this.skySync.sky.mesh, this.skySync.starfield.mesh, this.skySync.landmarks.group, this.sysRenderer.analyticStar.mesh, this.bodyEnv.stormDive.group, this.bodyEnv.rockySkyDome.mesh);
    this.streaks = new StarStreakField(!this.isHighEnd); this.outerRimField = new OuterRimField(!this.isHighEnd); this.warpStreaks = new WarpStreaks();
    this.spaceScene.add(this.streaks.mesh, this.sysRenderer.root, this.sysRenderer.bhInterior.group, this.sysRenderer.wormhole.group, this.bodyEnv.terrain.mesh, this.outerRimField.mesh, this.orbitalDebris.group, this.impactFx.shardBurst.mesh, this.warpStreaks.lines);
    this.sysRenderer.loadSystem(this.system, this.isHighEnd); this.orbitalDebris.loadSystem(this.system, !this.isHighEnd);
    // Cockpit stage shares the baked Milky Way cubemap so reflections stay static-cost.
    this.cockpit = new CockpitRig(aspect, this.skySync.getCubeTexture());
    this.cockpit.screen.setAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    this.cockpit.prewarm(this.renderer);
    this.unsubs.push(
      this.input.onWarpRequest(() => {
        if (this.cockpit.isFlightLocked()) return;
        if (this.warpCtrl.trigger(this.system.gx, this.system.gy, this.system.gz, this.state.yaw, this.state.pitch, this.baseFov, this.system.galactic)) {
          const s = this.state; s.velX = s.velY = s.velZ = s.speed = s.relSpeed = s.targetSpeed = 0; s.approachLatched = false; s.dropThrottleTo = -1;
          this.input.setEngineOn(false); this.freeLook.recenter(); this.audio.playWarp();
        }
      }),
      this.input.onEngineChange((on) => { if (this.audioReady) this.audio.playClick(on); }), this.input.onThrottleChange((_v, idx) => { if (this.audioReady) this.audio.playDetent(idx); }),
      this.input.onSurgeRequest(() => { if (this.cockpit.isFlightLocked()) return; if (this.state.bhInterior?.active && this.system.blackHole) { triggerBhEject(this.state, this.system.blackHole.radius); this.audio.playSurgeFire(); } else if (this.state.surgeArmed && this.state.surgeTimer <= 0) this.audio.playSurgeFire(); }),
    );
    this.stepPhysics(0.016, false); this.syncScene(0.016, true); this.updateDataset(); this.audioReady = true;
    canvas.addEventListener('pointerdown', this.onFirstGesture, { once: true, passive: true }); canvas.addEventListener('webglcontextlost', this.onContextLost, false); canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    this.resizeObserver = new ResizeObserver(() => this.handleResize()); if (canvas.parentElement) this.resizeObserver.observe(canvas.parentElement);
    if (new URLSearchParams(window.location.search).get('lab') === '1') {
      const labHost: LabEngineHost = {
        getSystem: () => this.system, getState: () => this.state, getSimTime: () => this.simTime, getFreeLook: () => this.freeLook, getInput: () => this.input,
        installCoords: (gx, gy, gz) => { this.installSystem(gx, gy, gz, false); return this.system; },
        syncAfterLabJump: () => { this.skySync.flushBake(this.renderer); this.stepPhysics(0.016, false); this.syncScene(0.016, true); this.render(); this.updateDataset(); },
        triggerEscape: () => this.triggerLabEscape(), triggerWormholeTransit: () => { const wh = ensureSystemWormhole(this.system); this.jumpWormhole(wh.dstCoords, wh.b0 * 2.15); return true; },
        getTelemetry: () => ({ fps: this.lastFrameMs > 0 ? 1000 / this.lastFrameMs : 0, frameMs: this.lastFrameMs, dpr: this.dprScaler.getCurrent(), beta: this.state.beta, altU: this.state.altToSurface, starHR: this.sysRenderer.getNearestStarHR(), biome: this.state.biomeName || this.state.surfacePhase, cruisePhase: this.interstellar.getPhase(), cockpitDraws: this.cockpitDraws, spaceDraws: this.spaceDraws, region: this.system.galactic?.region, rCore: this.system.galactic?.rCore, voidFactor: this.system.galactic?.voidFactor, sStarCount: this.system.coreCluster?.sStars.length ?? 0 }),
      };
      this.labHost = labHost; registerLabSkyHooks(labHost, { setBhVariant: (v) => this.sysRenderer.setBhVariant(v), ensureWormhole: () => ensureSystemWormhole(this.system), getLandmarkDir: (id) => this.skySync.getLandmarkDir(id) });
      registerLabShipHooks(labHost, { setHumanoidMode: (m, v) => this.cockpit.setHumanoidMode(m, v), resetShipView: () => this.cockpit.setHumanoidMode('SEATED_PILOT', '1p') });
      void import('../lab/pass15Lab').then((m) => { if (!this.disposed) this.labHandle = m.mountPass15Lab(labHost); });
    }
    this.lastTime = performance.now(); this.tick();
  }

  unlockAudio(): void { this.audio.unlock(); } setPipsHandle(handle: PlanetPipsHandle | null): void { this.pipsHandle = handle; } setLeverHandle(handle: ThrustLeverHandle | null): void { this.leverHandle = handle; this.lastCmdSpeedText = ''; this.cmdSpeedAcc = 0.09; }
  setZoneUiListener(cb: ((z: ShipZone, busy: boolean, view: ZoneViewMode, warp: boolean) => void) | null): void { this.zoneUiCb = cb; this.lastZ = ''; }
  requestShipZone(z: ShipZone): void { if (!this.warpCtrl.isActive()) this.cockpit.requestShipZone(z); } toggleShipViewMode(): void { this.cockpit.toggleShipViewMode(); }
  private stepPhysics(dt: number, warped: boolean): void {
    stepFlightPhysics(this.state, this.input.sample(dt), this.system, this.simTime, dt, warped || this.cockpit.isFlightLocked(), this.warpCtrl.snapshot);
    if (this.state.dropThrottleTo >= 0) { this.input.setThrottle(this.state.dropThrottleTo); this.state.dropThrottleTo = -1; }
  }
  private installSystem(gx: number, gy: number, gz: number, keepVel: boolean): void {
    const prevSpeed = this.state.speed, prevThr = this.state.throttle, prevThrBlend = this.state.throttleBlend, prevEng = this.state.engineOn;
    this.impactFx.reset(); this.sysRenderer.clearSystem(); this.system = generateSystemFromCoords(gx, gy, gz);
    this.simTime = 0; this.prevSurgeArmed = false; this.state = createShipStateForSystem(this.system);
    if (keepVel) {
      const s = this.state, sp = Math.min(prevSpeed, CRUISE_MAX * 0.84), st0 = this.system.stars[0], r0 = Math.hypot(s.posX, s.posY, s.posZ);
      this.scratchQuat.set(s.quat.x, s.quat.y, s.quat.z, s.quat.w); this.scratchCamFwd.set(0, 0, -1).applyQuaternion(this.scratchQuat);
      if (st0 && r0 < 10.2 * st0.radius && r0 > 1e-6 && this.scratchCamFwd.x * s.posX + this.scratchCamFwd.y * s.posY + this.scratchCamFwd.z * s.posZ < 0) this.scratchCamFwd.set(s.posX / r0, s.posY / r0, s.posZ / r0);
      s.velX = this.scratchCamFwd.x * sp; s.velY = this.scratchCamFwd.y * sp; s.velZ = this.scratchCamFwd.z * sp;
      s.speed = sp; s.relSpeed = sp; s.throttle = prevThr; s.throttleBlend = prevThrBlend; s.engineOn = prevEng;
    }
    this.sysRenderer.loadSystem(this.system, this.isHighEnd); this.orbitalDebris.loadSystem(this.system, !this.isHighEnd);
    this.skySync.syncSystem(this.system, this.system.galactic, !keepVel); this.whTracker.lastId = '';
    if (!keepVel) { this.interstellar.reset(this.system); resetInterstellarCruise(this.cruiseState); }
    this.freeLook.resetOrientation(); this.stepPhysics(0.016, false);
  }
  private triggerLabEscape(): boolean {
    if (this.state.bhInterior?.active && this.system.blackHole) { triggerBhEject(this.state, this.system.blackHole.radius); return true; }
    if (this.state.surgeArmed) { this.input.requestSurge(); return true; } return false;
  }
  private jumpWormhole(dst: readonly [number, number, number], exitL: number, sync = true): void {
    this.installSystem(dst[0], dst[1], dst[2], true); this.skySync.flushBake(this.renderer);
    if (this.system.wormhole) placeAtWormholeExit(this.state, this.system.wormhole, exitL);
    this.whTracker.lastId = ''; if (sync) { this.stepPhysics(0.016, false); this.syncScene(0.016, true); this.updateDataset(); }
  }
  private handleResize(): void {
    if (this.disposed) return;
    this.viewCssW = Math.max(1, this.canvas.clientWidth || window.innerWidth); this.viewCssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = this.viewCssW / this.viewCssH; this.baseFov = aspect < 0.75 ? 68 : 60;
    this.dprScaler.setMax(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setPixelRatio(this.dprScaler.getCurrent()); this.renderer.setSize(this.viewCssW, this.viewCssH, false);
    this.spaceCamera.aspect = aspect; this.spaceCamera.updateProjectionMatrix(); this.cockpit.setAspect(aspect);
  }
  private syncScene(dt: number, forceScreen = false): void {
    const warpTick = this.warpCtrl.update(dt, this.baseFov);
    if (warpTick.swapNow) { this.installSystem(warpTick.snapshot.targetGx, warpTick.snapshot.targetGy, warpTick.snapshot.targetGz, false); forceScreen = true; }
    const w = warpTick.snapshot, z = this.cockpit.getZoneState(), locked = this.cockpit.isFlightLocked(), wAct = w.phase !== 'idle';
    if (z.busy) this.freeLook.setLookAngles(z.lookYaw, z.lookPitch);
    this.freeLook.update(dt, !locked && (this.input.isStickActive() || wAct), z.zone === 'SEATED_PILOT' && !z.busy);
    if (this.zoneUiCb && (z.zone !== this.lastZ || z.busy !== this.lastZB || z.viewMode !== this.lastZV || wAct !== this.lastZW)) {
      this.lastZ = z.zone; this.lastZB = z.busy; this.lastZV = z.viewMode; this.lastZW = wAct; this.zoneUiCb(z.zone, z.busy, z.viewMode, wAct);
    }
    updateRelativisticWarp(this.system, this.simTime, this.state, this.scratchWp, this.warpState);
    this.scratchQuat.set(this.state.quat.x, this.state.quat.y, this.state.quat.z, this.state.quat.w);
    this.scratchEuler.set(this.state.leadPitch, this.state.leadYaw, 0, 'YXZ'); this.scratchLeadQuat.setFromEuler(this.scratchEuler);
    this.spaceCamera.quaternion.copy(this.scratchQuat).multiply(this.freeLook.quat).multiply(this.scratchLeadQuat);
    this.scratchCamFwd.set(0, 0, -1).applyQuaternion(this.spaceCamera.quaternion);
    const snap = w.phase === 'idle'
      ? this.interstellar.update(dt, Math.hypot(this.state.posX, this.state.posY, this.state.posZ), this.warpState.beta, this.state.throttle, this.scratchCamFwd.x, this.scratchCamFwd.z, this.system, this.scratchCamFwd.y, this.system.galactic)
      : this.interstellar.snapshot;
    if (snap.swapSystemNow) {
      this.installSystem(snap.approaching.gx, snap.approaching.gy, snap.approaching.gz, true);
      this.spaceCamera.quaternion.copy(this.scratchQuat).multiply(this.freeLook.quat);
      this.scratchCamFwd.set(0, 0, -1).applyQuaternion(this.spaceCamera.quaternion);
      updateRelativisticWarp(this.system, this.simTime, this.state, this.scratchWp, this.warpState); forceScreen = true;
    }
    if (snap.rebuildStarfieldNow) this.skySync.rebuildStarfield(this.system.seed);
    if (snap.rebuildLandmarksNow) this.skySync.rebuildLandmarks(this.system.seed);
    const whCross = w.phase === 'idle' && !this.state.bhInterior?.active ? stepWormholeCrossing(this.whTracker, this.system.wormhole, this.state.posX, this.state.posY, this.state.posZ) : null;
    if (whCross && this.system.wormhole) { this.jumpWormhole(this.system.wormhole.dstCoords, whCross.exitL, false); forceScreen = true; }
    const s = this.state, inBhInt = (s.bhInterior?.blend01 ?? 0) >= 0.99, targetFov = w.fov + (w.phase === 'idle' ? this.warpState.fovBoostDeg : 0);
    if (Math.abs(this.spaceCamera.fov - targetFov) > 0.001) { this.spaceCamera.fov = targetFov; this.spaceCamera.updateProjectionMatrix(); }
    if (this.flashEl) this.flashEl.style.opacity = w.flashAlpha > 0.005 ? w.flashAlpha.toFixed(3) : '0';
    const g = updateDominantGlare(this.system, this.simTime, s.posX, s.posY, s.posZ, this.scratchCamFwd, this.scratchWp, this.scratchStarDir, this.glareState);
    const wash = g.starWash ?? 0, viewPxW = Math.max(1, this.renderer.domElement.width), viewPxH = Math.max(1, this.renderer.domElement.height);
    if (!inBhInt) this.skySync.update(this.renderer, dt, g, this.scratchStarDir, this.warpState, wash, viewPxW, viewPxH, targetFov, this.renderer.getPixelRatio());
    this.sysRenderer.setExposure(g.exposure, g.veilStrength, g.magLimit);
    this.streaks.update(dt, s.velX, s.velY, s.velZ, s.relSpeed, this.warpState.beta, s.beta, this.spaceCamera.quaternion, w.streakStrength * 0.6);
    const ws = this.warpState, ir = this.interstellarRender;
    const rimAlpha = stepInterstellarCruise(this.cruiseState, snap, ws.velDirX, ws.velDirY, ws.velDirZ, s.speed, dt, this.system.galactic);
    const isCruise = applyCruisePinpoints(ir, snap, ws.velDirX, ws.velDirY, ws.velDirZ, this.cruiseState), cp = this.cruiseState.cruisePos;
    this.outerRimField.update(snap.phase === 'rim_exit' || isCruise ? cp.x : s.posX, snap.phase === 'rim_exit' || isCruise ? cp.y : s.posY, snap.phase === 'rim_exit' || isCruise ? cp.z : s.posZ, ws.velDirX, ws.velDirY, ws.velDirZ, ws.beta, this.elapsed, rimAlpha);
    this.sysRenderer.update(s.posX, s.posY, s.posZ, this.spaceCamera.quaternion, this.simTime, this.elapsed, dt, viewPxH, this.spaceCamera.fov, viewPxW / viewPxH, ws, ir, s.bhInterior);
    this.scratchStarCol[0] = s.starLightR; this.scratchStarCol[1] = s.starLightG; this.scratchStarCol[2] = s.starLightB;
    this.bodyEnv.update(dt, this.elapsed % 600, s.posX, s.posY, s.posZ, this.spaceCamera.quaternion, this.system, this.simTime, this.scratchStarDir, this.scratchStarCol, isCruise, w.phase === 'idle', this.onThunder, g.exposure, inBhInt);
    const st0 = this.system.stars[0]?.lightColor;
    this.scratchStarCol[0] = st0 ? st0[0] : 1; this.scratchStarCol[1] = st0 ? st0[1] : 0.82; this.scratchStarCol[2] = st0 ? st0[2] : 0.55;
    this.orbitalDebris.update(s.posX, s.posY, s.posZ, this.simTime, isCruise || w.phase !== 'idle' ? 0.99 : ws.beta, this.scratchStarCol, viewPxH, targetFov);
    this.impactFx.step(dt, this.simTime, s, ws.beta, isCruise, w.phase === 'idle', this.sysRenderer.getBelt(), this.onBeltImpact);
    this.warpStreaks.update(w.streakStrength, this.spaceCamera.quaternion, this.elapsed);
    if (inBhInt) this.streaks.mesh.visible = this.outerRimField.mesh.visible = this.orbitalDebris.group.visible = this.warpStreaks.lines.visible = this.impactFx.shardBurst.mesh.visible = false;
    this.cockpit.updateEnvRotation(this.skySync.sky.mesh.quaternion, this.scratchQuat);
    this.cockpit.setEnvironmentFx(wash, this.bodyEnv.getCockpitFlash(), this.bodyEnv.getRedLampIntensity());
    this.cockpit.update(s, this.system, w, this.freeLook.quat, dt, forceScreen, this.onMicroImpact);
    const phaseChanged = snap.phase !== this.prevCruisePhase; this.prevCruisePhase = snap.phase;
    if (snap.phase !== 'in_system') {
      this.cruiseScreenAcc += dt;
      if (forceScreen || phaseChanged || this.cruiseScreenAcc >= 0.045) {
        this.cruiseScreenAcc = 0; const co = this.cruiseOverlay;
        co.phase = snap.phase; co.expandPos = snap.ePos; co.approachingName = snap.approaching.name; co.approachingBadge = snap.approaching.badge; co.recedingName = snap.receding.name; co.skipCount = snap.skipCount;
        this.cockpit.screen.update(s, this.system, w, 0, true, co);
      }
    } else if (phaseChanged) { this.cruiseScreenAcc = 0; this.cockpit.screen.update(s, this.system, w, 0, true); }
    if (this.audioReady && !this.prevSurgeArmed && s.surgeArmed) this.audio.playSurgeArm();
    this.prevSurgeArmed = s.surgeArmed; this.audio.update(s.throttle, s.engineOn, s.gravG, s.surgeTimer > 0); syncSurgeAttributes(s, this.surgeDom);
    this.cmdSpeedAcc += dt;
    if (this.leverHandle && (forceScreen || this.cmdSpeedAcc >= 0.09)) {
      this.cmdSpeedAcc = 0; const cmd = !s.engineOn || s.throttle <= LANDING_PARK_THROTTLE ? '0 m/s' : formatSpeedInstant(s.targetSpeed);
      if (cmd !== this.lastCmdSpeedText) { this.lastCmdSpeedText = cmd; this.leverHandle.setCommandedSpeed(cmd); }
    }
    if (this.pipsHandle) {
      const showPips = this.input.isPipsEnabled() && w.phase === 'idle';
      this.pipsHandle.update(showPips ? projectPlanetPips(this.pipProjector, this.system, this.simTime, s.posX, s.posY, s.posZ, this.spaceCamera, this.viewCssW, this.viewCssH, s.nearestName, ws, snap, this.cruiseState) : this.pipProjector.out, showPips);
    }
  }
  private updateDataset(): void {
    const fx = this.telemetryFx, env = this.telemetryEnv;
    fx.streaksVisible = this.streaks.mesh.visible; fx.rimVisible = this.outerRimField.mesh.visible; fx.shatterCount = this.impactFx.getShatterCount();
    env.cdlodNodes = this.bodyEnv.getActiveNodes(); env.stormActive = this.bodyEnv.isStormActive(); env.dpr = this.dprScaler.getCurrent(); env.debrisCount = this.orbitalDebris.getCount(); env.debrisVisible = this.orbitalDebris.isVisible();
    writeTelemetryDataset(this.system, this.state, this.warpCtrl.getPhase(), this.glareState, this.skySync.getActiveLandmarkTypes(), this.sysRenderer.getNearestStarHR(), this.interstellar.snapshot, fx, env);
  }
  private render(): void {
    this.renderer.clear(true, true, true);
    if ((this.state.bhInterior?.blend01 ?? 0) < 0.99) { this.renderer.render(this.skyScene, this.spaceCamera); this.renderer.clearDepth(); }
    if (this.labHandle) this.renderer.info.reset();
    this.renderer.render(this.spaceScene, this.spaceCamera); this.renderer.clearDepth();
    if (this.labHandle) { this.spaceDraws = this.renderer.info.render.calls; this.renderer.info.reset(); }
    this.renderer.render(this.cockpit.scene, this.cockpit.camera);
    if (this.labHandle) this.cockpitDraws = this.renderer.info.render.calls;
  }
  private readonly tick = (): void => {
    if (this.disposed) return;
    const now = performance.now(), frameMs = now - this.lastTime, rawDt = Math.min(Math.max(frameMs * 0.001, 0), 0.05);
    this.lastTime = now; this.elapsed += rawDt; this.lastFrameMs = frameMs;
    if (!this.isSoftwareGl && !this.contextLost) {
      const nextDpr = this.dprScaler.step(frameMs);
      if (nextDpr !== null) { this.renderer.setPixelRatio(nextDpr); this.renderer.setSize(this.viewCssW, this.viewCssH, false); }
    }
    if (!this.contextLost) {
      if (!this.warpCtrl.isActive()) this.simTime += rawDt;
      const prevSurging = this.state.surgeTimer > 0; this.stepPhysics(rawDt, this.warpCtrl.isActive());
      if (!prevSurging && this.state.surgeTimer > 0) this.input.clearSurge();
      this.syncScene(rawDt); this.render();
    }
    this.datasetTimer += rawDt;
    if (this.datasetTimer >= 0.15) { this.datasetTimer = 0; this.updateDataset(); }
    if (this.isSoftwareGl) scheduleAfterDraw(this.renderer, () => this.disposed, (id) => { this.timeoutId = id; }, this.tick);
    else this.rafId = requestAnimationFrame(this.tick);
  };
  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    cancelAnimationFrame(this.rafId); window.clearTimeout(this.timeoutId);
    for (let i = 0; i < this.unsubs.length; i++) this.unsubs[i]();
    this.unsubs.length = 0; this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onFirstGesture); this.canvas.removeEventListener('webglcontextlost', this.onContextLost); this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    if (this.labHost) { registerLabSkyHooks(this.labHost, null); registerLabShipHooks(this.labHost, null); this.labHost = null; }
    this.pipsHandle = null; this.leverHandle = null; this.labHandle?.dispose(); this.labHandle = null; this.audio.dispose(); this.freeLook.dispose(); this.input.dispose(); this.cockpit.dispose();
    this.bodyEnv.dispose(); this.sysRenderer.dispose(); this.outerRimField.dispose(); this.orbitalDebris.clear(); this.orbitalDebris.dispose(); this.warpStreaks.dispose(); this.streaks.dispose();
    this.impactFx.dispose(); this.skySync.dispose(); this.renderer.dispose();
  }
}
