import * as THREE from 'three';
import type { FlightButtonState } from '../cockpit/aether/aetherTypes';
import { buildObservationBridgeGeometry } from '../cockpit/cockpitGeometry';
import { buildCanopyGlassGeometry, buildRearStickersGeometry } from '../cockpit/cockpitGlass';
import { createRearStickersTexture } from '../cockpit/rearStickers';
import type { CockpitCruiseOverlay } from './cockpitScreenDraw';
import { CockpitScreen } from './CockpitScreen';
import {
  createCanopyGlassMaterial,
  createCockpitHullMaterial,
  createCockpitScreenMaterial,
  createFallbackCubeTexture,
} from './shaders/cockpitShaders';
import type { ShipState, StarSystem, WarpSnapshot } from '../types/space';

export interface CockpitScreenHandle {
  update: (
    state: ShipState,
    system: StarSystem,
    warp: WarpSnapshot,
    dt: number,
    force?: boolean,
    cruise?: CockpitCruiseOverlay,
  ) => void;
  setAnisotropy: (n: number) => void;
}

export interface LeftFlightBtnCache {
  el: HTMLElement | null;
  lastKind: string;
  lastArmed: string;
  lastLock: string;
  lastWarp: string;
}

export interface ClassicBridgeHandles {
  screen: CockpitScreen;
  hullGeometry: THREE.BufferGeometry;
  hullMaterial: THREE.ShaderMaterial;
  glassGeometry: THREE.BufferGeometry;
  glassMaterial: THREE.ShaderMaterial;
  stickersGeometry: THREE.BufferGeometry;
  stickersMaterial: THREE.MeshBasicMaterial;
  stickersTexture: THREE.CanvasTexture;
  screenGeometry: THREE.BufferGeometry;
  screenMaterial: THREE.ShaderMaterial;
  fallbackEnvMap: THREE.CubeTexture | null;
  dispose: () => void;
}

export function isClassicCockpitMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('cockpit') === 'classic';
  } catch {
    return false;
  }
}

export function createLeftFlightBtnCache(): LeftFlightBtnCache {
  return { el: null, lastKind: '', lastArmed: '', lastLock: '', lastWarp: '' };
}

export function syncLeftFlightButton(btn: FlightButtonState, cache: LeftFlightBtnCache): void {
  if (typeof document === 'undefined') return;
  if (!cache.el || !cache.el.isConnected) {
    cache.el = document.querySelector<HTMLElement>('[data-left-flight-btn="true"]');
    cache.lastKind = '';
    cache.lastArmed = '';
    cache.lastLock = '';
    cache.lastWarp = '';
  }
  const el = cache.el;
  if (!el) return;
  const kind = btn.leftKind;
  const armed = btn.surgeArmed ? 'true' : 'false';
  const lock = btn.horizonLocked ? 'true' : 'false';
  const warp = btn.warpActive ? 'true' : 'false';
  if (kind !== cache.lastKind) { el.setAttribute('data-left-kind', kind); cache.lastKind = kind; }
  if (armed !== cache.lastArmed) { el.setAttribute('data-surge-armed', armed); cache.lastArmed = armed; }
  if (lock !== cache.lastLock) { el.setAttribute('data-horizon-lock', lock); cache.lastLock = lock; }
  if (warp !== cache.lastWarp) { el.setAttribute('data-warp-active', warp); cache.lastWarp = warp; }
}

export function buildClassicBridge(root: THREE.Group, envMap: THREE.CubeTexture | null): ClassicBridgeHandles {
  const screen = new CockpitScreen();
  const bridge = buildObservationBridgeGeometry();
  const hullGeometry = bridge.geometry;
  const hullMaterial = createCockpitHullMaterial();
  const hullMesh = new THREE.Mesh(hullGeometry, hullMaterial);
  hullMesh.renderOrder = 0;
  root.add(hullMesh);

  const fallbackEnvMap = envMap ? null : createFallbackCubeTexture();
  const glassGeometry = buildCanopyGlassGeometry();
  const glassMaterial = createCanopyGlassMaterial(envMap ?? fallbackEnvMap);
  if (!envMap) glassMaterial.uniforms.uHasEnv.value = 0.0;
  const glassMesh = new THREE.Mesh(glassGeometry, glassMaterial);
  glassMesh.renderOrder = 1;
  root.add(glassMesh);

  const stickersTexture = createRearStickersTexture();
  const stickersGeometry = buildRearStickersGeometry();
  const stickersMaterial = new THREE.MeshBasicMaterial({
    map: stickersTexture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.FrontSide,
  });
  const stickersMesh = new THREE.Mesh(stickersGeometry, stickersMaterial);
  stickersMesh.renderOrder = 2;
  root.add(stickersMesh);

  const screenGeometry = new THREE.PlaneGeometry(0.84, 0.42);
  const screenMaterial = createCockpitScreenMaterial(screen.texture);
  const screenMesh = new THREE.Mesh(screenGeometry, screenMaterial);
  screenMesh.position.copy(bridge.consolePos);
  screenMesh.rotation.x = bridge.consoleRotX;
  screenMesh.renderOrder = 0;
  root.add(screenMesh);

  return {
    screen,
    hullGeometry,
    hullMaterial,
    glassGeometry,
    glassMaterial,
    stickersGeometry,
    stickersMaterial,
    stickersTexture,
    screenGeometry,
    screenMaterial,
    fallbackEnvMap,
    dispose: (): void => {
      screen.dispose();
      hullGeometry.dispose();
      hullMaterial.dispose();
      glassGeometry.dispose();
      glassMaterial.dispose();
      stickersGeometry.dispose();
      stickersMaterial.dispose();
      stickersTexture.dispose();
      screenGeometry.dispose();
      screenMaterial.dispose();
      if (fallbackEnvMap) fallbackEnvMap.dispose();
    },
  };
}
