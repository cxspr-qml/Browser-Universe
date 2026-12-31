import * as THREE from 'three';
import { buildHumanoidGeometries } from './humanoidBody';
import { HUMANOID_JOINTS } from './humanoidPalette';
import { createHumanoidFrostMaterial, createHumanoidMetalMaterial } from './humanoidShaders';
import { createSpaceTether } from './spaceTether';

export type HumanoidState =
  | 'SEATED_PILOT' | 'GETTING_UP' | 'CHARGING_RECLINER' | 'HATCH_EGRESS' | 'EVA_TETHER';
export type HumanoidViewMode = '1p' | '3p';

export interface HumanoidRigUpdateOpts {
  throttle: number;
  stickX: number;
  stickY: number;
  sunDir: THREE.Vector3;
  lightColor: THREE.Color;
  elapsed: number;
  dt: number;
  starWash?: number;
}

export interface HumanoidRigHandle {
  readonly group: THREE.Group;
  setState(state: HumanoidState, instant?: boolean): void;
  getState(): HumanoidState;
  setSkyCube(skyCube: THREE.CubeTexture | null): void;
  setCameraPreset(view: HumanoidViewMode): void;
  update(opts: HumanoidRigUpdateOpts): void;
  getDrawCount(): number;
  dispose(): void;
}

const CHARGING_ANCHOR = new THREE.Vector3(0.58, -0.955, 1.9);
const HATCH_ANCHOR = new THREE.Vector3(0, -0.965, 0);
const PILOT_SEAT_ANCHOR = new THREE.Vector3(0, -0.92, -2.0);
const CANISTER_PORT_LOCAL = new THREE.Vector3(0, 0.512, -0.108);

