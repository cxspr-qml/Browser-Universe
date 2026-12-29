import * as THREE from 'three';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const PI = Math.PI;
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _scale = new THREE.Vector3(1, 1, 1);

const MAG_PAD_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MAG_PAD_DISC_FRAG = /* glsl */ `
precision highp float;
uniform float uGlow;
varying vec2 vUv;
void main() {
  float r = length(vUv * 2.0 - 1.0);
  float core = (1.0 - smoothstep(0.04, 0.45, r)) * 0.92;
  float mid = (1.0 - smoothstep(0.28, 0.85, r)) * 0.42;
  float edge = 1.0 - smoothstep(0.75, 1.0, r);
  float a = (core + mid) * edge * uGlow;
  vec3 col = mix(vec3(0.24, 0.58, 1.0), vec3(0.74, 0.92, 1.0), core);
  gl_FragColor = vec4(col * a, a);
}
`;

const MAG_PAD_AURA_FRAG = /* glsl */ `
precision highp float;
uniform float uGlow;
varying vec2 vUv;
void main() {
  float vFade = (1.0 - smoothstep(0.0, 1.0, vUv.y)) * smoothstep(0.0, 0.14, vUv.y);
  float a = vFade * 0.16 * uGlow;
  gl_FragColor = vec4(vec3(0.38, 0.75, 1.0) * a, a);
}
`;

function addLocal(
  ub: UberBatchBuilder, geo: THREE.BufferGeometry, col: number, metal: number, rough: number,
  mode: number, pm: THREE.Matrix4, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0,
): void {
  _quat.setFromEuler(new THREE.Euler(rx, ry, rz));
  _mid.set(x, y, z);
  _mat.compose(_mid, _quat, _scale);
  _mat.premultiply(pm);
  ub.add(geo, col, metal, rough, mode, 0.94, _mat);
}

function addBeam(
  ub: UberBatchBuilder, a: THREE.Vector3, b: THREE.Vector3, r: number, col: number,
  metal: number, rough: number, pm?: THREE.Matrix4,
): void {
  _dir.subVectors(b, a);
  const len = _dir.length();
  _mid.addVectors(a, b).multiplyScalar(0.5);
  _quat.setFromUnitVectors(_up, _dir.normalize());
  _mat.compose(_mid, _quat, _scale);
  if (pm) _mat.premultiply(pm);
  ub.add(new THREE.CylinderGeometry(r, r, len, 8), col, metal, rough, MAT_MODE_LINEAR, 0.95, _mat);
}

