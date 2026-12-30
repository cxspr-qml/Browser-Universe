import * as THREE from 'three';
import { ACES_FILMIC_GLSL } from './glareState';
import type { WormholeSpec } from '../types/space';

export interface WormholePassRig {
  readonly group: THREE.Group;
  update(time: number, exposure: number, spec: WormholeSpec | null, camLocalPos?: THREE.Vector3): void;
  dispose(): void;
}

const SHELL_SCALE = 3.2;
const THROAT_SCALE = 1.02;

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y
  );
}
float safeAtan(float y, float x) { return atan(y, abs(x) < 1e-5 ? 1e-5 : x); }
`;

const SHELL_VERT = /* glsl */ `
precision highp float;
uniform float uScale;
varying vec3 vLocalPos, vWorldOrigin;
void main() {
  vLocalPos = position * uScale;
  vWorldOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SHELL_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCamLocal, uAxis, uTintA, uTintB;
uniform float uTime, uExposure, uHasCamLocal, uB0;
varying vec3 vLocalPos, vWorldOrigin;
${ACES_FILMIC_GLSL}
${NOISE_GLSL}
vec3 sampleHaloSky(vec3 d, vec3 tA, vec3 tB) {
  vec3 u = normalize(d);
  float phi = safeAtan(u.z, u.x), theta = asin(clamp(u.y, -1.0, 1.0));
  float band = exp(-u.y * u.y * 10.0) * (0.45 + 0.55 * n2(vec2(phi * 4.6, theta * 9.5) + 3.7));
  vec2 sg = vec2(phi, theta) * 16.0;
  float h = hash21(floor(sg));
  vec2 sf = fract(sg) - 0.5;
  float spark = step(0.92, h) * exp(-dot(sf, sf) * 140.0) * (0.55 + 0.45 * fract(h * 19.3));
  return mix(tA, tB, clamp(0.5 + 0.5 * u.x, 0.0, 1.0)) * band * 0.55
    + mix(vec3(0.84, 0.92, 1.0), tA, 0.35) * spark * 1.4;
}
void main() {
  vec3 ro = uHasCamLocal > 0.5 ? uCamLocal : (cameraPosition - vWorldOrigin) / max(uB0, 1.0);
  vec3 rd = normalize(vLocalPos - ro);
  float tClose = -dot(ro, rd), frontGate = smoothstep(-0.25, 0.35, tClose);
  vec3 pClose = ro + rd * max(tClose, 0.0);
  float b = length(pClose), u = max(b, 0.18);
  vec3 nPerp = pClose / max(b, 1e-4);

  // Weak-field Ellis wormhole deflection: deltaTheta ~= (pi / 2) / u^2.
  float dTheta = 1.5707963 / max(u * u, 0.32);
  float ang = safeAtan(nPerp.y, nPerp.x);
  float swirl = 0.05 * sin(uTime * 0.35 + ang * 3.0);
  vec3 tanDir = normalize(cross(normalize(uAxis), nPerp) + vec3(1e-4, 0.0, 0.0));
  vec3 lensed = vec3(
    sampleHaloSky(rd - nPerp * (dTheta * 0.88) + tanDir * swirl, uTintA, uTintB).r,
    sampleHaloSky(rd - nPerp * dTheta + tanDir * swirl, uTintA, uTintB).g,
    sampleHaloSky(rd - nPerp * (dTheta * 1.14) + tanDir * swirl, uTintA, uTintB).b
  );

  // Chromatic Einstein-ring caustic hugging the throat rim (u ~= 1.04 - 1.24).
  float ringCore = exp(-pow(max(abs(u - 1.09), 1e-5), 1.6) * 48.0);
  float ringBlue = exp(-pow(max(abs(u - 1.055), 1e-5), 1.5) * 62.0);
  float ringWarm = exp(-pow(max(abs(u - 1.165), 1e-5), 1.6) * 42.0);
  float arcMod = 0.72 + 0.28 * n2(vec2(ang * 5.0 + uTime * 0.14, u * 6.0));
  float outerAura = exp(-max(u - 1.02, 0.0) * 2.15);
  vec3 caustic = (uTintA * ringWarm * 0.72 + vec3(0.58, 0.88, 1.0) * ringBlue * 0.88
    + mix(uTintA, uTintB, 0.5) * ringCore * 0.62) * arcMod;
  vec3 col = lensed * outerAura * 0.58 + caustic + mix(uTintB, uTintA, 0.4) * outerAura * 0.10;

  float innerHole = smoothstep(0.98, 1.05, b);
  float rimFeather = 1.0 - smoothstep(2.10, 3.05, b);
  float alpha = clamp((ringCore * 0.82 + outerAura * 0.36 + length(lensed) * outerAura * 0.22) * innerHole * rimFeather * frontGate, 0.0, 1.0);
  gl_FragColor = vec4(acesFilm(col * uExposure) * alpha, alpha);
}`;

const THROAT_VERT = /* glsl */ `
precision highp float;
uniform float uScale;
varying vec3 vLocalN, vLocalPos, vWorldOrigin;
void main() {
  vLocalN = normalize(normal);
  vLocalPos = position * uScale;
  vWorldOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const THROAT_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCamLocal, uAxis, uTintA, uTintB, uDstSeed;
uniform float uTime, uExposure, uHasCamLocal, uB0, uSeed;
varying vec3 vLocalN, vLocalPos, vWorldOrigin;
${ACES_FILMIC_GLSL}
${NOISE_GLSL}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * n2(p); p = p * 2.07 + vec2(6.3, 3.9); a *= 0.5; }
  return v / 0.875;
}
void main() {
  vec3 ro = uHasCamLocal > 0.5 ? uCamLocal : (cameraPosition - vWorldOrigin) / max(uB0, 1.0);
  vec3 n = normalize(vLocalN), rd = normalize(vLocalPos - ro);
  float ndv = clamp(dot(n, -rd), 0.0, 1.0);

  // Interior throat refraction bends sightlines smoothly for Ellis parallax.
  vec3 refDir = normalize(mix(rd, -n, 0.38 + (1.0 - ndv) * 0.28));
  float rot = uSeed * 0.17 + dot(uDstSeed, vec3(0.07, 0.11, 0.05)), cr = cos(rot), sr = sin(rot);
  vec3 d = vec3(refDir.x * cr - refDir.z * sr, refDir.y, refDir.x * sr + refDir.z * cr);
  // Diagonal roll ensures the destination galactic plane sweeps gracefully across the circular throat.
  float roll = 0.42 + 0.18 * sin(uSeed * 0.73), cro = cos(roll), sro = sin(roll);
  vec3 gd = vec3(d.x * cro - d.y * sro, d.x * sro + d.y * cro, d.z);

  float lon = safeAtan(gd.z, gd.x), lat = asin(clamp(gd.y, -1.0, 1.0));
  vec2 bandUv = vec2(lon * 2.4 + uSeed * 0.7, lat * 4.2 + uDstSeed.y * 0.19);
  float warp = fbm3(bandUv * 1.15 + vec2(uTime * 0.012, -uTime * 0.008)) - 0.5;
  float bandEnv = exp(-pow(max(abs(lat + warp * 0.26), 1e-5), 1.45) * 16.0);
  float hazeEnv = exp(-lat * lat * 5.2);
  float dust = smoothstep(0.32, 0.72, fbm3(bandUv * 3.0 + uDstSeed.xz * 0.11));
  float coreLon = safeAtan(-cos(rot), sin(rot));
  float coreAlign = pow(max(0.5 + 0.5 * cos(lon - coreLon - sin(uSeed) * 0.28), 1e-5), 12.0);
  float coreGlow = coreAlign * exp(-lat * lat * 26.0);
  float neb = fbm3(vec2(lon * 3.2 - uSeed * 0.4, lat * 5.0 + uDstSeed.z * 0.13));

  // Two-layer procedural star-sparkle lattice in destination universe.
  vec2 g1 = vec2(lon, lat) * 18.0 + uDstSeed.xy * 0.17, g2 = vec2(lon, lat) * 32.0 + uDstSeed.yz * 0.23;
  float h1 = hash21(floor(g1)), h2 = hash21(floor(g2));
  vec2 f1 = fract(g1) - 0.5 - (vec2(fract(h1 * 17.3), fract(h1 * 29.1)) - 0.5) * 0.55;
  vec2 f2 = fract(g2) - 0.5 - (vec2(fract(h2 * 13.7), fract(h2 * 41.3)) - 0.5) * 0.52;
  float s1 = step(0.72, h1) * exp(-dot(f1, f1) * 140.0);
  float s2 = step(0.78, h2) * exp(-dot(f2, f2) * 180.0);
  vec3 bandCol = mix(uTintB, uTintA, clamp(0.42 + warp * 1.15 + (neb - 0.5) * 0.55, 0.0, 1.0));
  vec3 vista = vec3(0.008, 0.012, 0.036)
    + mix(uTintB, uTintA, neb) * hazeEnv * 0.07
    + bandCol * bandEnv * (1.0 - dust * 0.78) * 0.48
    + mix(uTintA, vec3(1.0, 0.86, 0.62), 0.55) * coreGlow * 0.42
    + mix(uTintA, vec3(0.90, 0.96, 1.0), fract(h1 * 7.1)) * (s1 * 1.15 + s2 * 0.85);

  vec3 lipCol = mix(vec3(0.38, 0.84, 1.0), uTintA, 0.35) * pow(max(1.0 - ndv, 1e-5), 4.5) * 0.55;
  gl_FragColor = vec4(acesFilm((vista * (0.88 + 0.16 * ndv) + lipCol) * uExposure), 1.0);
}`;

export function createWormholePass(): WormholePassRig {
  const group = new THREE.Group();
  group.frustumCulled = false;
  group.visible = false;

  const unitSphere = new THREE.SphereGeometry(1, 32, 24);
  const camLocal = new THREE.Vector3(0, 0, 5);
  const axis = new THREE.Vector3(0, 0.25, 0.97).normalize();
  const tintA = new THREE.Vector3(1.0, 0.72, 0.42);
  const tintB = new THREE.Vector3(0.32, 0.68, 1.0);
  const dstSeed = new THREE.Vector3(1, 2, 3);

  const shellMat = new THREE.ShaderMaterial({
    vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG, side: THREE.BackSide,
    transparent: true, premultipliedAlpha: true, blending: THREE.NormalBlending, depthWrite: false,
    uniforms: {
      uCamLocal: { value: camLocal }, uAxis: { value: axis }, uTintA: { value: tintA }, uTintB: { value: tintB },
      uTime: { value: 0 }, uExposure: { value: 1 }, uScale: { value: SHELL_SCALE }, uHasCamLocal: { value: 0 }, uB0: { value: 300 },
    },
  });
  const throatMat = new THREE.ShaderMaterial({
    vertexShader: THROAT_VERT, fragmentShader: THROAT_FRAG, side: THREE.FrontSide,
    transparent: false, depthWrite: true,
    uniforms: {
      uCamLocal: { value: camLocal }, uAxis: { value: axis }, uTintA: { value: tintA }, uTintB: { value: tintB },
      uDstSeed: { value: dstSeed }, uTime: { value: 0 }, uExposure: { value: 1 },
      uScale: { value: THROAT_SCALE }, uHasCamLocal: { value: 0 }, uB0: { value: 300 }, uSeed: { value: 1 },
    },
  });

  const throatMesh = new THREE.Mesh(unitSphere, throatMat);
  const shellMesh = new THREE.Mesh(unitSphere, shellMat);
  throatMesh.frustumCulled = shellMesh.frustumCulled = false;
  throatMesh.renderOrder = 4;
  shellMesh.renderOrder = 5;
  group.add(throatMesh, shellMesh);

  let disposed = false;
  return {
    group,
    update(time, exposure, spec, posOverride) {
      if (disposed) return;
      if (!spec) { group.visible = false; return; }
      group.visible = true;
      const b0 = Math.max(1, spec.b0);
      shellMesh.scale.setScalar(b0 * SHELL_SCALE);
      throatMesh.scale.setScalar(b0 * THROAT_SCALE);
      const ax = spec.axis.x, ay = spec.axis.y, az = spec.axis.z;
      const invAx = 1 / Math.max(1e-4, Math.hypot(ax, ay, az));
      axis.set(ax * invAx, ay * invAx, az * invAx);
      tintA.set(spec.tintA[0], spec.tintA[1], spec.tintA[2]);
      tintB.set(spec.tintB[0], spec.tintB[1], spec.tintB[2]);
      const wrapCoord = (c: number): number => (Number.isFinite(c) ? (((c % 512) + 512) % 512) - 256 : 0);
      dstSeed.set(wrapCoord(spec.dstCoords[0]), wrapCoord(spec.dstCoords[1]), wrapCoord(spec.dstCoords[2]));
      const hasCam = posOverride ? 1 : 0;
      if (posOverride) camLocal.set(posOverride.x / b0, posOverride.y / b0, posOverride.z / b0);
      const su = shellMat.uniforms, tu = throatMat.uniforms;
      su.uTime.value = time; su.uExposure.value = exposure; su.uB0.value = b0; su.uHasCamLocal.value = hasCam;
      tu.uTime.value = time; tu.uExposure.value = exposure; tu.uB0.value = b0; tu.uHasCamLocal.value = hasCam;
      // Keep uSeed bounded in [0, 100) so raw 32-bit uint seeds never collapse float32 noise/sin precision.
      tu.uSeed.value = Number.isFinite(spec.seed) ? ((((spec.seed % 10000) + 10000) % 10000) / 100.0) : 1.0;
    },
    dispose() {
      if (disposed) return;
      disposed = true; group.visible = false;
      unitSphere.dispose(); shellMat.dispose(); throatMat.dispose();
    },
  };
}