const WRIST_L = new THREE.Vector3(-HUMANOID_JOINTS.wrist[0], HUMANOID_JOINTS.wrist[1], HUMANOID_JOINTS.wrist[2]);
const WRIST_R = new THREE.Vector3(HUMANOID_JOINTS.wrist[0], HUMANOID_JOINTS.wrist[1], HUMANOID_JOINTS.wrist[2]);
const HIP_PIVOT = new THREE.Vector3(0, 0.356, 0);
const HIP_L = new THREE.Vector3(-0.072, 0.34, -0.005);
const HIP_R = new THREE.Vector3(0.072, 0.34, -0.005);
const SHOULDER_L = new THREE.Vector3(-HUMANOID_JOINTS.shoulder[0], HUMANOID_JOINTS.shoulder[1], HUMANOID_JOINTS.shoulder[2]);
const SHOULDER_R = new THREE.Vector3(HUMANOID_JOINTS.shoulder[0], HUMANOID_JOINTS.shoulder[1], HUMANOID_JOINTS.shoulder[2]);
const ELBOW_L = new THREE.Vector3(-HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
const ELBOW_R = new THREE.Vector3(HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
const NECK_PIVOT = new THREE.Vector3(0, 0.60, 0.002);

function composeAroundPivot(
  out: THREE.Matrix4, pivot: THREE.Vector3, e: THREE.Euler, q: THREE.Quaternion,
  tPre: THREE.Matrix4, tPost: THREE.Matrix4, rotM: THREE.Matrix4, rx: number, ry: number, rz: number,
): THREE.Matrix4 {
  e.set(rx, ry, rz); q.setFromEuler(e); rotM.makeRotationFromQuaternion(q);
  tPost.makeTranslation(pivot.x, pivot.y, pivot.z); tPre.makeTranslation(-pivot.x, -pivot.y, -pivot.z);
  return out.copy(tPost).multiply(rotM).multiply(tPre);
}

function targetCabinMix(s: HumanoidState): number {
  return s === 'SEATED_PILOT' ? 0.45 : s === 'EVA_TETHER' ? 0.0 : 1.0;
}

export function createHumanoidRig(skyCube: THREE.CubeTexture | null): HumanoidRigHandle {
  const group = new THREE.Group();
  group.name = 'Humanoid_Rig_Group';

  const geos = buildHumanoidGeometries();
  // Separate materials for hands/legs so simultaneous 1P poses never overwrite each other's uPartMats.
  const handsMat = createHumanoidMetalMaterial(skyCube);
  const legsMat = createHumanoidMetalMaterial(skyCube);
  const fullMat = createHumanoidMetalMaterial(skyCube);
  const frostMat = createHumanoidFrostMaterial(skyCube);
  const tether = createSpaceTether();
  tether.mesh.name = 'Humanoid_Space_Tether';

  const handsMesh = new THREE.Mesh(geos.hands1P, handsMat);
  handsMesh.name = 'Humanoid_1P_Hands'; handsMesh.frustumCulled = false;
  const legsMesh = new THREE.Mesh(geos.legs1P, legsMat);
  legsMesh.name = 'Humanoid_1P_Legs'; legsMesh.frustumCulled = false;
  const fullOpaqueMesh = new THREE.Mesh(geos.fullOpaque, fullMat);
  fullOpaqueMesh.name = 'Humanoid_Full_Opaque'; fullOpaqueMesh.frustumCulled = false;
  const glassShellMesh = new THREE.Mesh(geos.glassShell, frostMat);
  glassShellMesh.name = 'Humanoid_Glass_Shell'; glassShellMesh.frustumCulled = false; glassShellMesh.renderOrder = 4;

  group.add(handsMesh, legsMesh, fullOpaqueMesh, glassShellMesh, tether.mesh);

  const handsMats = handsMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const legsMats = legsMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const fullMats = fullMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const frostMats = frostMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const allMats = [handsMat, legsMat, fullMat, frostMat];

  // Pre-allocated scratch math objects (zero GC in update()).
  const _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4(), _mC = new THREE.Matrix4();
  const _mD = new THREE.Matrix4(), _mCurl = new THREE.Matrix4();
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _v = new THREE.Vector3(), _sc = new THREE.Vector3(1, 1, 1);
  const _tetherEnd = new THREE.Vector3(), _bodyPos = new THREE.Vector3();

  let state: HumanoidState = 'SEATED_PILOT';
  let view: HumanoidViewMode = '1p';
  let blend = 1.0, cabinMix = 0.45, disposed = false;

  const applyVisibility = (): void => {
    const is3p = view === '3p';
    const isFullMode = state === 'CHARGING_RECLINER' || state === 'EVA_TETHER';
    handsMesh.visible = state === 'SEATED_PILOT' || state === 'GETTING_UP' || state === 'HATCH_EGRESS' || (isFullMode && !is3p);
    legsMesh.visible = state === 'GETTING_UP' || state === 'HATCH_EGRESS' || (isFullMode && !is3p);
    fullOpaqueMesh.visible = isFullMode && is3p;
    glassShellMesh.visible = isFullMode && is3p;
    tether.mesh.visible = state === 'EVA_TETHER';
  };

  const placeArm = (
    wrist: THREE.Vector3, tx: number, ty: number, tz: number,
    rx: number, ry: number, rz: number, scale: number, curlRad: number, baseIdx: number,
  ): void => {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _v.set(tx, ty, tz); _sc.set(scale, scale, scale);
    _mA.compose(_v, _q, _sc); _mB.makeTranslation(-wrist.x, -wrist.y, -wrist.z); _mA.multiply(_mB);
    handsMats[baseIdx].copy(_mA); handsMats[baseIdx + 1].copy(_mA);
    composeAroundPivot(_mCurl, wrist, _e, _q, _mB, _mC, _mD, -curlRad, 0, 0);
    handsMats[baseIdx + 2].copy(_mA).multiply(_mCurl);
    composeAroundPivot(_mCurl, wrist, _e, _q, _mB, _mC, _mD, -curlRad * 0.55, 0, 0);
    handsMats[baseIdx + 3].copy(_mA).multiply(_mCurl);
  };

  const syncSeatedHands = (throttle: number, sx: number, sy: number, elapsed: number): void => {
    const t = Math.max(0, Math.min(0.99, throttle));
    const breath = Math.sin(elapsed * 1.4) * 0.0025;
    // Console wing: con=(0,-0.04,-3.05), rx=-0.65, scale=0.55.
    // Rx ~2.32–2.38 drops elbows down/back below frame while angling dorsal armor and fingers forward-up onto the grips.
    placeArm(WRIST_L, -0.335, -0.056 + t * 0.114 + breath, -2.86 - t * 0.087, 2.38 - t * 0.14, -0.18, -0.08, 1.52, 0.30 + t * 0.12, 0);
    placeArm(WRIST_R, 0.335 + sx * 0.030, 0.002 - sy * 0.026 + breath, -2.89 + sy * 0.022, 2.32 + sy * 0.14, 0.18 - sx * 0.16, 0.08 - sx * 0.14, 1.52, 0.36, 4);
  };

  const syncFullCharging = (elapsed: number): void => {
    // Seated on Zone B fluted-glass chair (0.58,-0.955,1.9), angled 3/4 toward pilot eye.
    fullOpaqueMesh.position.set(0.50, -0.84, 1.86);
    fullOpaqueMesh.rotation.set(0, -Math.PI * 0.68, 0);
    fullOpaqueMesh.scale.setScalar(1.0);
    glassShellMesh.position.copy(fullOpaqueMesh.position);
    glassShellMesh.rotation.copy(fullOpaqueMesh.rotation);
    glassShellMesh.scale.copy(fullOpaqueMesh.scale);

    const breath = Math.sin(elapsed * 1.15) * 0.018;
    composeAroundPivot(fullMats[0], HIP_PIVOT, _e, _q, _mB, _mC, _mD, -0.20 + breath, 0, 0);
    composeAroundPivot(_mA, NECK_PIVOT, _e, _q, _mB, _mC, _mD, 0.14 + breath * 0.6, 0.12, 0);
    fullMats[1].copy(fullMats[0]).multiply(_mA);
    composeAroundPivot(_mA, SHOULDER_L, _e, _q, _mB, _mC, _mD, -0.45, 0, 0.14);
    fullMats[2].copy(fullMats[0]).multiply(_mA);
    composeAroundPivot(_mA, SHOULDER_R, _e, _q, _mB, _mC, _mD, -0.45, 0, -0.14);
    fullMats[3].copy(fullMats[0]).multiply(_mA);
    composeAroundPivot(fullMats[4], HIP_L, _e, _q, _mB, _mC, _mD, -1.08, 0, 0);
    composeAroundPivot(fullMats[5], HIP_R, _e, _q, _mB, _mC, _mD, -1.08, 0, 0);
    composeAroundPivot(_mA, ELBOW_L, _e, _q, _mB, _mC, _mD, -0.58, 0.08, 0.10);
    fullMats[6].copy(fullMats[2]).multiply(_mA);
    composeAroundPivot(_mA, ELBOW_R, _e, _q, _mB, _mC, _mD, -0.58, -0.08, -0.10);
    fullMats[7].copy(fullMats[3]).multiply(_mA);
    for (let i = 0; i < 8; i++) frostMats[i].copy(fullMats[i]);
  };

  const syncFullEva = (elapsed: number): void => {
    const floatY = Math.sin(elapsed * 0.9) * 0.032;
    fullOpaqueMesh.position.set(0.40, 0.42 + floatY, -3.70);
    fullOpaqueMesh.rotation.set(0.16 + Math.sin(elapsed * 0.6) * 0.04, -0.58 + Math.sin(elapsed * 0.35) * 0.10, 0.06 + Math.sin(elapsed * 0.55) * 0.05);
    fullOpaqueMesh.scale.setScalar(0.96);
    glassShellMesh.position.copy(fullOpaqueMesh.position);
    glassShellMesh.rotation.copy(fullOpaqueMesh.rotation);
    glassShellMesh.scale.copy(fullOpaqueMesh.scale);

    for (let i = 0; i < 8; i++) fullMats[i].identity();
    composeAroundPivot(fullMats[2], SHOULDER_L, _e, _q, _mB, _mC, _mD, -0.35, 0, 0.24);
    composeAroundPivot(fullMats[3], SHOULDER_R, _e, _q, _mB, _mC, _mD, -0.25, 0, -0.22);
    composeAroundPivot(fullMats[4], HIP_L, _e, _q, _mB, _mC, _mD, 0.16 + Math.sin(elapsed * 0.7) * 0.06, 0, 0.05);
    composeAroundPivot(fullMats[5], HIP_R, _e, _q, _mB, _mC, _mD, -0.10 - Math.sin(elapsed * 0.7) * 0.06, 0, -0.05);
    composeAroundPivot(_mA, ELBOW_L, _e, _q, _mB, _mC, _mD, -0.40, 0, 0);
    fullMats[6].copy(fullMats[2]).multiply(_mA);
    composeAroundPivot(_mA, ELBOW_R, _e, _q, _mB, _mC, _mD, -0.34, 0, 0);
    fullMats[7].copy(fullMats[3]).multiply(_mA);
    for (let i = 0; i < 8; i++) frostMats[i].copy(fullMats[i]);

    fullOpaqueMesh.updateMatrix();
    _tetherEnd.copy(CANISTER_PORT_LOCAL).applyMatrix4(fullMats[0]).applyMatrix4(fullOpaqueMesh.matrix);
    tether.update(HATCH_ANCHOR, _tetherEnd, 0.14, elapsed, true);
  };

  const syncDownward1P = (elapsed: number, pitchOffset: number, legZ: number, handY: number): void => {
    const sway = Math.sin(elapsed * 1.1) * 0.006;
    handsMesh.position.set(0, 0, 0); handsMesh.rotation.set(0, 0, 0);
    placeArm(WRIST_L, -0.26, handY + 0.02 + sway, -2.36, 2.28 + pitchOffset * 0.4, -0.16, -0.10, 1.32, 0.24, 0);
    placeArm(WRIST_R, 0.26, handY + 0.02 + sway, -2.36, 2.28 + pitchOffset * 0.4, 0.16, 0.10, 1.32, 0.24, 4);
    // Euler 'XYZ' applies Ry(PI) then Rx(+1.46): hips -> +Z (pilot), boots -> -Z (ahead), knees/toes -> +Y (up).
    legsMesh.position.set(0, -0.09 + sway * 0.4, legZ - 0.18);
    legsMesh.rotation.set(1.46 - pitchOffset * 0.25, Math.PI, 0);
    legsMesh.scale.setScalar(1.28);
    for (let i = 0; i < 6; i++) legsMats[i].identity();
  };

  applyVisibility();

  return {
    group,
    setState(next: HumanoidState, instant = false): void {
      if (state === next && !instant) return;
      state = next; blend = instant ? 1.0 : 0.0;
      if (instant) cabinMix = targetCabinMix(next);
      applyVisibility();
    },
    getState: (): HumanoidState => state,
    setSkyCube(tex: THREE.CubeTexture | null): void {
      const hasSky = tex ? 1.0 : 0.0;
      for (let i = 0; i < allMats.length; i++) {
        allMats[i].uniforms.uSkyCube.value = tex;
        allMats[i].uniforms.uHasSky.value = hasSky;
      }
    },
    setCameraPreset(nextView: HumanoidViewMode): void { view = nextView; applyVisibility(); },
    update(opts: HumanoidRigUpdateOpts): void {
      if (disposed) return;
      const safeDt = Math.min(Math.max(opts.dt, 0), 0.05);
      if (blend < 1.0) blend = Math.min(1.0, blend + safeDt * 1.4);
      cabinMix += (targetCabinMix(state) - cabinMix) * Math.min(1.0, safeDt * 6.0);
      const pulse = state === 'CHARGING_RECLINER' ? 0.65 + 0.35 * Math.sin(opts.elapsed * 2.1) : state === 'EVA_TETHER' ? 0.35 : 0.12;
      for (let i = 0; i < allMats.length; i++) {
        const u = allMats[i].uniforms;
        u.uCabinMix.value = cabinMix; u.uPulse.value = pulse; u.uTime.value = opts.elapsed;
        (u.uSunDir.value as THREE.Vector3).copy(opts.sunDir);
        (u.uLightColor.value as THREE.Color).copy(opts.lightColor);
      }
      if (state === 'SEATED_PILOT') {
        handsMesh.position.set(0, 0, 0); handsMesh.rotation.set(0, 0, 0);
        syncSeatedHands(opts.throttle, opts.stickX, opts.stickY, opts.elapsed);
      } else if (state === 'GETTING_UP') {
        _bodyPos.lerpVectors(PILOT_SEAT_ANCHOR, CHARGING_ANCHOR, blend);
        syncDownward1P(opts.elapsed, 0.12, -2.42 + blend * 0.25, -0.14);
      } else if (state === 'CHARGING_RECLINER') {
        if (view === '3p') syncFullCharging(opts.elapsed);
        else syncDownward1P(opts.elapsed, 0.0, -2.42, -0.12);
      } else if (state === 'HATCH_EGRESS') {
        _bodyPos.lerpVectors(CHARGING_ANCHOR, HATCH_ANCHOR, blend);
        syncDownward1P(opts.elapsed, 0.25, -2.46, -0.20);
      } else if (state === 'EVA_TETHER') {
        if (view === '3p') syncFullEva(opts.elapsed);
        else {
          syncDownward1P(opts.elapsed, -0.1, -2.48, -0.16);
          _tetherEnd.set(0, -0.22, -2.05);
          tether.update(HATCH_ANCHOR, _tetherEnd, 0.18, opts.elapsed, true);
        }
      }
      applyVisibility();
    },
    getDrawCount: (): number =>
      (handsMesh.visible ? 1 : 0) + (legsMesh.visible ? 1 : 0)
      + (fullOpaqueMesh.visible ? 1 : 0) + (glassShellMesh.visible ? 1 : 0) + (tether.mesh.visible ? 1 : 0),
    dispose(): void {
      if (disposed) return; disposed = true;
      geos.hands1P.dispose(); geos.legs1P.dispose(); geos.fullOpaque.dispose(); geos.glassShell.dispose();
      for (let i = 0; i < allMats.length; i++) allMats[i].dispose();
      tether.dispose();
    },
  };
}
