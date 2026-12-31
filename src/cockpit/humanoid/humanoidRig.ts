import * as THREE from 'three';
import { buildHumanoidGeometries } from './humanoidBody';
import { HUMANOID_JOINTS } from './humanoidPalette';
import { createHumanoidFrostMaterial, createHumanoidMetalMaterial } from './humanoidShaders';
import { createSpaceTether } from './spaceTether';

export type HumanoidState =
  | 'SEATED_PILOT' | 'GETTING_UP' | 'CHARGING_RECLINER' | 'HATCH_EGRESS' | 'EVA_TETHER';
export type HumanoidViewMode = '1p' | '3p';

export interface HumanoidRigUpdateOpts {
  throttle: number; stickX: number; stickY: number;
  sunDir: THREE.Vector3; lightColor: THREE.Color; elapsed: number; dt: number; starWash?: number;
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

const HATCH_ANCHOR = new THREE.Vector3(0, -0.965, 0);
const CANISTER_PORT = new THREE.Vector3(0, 0.512, -0.108);
const HIP_PIVOT = new THREE.Vector3(0, 0.356, 0);
const NECK_PIVOT = new THREE.Vector3(0, 0.60, 0.002);
const HIP_L = new THREE.Vector3(-0.072, 0.34, -0.005), HIP_R = new THREE.Vector3(0.072, 0.34, -0.005);
const SH_L = new THREE.Vector3(-HUMANOID_JOINTS.shoulder[0], HUMANOID_JOINTS.shoulder[1], HUMANOID_JOINTS.shoulder[2]);
const SH_R = new THREE.Vector3(HUMANOID_JOINTS.shoulder[0], HUMANOID_JOINTS.shoulder[1], HUMANOID_JOINTS.shoulder[2]);
const SH1_L = new THREE.Vector3(-HUMANOID_JOINTS.shoulder[0], 0.438, 0.005);
const SH1_R = new THREE.Vector3(HUMANOID_JOINTS.shoulder[0], 0.438, 0.005);
const EL_L = new THREE.Vector3(-HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
const EL_R = new THREE.Vector3(HUMANOID_JOINTS.elbow[0], HUMANOID_JOINTS.elbow[1], HUMANOID_JOINTS.elbow[2]);
const WR_L = new THREE.Vector3(-HUMANOID_JOINTS.wrist[0], HUMANOID_JOINTS.wrist[1], HUMANOID_JOINTS.wrist[2]);
const WR_R = new THREE.Vector3(HUMANOID_JOINTS.wrist[0], HUMANOID_JOINTS.wrist[1], HUMANOID_JOINTS.wrist[2]);
const KN_L = new THREE.Vector3(-HUMANOID_JOINTS.knee[0], HUMANOID_JOINTS.knee[1], HUMANOID_JOINTS.knee[2]);
const KN_R = new THREE.Vector3(HUMANOID_JOINTS.knee[0], HUMANOID_JOINTS.knee[1], HUMANOID_JOINTS.knee[2]);
const AN_L = new THREE.Vector3(-HUMANOID_JOINTS.ankle[0], HUMANOID_JOINTS.ankle[1], HUMANOID_JOINTS.ankle[2]);
const AN_R = new THREE.Vector3(HUMANOID_JOINTS.ankle[0], HUMANOID_JOINTS.ankle[1], HUMANOID_JOINTS.ankle[2]);
const REF_X = new THREE.Vector3(1, 0, 0);

function targetCabinMix(s: HumanoidState): number {
  return s === 'SEATED_PILOT' ? 0.45 : s === 'EVA_TETHER' ? 0.0 : 1.0;
}

export function createHumanoidRig(skyCube: THREE.CubeTexture | null): HumanoidRigHandle {
  const group = new THREE.Group();
  group.name = 'Humanoid_Rig_Group';

  const geos = buildHumanoidGeometries();
  // Release legacy Pass 18 split geometries immediately; body1P replaces them with 1 draw call.
  geos.hands1P.dispose();
  geos.legs1P.dispose();

  const bodyMat = createHumanoidMetalMaterial(skyCube);
  const fullMat = createHumanoidMetalMaterial(skyCube);
  const frostMat = createHumanoidFrostMaterial(skyCube);
  const tether = createSpaceTether();
  tether.mesh.name = 'Humanoid_Space_Tether';

  const body1PMesh = new THREE.Mesh(geos.body1P, bodyMat);
  body1PMesh.name = 'Humanoid_1P_Body'; body1PMesh.frustumCulled = false;
  const fullOpaqueMesh = new THREE.Mesh(geos.fullOpaque, fullMat);
  fullOpaqueMesh.name = 'Humanoid_Full_Opaque'; fullOpaqueMesh.frustumCulled = false;
  const glassShellMesh = new THREE.Mesh(geos.glassShell, frostMat);
  glassShellMesh.name = 'Humanoid_Glass_Shell'; glassShellMesh.frustumCulled = false; glassShellMesh.renderOrder = 4;
  group.add(body1PMesh, fullOpaqueMesh, glassShellMesh, tether.mesh);

  const bodyMats = bodyMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const fullMats = fullMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const frostMats = frostMat.uniforms.uPartMats.value as THREE.Matrix4[];
  const allMats = [bodyMat, fullMat, frostMat];

  // Pre-allocated scratch objects (zero GC in update()).
  const _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4(), _mC = new THREE.Matrix4();
  const _mD = new THREE.Matrix4(), _mBL = new THREE.Matrix4(), _mBW = new THREE.Matrix4(), _mS = new THREE.Matrix4();
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _v = new THREE.Vector3(), _sc = new THREE.Vector3(1, 1, 1);
  const _uL = new THREE.Vector3(), _fL = new THREE.Vector3(), _tL = new THREE.Vector3();
  const _uW = new THREE.Vector3(), _fW = new THREE.Vector3(), _tW = new THREE.Vector3();
  const _pSh = new THREE.Vector3(), _pEl = new THREE.Vector3(), _pWr = new THREE.Vector3();
  const _pHi = new THREE.Vector3(), _pKn = new THREE.Vector3(), _pAn = new THREE.Vector3();
  const _tetherEnd = new THREE.Vector3();

  let state: HumanoidState = 'SEATED_PILOT', view: HumanoidViewMode = '1p';
  let blend = 1.0, cabinMix = 0.45, disposed = false;

  const pivotRot = (out: THREE.Matrix4, p: THREE.Vector3, rx: number, ry: number, rz: number): THREE.Matrix4 => {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _mD.makeRotationFromQuaternion(_q);
    _mC.makeTranslation(p.x, p.y, p.z); _mB.makeTranslation(-p.x, -p.y, -p.z);
    return out.copy(_mC).multiply(_mD).multiply(_mB);
  };

  // Right-handed basis map: out * aL = aW and out * bL = bW (zero gaps, outward FrontSide normals).
  const mapSeg = (out: THREE.Matrix4, aL: THREE.Vector3, bL: THREE.Vector3, aW: THREE.Vector3, bW: THREE.Vector3, rSc: number): void => {
    _uL.subVectors(bL, aL); const lenL = _uL.length() || 1; _uL.multiplyScalar(1 / lenL);
    _fL.crossVectors(REF_X, _uL).normalize(); _tL.crossVectors(_uL, _fL);
    _mBL.makeBasis(_tL, _uL, _fL).transpose();
    _uW.subVectors(bW, aW); const lenW = _uW.length() || 1; _uW.multiplyScalar(1 / lenW);
    _fW.crossVectors(REF_X, _uW).normalize(); _tW.crossVectors(_uW, _fW);
    _mBW.makeBasis(_tW, _uW, _fW);
    _mS.makeScale(rSc, lenW / lenL, rSc); _mB.makeTranslation(-aL.x, -aL.y, -aL.z); _mC.makeTranslation(aW.x, aW.y, aW.z);
    out.copy(_mC).multiply(_mBW).multiply(_mS).multiply(_mBL).multiply(_mB);
  };

  const applyVisibility = (): void => {
    const is3p = view === '3p';
    const isFull = state === 'CHARGING_RECLINER' || state === 'EVA_TETHER';
    body1PMesh.visible = state === 'SEATED_PILOT' || state === 'GETTING_UP' || state === 'HATCH_EGRESS' || (isFull && !is3p);
    fullOpaqueMesh.visible = isFull && is3p;
    glassShellMesh.visible = isFull && is3p;
    tether.mesh.visible = state === 'EVA_TETHER' || state === 'HATCH_EGRESS';
  };

  const placeHand = (out: THREE.Matrix4, wr: THREE.Vector3, tx: number, ty: number, tz: number, rx: number, ry: number, rz: number): void => {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _v.set(tx, ty, tz); _sc.set(1.52, 1.52, 1.52);
    out.compose(_v, _q, _sc); _mB.makeTranslation(-wr.x, -wr.y, -wr.z); out.multiply(_mB);
  };

  const sync1P = (
    ty: number, tz: number, tp: number, sc: number, shY: number, shZ: number, elX: number, elY: number, elZ: number,
    lx: number, ly: number, lz: number, lrx: number, lry: number, lrz: number,
    rx: number, ry: number, rz: number, rrx: number, rry: number, rrz: number,
    knY: number, knZ: number, anY: number, anZ: number,
  ): void => {
    body1PMesh.position.set(0, 0, 0); body1PMesh.rotation.set(0, 0, 0); body1PMesh.scale.setScalar(1);
    _e.set(tp, Math.PI, 0); _q.setFromEuler(_e); _v.set(0, ty, tz); _sc.set(sc, sc, sc);
    bodyMats[0].compose(_v, _q, _sc); bodyMats[1].copy(bodyMats[0]);

    _pSh.set(-0.158, shY, shZ); _pEl.set(-elX, elY, elZ); _pWr.set(lx, ly, lz);
    mapSeg(bodyMats[2], SH1_L, EL_L, _pSh, _pEl, 1.48); mapSeg(bodyMats[4], EL_L, WR_L, _pEl, _pWr, 1.46);
    placeHand(bodyMats[6], WR_L, lx, ly, lz, lrx, lry, lrz);
    _pHi.set(-0.105, ty + 0.34 * sc, tz + 0.01); _pKn.set(-0.135, knY, knZ); _pAn.set(-0.145, anY, anZ);
    mapSeg(bodyMats[8], HIP_L, KN_L, _pHi, _pKn, 1.38); mapSeg(bodyMats[10], KN_L, AN_L, _pKn, _pAn, 1.38);

    _pSh.set(0.158, shY, shZ); _pEl.set(elX, elY, elZ); _pWr.set(rx, ry, rz);
    mapSeg(bodyMats[3], SH1_R, EL_R, _pSh, _pEl, 1.48); mapSeg(bodyMats[5], EL_R, WR_R, _pEl, _pWr, 1.46);
    placeHand(bodyMats[7], WR_R, rx, ry, rz, rrx, rry, rrz);
    _pHi.set(0.105, ty + 0.34 * sc, tz + 0.01); _pKn.set(0.135, knY, knZ); _pAn.set(0.145, anY, anZ);
    mapSeg(bodyMats[9], HIP_R, KN_R, _pHi, _pKn, 1.38); mapSeg(bodyMats[11], KN_R, AN_R, _pKn, _pAn, 1.38);
  };

  const copyToGlass = (): void => {
    glassShellMesh.position.copy(fullOpaqueMesh.position);
    glassShellMesh.rotation.copy(fullOpaqueMesh.rotation);
    glassShellMesh.scale.copy(fullOpaqueMesh.scale);
    for (let i = 0; i < 12; i++) frostMats[i].copy(fullMats[i]);
  };

  const syncFullCharging = (elapsed: number): void => {
    fullOpaqueMesh.position.set(0.50, -0.84, 1.86); fullOpaqueMesh.rotation.set(0, -Math.PI * 0.68, 0); fullOpaqueMesh.scale.setScalar(1.0);
    const breath = Math.sin(elapsed * 1.15) * 0.018;
    pivotRot(fullMats[0], HIP_PIVOT, -0.20 + breath, 0, 0);
    pivotRot(_mA, NECK_PIVOT, 0.14 + breath * 0.6, 0.12, 0); fullMats[1].copy(fullMats[0]).multiply(_mA);
    pivotRot(_mA, SH_L, -0.45, 0, 0.14); fullMats[2].copy(fullMats[0]).multiply(_mA);
    pivotRot(_mA, SH_R, -0.45, 0, -0.14); fullMats[3].copy(fullMats[0]).multiply(_mA);
    pivotRot(_mA, EL_L, -0.58, 0.08, 0.10); fullMats[4].copy(fullMats[2]).multiply(_mA);
    pivotRot(_mA, EL_R, -0.58, -0.08, -0.10); fullMats[5].copy(fullMats[3]).multiply(_mA);
    pivotRot(_mA, WR_L, -0.18, 0, 0); fullMats[6].copy(fullMats[4]).multiply(_mA);
    pivotRot(_mA, WR_R, -0.18, 0, 0); fullMats[7].copy(fullMats[5]).multiply(_mA);
    pivotRot(fullMats[8], HIP_L, -1.08, 0, 0); pivotRot(fullMats[9], HIP_R, -1.08, 0, 0);
    pivotRot(_mA, KN_L, 0.86, 0, 0); fullMats[10].copy(fullMats[8]).multiply(_mA);
    pivotRot(_mA, KN_R, 0.86, 0, 0); fullMats[11].copy(fullMats[9]).multiply(_mA);
    copyToGlass();
  };

  const syncFullEva = (elapsed: number): void => {
    const floatY = Math.sin(elapsed * 0.9) * 0.032;
    fullOpaqueMesh.position.set(0.40, 0.42 + floatY, -3.70);
    fullOpaqueMesh.rotation.set(0.16 + Math.sin(elapsed * 0.6) * 0.04, -0.58 + Math.sin(elapsed * 0.35) * 0.10, 0.06 + Math.sin(elapsed * 0.55) * 0.05);
    fullOpaqueMesh.scale.setScalar(0.96);
    for (let i = 0; i < 12; i++) fullMats[i].identity();
    pivotRot(fullMats[2], SH_L, -0.35, 0, 0.24); pivotRot(fullMats[3], SH_R, -0.25, 0, -0.22);
    pivotRot(_mA, EL_L, -0.40, 0, 0); fullMats[4].copy(fullMats[2]).multiply(_mA);
    pivotRot(_mA, EL_R, -0.34, 0, 0); fullMats[5].copy(fullMats[3]).multiply(_mA);
    fullMats[6].copy(fullMats[4]); fullMats[7].copy(fullMats[5]);
    pivotRot(fullMats[8], HIP_L, 0.16 + Math.sin(elapsed * 0.7) * 0.06, 0, 0.05);
    pivotRot(fullMats[9], HIP_R, -0.10 - Math.sin(elapsed * 0.7) * 0.06, 0, -0.05);
    pivotRot(_mA, KN_L, 0.22, 0, 0); fullMats[10].copy(fullMats[8]).multiply(_mA);
    pivotRot(_mA, KN_R, 0.18, 0, 0); fullMats[11].copy(fullMats[9]).multiply(_mA);
    copyToGlass();
    fullOpaqueMesh.updateMatrix();
    _tetherEnd.copy(CANISTER_PORT).applyMatrix4(fullMats[0]).applyMatrix4(fullOpaqueMesh.matrix);
    tether.update(HATCH_ANCHOR, _tetherEnd, 0.14, elapsed, true, 0.36 + 0.12 * Math.sin(elapsed * 0.8));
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
      const sway = Math.sin(opts.elapsed * 1.1) * 0.008;
      if (state === 'SEATED_PILOT') {
        const t = Math.max(0, Math.min(0.99, opts.throttle)), br = Math.sin(opts.elapsed * 1.4) * 0.0025;
        // Eye at (0, 0.14, -2.0); torso top at y=-0.05 (>= 19 cm clearance above collar).
        sync1P(
          -0.66 + br, -2.04, 0.12, 1.38, -0.052 + br, -2.06, 0.285, -0.155 + br, -2.47,
          -0.335, -0.056 + t * 0.114 + br, -2.86 - t * 0.087, 2.38 - t * 0.14, -0.18, -0.08,
          0.335 + opts.stickX * 0.030, 0.002 - opts.stickY * 0.026 + br, -2.89 + opts.stickY * 0.022,
          2.32 + opts.stickY * 0.14, 0.18 - opts.stickX * 0.16, 0.08 - opts.stickX * 0.14,
          -0.25, -2.44, -0.68, -2.56,
        );
      } else if (state === 'GETTING_UP') {
        sync1P(-0.62 + sway, -2.02 + blend * 0.08, 0.08, 1.38, -0.04 + sway, -2.04, 0.27, -0.14, -2.35, -0.26, -0.10 + sway, -2.52, 2.24, -0.16, -0.10, 0.26, -0.10 + sway, -2.52, 2.24, 0.16, 0.10, -0.28, -2.40, -0.72, -2.46);
      } else if (state === 'CHARGING_RECLINER') {
        if (view === '3p') syncFullCharging(opts.elapsed);
        else sync1P(-0.64 + sway, -2.02, 0.06, 1.36, -0.05, -2.05, 0.26, -0.18, -2.34, -0.24, -0.14 + sway, -2.54, 2.26, -0.14, -0.08, 0.24, -0.14 + sway, -2.54, 2.26, 0.14, 0.08, -0.26, -2.44, -0.66, -2.62);
      } else if (state === 'HATCH_EGRESS') {
        sync1P(-0.68 + sway, -2.00, 0.20, 1.36, -0.09, -2.03, 0.28, -0.22, -2.30, -0.28, -0.22 + sway, -2.46, 2.18, -0.18, -0.10, 0.28, -0.22 + sway, -2.46, 2.18, 0.18, 0.10, -0.34, -2.38, -0.76, -2.42);
        _tetherEnd.set(0, -0.30, -1.92);
        tether.update(HATCH_ANCHOR, _tetherEnd, 0.16, opts.elapsed, true, 0.62);
      } else if (state === 'EVA_TETHER') {
        if (view === '3p') syncFullEva(opts.elapsed);
        else {
          sync1P(-0.66 + sway, -2.02, 0.08, 1.36, -0.06, -2.05, 0.29, -0.18, -2.34, -0.28, -0.12 + sway, -2.56, 2.24, -0.16, -0.08, 0.28, -0.12 + sway, -2.56, 2.24, 0.16, 0.08, -0.30, -2.46, -0.72, -2.62);
          _tetherEnd.set(0, -0.22, -2.05);
          tether.update(HATCH_ANCHOR, _tetherEnd, 0.18, opts.elapsed, true, 0.40);
        }
      }
      applyVisibility();
    },
    getDrawCount: (): number =>
      (body1PMesh.visible ? 1 : 0) + (fullOpaqueMesh.visible ? 1 : 0) + (glassShellMesh.visible ? 1 : 0) + (tether.mesh.visible ? 1 : 0),
    dispose(): void {
      if (disposed) return; disposed = true;
      geos.body1P.dispose(); geos.fullOpaque.dispose(); geos.glassShell.dispose();
      for (let i = 0; i < allMats.length; i++) allMats[i].dispose();
      tether.dispose();
    },
  };
}
