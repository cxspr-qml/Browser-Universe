export const KM_PER_U = 299792.458 / 606060.61;
const C_U_PER_S = 606060.61;

const MS_TO_KMS_UP = 1000;
const MS_TO_KMS_DOWN = 900;
const KMS_TO_C_UP = 3000;
const KMS_TO_C_DOWN = 2550;
const GAMMA_SHOW_BETA = 0.05;
const GAMMA_HIDE_BETA = 0.04;
const UNIT_DWELL_MS = 150;

export type SpeedUnit = 'm/s' | 'km/s' | 'c';

export interface SpeedReadout {
  valueStr: string;
  unit: SpeedUnit;
  fullText: string;
  beta: number;
  showGamma: boolean;
  gamma: number;
  properTimeRate: number;
}

export function createSpeedReadout(): SpeedReadout {
  return { valueStr: '0', unit: 'm/s', fullText: '0 m/s', beta: 0, showGamma: false, gamma: 1, properTimeRate: 1 };
}

export function computeGamma(beta: number): number {
  if (!Number.isFinite(beta)) return 1;
  const b = Math.max(0, Math.min(0.9999, beta));
  return 1 / Math.sqrt((1 - b) * (1 + b));
}

function formatUnitValue(unit: SpeedUnit, speedMS: number, speedKmS: number, beta: number): string {
  if (unit === 'c') return beta.toFixed(3);
  if (unit === 'km/s') {
    return speedKmS < 10 ? speedKmS.toFixed(2) : speedKmS < 100 ? speedKmS.toFixed(1) : Math.round(speedKmS).toString();
  }
  return speedMS >= 0.05 && speedMS < 10 ? speedMS.toFixed(1) : Math.round(speedMS).toString();
}

function joinFullText(valueStr: string, unit: SpeedUnit): string {
  return unit === 'c' ? `${valueStr}c` : `${valueStr} ${unit}`;
}

export class SpeedUnitFormatter {
  private unit: SpeedUnit = 'm/s';
  private showGamma = false;
  private lastUnitChangeMs = -Infinity;
  private initialized = false;

  reset(): void {
    this.unit = 'm/s'; this.showGamma = false; this.lastUnitChangeMs = -Infinity; this.initialized = false;
  }

  private resolveTargetUnit(speedMS: number, speedKmS: number): SpeedUnit {
    if (this.unit === 'c') return speedKmS >= KMS_TO_C_DOWN ? 'c' : speedMS >= MS_TO_KMS_DOWN ? 'km/s' : 'm/s';
    if (this.unit === 'km/s') return speedKmS >= KMS_TO_C_UP ? 'c' : speedMS >= MS_TO_KMS_DOWN ? 'km/s' : 'm/s';
    return speedKmS >= KMS_TO_C_UP ? 'c' : speedMS >= MS_TO_KMS_UP ? 'km/s' : 'm/s';
  }

  format(speedU: number, nowMs: number, out: SpeedReadout): SpeedReadout {
    const s = Number.isFinite(speedU) && speedU > 0 ? speedU : 0;
    const speedKmS = s * KM_PER_U, speedMS = speedKmS * 1000, beta = Math.min(0.9999, s / C_U_PER_S);
    const nextUnit = this.resolveTargetUnit(speedMS, speedKmS);
    if (!this.initialized) {
      this.unit = nextUnit; this.showGamma = beta >= GAMMA_SHOW_BETA; this.lastUnitChangeMs = nowMs; this.initialized = true;
    } else {
      if (nowMs < this.lastUnitChangeMs) this.lastUnitChangeMs = nowMs;
      if (nextUnit !== this.unit && nowMs - this.lastUnitChangeMs >= UNIT_DWELL_MS) {
        this.unit = nextUnit; this.lastUnitChangeMs = nowMs;
      }
      if (this.showGamma && beta < GAMMA_HIDE_BETA) this.showGamma = false;
      else if (!this.showGamma && beta >= GAMMA_SHOW_BETA) this.showGamma = true;
    }
    const valueStr = formatUnitValue(this.unit, speedMS, speedKmS, beta);
    if (valueStr !== out.valueStr || this.unit !== out.unit) {
      out.valueStr = valueStr; out.unit = this.unit; out.fullText = joinFullText(valueStr, this.unit);
    }
    out.beta = beta; out.showGamma = this.showGamma;
    out.properTimeRate = Math.sqrt(Math.max(0, (1 - beta) * (1 + beta)));
    out.gamma = computeGamma(beta);
    return out;
  }
}

export function formatSpeedInstant(speedU: number): string {
  const s = Number.isFinite(speedU) && speedU > 0 ? speedU : 0;
  if (s <= 0) return '0 m/s';
  const speedKmS = s * KM_PER_U, speedMS = speedKmS * 1000, beta = Math.min(0.9999, s / C_U_PER_S);
  const unit: SpeedUnit = speedKmS >= KMS_TO_C_UP ? 'c' : speedMS >= MS_TO_KMS_UP ? 'km/s' : 'm/s';
  return joinFullText(formatUnitValue(unit, speedMS, speedKmS, beta), unit);
}
