import * as THREE from 'three';
import { appendHeadAndBrain } from './humanoidHeadBrain';
import {
  HUMANOID_COLORS,
  HUMANOID_JOINTS,
  HumanoidPartBuilder,
  composeSegment,
  composeTRS,
  type HumanoidMaterialSpec,
} from './humanoidPalette';
import {
  bakeCavityAo,
  createBeveledPlate,
  createLatheShell,
  createLoftedLimb,
  createSculptedTube,
} from './humanoidSculpt';

export interface HumanoidGeometries {
  body1P: THREE.BufferGeometry;
  hands1P: THREE.BufferGeometry;
  legs1P: THREE.BufferGeometry;
  fullOpaque: THREE.BufferGeometry;
  glassShell: THREE.BufferGeometry;
  wireCount: number;
}

const FINGER_X = [-0.021, -0.007, 0.007, 0.021] as const;
const FINGER_SCALE = [0.92, 1.04, 0.96, 0.78] as const;
const ORIG = new THREE.Vector3(0, 0, 0);

function appendUpperArm(b: HumanoidPartBuilder, s: -1 | 1, partId: number, fp: boolean): void {
  const C = HUMANOID_COLORS;
  const sh = new THREE.Vector3(s * HUMANOID_JOINTS.shoulder[0], HUMANOID_JOINTS.shoulder[1], HUMANOID_JOINTS.shoulder[2]);
  const el = new THREE.Vector3(s * HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
  const len = sh.distanceTo(el);
  const seg = composeSegment(sh, el);
  const shX = fp ? sh.x + s * 0.016 : sh.x;

  b.add(bakeCavityAo(new THREE.SphereGeometry(fp ? 0.024 : 0.030, 8, 5), 0.24), C.rubber_joint, partId, composeTRS(shX, sh.y, sh.z));
  b.add(createLatheShell([
    [0.041, -0.010], [0.040, 0.006], [0.033, 0.022], [0.016, 0.033], [0.002, 0.035],
  ], 10, 0, Math.PI * 2, 1.05, 1.12, 0.24, ORIG), C.titanium_dark, partId, composeTRS(sh.x + s * (fp ? 0.028 : 0.020), sh.y + (fp ? -0.002 : 0.002), sh.z, 0, 0, -s * 0.56));
  b.add(createLoftedLimb([
    { y: -len * 0.50, rx: 0.021, rz: 0.023, sq: 2.1 }, { y: -len * 0.26, rx: 0.024, rz: 0.026, sq: 2.2 },
    { y: 0.00, rx: 0.027, rz: 0.029, sq: 2.3 }, { y: len * 0.24, rx: 0.028, rz: 0.030, sq: 2.2 },
    { y: len * 0.44, rx: 0.026, rz: 0.028, sq: 2.1 }, { y: len * 0.52, rx: 0.023, rz: 0.024, sq: 2.0 },
  ], 12, { aoStrength: 0.24 }), C.gunmetal_clean, partId, seg);
  b.add(createBeveledPlate(0.024, len * 0.62, 0.028, 0.004, 0.006, 0.86, 0, 1, 0.22), C.steel_satin, partId, seg.clone().multiply(composeTRS(s * 0.015, 0.004, 0.002)));
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.021, 0.0045, 4, 10), 0.16), C.copper, partId, composeTRS(el.x, el.y, el.z, 0, Math.PI * 0.5, 0));
  b.add(bakeCavityAo(new THREE.CylinderGeometry(0.019, 0.019, 0.038, 8), 0.18), C.steel, partId, composeTRS(el.x, el.y, el.z, 0, 0, Math.PI * 0.5));
}

