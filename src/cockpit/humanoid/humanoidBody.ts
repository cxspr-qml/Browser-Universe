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

export interface HumanoidGeometries {
  hands1P: THREE.BufferGeometry;
  legs1P: THREE.BufferGeometry;
  fullOpaque: THREE.BufferGeometry;
  glassShell: THREE.BufferGeometry;
  wireCount: number;
}

const FINGER_X = [-0.021, -0.007, 0.007, 0.021] as const;
const FINGER_SCALE = [0.92, 1.04, 0.96, 0.78] as const;

function appendUpperArm(b: HumanoidPartBuilder, s: -1 | 1, partId: number): void {
  const C = HUMANOID_COLORS;
  const sh = new THREE.Vector3(s * HUMANOID_JOINTS.shoulder[0], HUMANOID_JOINTS.shoulder[1], HUMANOID_JOINTS.shoulder[2]);
  const el = new THREE.Vector3(s * HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
  const len = sh.distanceTo(el);

  b.add(new THREE.SphereGeometry(0.032, 8, 5), C.rubber_joint, partId, composeTRS(sh.x, sh.y, sh.z));
  b.add(new THREE.SphereGeometry(0.038, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.56), C.titanium_dark, partId, composeTRS(sh.x + s * 0.008, sh.y + 0.008, sh.z, 0, 0, -s * 0.45));
  b.add(new THREE.CylinderGeometry(0.025, 0.021, len, 8), C.gunmetal_clean, partId, composeSegment(sh, el));
  b.add(new THREE.BoxGeometry(0.024, len * 0.62, 0.030), C.steel_satin, partId, composeSegment(sh, el, 1.0, 1.0).multiply(composeTRS(s * 0.014, 0.004, 0.002)));
  b.add(new THREE.TorusGeometry(0.022, 0.005, 4, 8), C.copper, partId, composeTRS(el.x, el.y, el.z, 0, Math.PI * 0.5, 0));
  b.add(new THREE.CylinderGeometry(0.020, 0.020, 0.038, 8), C.steel, partId, composeTRS(el.x, el.y, el.z, 0, 0, Math.PI * 0.5));
}

function appendForearmAndHand(
  b: HumanoidPartBuilder,
  s: -1 | 1,
  forearmId: number,
  palmId: number,
  fingersId: number,
  thumbId: number,
  reachPose: boolean,
): void {
  const C = HUMANOID_COLORS;
  const el = new THREE.Vector3(s * HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
  const wr = new THREE.Vector3(s * HUMANOID_JOINTS.wrist[0], HUMANOID_JOINTS.wrist[1], HUMANOID_JOINTS.wrist[2]);
  const fLen = el.distanceTo(wr);

  // Forearm sleeve, armored cuff, wrist servo & twin conduits.
  b.add(new THREE.CylinderGeometry(0.022, 0.018, fLen, 8), C.gunmetal_clean, forearmId, composeSegment(el, wr));
  b.add(new THREE.BoxGeometry(0.024, fLen * 0.66, 0.028), C.titanium_dark, forearmId, composeSegment(el, wr).multiply(composeTRS(s * 0.010, -0.002, 0.004)));
  b.add(new THREE.CylinderGeometry(0.004, 0.004, fLen * 0.78, 6), C.copper, forearmId, composeSegment(el, wr).multiply(composeTRS(s * 0.016, 0, -0.012)));
  b.add(new THREE.CylinderGeometry(0.003, 0.003, fLen * 0.74, 6), C.gold, forearmId, composeSegment(el, wr).multiply(composeTRS(-s * 0.015, 0, 0.010)));
  b.add(new THREE.TorusGeometry(0.021, 0.004, 4, 8), C.steel_satin, forearmId, composeTRS(el.x, el.y - 0.006, el.z, Math.PI * 0.5, 0, 0));
  b.add(new THREE.CylinderGeometry(0.019, 0.017, 0.018, 8), C.steel_satin, forearmId, composeTRS(wr.x, wr.y, wr.z, 0.25, 0, s * 0.28));

  // Hand frame anchored directly at the wrist joint.
  const handPitch = reachPose ? -0.58 : -0.18;
  const handRoll = s * (reachPose ? 0.22 : 0.14);
  const handBase = composeTRS(wr.x, wr.y, wr.z, handPitch, -s * 0.12, handRoll);
  const addH = (geo: THREE.BufferGeometry, mat: HumanoidMaterialSpec, id: number, local: THREE.Matrix4) => {
    b.add(geo, mat, id, handBase.clone().multiply(local));
  };

  // Palm chassis, dorsal guard, knuckle bridge & amber palm emitter.
  addH(new THREE.BoxGeometry(0.056, 0.054, 0.020), C.gunmetal_clean, palmId, composeTRS(0, -0.032, 0.002));
  addH(new THREE.BoxGeometry(0.052, 0.042, 0.008), C.titanium_dark, palmId, composeTRS(0, -0.032, -0.009));
  addH(new THREE.BoxGeometry(0.060, 0.012, 0.022), C.steel_satin, palmId, composeTRS(0, -0.058, 0.002));
  addH(new THREE.BoxGeometry(0.020, 0.014, 0.004), C.amber, palmId, composeTRS(0, -0.032, 0.012));

  // 4 articulated fingers with 3 phalanges each.
  const curlBase = reachPose ? 0.34 : 0.24;
  for (let i = 0; i < 4; i++) {
    const fx = FINGER_X[i] * s;
    const sc = FINGER_SCALE[i];
    const l1 = 0.022 * sc;
    const l2 = 0.018 * sc;
    const l3 = 0.014 * sc;
    const fMat = i % 2 === 0 ? C.steel_satin : C.titanium_dark;
    const y1 = -0.064 - l1 * 0.45;
    const z1 = 0.004 + Math.sin(curlBase) * l1 * 0.4;
    addH(new THREE.CylinderGeometry(0.0052, 0.0046, l1, 6), fMat, fingersId, composeTRS(fx, y1, z1, curlBase, 0, 0));
    const y2 = y1 - l1 * 0.48 - l2 * 0.40;
    const z2 = z1 + Math.sin(curlBase * 1.8) * l2 * 0.72;
    addH(new THREE.CylinderGeometry(0.0045, 0.0040, l2, 6), C.gunmetal_clean, fingersId, composeTRS(fx, y2, z2, curlBase * 1.8, 0, 0));
    const y3 = y2 - l2 * 0.42 - l3 * 0.36;
    const z3 = z2 + Math.sin(curlBase * 2.3) * l3 * 0.78;
    addH(new THREE.CylinderGeometry(0.0038, 0.0032, l3, 5), C.steel, fingersId, composeTRS(fx, y3, z3, curlBase * 2.3, 0, 0));
  }

  // Opposable articulated thumb.
  const tx = -s * 0.032;
  addH(new THREE.CylinderGeometry(0.0068, 0.0058, 0.022, 6), C.steel_satin, thumbId, composeTRS(tx, -0.028, 0.010, 0.42, 0, s * 0.62));
  addH(new THREE.CylinderGeometry(0.0056, 0.0048, 0.020, 6), C.titanium_dark, thumbId, composeTRS(tx - s * 0.010, -0.044, 0.020, 0.68, 0, s * 0.34));
  addH(new THREE.BoxGeometry(0.008, 0.012, 0.007), C.copper, thumbId, composeTRS(tx - s * 0.012, -0.056, 0.028, 0.85, 0, s * 0.22));
}

function appendLeg(
  b: HumanoidPartBuilder,
  s: -1 | 1,
  thighId: number,
  shinId: number,
  bootId: number,
): void {
  const C = HUMANOID_COLORS;
  const hip = new THREE.Vector3(s * 0.072, 0.340, -0.005);
  const knee = new THREE.Vector3(s * HUMANOID_JOINTS.knee[0], HUMANOID_JOINTS.knee[1], HUMANOID_JOINTS.knee[2]);
  const ankle = new THREE.Vector3(s * HUMANOID_JOINTS.ankle[0], HUMANOID_JOINTS.ankle[1], HUMANOID_JOINTS.ankle[2]);
  const tLen = hip.distanceTo(knee);
  const sLen = knee.distanceTo(ankle);

  // Thigh armor, hip socket, piston & knee hinge.
  b.add(new THREE.SphereGeometry(0.038, 8, 5), C.rubber_joint, thighId, composeTRS(hip.x, hip.y, hip.z));
  b.add(new THREE.CylinderGeometry(0.042, 0.032, tLen, 8), C.gunmetal_clean, thighId, composeSegment(hip, knee));
  b.add(new THREE.BoxGeometry(0.046, tLen * 0.72, 0.038), C.titanium_dark, thighId, composeSegment(hip, knee).multiply(composeTRS(0, 0, 0.024)));
  b.add(new THREE.BoxGeometry(0.018, tLen * 0.56, 0.044), C.steel_satin, thighId, composeSegment(hip, knee).multiply(composeTRS(s * 0.032, 0.006, 0)));
  b.add(new THREE.CylinderGeometry(0.007, 0.006, tLen * 0.82, 6), C.copper, thighId, composeSegment(hip, knee).multiply(composeTRS(0, 0, -0.030)));
  b.add(new THREE.CylinderGeometry(0.029, 0.029, 0.056, 8), C.steel, thighId, composeTRS(knee.x, knee.y, knee.z, 0, 0, Math.PI * 0.5));
  b.add(new THREE.TorusGeometry(0.028, 0.005, 4, 8), C.steel_satin, thighId, composeTRS(knee.x + s * 0.028, knee.y, knee.z, 0, Math.PI * 0.5, 0));

  // Shin greave, knee cap, twin rear actuators & ankle gimbal.
  b.add(new THREE.BoxGeometry(0.048, 0.046, 0.030), C.steel_satin, shinId, composeTRS(knee.x, knee.y + 0.004, knee.z + 0.028, -0.15, 0, 0));
  b.add(new THREE.CylinderGeometry(0.032, 0.024, sLen, 8), C.gunmetal_clean, shinId, composeSegment(knee, ankle));
  b.add(new THREE.BoxGeometry(0.038, sLen * 0.78, 0.026), C.titanium_dark, shinId, composeSegment(knee, ankle).multiply(composeTRS(0, 0.002, 0.022)));
  for (const ps of [-1, 1] as const) {
    b.add(new THREE.CylinderGeometry(0.005, 0.005, sLen * 0.86, 6), C.steel, shinId, composeSegment(knee, ankle).multiply(composeTRS(ps * 0.018, 0, -0.024)));
  }
  b.add(new THREE.CylinderGeometry(0.026, 0.030, 0.024, 8), C.steel_satin, shinId, composeTRS(ankle.x, ankle.y + 0.016, ankle.z));
  b.add(new THREE.SphereGeometry(0.024, 7, 4), C.rubber_joint, shinId, composeTRS(ankle.x, ankle.y, ankle.z));

  // Low-profile aerospace boot seated strictly flat on y = 0.000.
  const bx = ankle.x;
  b.add(new THREE.CylinderGeometry(0.028, 0.034, 0.026, 8), C.titanium_dark, bootId, composeTRS(bx, 0.046, ankle.z));
  b.add(new THREE.BoxGeometry(0.068, 0.020, 0.138), C.gunmetal_clean, bootId, composeTRS(bx, 0.010, 0.024));
  b.add(new THREE.BoxGeometry(0.056, 0.026, 0.072), C.titanium_dark, bootId, composeTRS(bx, 0.028, 0.018, 0.18, 0, 0));
  b.add(new THREE.BoxGeometry(0.060, 0.018, 0.046), C.steel_satin, bootId, composeTRS(bx, 0.018, 0.072, 0.24, 0, 0));
  b.add(new THREE.BoxGeometry(0.050, 0.024, 0.032), C.steel, bootId, composeTRS(bx, 0.020, -0.034));
  b.add(new THREE.BoxGeometry(0.005, 0.006, 0.066), C.amber, bootId, composeTRS(bx + s * 0.034, 0.014, 0.026));
}

function appendTorsoAndSystems(opaque: HumanoidPartBuilder, glass: HumanoidPartBuilder, partId: number): void {
  const C = HUMANOID_COLORS;

  // Neck column & twin cervical hydraulic rods.
  opaque.add(new THREE.CylinderGeometry(0.038, 0.044, 0.082, 10), C.gunmetal_clean, partId, composeTRS(0, 0.614, 0.002));
  for (const s of [-1, 1] as const) {
    opaque.add(new THREE.CylinderGeometry(0.006, 0.007, 0.076, 6), C.steel_satin, partId, composeTRS(s * 0.036, 0.610, -0.006, 0.10, 0, -s * 0.16));
    opaque.add(new THREE.CylinderGeometry(0.005, 0.005, 0.064, 6), C.copper, partId, composeTRS(s * 0.028, 0.606, 0.026, -0.18, 0, -s * 0.10));
  }

  // Chest armored cuirass, clavicle bridge & recessed bay for pulsing heart.
  opaque.add(new THREE.BoxGeometry(0.186, 0.132, 0.120), C.gunmetal_clean, partId, composeTRS(0, 0.506, 0.000));
  opaque.add(new THREE.BoxGeometry(0.204, 0.034, 0.108), C.titanium_dark, partId, composeTRS(0, 0.558, 0.004));
  opaque.add(new THREE.BoxGeometry(0.156, 0.020, 0.022), C.steel_satin, partId, composeTRS(0, 0.562, 0.056, -0.22, 0, 0));
  for (const s of [-1, 1] as const) {
    opaque.add(new THREE.BoxGeometry(0.058, 0.098, 0.034), C.titanium_dark, partId, composeTRS(s * 0.064, 0.502, 0.058, 0, -s * 0.18, 0));
    opaque.add(new THREE.BoxGeometry(0.038, 0.072, 0.012), C.steel_satin, partId, composeTRS(s * 0.068, 0.504, 0.074, 0, -s * 0.18, 0));
    opaque.add(new THREE.BoxGeometry(0.008, 0.044, 0.008), C.gold, partId, composeTRS(s * 0.040, 0.504, 0.072));
  }

  // Pulsing Heart core + manifold pipes + frosted Heart_Capsule window.
  opaque.add(new THREE.CylinderGeometry(0.034, 0.034, 0.018, 12), C.steel, partId, composeTRS(0, 0.502, 0.060, Math.PI * 0.5, 0, 0));
  opaque.add(new THREE.SphereGeometry(0.022, 10, 8), C.heartred, partId, composeTRS(0, 0.502, 0.066, 0, 0, 0, 0.92, 1.16, 0.85));
  opaque.add(new THREE.TorusGeometry(0.028, 0.004, 5, 12), C.copper, partId, composeTRS(0, 0.502, 0.072));
  for (const s of [-1, 1] as const) {
    opaque.add(new THREE.CylinderGeometry(0.004, 0.004, 0.036, 6), C.gold, partId, composeTRS(s * 0.018, 0.526, 0.064, 0, 0, s * 0.58));
  }
  glass.add(
    new THREE.SphereGeometry(0.031, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
    C.heart_capsule,
    partId,
    composeTRS(0, 0.502, 0.063, Math.PI * 0.5, 0, 0, 0.98, 0.90, 1.04),
  );

  // Waist core, pelvis chassis & hip armor skirts.
  opaque.add(new THREE.CylinderGeometry(0.068, 0.062, 0.078, 10), C.rubber_joint, partId, composeTRS(0, 0.412, -0.002));
  opaque.add(new THREE.BoxGeometry(0.118, 0.022, 0.094), C.titanium_dark, partId, composeTRS(0, 0.422, 0.004));
  opaque.add(new THREE.BoxGeometry(0.168, 0.056, 0.112), C.gunmetal_clean, partId, composeTRS(0, 0.356, -0.002));
  opaque.add(new THREE.BoxGeometry(0.072, 0.064, 0.088), C.steel_satin, partId, composeTRS(0, 0.336, 0.014, 0.12, 0, 0));
  for (const s of [-1, 1] as const) {
    opaque.add(new THREE.BoxGeometry(0.034, 0.048, 0.098), C.titanium_dark, partId, composeTRS(s * 0.088, 0.354, 0.000, 0, 0, s * 0.18));
  }

  // Segmented Spine running down the rear thoracic column.
  for (let v = 0; v < 6; v++) {
    const vy = 0.392 + v * 0.034;
    const vz = -0.064 - Math.sin((v / 5) * Math.PI) * 0.010;
    opaque.add(new THREE.BoxGeometry(0.038 - (v === 0 ? 0.006 : 0), 0.020, 0.026), C.steel_satin, partId, composeTRS(0, vy, vz));
    opaque.add(new THREE.BoxGeometry(0.022, 0.009, 0.018), C.copper, partId, composeTRS(0, vy + 0.016, vz + 0.004));
  }

  // Dual Back_Canisters for EVA tether docking + amber status rings.
  opaque.add(new THREE.BoxGeometry(0.132, 0.028, 0.044), C.steel, partId, composeTRS(0, 0.520, -0.080));
  for (const s of [-1, 1] as const) {
    const cx = s * 0.052;
    opaque.add(new THREE.CylinderGeometry(0.026, 0.026, 0.138, 10), C.titanium_dark, partId, composeTRS(cx, 0.492, -0.104));
    opaque.add(new THREE.CylinderGeometry(0.022, 0.028, 0.018, 10), C.gold, partId, composeTRS(cx, 0.566, -0.104));
    opaque.add(new THREE.CylinderGeometry(0.028, 0.022, 0.018, 10), C.copper, partId, composeTRS(cx, 0.418, -0.104));
    opaque.add(new THREE.TorusGeometry(0.027, 0.003, 4, 10), C.amber, partId, composeTRS(cx, 0.524, -0.104, Math.PI * 0.5, 0, 0));
  }
  opaque.add(new THREE.TorusGeometry(0.018, 0.004, 4, 10), C.steel_satin, partId, composeTRS(0, 0.512, -0.108));

  // Dual curved Waist_Hoses connecting pelvis side ports to canister bases.
  for (const s of [-1, 1] as const) {
    const hoseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.082, 0.366, -0.010),
      new THREE.Vector3(s * 0.102, 0.368, -0.068),
      new THREE.Vector3(s * 0.078, 0.392, -0.104),
      new THREE.Vector3(s * 0.052, 0.418, -0.104),
    ]);
    opaque.add(new THREE.TubeGeometry(hoseCurve, 7, 0.009, 6, false), C.carbon_hose, partId);
  }
}

