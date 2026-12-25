import * as THREE from 'three';

const BAKE_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BAKE_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.03 + vec3(11.3, 5.7, 3.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);

  // Vibrant Moebius x Outer Wilds deep indigo-to-violet void (#0B0E24 -> #1B1433)
  vec3 colIndigo = vec3(0.043, 0.055, 0.141);
  vec3 colViolet = vec3(0.106, 0.078, 0.200);
  float voidGrad = smoothstep(-0.85, 0.85, d.y * 0.72 + d.x * 0.35);
  vec3 col = mix(colIndigo, colViolet, voidGrad);

  // Sparse domain-warped nebula wisps (max 2 hue families per sky hemisphere)
  vec3 warp = vec3(fbm(d * 2.4 + 1.7), fbm(d * 2.4 + 7.2), fbm(d * 2.4 + 13.4));
  float nebField = fbm(d * 3.1 + (warp - 0.5) * 1.45);
  float nebMask = smoothstep(0.56, 0.84, nebField);

  vec3 colTeal = vec3(0.157, 0.722, 0.722);   // #28B8B8
  vec3 colAmber = vec3(0.910, 0.604, 0.275);  // #E89A46
  vec3 colMagenta = vec3(0.784, 0.314, 0.557);// #C8508E

  float eastMix = smoothstep(-0.25, 0.55, d.x);
  float northMix = smoothstep(-0.2, 0.6, d.z);
  vec3 wispA = mix(colTeal, colAmber, eastMix);
  vec3 wispB = mix(colAmber, colMagenta, northMix);
  vec3 nebCol = mix(wispA, wispB, smoothstep(0.35, 0.75, nebField));
  col += nebCol * nebMask * 0.26;

  // Tilted golden-cream Milky Way galactic band (#F2DFC0 / #C79C73) split by Great Rift (#141024)
  vec3 galNormal = normalize(vec3(0.34, 0.82, -0.46));
  float galLat = dot(d, galNormal);
  float galWidth = exp(-galLat * galLat * 14.0);
  float coreFocus = smoothstep(-0.1, 0.85, dot(d, normalize(vec3(-0.35, 0.08, -0.92))));
  float galTex = fbm(d * 5.2 + warp * 0.9);
  float galBright = galWidth * (0.42 + 0.58 * galTex) * (0.55 + 0.65 * coreFocus);

  vec3 mwGold = vec3(0.949, 0.875, 0.753);    // #F2DFC0
  vec3 mwOchre = vec3(0.780, 0.612, 0.451);   // #C79C73
  vec3 mwColor = mix(mwOchre, mwGold, smoothstep(0.38, 0.82, galTex + coreFocus * 0.28));
  col += mwColor * galBright * 0.62;

  // Silhouette Great Rift dark dust lane slicing down the center of the Milky Way
  float riftNoise = fbm(d * 7.5 + vec3(3.1, -2.4, 8.8));
  float riftMask = exp(-pow((galLat + (riftNoise - 0.5) * 0.07) * 28.0, 2.0)) * smoothstep(0.35, 0.72, riftNoise);
  vec3 colRift = vec3(0.078, 0.063, 0.141);   // #141024
  col = mix(col, colRift, riftMask * galWidth * 0.88);

  // Subtle star-speckle dust baked into cubemap (multi-scale crisp dots)
  vec3 g1 = d * 160.0;
  vec3 c1 = floor(g1);
  vec3 f1 = fract(g1) - 0.5;
  float r1 = hash31(c1);
  float s1Dist = length(f1 - (vec3(fract(r1 * 17.3), fract(r1 * 31.7), fract(r1 * 47.9)) - 0.5) * 0.6);
  float s1 = step(0.948, r1 + galWidth * 0.025) * (1.0 - smoothstep(0.03, 0.22, s1Dist));

  vec3 g2 = d * 78.0 + 19.7;
  vec3 c2 = floor(g2);
  vec3 f2 = fract(g2) - 0.5;
  float r2 = hash31(c2);
  float s2Dist = length(f2 - (vec3(fract(r2 * 23.1), fract(r2 * 41.3), fract(r2 * 13.7)) - 0.5) * 0.54);
  float s2 = step(0.976, r2) * (1.0 - smoothstep(0.04, 0.25, s2Dist));

  vec3 tint1 = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.88, 0.68), fract(r1 * 9.3));
  vec3 tint2 = mix(vec3(0.80, 0.92, 1.0), vec3(1.0, 0.72, 0.54), fract(r2 * 11.7));
  col += tint1 * s1 * 0.78 + tint2 * s2 * 1.15;

  gl_FragColor = vec4(col, 1.0);
}
`;

const SKY_VERT = /* glsl */ `
precision highp float;
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
uniform samplerCube uCube;
varying vec3 vDir;
void main() {
  gl_FragColor = textureCube(uCube, normalize(vDir));
}
`;

export interface BakedSky {
  mesh: THREE.Mesh;
  cubeTarget: THREE.WebGLCubeRenderTarget;
  geometry: THREE.SphereGeometry;
  material: THREE.ShaderMaterial;
  dispose: () => void;
}

export function bakeMilkyWaySky(renderer: THREE.WebGLRenderer): BakedSky {
  const cubeTarget = new THREE.WebGLCubeRenderTarget(512, {
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.UnsignedByteType,
  });

  // Render procedural sky once at boot into the 512x512 cubemap
  const bakeScene = new THREE.Scene();
  const bakeGeo = new THREE.SphereGeometry(20, 48, 32);
  const bakeMat = new THREE.ShaderMaterial({
    vertexShader: BAKE_VERT,
    fragmentShader: BAKE_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
  });
  bakeScene.add(new THREE.Mesh(bakeGeo, bakeMat));

  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = true;
  const cubeCam = new THREE.CubeCamera(0.1, 100, cubeTarget);
  cubeCam.update(renderer, bakeScene);
  renderer.autoClear = prevAutoClear;

  bakeGeo.dispose();
  bakeMat.dispose();

  const geometry = new THREE.SphereGeometry(8600, 32, 20);
  const material = new THREE.ShaderMaterial({
    uniforms: { uCube: { value: cubeTarget.texture } },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  return {
    mesh,
    cubeTarget,
    geometry,
    material,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      cubeTarget.dispose();
    },
  };
}
