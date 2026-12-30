import { HORIZON_D0, HORIZON_L } from '../sim/constants';

export { HORIZON_D0, HORIZON_L };

export interface CompressedPoint {
  rx: number;
  ry: number;
  rz: number;
  trueDist: number;
  renderDist: number;
  scale: number;
}

/**
 * Logarithmic C1 radial compression preserving exact angular diameter 2*asin(R/d).
 * For r <= HORIZON_D0 (8000): identity (scale = 1, zero premature shrinkage).
 * For r > HORIZON_D0: rc = D0 + L * log1p((r - D0) / L), uniform scale s = rc / r,
 * so (R * s) / rc === R / r identically even at close stellar hover (d = 1.001 * R).
 * Even at R = 120,000 u and d = 1.001 * R, near limb rc - R*s >= 36 u (>> SPACE_NEAR = 1.2)
 * and far limb rc + R*s <= 72,100 u (<< SPACE_FAR = 100,000).
 */
export function compressDistance(r: number): number {
  if (!Number.isFinite(r) || r <= 0) return 0;
  if (r <= HORIZON_D0) return r;
  return HORIZON_D0 + HORIZON_L * Math.log1p((r - HORIZON_D0) / HORIZON_L);
}

/**
 * Projects a float64 world-space point into compressed camera-relative space.
 * Caller supplies `out` to guarantee zero per-frame allocations.
 */
export function compressWorldToCamera(
  wx: number,
  wy: number,
  wz: number,
  camX: number,
  camY: number,
  camZ: number,
  out: CompressedPoint
): CompressedPoint {
  const dx = wx - camX;
  const dy = wy - camY;
  const dz = wz - camZ;
  const r = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(r) || r <= 1e-4) {
    out.rx = Number.isFinite(dx) ? dx : 0;
    out.ry = Number.isFinite(dy) ? dy : 0;
    out.rz = Number.isFinite(dz) ? dz : 0;
    out.trueDist = Number.isFinite(r) && r > 0 ? r : 0;
    out.renderDist = out.trueDist;
    out.scale = 1;
    return out;
  }
  out.trueDist = r;
  if (r <= HORIZON_D0) {
    out.rx = dx;
    out.ry = dy;
    out.rz = dz;
    out.renderDist = r;
    out.scale = 1;
    return out;
  }
  const rc = compressDistance(r);
  const s = Math.min(1, rc / r);
  out.rx = dx * s;
  out.ry = dy * s;
  out.rz = dz * s;
  out.renderDist = rc;
  out.scale = s;
  return out;
}
