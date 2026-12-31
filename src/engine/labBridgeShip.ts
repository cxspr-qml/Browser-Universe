import * as THREE from 'three';
import type { LabEngineHost, Pass15PresetId } from '../lab/labTypes';
import type { ShipState } from '../types/space';

export type LabHumanoidMode =
  | 'SEATED_PILOT'
  | 'GETTING_UP'
  | 'CHARGING_RECLINER'
  | 'HATCH_EGRESS'
  | 'EVA_TETHER';

export type LabHumanoidView = '1p' | '3p';

export interface LabShipHooks {
  setHumanoidMode?: (mode: LabHumanoidMode, view: LabHumanoidView) => void;
  resetShipView?: () => void;
}

const shipHooksMap = new WeakMap<LabEngineHost, LabShipHooks>();
const _lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');

// Recliner anchor in Aether_Observatory_Root space is (0.58, -0.955, 1.9);
// aim at torso/head center so the full 0.915m body, dome, and vessels frame cleanly.
export const CHARGING_TARGET_X = 0.58;
export const CHARGING_TARGET_Y = -0.35;
export const CHARGING_TARGET_Z = 1.9;
const CHARGING_LEN = Math.hypot(CHARGING_TARGET_X, CHARGING_TARGET_Y, CHARGING_TARGET_Z);
export const CHARGING_VIEW_YAW = Math.atan2(-CHARGING_TARGET_X, -CHARGING_TARGET_Z);
export const CHARGING_VIEW_PITCH = Math.asin(
  Math.max(-1, Math.min(1, CHARGING_TARGET_Y / CHARGING_LEN)),
);
export const CHARGING_1P_PITCH = -0.22;

export function registerLabShipHooks(host: LabEngineHost, hooks: LabShipHooks | null): void {
  if (hooks) shipHooksMap.set(host, hooks);
  else shipHooksMap.delete(host);
}

export function resetHumanoidToPilot(host: LabEngineHost): void {
  const hooks = shipHooksMap.get(host);
  hooks?.setHumanoidMode?.('SEATED_PILOT', '1p');
  hooks?.resetShipView?.();
}

function snapFreeLook(host: LabEngineHost, yaw: number, pitch: number): void {
  const fl = host.getFreeLook();
  fl.setLookAngles(yaw, pitch);
  _lookEuler.set(fl.pitch, fl.yaw, 0, 'YXZ');
  fl.quat.setFromEuler(_lookEuler);
}

export function tryApplyShipPreset(
  host: LabEngineHost,
  id: Pass15PresetId,
  stopShip: (h: LabEngineHost, s: ShipState) => void,
  exitBhInterior: (s: ShipState) => void,
  syncRearLook: (h: LabEngineHost) => void,
): string | null {
  const s = host.getState();
  const hooks = shipHooksMap.get(host);

  switch (id) {
    case 'android-pilot-1p':
      exitBhInterior(s);
      stopShip(host, s);
      snapFreeLook(host, 0, 0);
      hooks?.setHumanoidMode?.('SEATED_PILOT', '1p');
      host.syncAfterLabJump();
      return 'ANDROID 1P PILOT';
    case 'android-charging':
      exitBhInterior(s);
      stopShip(host, s);
      snapFreeLook(host, CHARGING_VIEW_YAW, CHARGING_VIEW_PITCH);
      hooks?.setHumanoidMode?.('CHARGING_RECLINER', '3p');
      host.syncAfterLabJump();
      return 'ANDROID CHARGING 3P';
    case 'android-charging-1p':
      exitBhInterior(s);
      stopShip(host, s);
      snapFreeLook(host, 0, CHARGING_1P_PITCH);
      hooks?.setHumanoidMode?.('CHARGING_RECLINER', '1p');
      host.syncAfterLabJump();
      return 'ANDROID CHARGING 1P';
    case 'android-eva-tether':
      exitBhInterior(s);
      stopShip(host, s);
      snapFreeLook(host, 0, 0);
      hooks?.setHumanoidMode?.('EVA_TETHER', '3p');
      host.syncAfterLabJump();
      return 'ANDROID EVA TETHER';
    case 'rear-stickers':
      exitBhInterior(s);
      stopShip(host, s);
      resetHumanoidToPilot(host);
      syncRearLook(host);
      host.syncAfterLabJump();
      return 'REAR STICKERS';
    default:
      return null;
  }
}