function appendForearmAndHand(
  b: HumanoidPartBuilder, s: -1 | 1, forearmId: number, palmId: number,
  fingersId: number, thumbId: number, reachPose: boolean, hi: boolean,
): void {
  const C = HUMANOID_COLORS;
  const el = new THREE.Vector3(s * HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
  const wr = new THREE.Vector3(s * HUMANOID_JOINTS.wrist[0], HUMANOID_JOINTS.wrist[1], HUMANOID_JOINTS.wrist[2]);
  const fLen = el.distanceTo(wr);
  const seg = composeSegment(el, wr);

  b.add(createLoftedLimb(hi ? [
    { y: -fLen * 0.50, rx: 0.017, rz: 0.018, sq: 2.0 }, { y: -fLen * 0.24, rx: 0.019, rz: 0.021, sq: 2.2 },
    { y: 0.04 * fLen, rx: 0.023, rz: 0.025, sq: 2.3 }, { y: 0.26 * fLen, rx: 0.024, rz: 0.026, sq: 2.2 },
    { y: 0.44 * fLen, rx: 0.022, rz: 0.023, sq: 2.1 }, { y: 0.52 * fLen, rx: 0.019, rz: 0.020, sq: 2.0 },
  ] : [
    { y: -fLen * 0.50, rx: 0.017, rz: 0.018 }, { y: 0.10 * fLen, rx: 0.023, rz: 0.025 }, { y: 0.50 * fLen, rx: 0.021, rz: 0.022 },
  ], hi ? 12 : 8, { aoStrength: 0.24 }), C.gunmetal_clean, forearmId, seg);
  b.add(createBeveledPlate(0.024, fLen * 0.66, 0.026, 0.004, 0.006, 0.80, 0, hi ? 1 : 0, 0.22), C.titanium_dark, forearmId, seg.clone().multiply(composeTRS(s * 0.010, -0.002, 0.004)));
  b.add(new THREE.CylinderGeometry(0.004, 0.004, fLen * 0.78, 5), C.copper, forearmId, seg.clone().multiply(composeTRS(s * 0.016, 0, -0.012)));
  b.add(new THREE.CylinderGeometry(0.003, 0.003, fLen * 0.74, 5), C.gold, forearmId, seg.clone().multiply(composeTRS(-s * 0.015, 0, 0.010)));
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.020, 0.0038, 4, hi ? 10 : 8), 0.18), C.steel_satin, forearmId, composeTRS(el.x, el.y - 0.006, el.z, Math.PI * 0.5, 0, 0));
  b.add(bakeCavityAo(new THREE.CylinderGeometry(0.018, 0.016, 0.018, 8), 0.18), C.steel_satin, forearmId, composeTRS(wr.x, wr.y, wr.z, 0.25, 0, s * 0.28));

  const handBase = composeTRS(wr.x, wr.y, wr.z, reachPose ? -0.58 : -0.18, -s * 0.12, s * (reachPose ? 0.22 : 0.14));
  const addH = (geo: THREE.BufferGeometry, mat: HumanoidMaterialSpec, id: number, local: THREE.Matrix4) =>
    b.add(geo, mat, id, handBase.clone().multiply(local));

  addH(createBeveledPlate(0.056, 0.054, 0.020, 0.004, 0.008, 1.08, -2.5, hi ? 1 : 0, 0.24), C.gunmetal_clean, palmId, composeTRS(0, -0.032, 0.002));
  addH(createBeveledPlate(0.050, 0.042, 0.008, 0.002, 0.006, 1.04, -2.0, 0, 0.18), C.titanium_dark, palmId, composeTRS(0, -0.032, -0.009));
  addH(createBeveledPlate(0.058, 0.012, 0.021, 0.003, 0.004, 0.94, 0, 0, 0.16), C.steel_satin, palmId, composeTRS(0, -0.058, 0.002));
  addH(createBeveledPlate(0.020, 0.014, 0.004, 0.001, 0.003, 1.0, 0, 0, 0.05), C.amber, palmId, composeTRS(0, -0.032, 0.012));

  const curl = reachPose ? 0.34 : 0.24;
  for (let i = 0; i < 4; i++) {
    const fx = FINGER_X[i] * s, sc = FINGER_SCALE[i];
    const l1 = 0.022 * sc, l2 = 0.018 * sc, l3 = 0.014 * sc;
    const y1 = -0.064 - l1 * 0.45, z1 = 0.004 + Math.sin(curl) * l1 * 0.4;
    addH(new THREE.CylinderGeometry(0.0052, 0.0046, l1, 5), i % 2 === 0 ? C.steel_satin : C.titanium_dark, fingersId, composeTRS(fx, y1, z1, curl, 0, 0));
    const y2 = y1 - l1 * 0.48 - l2 * 0.40, z2 = z1 + Math.sin(curl * 1.8) * l2 * 0.72;
    addH(new THREE.CylinderGeometry(0.0045, 0.0040, l2, 5), C.gunmetal_clean, fingersId, composeTRS(fx, y2, z2, curl * 1.8, 0, 0));
    const y3 = y2 - l2 * 0.42 - l3 * 0.36, z3 = z2 + Math.sin(curl * 2.3) * l3 * 0.78;
    addH(new THREE.CylinderGeometry(0.0038, 0.0028, l3, 5), C.steel, fingersId, composeTRS(fx, y3, z3, curl * 2.3, 0, 0));
  }
  const tx = -s * 0.032;
  addH(new THREE.CylinderGeometry(0.0068, 0.0058, 0.022, 5), C.steel_satin, thumbId, composeTRS(tx, -0.028, 0.010, 0.42, 0, s * 0.62));
  addH(new THREE.CylinderGeometry(0.0056, 0.0048, 0.020, 5), C.titanium_dark, thumbId, composeTRS(tx - s * 0.010, -0.044, 0.020, 0.68, 0, s * 0.34));
  addH(new THREE.CylinderGeometry(0.0045, 0.0034, 0.013, 5), C.copper, thumbId, composeTRS(tx - s * 0.012, -0.056, 0.028, 0.85, 0, s * 0.22));
}

