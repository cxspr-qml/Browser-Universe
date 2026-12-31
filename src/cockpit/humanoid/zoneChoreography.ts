export type ShipZone = 'SEATED_PILOT' | 'CHARGING_RECLINER' | 'EVA_TETHER';
export type ZoneTransition = 'IDLE' | 'GETTING_UP' | 'SEATING' | 'HATCH_EGRESS' | 'HATCH_INGRESS';
export type ZoneViewMode = '1p' | '3p';

export interface ZoneChoreographyState {
  zone: ShipZone;
  transition: ZoneTransition;
  busy: boolean;
  progress: number;
  cabinMix: number;
  irisOpen01: number;
  flightLocked: boolean;
  viewMode: ZoneViewMode;
  eyeX: number;
  eyeY: number;
  eyeZ: number;
  lookYaw: number;
  lookPitch: number;
}

const DURATIONS: Record<ZoneTransition, number> = {
  IDLE: 0.001,
  GETTING_UP: 1.35,
  SEATING: 1.25,
  HATCH_EGRESS: 1.80,
  HATCH_INGRESS: 1.70,
};

const EYE_REST_X = 0.0;
const EYE_REST_Y = 0.14;
const EYE_REST_Z = -2.0;
const RECLINER_YAW = Math.atan2(-0.58, -1.9);
const RECLINER_PITCH = Math.asin(-0.35 / Math.hypot(0.58, 0.35, 1.9));

