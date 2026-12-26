import * as THREE from 'three';

const HULL_VERT = /* glsl */ `
precision highp float;
attribute vec2 aTrim;

varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vObjPos;
varying vec2 vTrim;

void main() {
  vObjPos = position;
  vTrim = aTrim;
  // Keep normals, view rays, and uSunDir in cockpit-root world space so free-look never spins lights.
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vViewPos = cameraPosition - wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const HULL_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uLightColor;
uniform float uEngineGlow;
uniform float uWarpPulse;
uniform float uHeatGlow;

varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vObjPos;
varying vec2 vTrim;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  vec3 l = normalize(uSunDir);

  // Fine anti-aliased brushed titanium-carbon grain (±2%) avoids low-frequency moire banding.
  vec3 pFine = vObjPos * 220.0;
  float grainA = fract(sin(dot(floor(pFine), vec3(12.9898, 78.233, 37.719))) * 43758.5453) - 0.5;
  float streak = sin(vObjPos.x * 310.0 + vObjPos.z * 140.0) * 0.5;
  float fwG = max(fwidth(pFine.x), max(fwidth(pFine.y), fwidth(pFine.z)));
  float microFade = 1.0 - smoothstep(0.55, 1.85, fwG);
  float brush = 1.0 + (grainA * 0.022 + streak * 0.016) * microFade;
  float weave = 1.0 + 0.018 * (sin(vObjPos.x * 280.0) * sin(vObjPos.z * 280.0)) * microFade;
  float deckMask = smoothstep(-0.46, -0.78, vObjPos.y);
  float micro = mix(brush, weave, deckMask * 0.75);

  vec3 grid = abs(fract(vObjPos * 2.5) - 0.5);
  vec3 fw = max(fwidth(vObjPos * 2.5), vec3(0.002));
  float seamX = 1.0 - smoothstep(0.004, 0.004 + fw.x * 1.4, grid.x);
  float seamZ = 1.0 - smoothstep(0.004, 0.004 + fw.z * 1.4, grid.z);
  float trimInv = 1.0 - clamp(vTrim.x, 0.0, 1.0);
  float seam = clamp(max(seamX, seamZ), 0.0, 1.0) * trimInv;
  float bevelLipX = smoothstep(0.012, 0.022, grid.x) * (1.0 - smoothstep(0.022, 0.036, grid.x));
  float bevelLipZ = smoothstep(0.012, 0.022, grid.z) * (1.0 - smoothstep(0.022, 0.036, grid.z));
  float bevelLip = max(bevelLipX, bevelLipZ) * trimInv;

  float ndotl = dot(n, l);
  float band1 = smoothstep(-0.24, 0.10, ndotl);
  float band2 = smoothstep(0.36, 0.72, ndotl);
  vec3 coolLight = mix(vec3(0.76, 0.86, 0.98), uLightColor, 0.32);
  vec3 rimLight = mix(vec3(0.78, 0.89, 1.00), uLightColor, 0.52);
  vec3 darkTi = vec3(0.048, 0.062, 0.088);
  vec3 midTi = vec3(0.125, 0.156, 0.206) * mix(vec3(1.0), coolLight, 0.45);
  vec3 hiTi = vec3(0.285, 0.335, 0.415) * mix(vec3(1.0), coolLight, 0.55);

  vec3 col = mix(darkTi, midTi, band1);
  col = mix(col, hiTi, band2 * 0.70) * micro;
  col = mix(col, vec3(0.020, 0.028, 0.042), deckMask * 0.80);
  col *= (1.0 - seam * 0.65);
  col += hiTi * bevelLip * (0.08 + 0.12 * max(0.0, ndotl));

  vec3 h = normalize(l + v);
  float spec = pow(max(0.0, dot(n, h)), 36.0);
  col += rimLight * spec * 0.34 * (1.0 - deckMask * 0.90) * (1.0 - seam);

  float fwdBounce = smoothstep(-0.18, -0.82, vObjPos.y)
    * smoothstep(1.30, 0.0, abs(vObjPos.x))
    * smoothstep(0.10, -1.50, vObjPos.z);
  col += vec3(0.032, 0.125, 0.175) * fwdBounce * (0.28 + 0.26 * uEngineGlow);

  float fresnel = pow(clamp(1.0 - max(0.0, dot(n, v)), 0.0, 1.0), 3.0);
  col += rimLight * fresnel * 0.46 * (1.0 - deckMask * 0.75);
  col += vec3(1.0, 0.46, 0.12) * uHeatGlow * (0.20 + fresnel * 0.72) * (1.0 - deckMask * 0.65);

  vec3 cyanCol = vec3(0.235, 0.890, 0.941) * (0.80 + uWarpPulse * 1.40);
  vec3 amberCol = vec3(0.961, 0.620, 0.043) * (0.52 + uEngineGlow * 0.75);
  vec3 trimCol = mix(cyanCol, amberCol, clamp(vTrim.y, 0.0, 1.0));
  col = mix(col, trimCol, clamp(vTrim.x, 0.0, 1.0));
  col += cyanCol * fresnel * uWarpPulse * 0.35;

  gl_FragColor = vec4(col, 1.0);
}
`;

const GLASS_VERT = /* glsl */ `
precision highp float;
attribute float aCalm;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjPos;
varying vec2 vUv;
varying float vCalm;

void main() {
  vObjPos = position;
  vUv = uv;
  vCalm = aCalm;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GLASS_FRAG = /* glsl */ `
