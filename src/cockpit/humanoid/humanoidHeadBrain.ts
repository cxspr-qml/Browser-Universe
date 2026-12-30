import * as THREE from 'three';
import {
  HUMANOID_COLORS,
  HUMANOID_WIRE_COUNT,
  HumanoidPartBuilder,
  composeTRS,
  type HumanoidMaterialSpec,
} from './humanoidPalette';

const HY = 0.770;
const HZ = 0.008;

const WIRE_PALETTE: readonly HumanoidMaterialSpec[] = [
  HUMANOID_COLORS.purple,
  HUMANOID_COLORS.green,
  HUMANOID_COLORS.orange,
  HUMANOID_COLORS.magenta,
  HUMANOID_COLORS.red,
  HUMANOID_COLORS.crimson_vessel,
  HUMANOID_COLORS.rose_vessel,
  HUMANOID_COLORS.coral_nerve,
];

function appendHelmetAndFace(b: HumanoidPartBuilder, partId: number): void {
  const C = HUMANOID_COLORS;

  // Neck collar ring & rear cradle flange bridging torso neck into jaw.
  b.add(new THREE.CylinderGeometry(0.056, 0.064, 0.032, 10), C.gunmetal_clean, partId, composeTRS(0, 0.654, HZ - 0.008));
  b.add(new THREE.TorusGeometry(0.060, 0.008, 4, 10), C.steel_satin, partId, composeTRS(0, 0.668, HZ - 0.006, Math.PI * 0.5, 0, 0));

  // Lower cranial shell & jaw guard.
  b.add(
    new THREE.SphereGeometry(0.103, 10, 6, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.44),
    C.gunmetal_clean,
    partId,
    composeTRS(0, HY + 0.010, HZ - 0.006, 0.08, 0, 0, 1.0, 1.06, 1.04),
  );
  b.add(new THREE.BoxGeometry(0.086, 0.028, 0.056), C.titanium_dark, partId, composeTRS(0, 0.680, HZ + 0.056, 0.24, 0, 0));
  b.add(new THREE.BoxGeometry(0.044, 0.010, 0.014), C.copper, partId, composeTRS(0, 0.674, HZ + 0.083, 0.24, 0, 0));

  // Cranial bezel ring sealing the base of the frosted glass dome.
  b.add(new THREE.TorusGeometry(0.101, 0.010, 4, 12), C.titanium_dark, partId, composeTRS(0, 0.774, HZ - 0.004, Math.PI * 0.5, 0, 0, 1.0, 1.07, 1.0));
  b.add(new THREE.TorusGeometry(0.097, 0.004, 4, 12), C.steel_satin, partId, composeTRS(0, 0.783, HZ - 0.004, Math.PI * 0.5, 0, 0, 1.0, 1.07, 1.0));

  // Cheek armor flanks framing the curved visor.
  for (const s of [-1, 1] as const) {
    b.add(new THREE.BoxGeometry(0.026, 0.092, 0.072), C.titanium_dark, partId, composeTRS(s * 0.092, 0.728, HZ + 0.018, 0.06, s * 0.24, -s * 0.14));
    b.add(new THREE.BoxGeometry(0.008, 0.052, 0.036), C.steel_satin, partId, composeTRS(s * 0.104, 0.726, HZ + 0.026, 0.06, s * 0.24, -s * 0.14));
  }

  // Forward brow arch & rear occiput armor cap.
  b.add(new THREE.BoxGeometry(0.148, 0.018, 0.044), C.steel_satin, partId, composeTRS(0, 0.790, HZ + 0.072, -0.22, 0, 0));
  b.add(new THREE.BoxGeometry(0.068, 0.007, 0.018), C.gold, partId, composeTRS(0, 0.794, HZ + 0.092, -0.22, 0, 0));
  b.add(
    new THREE.SphereGeometry(0.096, 8, 4, Math.PI * 0.55, Math.PI * 0.90, Math.PI * 0.30, Math.PI * 0.42),
    C.titanium_dark,
    partId,
    composeTRS(0, HY + 0.002, HZ - 0.008, 0, Math.PI * 0.5, 0, 0.94, 1.0, 1.0),
  );

  // Curved dark visor (Face_Screen).
  b.add(
    new THREE.SphereGeometry(0.092, 10, 5, -Math.PI * 0.42, Math.PI * 0.84, Math.PI * 0.26, Math.PI * 0.46),
    C.visor_clean,
    partId,
    composeTRS(0, 0.748, HZ + 0.010, 0, Math.PI * 0.5, 0, 0.94, 0.82, 0.98),
  );

  // Dual amber optical eyes + inner aperture ring + mouth slit bar (Eyes_Mouth).
  for (const s of [-1, 1] as const) {
    b.add(new THREE.CylinderGeometry(0.014, 0.015, 0.006, 8), C.steel, partId, composeTRS(s * 0.035, 0.754, HZ + 0.092, Math.PI * 0.5, s * 0.34, 0));
    b.add(new THREE.CylinderGeometry(0.011, 0.011, 0.006, 8), C.eye, partId, composeTRS(s * 0.0355, 0.754, HZ + 0.094, Math.PI * 0.5, s * 0.34, 0));
  }
  b.add(new THREE.BoxGeometry(0.044, 0.006, 0.006), C.amber, partId, composeTRS(0, 0.706, HZ + 0.084, 0.38, 0, 0));
  for (const s of [-1, 1] as const) {
    b.add(new THREE.BoxGeometry(0.012, 0.004, 0.006), C.eye, partId, composeTRS(s * 0.029, 0.709, HZ + 0.080, 0.36, s * 0.32, 0));
  }
}

