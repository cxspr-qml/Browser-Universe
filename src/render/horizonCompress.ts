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
 * Logarithmic C1 radial compression preserving exact angular diameter.
 * r <= D0 (8000): identity. r > D0: D0 + L * log1p((r - D0) / L) with L = 12000.
 * Keeps 20,000,000 u inside camera far = 100,000 u with strong 24-bit depth margin.
 */
export function compressDistance(r: number): number {
  if (!Number.isFinite(r) || r <= 0) return 0;
  if (r <= HORIZON_D0) return r;
  return HORIZON_D0 + HORIZON_L * Math.log1p((r - HORIZON_D0) / HORIZON_L);
}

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
  out.trueDist = r;
  if (!Number.isFinite(r) || r <= 1e-4 || r <= HORIZON_D0) {
    out.rx = dx;
    out.ry = dy;
    out.rz = dz;
    out.renderDist = Number.isFinite(r) ? r : 0;
    out.scale = 1;
    return out;
  }
  const rc = compressDistance(r);
  const s = rc / r;
  out.rx = dx * s;
  out.ry = dy * s;
  out.rz = dz * s;
  out.renderDist = rc;
  out.scale = s;
  return out;
}