function appendLeg(
  b: HumanoidPartBuilder, s: -1 | 1, thighId: number, shinId: number, bootId: number, hi: boolean,
): void {
  const C = HUMANOID_COLORS;
  const hip = new THREE.Vector3(s * 0.072, 0.340, -0.005);
  const knee = new THREE.Vector3(s * HUMANOID_JOINTS.knee[0], HUMANOID_JOINTS.knee[1], HUMANOID_JOINTS.knee[2]);
  const ankle = new THREE.Vector3(s * HUMANOID_JOINTS.ankle[0], HUMANOID_JOINTS.ankle[1], HUMANOID_JOINTS.ankle[2]);
  const tLen = hip.distanceTo(knee), sLen = knee.distanceTo(ankle);
  const tSeg = composeSegment(hip, knee), sSeg = composeSegment(knee, ankle);
  const rSeg = hi ? 12 : 8;

  b.add(bakeCavityAo(new THREE.SphereGeometry(0.038, 8, 5), 0.24), C.rubber_joint, thighId, composeTRS(hip.x, hip.y, hip.z));
  b.add(createLoftedLimb(hi ? [
    { y: -tLen * 0.50, rx: 0.031, rz: 0.033, sq: 2.1 }, { y: -tLen * 0.22, rx: 0.035, rz: 0.038, sq: 2.2 },
    { y: 0.05 * tLen, rx: 0.041, rz: 0.044, sq: 2.3 }, { y: 0.28 * tLen, rx: 0.043, rz: 0.046, sq: 2.2 },
    { y: 0.45 * tLen, rx: 0.040, rz: 0.042, sq: 2.1 }, { y: 0.52 * tLen, rx: 0.035, rz: 0.037, sq: 2.0 },
  ] : [
    { y: -tLen * 0.50, rx: 0.031, rz: 0.033 }, { y: 0.12 * tLen, rx: 0.041, rz: 0.044 }, { y: 0.50 * tLen, rx: 0.039, rz: 0.041 },
  ], rSeg, { aoStrength: 0.25 }), C.gunmetal_clean, thighId, tSeg);
  b.add(createBeveledPlate(0.046, tLen * 0.72, 0.034, 0.005, 0.010, 1.12, -3.5, hi ? 1 : 0, 0.24), C.titanium_dark, thighId, tSeg.clone().multiply(composeTRS(0, 0, 0.025)));
  b.add(createBeveledPlate(0.018, tLen * 0.56, 0.042, 0.004, 0.007, 1.08, 0, 0, 0.20), C.steel_satin, thighId, tSeg.clone().multiply(composeTRS(s * 0.032, 0.006, 0)));
  b.add(new THREE.CylinderGeometry(0.007, 0.006, tLen * 0.82, 5), C.copper, thighId, tSeg.clone().multiply(composeTRS(0, 0, -0.031)));
  b.add(bakeCavityAo(new THREE.CylinderGeometry(0.028, 0.028, 0.056, 8), 0.18), C.steel, thighId, composeTRS(knee.x, knee.y, knee.z, 0, 0, Math.PI * 0.5));
  b.add(bakeCavityAo(new THREE.TorusGeometry(0.028, 0.0048, 4, 8), 0.18), C.steel_satin, thighId, composeTRS(knee.x + s * 0.028, knee.y, knee.z, 0, Math.PI * 0.5, 0));

  b.add(createBeveledPlate(0.048, 0.046, 0.028, 0.005, 0.010, 0.88, -4.0, hi ? 1 : 0, 0.22), C.steel_satin, shinId, composeTRS(knee.x, knee.y + 0.004, knee.z + 0.028, -0.15, 0, 0));
  b.add(createLoftedLimb(hi ? [
    { y: -sLen * 0.50, rx: 0.023, rz: 0.025, sq: 2.0 }, { y: -sLen * 0.20, rx: 0.026, rz: 0.029, sq: 2.1 },
    { y: 0.10 * sLen, rx: 0.032, rz: 0.036, oz: -0.004, sq: 2.2 }, { y: 0.30 * sLen, rx: 0.033, rz: 0.035, oz: -0.003, sq: 2.2 },
    { y: 0.45 * sLen, rx: 0.030, rz: 0.032, sq: 2.1 }, { y: 0.52 * sLen, rx: 0.027, rz: 0.029, sq: 2.0 },
  ] : [
    { y: -sLen * 0.50, rx: 0.023, rz: 0.025 }, { y: 0.15 * sLen, rx: 0.033, rz: 0.036 }, { y: 0.50 * sLen, rx: 0.029, rz: 0.031 },
  ], rSeg, { aoStrength: 0.24 }), C.gunmetal_clean, shinId, sSeg);
  b.add(createBeveledPlate(0.038, sLen * 0.78, 0.024, 0.0045, 0.008, 1.15, -4.5, hi ? 1 : 0, 0.24), C.titanium_dark, shinId, sSeg.clone().multiply(composeTRS(0, 0.002, 0.022)));
  for (const ps of [-1, 1] as const) {
    b.add(new THREE.CylinderGeometry(0.005, 0.005, sLen * 0.86, 5), C.steel, shinId, sSeg.clone().multiply(composeTRS(ps * 0.018, 0, -0.024)));
  }
  b.add(bakeCavityAo(new THREE.CylinderGeometry(0.025, 0.029, 0.024, 8), 0.18), C.steel_satin, shinId, composeTRS(ankle.x, ankle.y + 0.016, ankle.z));
  b.add(bakeCavityAo(new THREE.SphereGeometry(0.024, 7, 4), 0.22), C.rubber_joint, shinId, composeTRS(ankle.x, ankle.y, ankle.z));

  // Sculpted multi-plate aerospace boot seated strictly flat on y = 0.000.
  const bx = ankle.x;
  b.add(bakeCavityAo(new THREE.CylinderGeometry(0.027, 0.033, 0.026, 8), 0.22), C.titanium_dark, bootId, composeTRS(bx, 0.046, ankle.z));
  b.add(createBeveledPlate(0.068, 0.020, 0.138, 0.003, 0.012, 0.90, 0, 0, 0.26), C.gunmetal_clean, bootId, composeTRS(bx, 0.010, 0.024));
  b.add(createBeveledPlate(0.056, 0.026, 0.072, 0.004, 0.010, 0.86, -2.5, hi ? 1 : 0, 0.22), C.titanium_dark, bootId, composeTRS(bx, 0.028, 0.018, 0.18, 0, 0));
  b.add(createBeveledPlate(0.060, 0.018, 0.046, 0.004, 0.012, 0.78, -3.5, 0, 0.20), C.steel_satin, bootId, composeTRS(bx, 0.018, 0.072, 0.22, 0, 0));
  b.add(createBeveledPlate(0.050, 0.024, 0.032, 0.004, 0.009, 0.90, 0, 0, 0.20), C.steel, bootId, composeTRS(bx, 0.020, -0.034));
  b.add(createBeveledPlate(0.005, 0.006, 0.066, 0.001, 0.002, 0.95, 0, 0, 0.04), C.amber, bootId, composeTRS(bx + s * 0.034, 0.014, 0.026));
}