function appendEarAndRearUnits(b: HumanoidPartBuilder, partId: number): void {
  const C = HUMANOID_COLORS;

  // Dual chamfered Ear_Units with gold/copper acoustic rings.
  for (const s of [-1, 1] as const) {
    b.add(new THREE.CylinderGeometry(0.034, 0.038, 0.024, 8), C.gunmetal_clean, partId, composeTRS(s * 0.111, 0.742, HZ - 0.006, 0, 0, s * Math.PI * 0.5));
    b.add(new THREE.CylinderGeometry(0.024, 0.026, 0.028, 8), C.steel_satin, partId, composeTRS(s * 0.116, 0.742, HZ - 0.006, 0, 0, s * Math.PI * 0.5));
    b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.031, 6), C.gold, partId, composeTRS(s * 0.118, 0.742, HZ - 0.006, 0, 0, s * Math.PI * 0.5));
    b.add(new THREE.CylinderGeometry(0.006, 0.008, 0.034, 6), C.copper, partId, composeTRS(s * 0.119, 0.742, HZ - 0.006, 0, 0, s * Math.PI * 0.5));
    b.add(new THREE.BoxGeometry(0.006, 0.034, 0.012), C.steel_satin, partId, composeTRS(s * 0.118, 0.774, HZ - 0.016, -0.22, 0, 0));
  }

  // Rear telemetry lens aperture (Rear_Lens).
  b.add(new THREE.CylinderGeometry(0.026, 0.030, 0.026, 8), C.steel, partId, composeTRS(0, 0.738, HZ - 0.102, Math.PI * 0.5, 0, 0));
  b.add(new THREE.CylinderGeometry(0.018, 0.018, 0.028, 8), C.visor_clean, partId, composeTRS(0, 0.738, HZ - 0.105, Math.PI * 0.5, 0, 0));
  b.add(new THREE.TorusGeometry(0.019, 0.003, 4, 8), C.copper, partId, composeTRS(0, 0.738, HZ - 0.118, 0, 0, 0));
  b.add(new THREE.CylinderGeometry(0.007, 0.007, 0.008, 6), C.amber, partId, composeTRS(0, 0.738, HZ - 0.118, Math.PI * 0.5, 0, 0));
}

