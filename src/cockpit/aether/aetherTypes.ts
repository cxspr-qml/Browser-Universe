import type * as THREE from 'three';
import type { CockpitCruiseOverlay } from '../../engine/cockpitScreenDraw';
import type { BodyScienceTelemetry } from '../../sim/eclipseMath';
import type { GravityHudData } from '../../sim/gravityHudMath';
import type { SpeedReadout } from '../../sim/speedUnits';
import type { ShipState, StarSystem, WarpSnapshot } from '../../types/space';

export type FlightButtonMode =
  | 'STANDBY'
  | 'CRUISE'
  | 'DEEP_WELL_TRAP'
  | 'HORIZON_LOCKED'
  | 'WARP_ACTIVE';

export interface FlightButtonState {
  mode: FlightButtonMode;
  leftKind: 'WARP' | 'SURGE' | 'ESCAPE';
  leftLabel: string;
  engineOn: boolean;
  warpActive: boolean;
  surgeArmed: boolean;
  horizonLocked: boolean;
  pulseHz: number;
}

export function resolveFlightButtonState(
  engineOn: boolean,
  warpActive: boolean,
  surgeArmed: boolean,
  horizonLocked: boolean,
  gravG: number,
  beta: number,
): FlightButtonState {
  if (horizonLocked) {
    return { mode: 'HORIZON_LOCKED', leftKind: 'ESCAPE', leftLabel: 'ESCAPE', engineOn, warpActive, surgeArmed, horizonLocked, pulseHz: 5.0 };
  }
  if (warpActive) {
    return { mode: 'WARP_ACTIVE', leftKind: 'WARP', leftLabel: 'WARP', engineOn, warpActive, surgeArmed, horizonLocked, pulseHz: 0 };
  }
  if (surgeArmed && gravG >= 1.5 && !horizonLocked) {
    return { mode: 'DEEP_WELL_TRAP', leftKind: 'SURGE', leftLabel: 'SURGE', engineOn, warpActive, surgeArmed, horizonLocked, pulseHz: 3.2 };
  }
  if (engineOn || beta > 0.01) {
    return { mode: 'CRUISE', leftKind: 'WARP', leftLabel: 'WARP', engineOn, warpActive, surgeArmed, horizonLocked, pulseHz: 0 };
  }
  return { mode: 'STANDBY', leftKind: 'WARP', leftLabel: 'WARP', engineOn, warpActive, surgeArmed, horizonLocked, pulseHz: 0 };
}

export interface AetherHudState {
  state: ShipState;
  system: StarSystem;
  warp: WarpSnapshot;
  grav: GravityHudData;
  speed: SpeedReadout;
  science: BodyScienceTelemetry;
  btnState: FlightButtonState;
  cruise?: CockpitCruiseOverlay;
}

export interface AetherZoneBHandle {
  readonly group: THREE.Group;
  getChargingAnchor: () => THREE.Vector3;
  update: (elapsed: number, dt: number, visible: boolean) => void;
  dispose: () => void;
}

export interface AetherConsoleHandle {
  readonly group: THREE.Group;
  readonly hudTexture: THREE.CanvasTexture;
  update: (
    hud: AetherHudState,
    throttle: number,
    stickX: number,
    stickY: number,
    elapsed: number,
    dt: number,
    forceRedraw?: boolean,
  ) => void;
  setAnisotropy: (n: number) => void;
  dispose: () => void;
}

export interface AetherObservatoryHandle {
  readonly root: THREE.Group;
  readonly hudTexture: THREE.CanvasTexture;
  update: (
    hud: AetherHudState,
    throttle: number,
    stickX: number,
    stickY: number,
    headYawRad: number,
    elapsed: number,
    dt: number,
    forceScreen?: boolean,
  ) => void;
  setAnisotropy: (n: number) => void;
  dispose: () => void;
}
