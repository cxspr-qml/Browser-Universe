export type PlanetKind = 'rocky' | 'gas' | 'lava';
export type StarClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M';

export interface Vec3d {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface OrbitClusterDef {
  count: number;
  innerR: number;
  outerR: number;
  tiltX: number;
  tiltZ: number;
  spinSpeed: number;
  seed: number;
}

export interface PlanetDef {
  id: string;
  name: string;
  kind: PlanetKind;
  position: Vec3d;
  radius: number;
  mass: number;
  softening: number;
  soiRadius: number;
  spinSpeed: number;
  axialTilt: number;
  primaryColor: [number, number, number];
  secondaryColor: [number, number, number];
  accentColor: [number, number, number];
  atmoColor: [number, number, number];
  atmoIntensity: number;
  ring?: {
    innerScale: number;
    outerScale: number;
    colorA: [number, number, number];
    colorB: [number, number, number];
  };
  orbitCluster?: OrbitClusterDef;
  seed: number;
}

export interface StarSpec {
  cls: StarClass;
  weight: number;
  coreColor: string;
  coronaColor: string;
  lightColor: string;
  coreRgb: [number, number, number];
  coronaRgb: [number, number, number];
  lightRgb: [number, number, number];
}

export interface StarDef {
  id: string;
  name: string;
  cls: StarClass;
  position: Vec3d;
  radius: number;
  mass: number;
  coreColor: [number, number, number];
  coronaColor: [number, number, number];
  lightColor: [number, number, number];
  seed: number;
}

export interface BlackHoleDef {
  id: string;
  name: string;
  position: Vec3d;
  radius: number;
  mass: number;
  rotation: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
  seed: number;
}

export interface RogueAsteroidDef {
  x: number;
  y: number;
  z: number;
  radius: number;
  spinAxisX: number;
  spinAxisY: number;
  spinAxisZ: number;
  spinSpeed: number;
  colorHex: number;
  phase: number;
}

export interface BeltRingDef {
  id: string;
  center: Vec3d;
  innerR: number;
  outerR: number;
  count: number;
  tiltX: number;
  tiltZ: number;
  spinSpeed: number;
  seed: number;
}

export interface SectorData {
  key: string;
  sx: number;
  sy: number;
  sz: number;
  planets: PlanetDef[];
  stars: StarDef[];
  blackHoles: BlackHoleDef[];
  rogueAsteroids: RogueAsteroidDef[];
  beltRing?: BeltRingDef;
}

export interface ControlInput {
  stickX: number;
  stickY: number;
  engineOn: boolean;
}

export interface ShipState {
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  yaw: number;
  pitch: number;
  bankAngle: number;
  bankVel: number;
  leadYaw: number;
  leadYawVel: number;
  leadPitch: number;
  leadPitchVel: number;
  quat: Quat;
  speed: number;
  targetSpeed: number;
  throttleBlend: number;
  totalTravel: number;
  gravPullX: number;
  gravPullY: number;
  gravPullZ: number;
  gravMag: number;
  gravLocalX: number;
  gravLocalY: number;
  gravLocalZ: number;
  nearestName: string;
  nearestDistance: number;
  nearestSurfaceDist: number;
  cushionActive: boolean;
  engineOn: boolean;
  joltTime: number;
  joltAmp: number;
  starLightDirX: number;
  starLightDirY: number;
  starLightDirZ: number;
  starLightR: number;
  starLightG: number;
  starLightB: number;
  starClass: StarClass;
}

export interface CompressedPlacement {
  relX: number;
  relY: number;
  relZ: number;
  renderRadius: number;
  trueDistance: number;
  renderDistance: number;
}
