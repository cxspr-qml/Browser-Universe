import * as THREE from 'three';
import {
  resolveFlightButtonState,
  type AetherHudState,
  type FlightButtonState,
} from '../cockpit/aether/aetherTypes';
import { buildAetherObservatory, type AetherObservatoryFullHandle } from '../cockpit/aether/buildAetherObservatory';
import { setBellyIrisOpen } from '../cockpit/aether/bellyIrisHatch';
import type { HumanoidState, HumanoidViewMode } from '../cockpit/humanoid/humanoidRig';
import { ZoneChoreography, type ShipZone, type ZoneChoreographyState, type ZoneViewMode } from '../cockpit/humanoid/zoneChoreography';
import { MicroImpacts } from '../render/microImpacts';
import { COCKPIT_FAR, COCKPIT_NEAR } from '../sim/constants';
import { computeBodyScience, type BodyScienceTelemetry } from '../sim/eclipseMath';
import { MAX_LEAD_PITCH_RAD, MAX_LEAD_YAW_RAD } from '../sim/flightMetrics';
import { createGravityHudData, GravityWellTracker } from '../sim/gravityHudMath';
import { stepSpring } from '../sim/math';
import { createSpeedReadout, SpeedUnitFormatter } from '../sim/speedUnits';
import type { ShipState, StarSystem, WarpSnapshot } from '../types/space';
import {
  buildClassicBridge,
  createLeftFlightBtnCache,
  isClassicCockpitMode,
  syncLeftFlightButton,
  type ClassicBridgeHandles,
  type CockpitScreenHandle,
} from './cockpitMode';
import type { CockpitCruiseOverlay } from './cockpitScreenDraw';

interface SpringState { value: number; velocity: number; }

export class CockpitRig {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly screen: CockpitScreenHandle;
  readonly isClassic: boolean;

  private readonly root: THREE.Group;
  private readonly classic: ClassicBridgeHandles | null;
  private readonly aether: AetherObservatoryFullHandle | null;
  private readonly microImpacts: MicroImpacts;

  private readonly gravTracker = new GravityWellTracker();
  private readonly zones = new ZoneChoreography();
  private lastZone = '';
  private lastTr = '';
  private lastView = '';
  private readonly gravHudData = createGravityHudData();
  private readonly speedFormatter = new SpeedUnitFormatter();
  private readonly speedOut = createSpeedReadout();
  private readonly leftBtnCache = createLeftFlightBtnCache();
  private cachedScience: BodyScienceTelemetry = { teqK: 0, surfaceG: 0, vEscKmS: 0, spectralClass: '—' };
  private btnState: FlightButtonState = resolveFlightButtonState(false, false, false, false, 0, 0);
  private hudState: AetherHudState | null = null;
  private activeCruise: CockpitCruiseOverlay | undefined = undefined;
  private cachedSeed: number | null = null;
  private cachedScienceSeed: number | null = null;
  private cachedScienceName = '';
  private lastBtnMask = -1;

  private readonly baseRootPos = new THREE.Vector3();
  private readonly impX: SpringState = { value: 0, velocity: 0 };
  private readonly impY: SpringState = { value: 0, velocity: 0 };
  private readonly impRoll: SpringState = { value: 0, velocity: 0 };
  private readonly impScratch: SpringState = { value: 0, velocity: 0 };
  private impSign = 1;

  private readonly tmpSun = new THREE.Vector3();
  private readonly tmpShipQuatInv = new THREE.Quaternion();
  private readonly tmpSkyInv = new THREE.Quaternion();
  private readonly tmpEnvQuat = new THREE.Quaternion();
  private readonly tmpEnvMat4 = new THREE.Matrix4();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private screenTime = 0;
  private simTime = 0;
  private lastHeadYawRad = 0;
  private disposed = false;

