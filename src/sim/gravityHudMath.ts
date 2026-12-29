import type { ShipState, StarSystem, Vec3d } from '../types/space';
import { AU_TO_U, GRAV_SOI_MOON_MULT, GRAV_SOI_PLANET_MULT, GRAV_SOI_STAR_MULT } from './constants';
import { BH_MU_SCALE, MAX_GRAV_G, ONE_G } from './flightMetrics';
import { computePlanetMu, computeStarMu, evalSoiGravityAccel } from './gravityWell';
import { rotateByInverseQuat, smoothstep } from './math';

export interface GravityHudData {
  visible: boolean;
  bodyName: string;
  bodyRadius: number;
  dist: number;
  soiRatio: number;
  radialVelU: number;
  escapeRatio: number;
  gravG: number;
  pullX: number;
  pullY: number;
  pullAngleRad: number;
  opacity: number;
}

export function createGravityHudData(): GravityHudData {
  return {
    visible: false, bodyName: '', bodyRadius: 1, dist: 0, soiRatio: 999,
    radialVelU: 0, escapeRatio: 0, gravG: 0, pullX: 0, pullY: 0, pullAngleRad: 0, opacity: 0,
  };
}

interface Candidate {
  id: string; name: string; radius: number; mu: number; gravSoi: number; ratio: number; dist: number;
  ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; kind: number;
}

function makeCandidate(): Candidate {
  return { id: '', name: '', radius: 1, mu: 0, gravSoi: 1, ratio: Infinity, dist: 0, ox: 0, oy: 1, oz: 0, vx: 0, vy: 0, vz: 0, kind: 0 };
}

function writeCandidate(
  c: Candidate, id: string, name: string, radius: number, mu: number, gravSoi: number, ratio: number, dist: number,
  ox: number, oy: number, oz: number, vx: number, vy: number, vz: number, kind: number,
): void {
  c.id = id; c.name = name; c.radius = radius; c.mu = mu; c.gravSoi = gravSoi; c.ratio = ratio; c.dist = dist;
  c.ox = ox; c.oy = oy; c.oz = oz; c.vx = vx; c.vy = vy; c.vz = vz; c.kind = kind;
}

const HYSTERESIS_FACTOR = 0.95;
const BETA_FADE_IN = 0.075;
const BETA_FADE_OUT = 0.105;

export class GravityWellTracker {
  private dominantId: string | null = null;
  private lastSystemSeed = NaN;
  private readonly _pos: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly _vel: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly _local: Vec3d = { x: 0, y: 0, z: 0 };
  private readonly _best = makeCandidate();
  private readonly _held = makeCandidate();

  reset(): void {
    this.dominantId = null;
    this.lastSystemSeed = NaN;
  }

  private consider(
    state: ShipState, id: string, name: string, radius: number, mu: number, gravSoi: number, hudSoi: number, kind: number,
  ): void {
    const dx = state.posX - this._pos.x;
    const dy = state.posY - this._pos.y;
    const dz = state.posZ - this._pos.z;
    const dist = Math.hypot(dx, dy, dz);
    const ratio = dist / Math.max(1, hudSoi);
    const ok = dist > 1e-4;
    const ox = ok ? dx / dist : 0;
    const oy = ok ? dy / dist : 1;
    const oz = ok ? dz / dist : 0;
    if (id === this.dominantId) {
      writeCandidate(this._held, id, name, radius, mu, gravSoi, ratio, dist, ox, oy, oz, this._vel.x, this._vel.y, this._vel.z, kind);
    }
    if (ratio < this._best.ratio) {
      writeCandidate(this._best, id, name, radius, mu, gravSoi, ratio, dist, ox, oy, oz, this._vel.x, this._vel.y, this._vel.z, kind);
    }
  }