function appendSplitBrainAndWires(b: HumanoidPartBuilder, partId: number): number {
  const C = HUMANOID_COLORS;

  // Inner cranial deck plate supporting the split-brain cavity.
  b.add(new THREE.CylinderGeometry(0.088, 0.082, 0.012, 10), C.gunmetal_clean, partId, composeTRS(0, 0.782, HZ - 0.004, 0, 0, 0, 0.96, 1.0, 1.05));

  // Glowing midline fissure separating the left and right hemispheres.
  b.add(new THREE.BoxGeometry(0.007, 0.072, 0.118), C.midline_seam_glow, partId, composeTRS(0, 0.832, HZ - 0.006));
  b.add(new THREE.BoxGeometry(0.026, 0.022, 0.056), C.subbrain_diffuser, partId, composeTRS(0, 0.806, HZ - 0.006));

  // Left & right convoluted split-brain lobes (multi-tier gyri clusters).
  for (const s of [-1, 1] as const) {
    const lx = s * 0.041;
    b.add(new THREE.SphereGeometry(0.044, 8, 5), C.subbrain_diffuser, partId, composeTRS(lx, 0.830, HZ - 0.006, 0, 0, 0, 0.88, 1.06, 1.48));
    b.add(new THREE.SphereGeometry(0.028, 6, 4), C.steel_satin, partId, composeTRS(s * 0.036, 0.858, HZ + 0.028, 0.2, 0, 0, 0.85, 0.72, 1.15));
    b.add(new THREE.SphereGeometry(0.026, 6, 4), C.titanium_dark, partId, composeTRS(s * 0.038, 0.852, HZ - 0.036, -0.2, 0, 0, 0.82, 0.78, 1.12));
    b.add(new THREE.SphereGeometry(0.022, 5, 3), C.steel, partId, composeTRS(s * 0.054, 0.820, HZ + 0.012, 0, 0, s * 0.2, 0.72, 0.85, 1.25));
    b.add(new THREE.SphereGeometry(0.020, 5, 3), C.titanium_dark, partId, composeTRS(s * 0.052, 0.816, HZ - 0.034, 0, 0, -s * 0.2, 0.74, 0.82, 1.10));

    // Gold/copper neural wafer chips seated along each hemisphere flank.
    b.add(new THREE.BoxGeometry(0.020, 0.008, 0.028), C.gold, partId, composeTRS(s * 0.068, 0.798, HZ + 0.024, 0.12, s * 0.22, -s * 0.35));
    b.add(new THREE.BoxGeometry(0.018, 0.008, 0.024), C.copper, partId, composeTRS(s * 0.064, 0.796, HZ - 0.032, -0.10, -s * 0.20, -s * 0.32));
    b.add(new THREE.BoxGeometry(0.014, 0.007, 0.018), C.gold, partId, composeTRS(s * 0.028, 0.880, HZ + 0.002, 0.08, 0, -s * 0.42));
  }

  // Exact 27 sub-brain wires/vessels: 12 paired hemisphere arcs + 3 midline bridges.
  let wireCount = 0;
  for (const s of [-1, 1] as const) {
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const zBase = -0.058 + t * 0.116;
      const archH = 0.826 + Math.sin(t * Math.PI) * 0.056 + (i % 3) * 0.005;
      const xOuter = s * (0.048 + Math.sin(t * Math.PI * 0.9 + 0.2) * 0.026 + (i % 2) * 0.007);
      const xInner = s * (0.010 + (i % 3) * 0.005);
      const zSwing = zBase + (i % 2 === 0 ? 0.016 : -0.016);
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(xInner, 0.792 + (i % 2) * 0.008, HZ + zBase * 0.78),
        new THREE.Vector3(xOuter * 0.82, archH, HZ + zSwing * 0.88),
        new THREE.Vector3(xOuter, 0.822 + Math.cos(t * Math.PI * 2) * 0.014, HZ + zBase),
        new THREE.Vector3(s * 0.064, 0.790, HZ + zBase * 0.72),
      ]);
      const radius = 0.0026 + (i % 3) * 0.0005;
      const mat = WIRE_PALETTE[(i + (s > 0 ? 3 : 0)) % WIRE_PALETTE.length];
      b.add(new THREE.TubeGeometry(curve, 5, radius, 3, false), mat, partId);
      wireCount++;
    }
  }

  for (let m = 0; m < 3; m++) {
    const zm = -0.036 + m * 0.036;
    const archY = 0.858 + (m === 1 ? 0.020 : 0.004);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.044, 0.818, HZ + zm),
      new THREE.Vector3(-0.016, archY, HZ + zm + 0.008),
      new THREE.Vector3(0.016, archY, HZ + zm - 0.008),
      new THREE.Vector3(0.044, 0.818, HZ + zm),
    ]);
    const mat = WIRE_PALETTE[(m * 2 + 5) % WIRE_PALETTE.length];
    b.add(new THREE.TubeGeometry(curve, 5, 0.0030, 3, false), mat, partId);
    wireCount++;
  }

  if (wireCount !== HUMANOID_WIRE_COUNT) {
    throw new Error(`Expected ${HUMANOID_WIRE_COUNT} sub-brain wires, built ${wireCount}`);
  }
  return wireCount;
}

export function appendHeadAndBrain(
  opaque: HumanoidPartBuilder,
  glass: HumanoidPartBuilder,
  partId: number,
): number {
  appendHelmetAndFace(opaque, partId);
  appendEarAndRearUnits(opaque, partId);
  const wireCount = appendSplitBrainAndWires(opaque, partId);

  // Frosted Glass_Dome crowns at y = 0.785 + 0.104 * 1.25 = 0.915 m (3.00 ft).
  glass.add(
    new THREE.SphereGeometry(0.104, 16, 7, 0, Math.PI * 2, 0, Math.PI * 0.56),
    HUMANOID_COLORS.glass_dome,
    partId,
    composeTRS(0, 0.785, HZ - 0.004, 0, 0, 0, 0.99, 1.25, 1.07),
  );

  return wireCount;
}
