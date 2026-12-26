export const HORIZON_D0 = 4000;
export const HORIZON_L = 32000;

export interface CompressedPoint {
  rx: number;
  ry: number;
  rz: number;
  trueDist: number;
  renderDist: number;
  scale: number;
}

/**
 * C1-continuous radial horizon compression preserving exact angular diameter.
 * For d <= D0: identity (d_c = d, scale = 1).
 * For d > D0:  d_c = D0 + L * (d - D0) / ((d - D0) + L), scale = d_c / d.
 * Max asymptotic distance = D0 + L = 36,000 u (safely inside camera far = 45,000 u).
 */
export function compressDistance(d: number): number {
  if (d <= HORIZON_D0) return d;
  const excess = d - HORIZON_D0;
  return HORIZON_D0 + (HORIZON_L * excess) / (excess + HORIZON_L);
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
  const d = Math.hypot(dx, dy, dz);
  out.trueDist = d;
  if (d <= HORIZON_D0 || d <= 0.0001) {
    out.rx = dx;
    out.ry = dy;
    out.rz = dz;
    out.renderDist = d;
    out.scale = 1;
    return out;
  }
  const dc = compressDistance(d);
  const s = dc / d;
  out.rx = dx * s;
  out.ry = dy * s;
  out.rz = dz * s;
  out.renderDist = dc;
  out.scale = s;
  return out;
}