function appendTorsoAndSystems(
  opaque: HumanoidPartBuilder, glass: HumanoidPartBuilder | null, partId: number, fp: boolean,
): void {
  const C = HUMANOID_COLORS;
  if (!fp) {
    opaque.add(createLoftedLimb([
      { y: -0.042, rx: 0.046, rz: 0.048 }, { y: 0.0, rx: 0.040, rz: 0.042 }, { y: 0.042, rx: 0.038, rz: 0.040 },
    ], 10, { aoStrength: 0.24 }), C.gunmetal_clean, partId, composeTRS(0, 0.614, 0.002));
    for (const s of [-1, 1] as const) {
      opaque.add(new THREE.CylinderGeometry(0.006, 0.007, 0.076, 5), C.steel_satin, partId, composeTRS(s * 0.036, 0.610, -0.006, 0.10, 0, -s * 0.16));
      opaque.add(new THREE.CylinderGeometry(0.005, 0.005, 0.064, 5), C.copper, partId, composeTRS(s * 0.028, 0.606, 0.026, -0.18, 0, -s * 0.10));
    }
  } else {
    // Scooped 1P front collar at (0, 0.44, +0.03) clearing seated eye (0, 0.56, 0) by >= 4.7 cm.
    opaque.add(createBeveledPlate(0.118, 0.014, 0.020, 0.003, 0.006, 0.88, -3.5, 0, 0.18), C.steel_satin, partId, composeTRS(0, 0.436, 0.034, -0.35, 0, 0));
  }

  // Sculpted armored torso cuirass; 1P trims strictly to y <= 0.444 for guaranteed eye clearance.
  opaque.add(createLoftedLimb(fp ? [
    { y: 0.402, rx: 0.068, rz: 0.050, sq: 2.3 },
    { y: 0.422, rx: 0.082, rz: 0.056, oz: 0.006, sq: 2.4 },
    { y: 0.442, rx: 0.094, rz: 0.054, oz: 0.004, sq: 2.4 },
  ] : [
    { y: 0.422, rx: 0.068, rz: 0.052, sq: 2.3 },
    { y: 0.456, rx: 0.079, rz: 0.058, oz: 0.004, sq: 2.5 },
    { y: 0.492, rx: 0.094, rz: 0.063, oz: 0.006, sq: 2.6 },
    { y: 0.530, rx: 0.100, rz: 0.060, oz: 0.002, sq: 2.4 },
    { y: 0.564, rx: 0.094, rz: 0.052, oz: -0.002, sq: 2.3 },
  ], 12, { aoStrength: 0.28 }), C.gunmetal_clean, partId);

  if (!fp) {
    opaque.add(createBeveledPlate(0.200, 0.032, 0.098, 0.006, 0.012, 0.90, -1.8, 1, 0.24), C.titanium_dark, partId, composeTRS(0, 0.556, 0.004));
    opaque.add(createBeveledPlate(0.156, 0.020, 0.022, 0.004, 0.006, 0.88, -2.5, 0, 0.18), C.steel_satin, partId, composeTRS(0, 0.560, 0.055, -0.22, 0, 0));
  }
  const pecY = fp ? 0.414 : 0.502;
  const hy = fp ? 0.416 : 0.502;
  for (const s of [-1, 1] as const) {
    opaque.add(createBeveledPlate(0.058, fp ? 0.056 : 0.094, 0.032, 0.005, 0.010, 0.86, -2.2, 1, 0.24), C.titanium_dark, partId, composeTRS(s * 0.064, pecY, 0.055, 0, -s * 0.22, 0));
    opaque.add(createBeveledPlate(0.038, fp ? 0.040 : 0.070, 0.012, 0.0025, 0.006, 0.84, 0, 0, 0.18), C.steel_satin, partId, composeTRS(s * 0.068, pecY + 0.002, 0.071, 0, -s * 0.22, 0));
    opaque.add(createBeveledPlate(0.008, fp ? 0.026 : 0.042, 0.008, 0.0015, 0.002, 0.90, 0, 0, 0.10), C.gold, partId, composeTRS(s * 0.040, pecY + 0.002, 0.069));
  }

  opaque.add(bakeCavityAo(new THREE.CylinderGeometry(0.032, 0.034, 0.018, 10), 0.20), C.steel, partId, composeTRS(0, hy, 0.059, Math.PI * 0.5, 0, 0));
  opaque.add(bakeCavityAo(new THREE.SphereGeometry(0.022, 10, 6), 0.10), C.heartred, partId, composeTRS(0, hy, 0.065, 0, 0, 0, 0.92, 1.16, 0.85));
  opaque.add(bakeCavityAo(new THREE.TorusGeometry(0.028, 0.0038, 4, 12), 0.16), C.copper, partId, composeTRS(0, hy, 0.071));
  if (!fp) {
    for (const s of [-1, 1] as const) {
      opaque.add(new THREE.CylinderGeometry(0.004, 0.004, 0.036, 5), C.gold, partId, composeTRS(s * 0.018, 0.526, 0.064, 0, 0, s * 0.58));
    }
  }
  if (glass) {
    glass.add(createLatheShell([
      [0.031, 0.000], [0.029, 0.010], [0.024, 0.020], [0.015, 0.028], [0.002, 0.031],
    ], 16, 0, Math.PI * 2, 0.98, 1.04, 0.0, ORIG), C.heart_capsule, partId, composeTRS(0, 0.502, 0.063, Math.PI * 0.5, 0, 0));
  }

  opaque.add(createLoftedLimb([
    { y: 0.376, rx: 0.064, rz: 0.050 }, { y: 0.402, rx: 0.069, rz: 0.054 }, { y: 0.422, rx: 0.066, rz: 0.051 },
  ], 10, { aoStrength: 0.28 }), C.rubber_joint, partId);
  opaque.add(createBeveledPlate(0.118, 0.022, 0.094, 0.004, 0.010, 0.94, 0, 0, 0.22), C.titanium_dark, partId, composeTRS(0, 0.404, 0.004));
  opaque.add(createLoftedLimb([
    { y: 0.328, rx: 0.072, rz: 0.050, sq: 2.3 }, { y: 0.356, rx: 0.088, rz: 0.058, sq: 2.5 }, { y: 0.384, rx: 0.084, rz: 0.056, sq: 2.4 },
  ], 10, { aoStrength: 0.26 }), C.gunmetal_clean, partId, composeTRS(0, 0, -0.002));
  opaque.add(createBeveledPlate(0.070, 0.064, 0.086, 0.005, 0.012, 1.24, -1.5, 0, 0.22), C.steel_satin, partId, composeTRS(0, 0.336, 0.014, 0.12, 0, 0));
  for (const s of [-1, 1] as const) {
    opaque.add(createBeveledPlate(0.032, 0.048, 0.096, 0.004, 0.009, 0.88, 0, 0, 0.22), C.titanium_dark, partId, composeTRS(s * 0.088, 0.354, 0.000, 0, 0, s * 0.18));
  }
  if (fp) return;

  for (let v = 0; v < 6; v++) {
    const vy = 0.392 + v * 0.034, vz = -0.064 - Math.sin((v / 5) * Math.PI) * 0.010;
    opaque.add(createBeveledPlate(0.038 - (v === 0 ? 0.006 : 0), 0.020, 0.026, 0.003, 0.005, 0.84, 0, 0, 0.22), C.steel_satin, partId, composeTRS(0, vy, vz));
    opaque.add(createBeveledPlate(0.022, 0.009, 0.018, 0.0018, 0.003, 0.88, 0, 0, 0.18), C.copper, partId, composeTRS(0, vy + 0.016, vz + 0.004));
  }
  opaque.add(createBeveledPlate(0.132, 0.028, 0.044, 0.004, 0.008, 0.94, 0, 0, 0.22), C.steel, partId, composeTRS(0, 0.520, -0.080));
  for (const s of [-1, 1] as const) {
    const cx = s * 0.052;
    opaque.add(createLatheShell([
      [0.021, -0.078], [0.027, -0.068], [0.026, 0.068], [0.021, 0.078], [0.002, 0.078],
    ], 10, 0, Math.PI * 2, 1, 1, 0.24), C.titanium_dark, partId, composeTRS(cx, 0.492, -0.104));
    opaque.add(bakeCavityAo(new THREE.TorusGeometry(0.027, 0.003, 4, 10), 0.12), C.amber, partId, composeTRS(cx, 0.524, -0.104, Math.PI * 0.5, 0, 0));
    opaque.add(createSculptedTube([
      new THREE.Vector3(s * 0.082, 0.366, -0.010), new THREE.Vector3(s * 0.102, 0.368, -0.068),
      new THREE.Vector3(s * 0.078, 0.392, -0.104), new THREE.Vector3(s * 0.052, 0.418, -0.104),
    ], 10, 0.009, 6, 0.20), C.carbon_hose, partId);
  }
  opaque.add(bakeCavityAo(new THREE.TorusGeometry(0.018, 0.004, 4, 10), 0.16), C.steel_satin, partId, composeTRS(0, 0.512, -0.108));
}

