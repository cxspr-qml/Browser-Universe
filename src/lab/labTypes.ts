import type { CockpitFreeLook } from '../cockpit/cockpitFreeLook';
import type { InputController } from '../engine/InputController';
import type { DiveBiomeId } from '../render/stormDiveBiomes';
import type { ShipState, StarSystem } from '../types/space';

export type LabTabId = 'stars' | 'worlds' | 'dives' | 'optics' | 'sky' | 'galactic' | 'ship';

export type Pass15PresetId =
  | 'star-O' | 'star-B' | 'star-A' | 'star-F' | 'star-G' | 'star-K' | 'star-M'
  | 'star-giant' | 'star-skim'
  | 'bin-BK' | 'bin-AM' | 'bin-OG' | 'bin-FK'
  | 'biome-scorched' | 'biome-barren' | 'biome-desert' | 'biome-earthlike'
  | 'biome-ice' | 'biome-gas' | 'biome-icegiant'
  | 'rocky-large' | 'rocky-small' | 'moon-large' | 'moon-small' | 'ringed-giant'
  | 'land-day' | 'land-night'
  | 'dive-ICE_DIAMOND' | 'dive-GAS_MUSHBALL' | 'dive-HOT_SILICATE' | 'dive-UHT_IRON'
  | 'dive-LAVA_ROCK' | 'dive-SUPER_VENUS' | 'dive-CRYO_TITAN'
  | 'opt-009c' | 'opt-020c' | 'opt-095c'
  | 'bh-dormant' | 'bh-gargantua' | 'bh-agn' | 'bh-xray'
  | 'bh-int-archive' | 'bh-int-fold' | 'bh-int-core'
  | 'ellis-wormhole' | 'rocky-sky-sunset' | 'hero-landmarks'
  | 'lm-spiral-galaxy' | 'lm-globular-cluster' | 'lm-ring-nebula'
  | 'lm-horsehead-nebula' | 'lm-pillars-of-creation' | 'lm-crab-nebula' | 'lm-einstein-ring'
  | 'gal-home' | 'gal-arm-ob' | 'gal-dense-core' | 'gal-extreme-core' | 'gal-halo' | 'gal-void'
  | 'rear-stickers'
  | 'android-pilot-1p' | 'android-charging' | 'android-charging-1p' | 'android-eva-tether';

export interface LabPresetDef {
  readonly id: Pass15PresetId;
  readonly tab: LabTabId;
  readonly label: string;
}

export interface LabFutureBadge {
  readonly tab: LabTabId;
  readonly label: string;
  readonly note: string;
}

export interface LabTelemetrySnapshot {
  readonly fps: number;
  readonly frameMs: number;
  readonly dpr: number;
  readonly beta: number;
  readonly altU: number;
  readonly starHR: number;
  readonly biome: string;
  readonly cruisePhase: string;
  readonly cockpitDraws: number;
  readonly spaceDraws: number;
  readonly region?: string;
  readonly rCore?: number;
  readonly voidFactor?: number;
  readonly sStarCount?: number;
}

export interface LabEngineHost {
  getSystem: () => StarSystem;
  getState: () => ShipState;
  getSimTime: () => number;
  getFreeLook: () => CockpitFreeLook;
  getInput: () => InputController;
  installCoords: (gx: number, gy: number, gz: number) => StarSystem;
  syncAfterLabJump: () => void;
  getTelemetry?: () => LabTelemetrySnapshot;
  triggerEscape?: () => boolean;
  triggerWormholeTransit?: () => boolean;
}

export interface Pass15LabHandle {
  dispose: () => void;
}

export interface DivePresetMeta {
  readonly coords: readonly [number, number, number];
  readonly planetId: string;
  readonly biome: DiveBiomeId;
  readonly overrideSemiMajorAU?: number;
}