// C1 cubic Hermite interpolation with explicit endpoint tangents.
function hermite(p0: number, m0: number, p1: number, m1: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep01(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

function hump(p: number): number {
  return p < 0.5 ? hermite(0, 0, 1, 0, p * 2) : hermite(1, 0, 0, 0, (p - 0.5) * 2);
}

function restCabinMix(zone: ShipZone): number {
  return zone === 'SEATED_PILOT' ? 0.45 : zone === 'CHARGING_RECLINER' ? 1.0 : 0.0;
}

function restIrisOpen(zone: ShipZone): number {
  return zone === 'EVA_TETHER' ? 0.25 : 0.0;
}

export class ZoneChoreography {
  readonly state: ZoneChoreographyState = {
    zone: 'SEATED_PILOT', transition: 'IDLE', busy: false, progress: 1,
    cabinMix: 0.45, irisOpen01: 0, flightLocked: false, viewMode: '1p',
    eyeX: EYE_REST_X, eyeY: EYE_REST_Y, eyeZ: EYE_REST_Z, lookYaw: 0, lookPitch: 0,
  };
  private targetZone: ShipZone = 'SEATED_PILOT';
  private queuedZone: ShipZone | null = null;
  private preferredView: ZoneViewMode = '3p';
  private trElapsed = 0;
  private trDuration = 1;

  private startTransition(tr: ZoneTransition, nextTarget: ShipZone): void {
    const s = this.state;
    s.transition = tr; s.busy = true; s.progress = 0; s.flightLocked = true;
    this.targetZone = nextTarget; this.trElapsed = 0; this.trDuration = DURATIONS[tr];
  }

  private settleRest(zone: ShipZone, viewOverride?: ZoneViewMode): void {
    const s = this.state;
    s.zone = zone; s.transition = 'IDLE'; s.busy = false; s.progress = 1;
    s.cabinMix = restCabinMix(zone); s.irisOpen01 = restIrisOpen(zone);
    s.flightLocked = zone !== 'SEATED_PILOT';
    s.viewMode = zone === 'SEATED_PILOT' ? '1p' : (viewOverride ?? this.preferredView);
    s.eyeX = EYE_REST_X; s.eyeY = EYE_REST_Y; s.eyeZ = EYE_REST_Z;
    s.lookYaw = zone === 'CHARGING_RECLINER' ? RECLINER_YAW : 0;
    s.lookPitch = zone === 'CHARGING_RECLINER' ? RECLINER_PITCH : 0;
  }

  requestZone(target: ShipZone): boolean {
    const s = this.state;
    if (s.busy || s.zone === target) return false;
    this.queuedZone = null;

    if (s.zone === 'SEATED_PILOT') {
      if (target === 'EVA_TETHER') this.queuedZone = 'EVA_TETHER';
      this.startTransition('GETTING_UP', 'CHARGING_RECLINER');
      return true;
    }
    if (s.zone === 'CHARGING_RECLINER') {
      if (target === 'SEATED_PILOT') {
        s.viewMode = '1p';
        this.startTransition('SEATING', 'SEATED_PILOT');
      } else {
        this.startTransition('HATCH_EGRESS', 'EVA_TETHER');
      }
      return true;
    }
    if (s.zone === 'EVA_TETHER') {
      if (target === 'SEATED_PILOT') this.queuedZone = 'SEATED_PILOT';
      this.startTransition('HATCH_INGRESS', 'CHARGING_RECLINER');
      return true;
    }
    return false;
  }

  setZoneInstant(zone: ShipZone, viewMode?: ZoneViewMode): void {
    this.queuedZone = null;
    this.targetZone = zone;
    this.trElapsed = 0;
    if (zone !== 'SEATED_PILOT' && viewMode) this.preferredView = viewMode;
    this.settleRest(zone, viewMode);
  }

  setViewMode(mode: ZoneViewMode): ZoneViewMode {
    if (this.state.zone === 'SEATED_PILOT') {
      this.state.viewMode = '1p';
      return '1p';
    }
    this.preferredView = mode;
    this.state.viewMode = mode;
    return mode;
  }

  toggleViewMode(): ZoneViewMode {
    return this.setViewMode(this.state.viewMode === '1p' ? '3p' : '1p');
  }

  step(rawDt: number): ZoneChoreographyState {
    const s = this.state;
    if (s.transition === 'IDLE') return s;

    const dt = rawDt > 0 ? (rawDt > 0.05 ? 0.05 : rawDt) : 0;
    this.trElapsed += dt;
    const p = clamp01(this.trElapsed / this.trDuration);
    s.progress = p;

    const tr = s.transition;
    const h = smoothstep01(p);
    if (tr === 'GETTING_UP' || tr === 'SEATING') {
      const up = tr === 'GETTING_UP';
      const arch = hump(p);
      s.cabinMix = up ? 0.45 + 0.55 * h : 1.0 - 0.55 * h;
      s.irisOpen01 = 0;
      s.eyeX = EYE_REST_X + (up ? 0.08 : 0.06) * arch;
      s.eyeY = EYE_REST_Y + (up ? 0.16 : 0.14) * arch;
      s.eyeZ = EYE_REST_Z + (up ? 0.42 : 0.36) * arch;
      s.lookYaw = up ? hermite(0, 0, RECLINER_YAW, 0, p) : hermite(RECLINER_YAW, 0, 0, 0, p);
      s.lookPitch = up ? hermite(0, 0, RECLINER_PITCH, 0, p) : hermite(RECLINER_PITCH, 0, 0, 0, p);
    } else {
      const egress = tr === 'HATCH_EGRESS';
      const dive = hump(p);
      s.cabinMix = egress ? 1.0 - h : h;
      // Iris opens fully mid-transit, then settles at 0.25 tether crack (EVA) or 0.0 sealed (cabin).
      s.irisOpen01 = p < 0.45
        ? hermite(egress ? 0.0 : 0.25, 0, 1.0, 0, p / 0.45)
        : hermite(1.0, 0, egress ? 0.25 : 0.0, 0, (p - 0.45) / 0.55);
      s.eyeX = EYE_REST_X;
      s.eyeY = EYE_REST_Y - (egress ? 0.56 : 0.52) * dive;
      s.eyeZ = EYE_REST_Z + (egress ? 1.55 : 1.48) * dive;
      s.lookYaw = egress ? hermite(RECLINER_YAW, 0, 0, 0, p) : hermite(0, 0, RECLINER_YAW, 0, p);
      s.lookPitch = (egress ? hermite(RECLINER_PITCH, 0, 0, 0, p) : hermite(0, 0, RECLINER_PITCH, 0, p)) - (egress ? 0.65 : 0.60) * dive;
    }

    if (p >= 1) {
      const landed = this.targetZone;
      const queued = this.queuedZone;
      this.queuedZone = null;
      if (queued && queued !== landed) {
        s.zone = landed;
        if (landed === 'CHARGING_RECLINER' && queued === 'EVA_TETHER') {
          this.startTransition('HATCH_EGRESS', 'EVA_TETHER');
          return s;
        }
        if (landed === 'CHARGING_RECLINER' && queued === 'SEATED_PILOT') {
          s.viewMode = '1p';
          this.startTransition('SEATING', 'SEATED_PILOT');
          return s;
        }
      }
      this.settleRest(landed);
    }
    return s;
  }
}

export function createZoneChoreography(): ZoneChoreography {
  return new ZoneChoreography();
}
