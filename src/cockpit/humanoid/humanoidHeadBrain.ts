import * as THREE from 'three';
import {
  HUMANOID_COLORS,
  HUMANOID_WIRE_COUNT,
  HumanoidPartBuilder,
  composeTRS,
  type HumanoidMaterialSpec,
} from './humanoidPalette';
import {
  bakeCavityAo,
  createBeveledPlate,
  createLatheShell,
  createLoftedLimb,
  createSculptedTube,
  ensureOutwardWinding,
} from './humanoidSculpt';

const HY = 0.770;
const HZ = 0.008;
const ORIG = new THREE.Vector3(0, 0, 0);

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

  // Tapered neck collar & seal flange bridging torso column into helmet jaw.
  b.add(createLoftedLimb([
    { y: -0.018, rx: 0.066, rz: 0.068, sq: 2.2 },
    { y: 0.000, rx: 0.060, rz: 0.062, sq: 2.1 },
    { y: 0.018, rx: 0.056, rz: 0.058, sq: 2.0 },
  ], 12, { aoStrength: 0.25 }), C.gunmetal_clean, partId, composeTRS(0, 0.654, HZ - 0.008));
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.060, 0.007, 4, 14), 0.18), C.steel_satin, partId, composeTRS(0, 0.668, HZ - 0.006, Math.PI * 0.5, 0, 0));

  // Sculpted lower cranial helmet shell via elliptical lathe.
  b.add(createLatheShell([
    [0.052, -0.095], [0.074, -0.082], [0.091, -0.056],
    [0.100, -0.028], [0.104, -0.002], [0.101, 0.014],
  ], 16, 0, Math.PI * 2, 0.99, 1.06, 0.26, ORIG), C.gunmetal_clean, partId, composeTRS(0, HY + 0.002, HZ - 0.005));

  // Sculpted jaw guard + copper chin vent.
  b.add(createBeveledPlate(0.084, 0.029, 0.050, 0.006, 0.010, 0.84, -3.5, 1, 0.24), C.titanium_dark, partId, composeTRS(0, 0.680, HZ + 0.056, 0.22, 0, 0));
  b.add(createBeveledPlate(0.044, 0.010, 0.014, 0.002, 0.003, 0.88, -2.5, 0, 0.18), C.copper, partId, composeTRS(0, 0.674, HZ + 0.081, 0.22, 0, 0));

  // Cranial bezel rings sealing the frosted Glass_Dome rim.
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.101, 0.0095, 4, 16), 0.22), C.titanium_dark, partId, composeTRS(0, 0.774, HZ - 0.004, Math.PI * 0.5, 0, 0, 1.0, 1.07, 1.0));
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.097, 0.0038, 4, 16), 0.16), C.steel_satin, partId, composeTRS(0, 0.783, HZ - 0.004, Math.PI * 0.5, 0, 0, 1.0, 1.07, 1.0));

  // Contoured cheek armor flanks framing the curved visor.
  for (const s of [-1, 1] as const) {
    b.add(createBeveledPlate(0.028, 0.090, 0.068, 0.005, 0.009, 0.82, -1.8, 1, 0.24), C.titanium_dark, partId, composeTRS(s * 0.091, 0.728, HZ + 0.018, 0.06, s * 0.26, -s * 0.15));
    b.add(createBeveledPlate(0.009, 0.052, 0.036, 0.002, 0.004, 0.78, 0, 0, 0.16), C.steel_satin, partId, composeTRS(s * 0.104, 0.726, HZ + 0.026, 0.06, s * 0.26, -s * 0.15));
  }

  // Sculpted forward brow visor arch + gold crest + rear occiput cap.
  b.add(createBeveledPlate(0.148, 0.019, 0.042, 0.004, 0.008, 0.86, -4.8, 1, 0.22), C.steel_satin, partId, composeTRS(0, 0.789, HZ + 0.074, -0.22, 0, 0));
  b.add(createBeveledPlate(0.068, 0.008, 0.018, 0.002, 0.003, 0.76, -3.5, 0, 0.14), C.gold, partId, composeTRS(0, 0.793, HZ + 0.093, -0.22, 0, 0));
  b.add(createLatheShell([
    [0.088, -0.040], [0.096, -0.014], [0.096, 0.016], [0.085, 0.044],
  ], 10, Math.PI * 0.56, Math.PI * 0.88, 0.96, 1.04, 0.24, ORIG), C.titanium_dark, partId, composeTRS(0, HY + 0.002, HZ - 0.008));

  // Contoured curved dark visor (Face_Screen).
  b.add(createLatheShell([
    [0.078, -0.052], [0.090, -0.026], [0.095, 0.000], [0.092, 0.026], [0.080, 0.048],
  ], 14, -Math.PI * 0.42, Math.PI * 0.84, 0.95, 1.00, 0.10, ORIG), C.visor_clean, partId, composeTRS(0, 0.746, HZ + 0.012));

  // Dual amber optical eyes + machined aperture rings + sculpted mouth slit.
  for (const s of [-1, 1] as const) {
    b.add(bakeCavityAo(ensureOutwardWinding(new THREE.CylinderGeometry(0.014, 0.016, 0.007, 8)), 0.18), C.steel, partId, composeTRS(s * 0.035, 0.754, HZ + 0.092, Math.PI * 0.5, s * 0.34, 0));
    b.add(new THREE.CylinderGeometry(0.011, 0.011, 0.007, 8), C.eye, partId, composeTRS(s * 0.0355, 0.754, HZ + 0.094, Math.PI * 0.5, s * 0.34, 0));
  }
  b.add(createBeveledPlate(0.044, 0.006, 0.007, 0.0015, 0.002, 0.92, -3.0, 0, 0.05), C.amber, partId, composeTRS(0, 0.706, HZ + 0.084, 0.38, 0, 0));
  for (const s of [-1, 1] as const) {
    b.add(createBeveledPlate(0.012, 0.0045, 0.006, 0.001, 0.0015, 0.85, 0, 0, 0.05), C.eye, partId, composeTRS(s * 0.029, 0.709, HZ + 0.080, 0.36, s * 0.32, 0));
  }
}