precision highp float;
uniform samplerCube uEnvMap;
uniform float uHasEnv;
uniform mat3 uEnvRot;
uniform float uEngineGlow;
uniform float uWarpPulse;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vObjPos;
varying vec2 vUv;
varying float vCalm;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);

  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 envDir = normalize(uEnvRot * R);

  vec3 envCol = vec3(0.06, 0.10, 0.18) + vec3(0.08, 0.12, 0.22) * clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  if (uHasEnv > 0.5) {
    envCol = textureCube(uEnvMap, envDir).rgb * 1.65;
  }

  float diagA = smoothstep(0.55, 0.96, sin((vUv.x * 0.90 + vUv.y * 0.60) * 6.5 + dot(R, vec3(0.65, 0.45, -0.5)) * 1.8));
  float diagB = smoothstep(0.72, 0.98, sin((vUv.x * 0.55 - vUv.y * 0.78) * 5.2 - dot(R, vec3(0.4, -0.6, 0.5)) * 1.5));
  float glare = (diagA * 0.48 + diagB * 0.26) * (0.55 + 0.45 * (1.0 - ndotv));

  float scratchA = smoothstep(0.985, 1.0, abs(sin((vObjPos.x * 84.0 + vObjPos.y * 62.0) * 3.1 + vObjPos.z * 29.0)));
  float scratchB = smoothstep(0.988, 1.0, abs(sin((vObjPos.x * 48.0 - vObjPos.z * 96.0) * 2.7)));
  float scratches = (scratchA + scratchB) * 0.20 * (0.25 + fresnel * 1.4 + glare);

  // Grazing-angle thin-film anti-glare iridescence (#4EE0FF -> #A78BFA).
  vec3 filmCyan = vec3(0.306, 0.878, 1.000);
  vec3 filmViolet = vec3(0.655, 0.545, 0.980);
  float filmMix = smoothstep(0.08, 0.62, 1.0 - ndotv);
  vec3 thinFilm = mix(filmCyan, filmViolet, filmMix) * (0.08 + pow(1.0 - ndotv, 1.8) * 1.45);

  float lowerFwd = smoothstep(-0.85, -1.55, vObjPos.z)
    * smoothstep(0.18, -0.34, vObjPos.y)
    * smoothstep(0.68, 0.0, abs(vObjPos.x));
  float mfdGlow = lowerFwd * (0.68 + 0.25 * uEngineGlow + 0.35 * uWarpPulse);
  vec3 consoleBounce = vec3(0.235, 0.890, 0.941) * mfdGlow;

  // Under unpremultiplied NormalBlending, boost RGB so reflections read clearly within low alpha;
  // apply vCalm only to alpha so rear-bulkhead attenuation is exact (0.6x) rather than 0.36x.
  vec3 col = min(
    envCol * (0.55 + fresnel * 1.65)
      + vec3(0.76, 0.88, 1.0) * (glare + scratches)
      + thinFilm
      + consoleBounce,
    vec3(1.6)
  );

  float baseAlpha = clamp(
    mix(0.06, 0.28, clamp(fresnel * 1.35 + glare * 0.24 + mfdGlow * 0.20, 0.0, 1.0)),
    0.04,
    0.28
  );
  gl_FragColor = vec4(col, baseAlpha * vCalm);
}
`;

const SCREEN_VERT = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SCREEN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform float uTime;
uniform float uWarpPulse;
varying vec2 vUv;

void main() {
  vec4 tex = texture2D(uMap, vUv);
  float scan = 0.95 + 0.05 * sin(vUv.y * 240.0 + uTime * 2.0);
  float vig = 1.0 - 0.12 * dot(vUv - 0.5, vUv - 0.5) * 2.0;
  vec3 warpTint = vec3(0.18, 0.65, 0.82) * uWarpPulse * 0.18;
  gl_FragColor = vec4(tex.rgb * scan * vig + warpTint, 1.0);
}
`;

// Prevents WebGL2 unbound samplerCube warnings before the baked Milky Way map is attached.
export function createFallbackCubeTexture(): THREE.CubeTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#080c16';
    ctx.fillRect(0, 0, 1, 1);
  }
  const cube = new THREE.CubeTexture([c, c, c, c, c, c]);
  cube.needsUpdate = true;
  return cube;
}

export function createCockpitHullMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.5, 0.4, -0.6).normalize() },
      uLightColor: { value: new THREE.Color(0.80, 0.90, 1.0) },
      uEngineGlow: { value: 0 },
      uWarpPulse: { value: 0 },
      uHeatGlow: { value: 0 },
    },
    vertexShader: HULL_VERT,
    fragmentShader: HULL_FRAG,
    side: THREE.FrontSide,
  });
}

export function createCanopyGlassMaterial(envMap: THREE.CubeTexture | null = null): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uEnvMap: { value: envMap },
      uHasEnv: { value: envMap ? 1.0 : 0.0 },
      uEnvRot: { value: new THREE.Matrix3() },
      uEngineGlow: { value: 0 },
      uWarpPulse: { value: 0 },
    },
    vertexShader: GLASS_VERT,
    fragmentShader: GLASS_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

export function createCockpitScreenMaterial(map: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uTime: { value: 0 },
      uWarpPulse: { value: 0 },
    },
    vertexShader: SCREEN_VERT,
    fragmentShader: SCREEN_FRAG,
    side: THREE.FrontSide,
  });
}