export function buildHumanoidGeometries(): HumanoidGeometries {
  const handsB = new HumanoidPartBuilder();
  appendForearmAndHand(handsB, -1, 0, 1, 2, 3, true, false);
  appendForearmAndHand(handsB, 1, 4, 5, 6, 7, true, false);

  const legsB = new HumanoidPartBuilder();
  appendLeg(legsB, -1, 0, 1, 2, false);
  appendLeg(legsB, 1, 3, 4, 5, false);

  const bodyB = new HumanoidPartBuilder();
  appendTorsoAndSystems(bodyB, null, 0, true);
  appendUpperArm(bodyB, -1, 2, true);
  appendUpperArm(bodyB, 1, 3, true);
  appendForearmAndHand(bodyB, -1, 4, 6, 6, 6, true, true);
  appendForearmAndHand(bodyB, 1, 5, 7, 7, 7, true, true);
  appendLeg(bodyB, -1, 8, 10, 10, true);
  appendLeg(bodyB, 1, 9, 11, 11, true);

  const fullB = new HumanoidPartBuilder();
  const glassB = new HumanoidPartBuilder();
  appendTorsoAndSystems(fullB, glassB, 0, false);
  const wireCount = appendHeadAndBrain(fullB, glassB, 1);
  appendUpperArm(fullB, -1, 2, false);
  appendUpperArm(fullB, 1, 3, false);
  appendForearmAndHand(fullB, -1, 4, 6, 6, 6, false, true);
  appendForearmAndHand(fullB, 1, 5, 7, 7, 7, false, true);
  appendLeg(fullB, -1, 8, 10, 10, true);
  appendLeg(fullB, 1, 9, 11, 11, true);

  return {
    body1P: bodyB.build(),
    hands1P: handsB.build(),
    legs1P: legsB.build(),
    fullOpaque: fullB.build(),
    glassShell: glassB.build(),
    wireCount,
  };
}