  constructor(aspect: number, envMap: THREE.CubeTexture | null = null) {
    this.isClassic = isClassicCockpitMode();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, aspect, COCKPIT_NEAR, COCKPIT_FAR);
    this.camera.position.set(0, 0, 0);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    if (this.isClassic) {
      this.classic = buildClassicBridge(this.root, envMap);
      this.aether = null;
      this.screen = this.classic.screen;
    } else {
      this.classic = null;
      this.aether = buildAetherObservatory(envMap);
      this.root.add(this.aether.root);
      this.screen = {
        setAnisotropy: (n: number): void => { this.aether?.setAnisotropy(n); },
        update: (state, system, warp, dt, force, cruise): void => {
          this.activeCruise = cruise;
          this.refreshAetherHud(state, system, warp, Math.min(Math.max(dt, 0), 0.05), Boolean(force));
        },
      };
    }
    this.microImpacts = new MicroImpacts();
    this.scene.add(this.microImpacts.mesh);
    this.setAspect(aspect);
  }

  prewarm(renderer: THREE.WebGLRenderer): void { if (!this.disposed) renderer.compile(this.scene, this.camera); }

  setEnvMap(envMap: THREE.CubeTexture): void {
    if (this.aether) this.aether.setSkyCube(envMap);
    if (!this.classic) return;
    this.classic.glassMaterial.uniforms.uEnvMap.value = envMap;
    this.classic.glassMaterial.uniforms.uHasEnv.value = 1.0;
  }

  setHumanoidMode(mode: HumanoidState, view: HumanoidViewMode = '1p'): void {
    const z: ShipZone = mode === 'CHARGING_RECLINER' ? 'CHARGING_RECLINER' : mode === 'EVA_TETHER' ? 'EVA_TETHER' : 'SEATED_PILOT';
    this.zones.setZoneInstant(z, view);
    this.lastZone = z; this.lastTr = 'IDLE'; this.lastView = this.zones.state.viewMode;
    this.aether?.setHumanoidMode(mode, view);
  }
  requestShipZone(z: ShipZone): boolean { return !this.isClassic && this.zones.requestZone(z); }
  toggleShipViewMode(): ZoneViewMode { return this.zones.toggleViewMode(); }
  getZoneState(): ZoneChoreographyState { return this.zones.state; }
  isFlightLocked(): boolean { return !this.isClassic && this.zones.state.flightLocked; }
  setEnvironmentFx(starWash: number, cockpitFlash: number, redLamp: number): void { this.aether?.setEnvironmentFx(starWash, cockpitFlash, redLamp); }

  updateEnvRotation(skyQuat: THREE.Quaternion, shipQuat: THREE.Quaternion): void {
    if (!this.classic) return;
    this.tmpSkyInv.copy(skyQuat).invert();
    this.tmpEnvQuat.copy(this.tmpSkyInv).multiply(shipQuat);
    this.tmpEnvMat4.makeRotationFromQuaternion(this.tmpEnvQuat);
    (this.classic.glassMaterial.uniforms.uEnvRot.value as THREE.Matrix3).setFromMatrix4(this.tmpEnvMat4);
  }

  addImpactImpulse(strength = 1.0): void {
    const s = Math.max(0, Math.min(2.0, Number.isFinite(strength) ? strength : 1.0));
    this.impSign = -this.impSign;
    this.impX.velocity = Math.max(-0.55, Math.min(0.55, this.impX.velocity + this.impSign * 0.22 * s));
    this.impY.velocity = Math.max(-0.55, Math.min(0.55, this.impY.velocity - 0.30 * s));
    this.impRoll.velocity = Math.max(-0.80, Math.min(0.80, this.impRoll.velocity + this.impSign * 0.38 * s));
  }

  private stepImpactSpring(spring: SpringState, stiffness: number, damping: number, dt: number, maxAmp: number): void {
    if (Math.abs(spring.value) < 1e-5 && Math.abs(spring.velocity) < 1e-5) {
      spring.value = 0; spring.velocity = 0; return;
    }
    stepSpring(spring.value, spring.velocity, 0, stiffness, damping, dt, this.impScratch);
    spring.value = Math.max(-maxAmp, Math.min(maxAmp, this.impScratch.value));
    spring.velocity = this.impScratch.velocity;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    if (this.isClassic) {
      if (aspect < 0.75) { this.camera.fov = 74; this.baseRootPos.set(0, 0.04, -0.18); }
      else if (aspect < 1.0) { this.camera.fov = 66; this.baseRootPos.set(0, 0.01, -0.08); }
      else { this.camera.fov = 56; this.baseRootPos.set(0, -0.02, -0.02); }
    } else {
      // Lower and recess Aether root for sky-first framing above the curved HUD and clear of bottom controls.
      if (aspect < 0.75) { this.camera.fov = 76; this.baseRootPos.set(0, -0.33, -0.20); }
      else if (aspect < 1.0) { this.camera.fov = 66; this.baseRootPos.set(0, -0.30, -0.32); }
      else { this.camera.fov = 58; this.baseRootPos.set(0, -0.25, -0.48); }
    }
    this.root.position.copy(this.baseRootPos);
    this.camera.updateProjectionMatrix();
  }

  private syncTelemetryAndButtons(state: ShipState, system: StarSystem, warp: WarpSnapshot, safeDt: number): void {
    if (this.cachedSeed !== system.seed) {
      this.cachedSeed = system.seed; this.simTime = 0; this.gravTracker.reset(); this.speedFormatter.reset();
    } else if (warp.phase === 'idle') {
      this.simTime += safeDt;
    }

    const showSpd = state.activeFrame.blend > 0.2 ? state.relSpeed : state.speed;
    this.speedFormatter.format(Math.max(0, showSpd), this.screenTime * 1000, this.speedOut);

    if (this.activeCruise?.phase === 'interstellar_cruise' || warp.phase !== 'idle') {
      this.gravHudData.visible = false; this.gravHudData.opacity = 0;
    } else {
      this.gravTracker.update(system, this.simTime, state, this.gravHudData);
    }

    const targetName = state.nearestName;
    if (this.cachedScienceSeed !== system.seed || this.cachedScienceName !== targetName) {
      this.cachedScienceSeed = system.seed; this.cachedScienceName = targetName;
      const star = system.stars.length > 0 ? system.stars[0] : null;
      const body = system.planets.find((p) => p.name === targetName)
        ?? system.stars.find((s) => s.name === targetName)
        ?? (system.blackHole && system.blackHole.name === targetName ? system.blackHole : null);
      this.cachedScience = computeBodyScience(body, star);
    }

    const warpActive = warp.phase !== 'idle';
    const highGrav = state.gravG >= 1.5;
    const moving = this.speedOut.beta > 0.01;
    const mask = (state.engineOn ? 1 : 0) | (warpActive ? 2 : 0) | (state.surgeArmed ? 4 : 0)
      | (state.horizonLocked ? 8 : 0) | (highGrav ? 16 : 0) | (moving ? 32 : 0);
    if (mask !== this.lastBtnMask) {
      this.lastBtnMask = mask;
      this.btnState = resolveFlightButtonState(state.engineOn, warpActive, state.surgeArmed, state.horizonLocked, state.gravG, this.speedOut.beta);
    }
    syncLeftFlightButton(this.btnState, this.leftBtnCache);
  }

  private refreshAetherHud(state: ShipState, system: StarSystem, warp: WarpSnapshot, safeDt: number, forceScreen: boolean): void {
    if (!this.aether) return;
    if (!this.hudState) {
      this.hudState = {
        state, system, warp, grav: this.gravHudData, speed: this.speedOut,
        science: this.cachedScience, btnState: this.btnState, cruise: this.activeCruise,
      };
    } else {
      this.hudState.state = state; this.hudState.system = system; this.hudState.warp = warp;
      this.hudState.science = this.cachedScience; this.hudState.btnState = this.btnState; this.hudState.cruise = this.activeCruise;
    }
    const stickX = Math.max(-1, Math.min(1, state.leadYaw / -MAX_LEAD_YAW_RAD));
    const stickY = Math.max(-1, Math.min(1, state.leadPitch / MAX_LEAD_PITCH_RAD));
    this.aether.update(this.hudState, state.throttle, stickX, stickY, this.lastHeadYawRad, this.screenTime, safeDt, forceScreen);
  }

  update(
    state: ShipState,
    system: StarSystem,
    warp: WarpSnapshot,
    lookQuat: THREE.Quaternion,
    dt: number,
    forceScreen = false,
    onMicroImpact?: () => void,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.screenTime += dt;
    this.tmpEuler.setFromQuaternion(lookQuat, 'YXZ');
    this.lastHeadYawRad = this.tmpEuler.y;

    this.syncTelemetryAndButtons(state, system, warp, safeDt);

    this.stepImpactSpring(this.impX, 140, 14, safeDt, 0.03);
    this.stepImpactSpring(this.impY, 150, 14, safeDt, 0.035);
    this.stepImpactSpring(this.impRoll, 120, 12, safeDt, 0.055);

    if (this.classic) {
      this.classic.screen.update(state, system, warp, dt, forceScreen);
      this.tmpShipQuatInv.set(state.quat.x, state.quat.y, state.quat.z, state.quat.w).invert();
      this.tmpSun.set(state.starLightDirX, state.starLightDirY, state.starLightDirZ).normalize();
      this.tmpSun.applyQuaternion(this.tmpShipQuatInv);
      this.classic.hullMaterial.uniforms.uSunDir.value.copy(this.tmpSun);
      this.classic.hullMaterial.uniforms.uLightColor.value.setRGB(state.starLightR, state.starLightG, state.starLightB);
      this.classic.hullMaterial.uniforms.uEngineGlow.value = state.throttleBlend;
      this.classic.hullMaterial.uniforms.uWarpPulse.value = warp.warpPulse;
      this.classic.hullMaterial.uniforms.uHeatGlow.value = state.starHeat;
      this.classic.glassMaterial.uniforms.uEngineGlow.value = state.throttleBlend;
      this.classic.glassMaterial.uniforms.uWarpPulse.value = warp.warpPulse;
      this.classic.screenMaterial.uniforms.uTime.value = this.screenTime;
      this.classic.screenMaterial.uniforms.uWarpPulse.value = warp.warpPulse;
    } else {
      const z = this.zones.step(safeDt);
      if (this.aether && (z.zone !== this.lastZone || z.transition !== this.lastTr || z.viewMode !== this.lastView)) {
        this.lastZone = z.zone; this.lastTr = z.transition; this.lastView = z.viewMode;
        const h: HumanoidState = z.transition === 'GETTING_UP' || z.transition === 'SEATING' ? 'GETTING_UP'
          : z.transition === 'HATCH_EGRESS' || z.transition === 'HATCH_INGRESS' ? 'HATCH_EGRESS' : z.zone;
        this.aether.setHumanoidMode(h, z.viewMode);
      }
      if (this.aether) setBellyIrisOpen(this.aether.root, z.irisOpen01, this.screenTime);
      this.camera.position.set(z.eyeX, z.eyeY - 0.14, z.eyeZ + 2.0);
      this.refreshAetherHud(state, system, warp, safeDt, forceScreen);
    }

    this.microImpacts.update(safeDt, warp.phase === 'idle' ? state.beta : 0, this.camera.aspect, onMicroImpact, this.screenTime % 60.0);

    this.camera.quaternion.copy(lookQuat);
    this.root.position.set(this.baseRootPos.x + this.impX.value, this.baseRootPos.y + this.impY.value, this.baseRootPos.z);
    this.root.rotation.set(
      -state.leadPitch * 0.45 + this.impY.value * 0.65,
      -state.leadYaw * 0.45,
      state.bankAngle * 0.18 + this.impRoll.value,
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.microImpacts.dispose();
    if (this.classic) this.classic.dispose();
    if (this.aether) this.aether.dispose();
    this.leftBtnCache.el = null;
  }
}