function appendEarAndRearUnits(b: HumanoidPartBuilder, partId: number): void {
  const C = HUMANOID_COLORS;

  // Dual stepped chamfered Ear_Units with gold/copper acoustic rings.
  for (const s of [-1, 1] as const) {
    b.add(createLatheShell([
      [0.038, -0.012], [0.037, -0.004], [0.033, 0.008], [0.025, 0.014], [0.002, 0.014],
    ], 10, 0, Math.PI * 2, 1, 1, 0.24), C.gunmetal_clean, partId, composeTRS(s * 0.111, 0.742, HZ - 0.006, 0, 0, -s * Math.PI * 0.5));
    b.add(bakeCavityAo(new THREE.TorusGeometry(0.024, 0.0035, 4, 10), 0.16), C.steel_satin, partId, composeTRS(s * 0.123, 0.742, HZ - 0.006, 0, Math.PI * 0.5, 0));
    b.add(bakeCavityAo(new THREE.TorusGeometry(0.014, 0.0032, 4, 8), 0.12), C.gold, partId, composeTRS(s * 0.125, 0.742, HZ - 0.006, 0, Math.PI * 0.5, 0));
    b.add(new THREE.CylinderGeometry(0.006, 0.008, 0.008, 6), C.copper, partId, composeTRS(s * 0.125, 0.742, HZ - 0.006, 0, 0, -s * Math.PI * 0.5));
    b.add(createBeveledPlate(0.007, 0.034, 0.012, 0.0018, 0.003, 0.72, 0, 0, 0.16), C.steel_satin, partId, composeTRS(s * 0.118, 0.774, HZ - 0.016, -0.22, 0, 0));
  }

  // Rear telemetry lens aperture (Rear_Lens).
  b.add(createLatheShell([
    [0.031, -0.012], [0.029, 0.000], [0.025, 0.012], [0.018, 0.015], [0.002, 0.015],
  ], 10, 0, Math.PI * 2, 1, 1, 0.22), C.steel, partId, composeTRS(0, 0.738, HZ - 0.102, -Math.PI * 0.5, 0, 0));
  b.add(new THREE.CylinderGeometry(0.017, 0.017, 0.008, 8), C.visor_clean, partId, composeTRS(0, 0.738, HZ - 0.116, Math.PI * 0.5, 0, 0));
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.018, 0.0028, 4, 10), 0.14), C.copper, partId, composeTRS(0, 0.738, HZ - 0.118, 0, 0, 0));
  b.add(new THREE.CylinderGeometry(0.007, 0.007, 0.008, 6), C.amber, partId, composeTRS(0, 0.738, HZ - 0.119, Math.PI * 0.5, 0, 0));
}

