export type StarClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M';
export type SystemArchetype = 'single' | 'binary' | 'blackhole';
export type PlanetKind = 'rocky' | 'gas' | 'lava' | 'ice';
export type PlanetBiome = 'scorched' | 'barren' | 'desert' | 'earthlike' | 'ice' | 'gas' | 'icegiant';
export type WarpPhase = 'idle' | 'spool' | 'tunnel' | 'arrive';
export type SurfacePhase = 'orbit' | 'entry' | 'upperAtmo' | 'stormDeck' | 'deepCore' | 'surface';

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

export interface StarSpec {
  cls: StarClass;
  weight: number;
  luminosity: number;
  radiusScale: number;
  massScale: number;
  logG: number;
  isGiant?: boolean;
  coreColor: string;
  coronaColor: string;
  lightColor: string;
  coreRgb: [number, number, number];
  coronaRgb: [number, number, number];
  lightRgb: [number, number, number];
}

export interface KeplerElements {
  semiMajor: number;
  eccentricity: number;
  inclination: number;
  ascNode: number;
  argPeriapsis: number;
  meanAnomaly0: number;
  omega: number;
}

export interface OrbitalBody {
  getPosition: (t: number, out: Vec3d) => Vec3d;
  getVelocity: (t: number, out: Vec3d) => Vec3d;
  radius: number;
  soiRadius: number;
}

export interface StarBody extends OrbitalBody {
  id: string;
  name: string;
  cls: StarClass;
  mass: number;
  luminosity: number;
  logG: number;
  isGiant: boolean;
  coreColor: [number, number, number];
  coronaColor: [number, number, number];
  lightColor: [number, number, number];
  orbitRadius: number;
  theta0: number;
  omega: number;
  inclination: number;
  spinSpeed: number;
  seed: number;
}

export interface BlackHoleBody extends OrbitalBody {
  id: string;
  name: string;
  mass: number;
  discInnerR: number;
  discOuterR: number;
  tiltX: number;
  tiltZ: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
  seed: number;
}

export interface MoonBody extends OrbitalBody {
  id: string;
  name: string;
  parentId: string;
  orbitRadius: number;
  theta0: number;
  omega: number;
  inclination: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
  seed: number;
}

export interface RingDef {
  innerScale: number;
  outerScale: number;
  tiltX: number;
  tiltZ: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
}

export interface PlanetBody extends OrbitalBody, KeplerElements {
  id: string;
  name: string;
  kind: PlanetKind;
  biome: PlanetBiome;
  mass: number;
  spinSpeed: number;
  axialTilt: number;
  primaryColor: [number, number, number];
  secondaryColor: [number, number, number];
  accentColor: [number, number, number];
  atmoColor: [number, number, number];
  atmoIntensity: number;
  ring?: RingDef;
  moons: MoonBody[];
  seed: number;
}

export interface BeltDef {
  innerR: number;
  outerR: number;
  thickness: number;
  count: number;
  spinSpeed: number;
  seed: number;
}

export type CosmicRegion =
  | 'extreme_core' | 'dense_core' | 'bulge' | 'arm' | 'interarm' | 'halo' | 'void';

export interface NeighborGalaxy {
  dirX: number;
  dirY: number;
  dirZ: number;
  angRadius: number;
  tilt: number;
  roll: number;
  colorR: number;
  colorG: number;
  colorB: number;
  brightness: number;
  spiral: number;
}

export interface GalacticSample {
  region: CosmicRegion;
  galaxyId: number;
  localPos: Vec3d;
  coreDir: Vec3d;
  galacticUp: Vec3d;
  rCore: number;
  diskDensity: number;
  coreDensity: number;
  armPhase: number;
  voidFactor: number;
  neighbors: NeighborGalaxy[];
}

export interface SStarSpec {
  id: string;
  name: string;
  cls: StarClass;
  radius: number;
  color: [number, number, number];
  elements: KeplerElements;
}

export interface CoreClusterSpec {
  kind: 'dense' | 'extreme';
  starCount: number;
  seed: number;
  sStars: SStarSpec[];
}

export interface StarSystem {
  gx: number;
  gy: number;
  gz: number;
  seed: number;
  name: string;
  archetype: SystemArchetype;
  badge: string;
  stars: StarBody[];
  blackHole: BlackHoleBody | null;
  planets: PlanetBody[];
  belt: BeltDef;
  heroPlanetId: string;
  spawnPos: Vec3d;
  spawnYaw: number;
  spawnPitch: number;
  coreCluster?: CoreClusterSpec;
  galactic?: GalacticSample;
}

export interface ActiveFrame {
  bodyId: string | null;
  blend: number;
  velX: number;
  velY: number;
  velZ: number;
}

export interface ControlInput {
  stickX: number;
  stickY: number;
  engineOn: boolean;
  throttle: number;
  surgeTrigger: boolean;
}

export interface ShipState {
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  relSpeed: number;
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
  throttle: number;
  beta: number;
  surgeTimer: number;
  surgeCooldown: number;
  surgeArmed: boolean;
  horizonLocked: boolean;
  bhRadiusRatio: number;
  infallDarkness: number;
  gravPullX: number;
  gravPullY: number;
  gravPullZ: number;
  gravMag: number;
  gravG: number;
  gravLocalX: number;
  gravLocalY: number;
  gravLocalZ: number;
  nearestName: string;
  nearestDistance: number;
  nearestSurfaceDist: number;
  cushionActive: boolean;
  starHeat: number;
  engineOn: boolean;
  activeFrame: ActiveFrame;
  starLightDirX: number;
  starLightDirY: number;
  starLightDirZ: number;
  starLightR: number;
  starLightG: number;
  starLightB: number;
  starClass: StarClass | 'BH';
  approachLatched: boolean;
  dropThrottleTo: number;
  landedBodyId: string | null;
  isLanded: boolean;
  altToSurface: number;
  surfacePhase: SurfacePhase;
  inAtmosphere: boolean;
  inStormDeck: boolean;
  biomeName: string;
}

export interface WarpSnapshot {
  phase: WarpPhase;
  progress: number;
  elapsed: number;
  fov: number;
  warpPulse: number;
  streakStrength: number;
  flashAlpha: number;
  targetGx: number;
  targetGy: number;
  targetGz: number;
}