export function buildHumanoidGeometries(): HumanoidGeometries {
  const handsBuilder = new HumanoidPartBuilder();
  appendForearmAndHand(handsBuilder, -1, 0, 1, 2, 3, true);
  appendForearmAndHand(handsBuilder, 1, 4, 5, 6, 7, true);
  const hands1P = handsBuilder.build();

  const legsBuilder = new HumanoidPartBuilder();
  appendLeg(legsBuilder, -1, 0, 1, 2);
  appendLeg(legsBuilder, 1, 3, 4, 5);
  const legs1P = legsBuilder.build();

  const fullOpaqueBuilder = new HumanoidPartBuilder();
  const glassBuilder = new HumanoidPartBuilder();

  appendTorsoAndSystems(fullOpaqueBuilder, glassBuilder, 0);
  const wireCount = appendHeadAndBrain(fullOpaqueBuilder, glassBuilder, 1);
  appendUpperArm(fullOpaqueBuilder, -1, 2);
  appendUpperArm(fullOpaqueBuilder, 1, 3);
  appendLeg(fullOpaqueBuilder, -1, 4, 4, 4);
  appendLeg(fullOpaqueBuilder, 1, 5, 5, 5);
  appendForearmAndHand(fullOpaqueBuilder, -1, 6, 6, 6, 6, false);
  appendForearmAndHand(fullOpaqueBuilder, 1, 7, 7, 7, 7, false);

  return {
    hands1P,
    legs1P,
    fullOpaque: fullOpaqueBuilder.build(),
    glassShell: glassBuilder.build(),
    wireCount,
  };
}