function makeSlabGeo(pts: readonly number[], depth: number, bev: number): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 6) {
    sh.bezierCurveTo(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
  }
  const geo = new THREE.ExtrudeGeometry(sh, {
    depth,
    bevelSize: bev,
    bevelThickness: bev,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(PI * 0.5);
  return geo;
}

export function buildAetherSpearAndSeat(
  studioMat: THREE.ShaderMaterial,
  sharedUber?: UberBatchBuilder,
  onGlowPart?: (geo: THREE.BufferGeometry, kind: number) => void,
  magGlowUniform?: { value: number },
): { group: THREE.Group; update: (elapsed: number, engineGlow: number) => void; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'Aether_Spear_And_Seat';
  const ub = sharedUber ?? new UberBatchBuilder();

  const CHROME = 0xeef0f5;
  const FRAME = 0xd6dae3;
  const DARK = 0x3b424d;
  const GOLD = 0xd9a93f;
  const CRIM = 0xa82028;
  const RAD_W = 0xf2f3f5;
  const MIRROR = 0xf2f4f8;
  const LEATHER = 0x7a4630;
  const TEAL = 0x6fd8e0;

  // --- SPEAR Probe mounted beneath forward dome ---
  const spM = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -1.28, -4.05),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.07, 0, 0)),
    _scale,
  );
  // Parabolic chrome dish & bezel
  addLocal(ub, new THREE.SphereGeometry(0.24, 28, 12, 0, PI * 2, 0, 1.15), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, spM, 0, 0, -0.1, PI * 0.5);
  addLocal(ub, new THREE.TorusGeometry(0.22, 0.014, 8, 32), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, spM, 0, 0, 0);
  // Gold MLI central bus & 4 xenon tank pods + white aux tank
  addLocal(ub, new THREE.CylinderGeometry(0.095, 0.095, 0.28, 18), GOLD, 1.0, 0.28, MAT_MODE_ISO, spM, 0, 0, -0.17, PI * 0.5);
  const diag = [PI / 4, (3 * PI) / 4, (5 * PI) / 4, (7 * PI) / 4];
  for (const a of diag) {
    const px = Math.cos(a) * 0.095;
    const py = Math.sin(a) * 0.095;
    addLocal(ub, new THREE.CylinderGeometry(0.036, 0.036, 0.13, 12), GOLD, 1.0, 0.28, MAT_MODE_ISO, spM, px, py, -0.22, PI * 0.5);
    addLocal(ub, new THREE.SphereGeometry(0.036, 10, 8), GOLD, 1.0, 0.28, MAT_MODE_ISO, spM, px, py, -0.155);
    addLocal(ub, new THREE.SphereGeometry(0.036, 10, 8), GOLD, 1.0, 0.28, MAT_MODE_ISO, spM, px, py, -0.285);
  }
  addLocal(ub, new THREE.CylinderGeometry(0.022, 0.022, 0.095, 10), RAD_W, 0.06, 0.58, MAT_MODE_ISO, spM, 0.108, 0, -0.26, PI * 0.5);
  addLocal(ub, new THREE.SphereGeometry(0.022, 8, 6), RAD_W, 0.06, 0.58, MAT_MODE_ISO, spM, 0.108, 0, -0.212);
  addLocal(ub, new THREE.SphereGeometry(0.022, 8, 6), RAD_W, 0.06, 0.58, MAT_MODE_ISO, spM, 0.108, 0, -0.308);
  // Square X-truss lattice boom (-0.30 .. -1.95) & 4 crimson coolant rails
  const corners: readonly [number, number][] = [[-0.052, -0.052], [0.052, -0.052], [0.052, 0.052], [-0.052, 0.052]];
  for (let i = 0; i < 4; i++) {
    const [x, y] = corners[i];
    const [x2, y2] = corners[(i + 1) % 4];
    addBeam(ub, new THREE.Vector3(x, y, -0.3), new THREE.Vector3(x, y, -1.95), 0.007, CHROME, 1.0, 0.08, spM);
    for (let k = 0; k < 11; k++) {
      addBeam(ub, new THREE.Vector3(x, y, -0.3 - k * 0.15), new THREE.Vector3(x2, y2, -0.45 - k * 0.15), 0.004, CHROME, 1.0, 0.1, spM);
    }
  }
  for (const [x, y] of [[0, 0.056], [0, -0.056], [0.056, 0], [-0.056, 0]] as const) {
    addLocal(ub, new THREE.BoxGeometry(0.01, 0.01, 1.62), CRIM, 0.55, 0.32, MAT_MODE_LINEAR, spM, x, y, -1.12);
  }
  // 4 symmetric MgO/Al2O3 white radiator fins at 45/135/225/315 deg
  const finSh = new THREE.Shape([[0.075, 0.72], [0.52, 0.78], [0.52, 1.52], [0.075, 1.46]].map(([r, z]) => new THREE.Vector2(r, z)));
  for (const a of diag) {
    const fGeo = new THREE.ExtrudeGeometry(finSh, { depth: 0.009, bevelEnabled: false });
    fGeo.rotateX(-PI * 0.5);
    addLocal(ub, fGeo, RAD_W, 0.06, 0.58, MAT_MODE_LINEAR, spM, 0, 0, 0, 0, 0, a);
    for (const z of [-0.82, -1.12, -1.4]) {
      const fM = new THREE.Matrix4().makeRotationZ(a).premultiply(spM);
      addLocal(ub, new THREE.BoxGeometry(0.022, 0.016, 0.032), FRAME, 1.0, 0.12, MAT_MODE_ISO, fM, 0.075, 0, z);
    }
  }
  // Dark ribbed LEU nano-reactor drum + crimson end cap
  addLocal(ub, new THREE.CylinderGeometry(0.08, 0.08, 0.2, 20), DARK, 0.9, 0.22, MAT_MODE_LINEAR, spM, 0, 0, -2.05, PI * 0.5);
  for (const z of [-1.97, -2.01, -2.05, -2.09, -2.13]) {
    addLocal(ub, new THREE.TorusGeometry(0.083, 0.007, 6, 24), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, spM, 0, 0, z);
  }
  addLocal(ub, new THREE.CylinderGeometry(0.092, 0.092, 0.034, 20), CRIM, 0.55, 0.32, MAT_MODE_RADIAL, spM, 0, 0, -2.17, PI * 0.5);
  // Aft vertical mounting pylon + flush hull flange + bus collar
  const idM = new THREE.Matrix4();
  addLocal(ub, new THREE.CylinderGeometry(0.044, 0.058, 0.02, 20), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, idM, 0, -1.008, -4.275);
  addLocal(ub, new THREE.TorusGeometry(0.056, 0.0055, 6, 24), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, idM, 0, -1.0, -4.275, PI * 0.5);
  addBeam(ub, new THREE.Vector3(0, -1.008, -4.275), new THREE.Vector3(0, -1.208, -4.275), 0.022, CHROME, 1.0, 0.08);
  addLocal(ub, new THREE.TorusGeometry(0.096, 0.013, 6, 24), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, idM, 0, -1.292, -4.22, -0.07);

  // --- Levitating Chrome Pilot Chair ---
  const chM = new THREE.Matrix4().makeTranslation(0, -0.74, -1.7);
  ub.add(makeSlabGeo([0, 0.84, -0.07, 0.4, 0.05, 0.04, 0.42, 0, 0.75, -0.03, 1.02, 0.1, 1.02, 0.27, 1.02, 0.33, 0.96, 0.33, 0.88, 0.31, 0.7, 0.27, 0.6, 0.2, 0.42, 0.22, 0.2, 0.25, 0.17, 0.5, 0.15, 0.8, 0.13, 0.9, 0.02, 0.93, 0, 0.84], 0.34, 0.06), MIRROR, 1.0, 0.12, MAT_MODE_ISO, 0.94, chM);
  ub.add(makeSlabGeo([0.19, 0.8, 0.2, 0.55, 0.25, 0.33, 0.42, 0.3, 0.6, 0.27, 0.68, 0.38, 0.86, 0.37, 0.92, 0.36, 0.9, 0.29, 0.84, 0.29, 0.68, 0.28, 0.6, 0.2, 0.42, 0.22, 0.22, 0.25, 0.18, 0.5, 0.15, 0.8, 0.15, 0.84, 0.19, 0.84, 0.19, 0.8], 0.28, 0.025), LEATHER, 0.05, 0.48, MAT_MODE_ISO, 0.9, chM);
  for (const x of [-0.25, 0.25]) {
    const armGeo = makeSlabGeo([0.02, 0.82, -0.02, 0.45, 0.1, 0.15, 0.45, 0.1, 0.75, 0.07, 0.98, 0.15, 0.98, 0.28, 0.85, 0.3, 0.72, 0.5, 0.5, 0.46, 0.3, 0.43, 0.28, 0.75, 0.14, 0.86, 0.08, 0.9, 0.02, 0.88, 0.02, 0.82], 0.03, 0.022);
    armGeo.translate(x, 0, 0);
    ub.add(armGeo, MIRROR, 1.0, 0.12, MAT_MODE_ISO, 0.94, chM);
    const cv = new THREE.CatmullRomCurve3([[0.14, 0.87], [0.27, 0.62], [0.5, 0.48], [0.74, 0.43], [0.96, 0.3]].map(([u, y]) => new THREE.Vector3(x, y, -u)));
    ub.add(new THREE.TubeGeometry(cv, 28, 0.03, 8, false), LEATHER, 0.05, 0.48, MAT_MODE_ISO, 0.9, chM);
  }
  addLocal(ub, new THREE.BoxGeometry(0.36, 0.018, 0.012), TEAL, 0.0, 0.2, MAT_MODE_EMISSIVE, chM, 0, 0.24, -1.083);
  addLocal(ub, new THREE.TorusGeometry(0.155, 0.0085, 8, 32), 0x72c8ff, 0.0, 0.2, MAT_MODE_EMISSIVE, chM, 0, -0.056, -0.44, PI * 0.5);
  addLocal(ub, new THREE.TorusGeometry(0.092, 0.0045, 6, 28), 0xbfeaff, 0.0, 0.2, MAT_MODE_EMISSIVE, chM, 0, -0.058, -0.44, PI * 0.5);

  // --- Magnetic Levitation Pad seated atop front support ring ---
  const mpM = new THREE.Matrix4().makeTranslation(0, -0.905, -2.25);
  addLocal(ub, new THREE.CylinderGeometry(0.285, 0.325, 0.018, 32), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, mpM, 0, 0.009, 0);
  addLocal(ub, new THREE.CylinderGeometry(0.242, 0.252, 0.01, 28), 0x141c28, 0.55, 0.28, MAT_MODE_RADIAL, mpM, 0, 0.017, 0);
  addLocal(ub, new THREE.TorusGeometry(0.29, 0.007, 6, 36), CHROME, 1.0, 0.08, MAT_MODE_RADIAL, mpM, 0, 0.018, 0, PI * 0.5);
  addLocal(ub, new THREE.TorusGeometry(0.235, 0.0065, 6, 36), 0x52b4ff, 0.0, 0.2, MAT_MODE_EMISSIVE, mpM, 0, 0.022, 0, PI * 0.5);
  addLocal(ub, new THREE.TorusGeometry(0.152, 0.005, 6, 32), 0x8cd8ff, 0.0, 0.2, MAT_MODE_EMISSIVE, mpM, 0, 0.023, 0, PI * 0.5);
  addLocal(ub, new THREE.TorusGeometry(0.072, 0.004, 6, 24), 0xd2f2ff, 0.0, 0.2, MAT_MODE_EMISSIVE, mpM, 0, 0.024, 0, PI * 0.5);

  const ownSolidMesh = sharedUber ? null : ub.build(studioMat, 'Aether_Spear_And_Seat_Uber');
  if (ownSolidMesh) group.add(ownSolidMesh);

  // Zero-texture additive magPad glow disc + upward aura cylinder (batched into root glow mesh when onGlowPart is passed).
  const glowUniform = magGlowUniform ?? { value: 0.92 };
  const discGeo = new THREE.CircleGeometry(0.34, 36).rotateX(-PI * 0.5).translate(0, -0.879, -2.25);
  const auraGeo = new THREE.CylinderGeometry(0.19, 0.24, 0.065, 28, 1, true).translate(0, -0.849, -2.25);
  let discMat: THREE.ShaderMaterial | null = null;
  let auraMat: THREE.ShaderMaterial | null = null;
  if (onGlowPart) {
    onGlowPart(discGeo, 4);
    onGlowPart(auraGeo, 5);
  } else {
    discMat = new THREE.ShaderMaterial({
      uniforms: { uGlow: glowUniform }, vertexShader: MAG_PAD_VERT, fragmentShader: MAG_PAD_DISC_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    auraMat = new THREE.ShaderMaterial({
      uniforms: { uGlow: glowUniform }, vertexShader: MAG_PAD_VERT, fragmentShader: MAG_PAD_AURA_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const discMesh = new THREE.Mesh(discGeo, discMat); discMesh.renderOrder = 3;
    const auraMesh = new THREE.Mesh(auraGeo, auraMat); auraMesh.renderOrder = 3;
    group.add(discMesh, auraMesh);
  }

  return {
    group,
    update: (elapsed: number, engineGlow: number): void => {
      glowUniform.value = 0.78 + 0.14 * Math.sin(elapsed * 2.4) + engineGlow * 0.22;
    },
    dispose: (): void => {
      if (ownSolidMesh) ownSolidMesh.geometry.dispose();
      if (!onGlowPart) { discGeo.dispose(); auraGeo.dispose(); }
      if (discMat) discMat.dispose();
      if (auraMat) auraMat.dispose();
    },
  };
}
