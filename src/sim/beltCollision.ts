export interface BeltHit {
  index: number;
  wx: number;
  wy: number;
  wz: number;
  nx: number;
  ny: number;
  nz: number;
  radius: number;
}

export interface BeltQuerySource {
  innerR: number;
  outerR: number;
  thickness: number;
  spinSpeed: number;
  count: number;
  positions: Float32Array;
  scales: Float32Array;
}

const BROADPHASE_MAX_ROCK_R = 160;

// Matches FrostBelt's world rotation (bx*cs - bz*sn, by, bx*sn + bz*cs) using inverse spin
// in belt-local space so collision checks allocate zero objects per frame.
export function checkBeltCollision(
  src: BeltQuerySource,
  simTime: number,
  px: number,
  py: number,
  pz: number,
  shipRadius: number,
  out: BeltHit,
  ignoreIndex = -1
): boolean {
  if (
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(pz) ||
    !Number.isFinite(simTime) ||
    !Number.isFinite(shipRadius)
  ) {
    return false;
  }

  const pad = BROADPHASE_MAX_ROCK_R + Math.max(0, shipRadius);
  if (Math.abs(py) > src.thickness * 0.5 + pad) return false;

  const rSq = px * px + pz * pz;
  const minR = Math.max(0, src.innerR - pad);
  const maxR = src.outerR + pad;
  if (rSq < minR * minR || rSq > maxR * maxR) return false;

  const spin = simTime * src.spinSpeed;
  const cs = Math.cos(spin);
  const sn = Math.sin(spin);
  const lx = px * cs + pz * sn;
  const ly = py;
  const lz = -px * sn + pz * cs;

  const count = Math.min(src.count, src.scales.length, Math.floor(src.positions.length / 3));
  const safeShipR = Math.max(0, shipRadius);
  const pos = src.positions;
  const scl = src.scales;

  for (let i = 0; i < count; i++) {
    if (i === ignoreIndex) continue;
    const radius = scl[i];
    if (radius <= 0) continue;

    const p3 = i * 3;
    const bx = pos[p3];
    const by = pos[p3 + 1];
    const bz = pos[p3 + 2];

    const dx = lx - bx;
    const dy = ly - by;
    const dz = lz - bz;
    const hitR = radius + safeShipR;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq > hitR * hitR) continue;

    let lnx: number;
    let lny: number;
    let lnz: number;
    if (dSq > 1e-12) {
      const inv = 1 / Math.sqrt(dSq);
      lnx = dx * inv;
      lny = dy * inv;
      lnz = dz * inv;
    } else {
      const rLen = Math.hypot(bx, by, bz);
      if (rLen > 1e-6) {
        const inv = 1 / rLen;
        lnx = bx * inv;
        lny = by * inv;
        lnz = bz * inv;
      } else {
        lnx = 0;
        lny = 1;
        lnz = 0;
      }
    }

    out.index = i;
    out.wx = bx * cs - bz * sn;
    out.wy = by;
    out.wz = bx * sn + bz * cs;
    out.nx = lnx * cs - lnz * sn;
    out.ny = lny;
    out.nz = lnx * sn + lnz * cs;
    out.radius = radius;
    return true;
  }

  return false;
}