  update(sys: StarSystem, simTime: number, state: ShipState, out: GravityHudData): GravityHudData {
    if (sys.seed !== this.lastSystemSeed) { this.dominantId = null; this.lastSystemSeed = sys.seed; }
    const opacity = 1 - smoothstep(BETA_FADE_IN, BETA_FADE_OUT, state.beta);
    if (opacity <= 0.01) { out.visible = false; out.opacity = 0; return out; }

    let totalStarMu = 0;
    for (let i = 0; i < sys.stars.length; i++) totalStarMu += computeStarMu(sys.stars[i].mass, sys.stars[i].radius);
    if (totalStarMu <= 0 && sys.blackHole) totalStarMu = BH_MU_SCALE * sys.blackHole.mass;
    const primaryMu = Math.max(1, totalStarMu);
    this._best.id = ''; this._best.ratio = Infinity;
    this._held.id = ''; this._held.ratio = Infinity;

    for (let i = 0; i < sys.stars.length; i++) {
      const st = sys.stars[i];
      st.getPosition(simTime, this._pos); st.getVelocity(simTime, this._vel);
      const stMu = computeStarMu(st.mass, st.radius);
      const stGravSoi = GRAV_SOI_STAR_MULT * st.radius;
      this.consider(state, st.id, st.name, st.radius, stMu, stGravSoi, Math.max(stGravSoi, st.soiRadius, AU_TO_U * 2.5), 0);
    }
    if (sys.blackHole) {
      const bh = sys.blackHole;
      bh.getPosition(simTime, this._pos); bh.getVelocity(simTime, this._vel);
      const bhSoi = Math.max(GRAV_SOI_STAR_MULT * bh.radius, bh.soiRadius, AU_TO_U * 2.5);
      this.consider(state, bh.id, bh.name, bh.radius, BH_MU_SCALE * bh.mass, bhSoi, bhSoi, 1);
    }
    for (let i = 0; i < sys.planets.length; i++) {
      const pl = sys.planets[i];
      pl.getPosition(simTime, this._pos); pl.getVelocity(simTime, this._vel);
      const pMu = computePlanetMu(pl.mass);
      const pGravSoi = GRAV_SOI_PLANET_MULT * pl.radius;
      const pSoi = Math.max(pGravSoi, pl.semiMajor * Math.pow(Math.max(1e-12, pMu / primaryMu), 0.4));
      this.consider(state, pl.id, pl.name, pl.radius, pMu, pGravSoi, pSoi, 2);
      for (let m = 0; m < pl.moons.length; m++) {
        const mn = pl.moons[m];
        mn.getPosition(simTime, this._pos); mn.getVelocity(simTime, this._vel);
        const mMass = pl.mass * Math.pow(mn.radius / Math.max(1, pl.radius), 3);
        const mMu = computePlanetMu(mMass);
        const mGravSoi = GRAV_SOI_MOON_MULT * mn.radius;
        const mSoi = Math.max(mGravSoi, mn.orbitRadius * Math.pow(Math.max(1e-12, mMu / Math.max(1, pMu)), 0.4));
        this.consider(state, mn.id, mn.name, mn.radius, mMu, mGravSoi, mSoi, 2);
      }
    }

    if (!this._best.id) { out.visible = false; out.opacity = 0; return out; }
    // +/-5% hysteresis keeps the dominant well stable along shared Laplace SOI boundaries.
    const c = this._held.id && this._held.id !== this._best.id && this._best.ratio >= this._held.ratio * HYSTERESIS_FACTOR
      ? this._held
      : this._best;
    this.dominantId = c.id;

    const f = state.activeFrame;
    const coMoving = f.bodyId === c.id && f.blend >= 0.9999;
    const rvx = coMoving ? state.velX : state.velX + f.velX * f.blend - c.vx;
    const rvy = coMoving ? state.velY : state.velY + f.velY * f.blend - c.vy;
    const rvz = coMoving ? state.velZ : state.velZ + f.velZ * f.blend - c.vz;
    // r_hat points outward from body center to ship: negative = infall, positive = climbing out.
    const radialVelU = rvx * c.ox + rvy * c.oy + rvz * c.oz;
    const vEsc = Math.sqrt(Math.max(1e-6, (2 * c.mu) / Math.max(c.radius * 0.5, c.dist)));
    const accel = c.kind === 1
      ? c.mu / Math.pow(Math.max(c.dist - c.radius, c.radius * 0.025), 2)
      : evalSoiGravityAccel(c.dist, c.radius, c.mu, c.gravSoi);

    rotateByInverseQuat(-c.ox, -c.oy, -c.oz, state.quat, this._local);
    out.visible = true; out.bodyName = c.name; out.bodyRadius = c.radius; out.dist = c.dist;
    out.soiRatio = c.ratio; out.radialVelU = radialVelU; out.gravG = Math.min(MAX_GRAV_G, accel / ONE_G);
    out.escapeRatio = Math.min(99.9, Math.hypot(rvx, rvy, rvz) / vEsc);
    out.pullX = this._local.x; out.pullY = this._local.y;
    out.pullAngleRad = Math.atan2(this._local.y, this._local.x); out.opacity = opacity;
    return out;
  }
}