function appendSplitBrainAndWires(b: HumanoidPartBuilder, partId: number): number {
  const C = HUMANOID_COLORS;

  // Inner cranial deck plate supporting the split-brain cavity.
  b.add(createLoftedLimb([
    { y: -0.006, rx: 0.079, rz: 0.088 },
    { y: 0.006, rx: 0.085, rz: 0.092 },
  ], 12, { aoStrength: 0.28 }), C.gunmetal_clean, partId, composeTRS(0, 0.782, HZ - 0.004));

  // Glowing midline fissure separating the left and right hemispheres.
  b.add(createBeveledPlate(0.008, 0.072, 0.114, 0.002, 0.004, 0.78, 0, 0, 0.04), C.midline_seam_glow, partId, composeTRS(0, 0.832, HZ - 0.006));
  b.add(createBeveledPlate(0.026, 0.022, 0.056, 0.004, 0.006, 0.88, 0, 0, 0.22), C.subbrain_diffuser, partId, composeTRS(0, 0.806, HZ - 0.006));

  // Smooth split-brain hemisphere lobes with multi-tier gyri contours.
  for (const s of [-1, 1] as const) {
    const lx = s * 0.041;
    b.add(bakeCavityAo(new THREE.SphereGeometry(0.044, 9, 6), 0.26), C.subbrain_diffuser, partId, composeTRS(lx, 0.830, HZ - 0.006, 0, 0, 0, 0.88, 1.06, 1.48));
    b.add(bakeCavityAo(new THREE.SphereGeometry(0.028, 7, 4), 0.22), C.steel_satin, partId, composeTRS(s * 0.036, 0.858, HZ + 0.028, 0.2, 0, 0, 0.85, 0.72, 1.15));
    b.add(bakeCavityAo(new THREE.SphereGeometry(0.026, 7, 4), 0.24), C.titanium_dark, partId, composeTRS(s * 0.038, 0.852, HZ - 0.036, -0.2, 0, 0, 0.82, 0.78, 1.12));
    b.add(bakeCavityAo(new THREE.SphereGeometry(0.022, 6, 4), 0.22), C.steel, partId, composeTRS(s * 0.054, 0.820, HZ + 0.012, 0, 0, s * 0.2, 0.72, 0.85, 1.25));
    b.add(bakeCavityAo(new THREE.SphereGeometry(0.020, 6, 4), 0.22), C.titanium_dark, partId, composeTRS(s * 0.052, 0.816, HZ - 0.034, 0, 0, -s * 0.2, 0.74, 0.82, 1.10));

    // Gold/copper beveled neural wafer chips seated along each hemisphere flank.
    b.add(createBeveledPlate(0.020, 0.008, 0.028, 0.0018, 0.003, 0.90, 0, 0, 0.14), C.gold, partId, composeTRS(s * 0.068, 0.798, HZ + 0.024, 0.12, s * 0.22, -s * 0.35));
    b.add(createBeveledPlate(0.018, 0.008, 0.024, 0.0018, 0.003, 0.90, 0, 0, 0.14), C.copper, partId, composeTRS(s * 0.064, 0.796, HZ - 0.032, -0.10, -s * 0.20, -s * 0.32));
    b.add(createBeveledPlate(0.014, 0.007, 0.018, 0.0015, 0.0025, 0.86, 0, 0, 0.12), C.gold, partId, composeTRS(s * 0.028, 0.880, HZ + 0.002, 0.08, 0, -s * 0.42));
  }

  // EXACTLY 27 smooth 10x6 TubeGeometry sub-brain wires: 12 paired arcs + 3 midline bridges.
  let wireCount = 0;
  for (const s of [-1, 1] as const) {
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const zBase = -0.058 + t * 0.116;
      const archH = 0.826 + Math.sin(t * Math.PI) * 0.056 + (i % 3) * 0.005;
      const xOuter = s * (0.048 + Math.sin(t * Math.PI * 0.9 + 0.2) * 0.026 + (i % 2) * 0.007);
      const xInner = s * (0.010 + (i % 3) * 0.005);
      const zSwing = zBase + (i % 2 === 0 ? 0.016 : -0.016);
      const radius = 0.0026 + (i % 3) * 0.0005;
      const mat = WIRE_PALETTE[(i + (s > 0 ? 3 : 0)) % WIRE_PALETTE.length];
      b.add(createSculptedTube([
        new THREE.Vector3(xInner, 0.792 + (i % 2) * 0.008, HZ + zBase * 0.78),
        new THREE.Vector3(xOuter * 0.82, archH, HZ + zSwing * 0.88),
        new THREE.Vector3(xOuter, 0.822 + Math.cos(t * Math.PI * 2) * 0.014, HZ + zBase),
        new THREE.Vector3(s * 0.064, 0.790, HZ + zBase * 0.72),
      ], 10, radius, 6, 0.14), mat, partId);
      wireCount++;
    }
  }

  for (let m = 0; m < 3; m++) {
    const zm = -0.036 + m * 0.036;
    const archY = 0.858 + (m === 1 ? 0.020 : 0.004);
    const mat = WIRE_PALETTE[(m * 2 + 5) % WIRE_PALETTE.length];
    b.add(createSculptedTube([
      new THREE.Vector3(-0.044, 0.818, HZ + zm),
      new THREE.Vector3(-0.016, archY, HZ + zm + 0.008),
      new THREE.Vector3(0.016, archY, HZ + zm - 0.008),
      new THREE.Vector3(0.044, 0.818, HZ + zm),
    ], 10, 0.0030, 6, 0.14), mat, partId);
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

  // Smooth 24x12 frosted Glass_Dome crowns at y = 0.785 + 0.130 = 0.915 m (3.00 ft).
  const maxTheta = Math.PI * 0.56;
  const cosBase = Math.cos(maxTheta);
  const domePts: [number, number][] = [];
  for (let i = 0; i <= 12; i++) {
    const theta = maxTheta * (1 - i / 12);
    const r = i === 12 ? 0 : Math.max(Math.sin(theta) * 0.104, 0.0002);
    const y = ((Math.cos(theta) - cosBase) / (1 - cosBase)) * 0.130;
    domePts.push([r, y]);
  }
  glass.add(
    createLatheShell(domePts, 24, 0, Math.PI * 2, 0.99, 1.07, 0.0, ORIG),
    HUMANOID_COLORS.glass_dome,
    partId,
    composeTRS(0, 0.785, HZ - 0.004),
  );

  return wireCount;
}
