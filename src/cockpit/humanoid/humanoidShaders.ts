import * as THREE from 'three';

const PART_MAT_HELPER = /* glsl */ `
highp mat4 pickPartMat(int idx) {
  if (idx <= 0) return uPartMats[0];
  if (idx == 1) return uPartMats[1];
  if (idx == 2) return uPartMats[2];
  if (idx == 3) return uPartMats[3];
  if (idx == 4) return uPartMats[4];
  if (idx == 5) return uPartMats[5];
  if (idx == 6) return uPartMats[6];
  if (idx == 7) return uPartMats[7];
  if (idx == 8) return uPartMats[8];
  if (idx == 9) return uPartMats[9];
  if (idx == 10) return uPartMats[10];
  return uPartMats[11];
}`;

const ENV_AND_TONE_HELPERS = /* glsl */ `
mediump vec3 toSrgb(mediump vec3 c) {
  mediump vec3 k = clamp(c, vec3(0.0), vec3(1.0));
  return mix(
    k * 12.92,
    1.055 * pow(max(k, vec3(1e-4)), vec3(1.0 / 2.4)) - vec3(0.055),
    step(vec3(0.0031308), k)
  );
}

mediump vec3 softToneMap(mediump vec3 col) {
  return col / (vec3(1.0) + max(col, vec3(0.0)) * 0.28);
}

// Branchless 3-tap tangent-offset cubemap blur (skyCube has generateMipmaps: false).
highp vec3 fetchSkyBlur(highp vec3 rDir, highp float rough) {
  highp vec3 upRef = mix(vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), step(0.92, abs(rDir.y)));
  highp vec3 tU = cross(upRef, rDir);
  tU *= inversesqrt(max(dot(tU, tU), 1e-8));
  highp vec3 tV = cross(rDir, tU);
  highp float spread = rough * rough * 0.14;
  highp vec3 d1 = rDir + tU * spread + tV * (spread * 0.57);
  d1 *= inversesqrt(max(dot(d1, d1), 1e-8));
  highp vec3 d2 = rDir - tU * (spread * 0.86) + tV * (spread * 0.50);
  d2 *= inversesqrt(max(dot(d2, d2), 1e-8));
  highp vec3 raw = (
    clamp(textureCube(uSkyCube, rDir).rgb, vec3(0.0), vec3(0.88)) +
    clamp(textureCube(uSkyCube, d1).rgb, vec3(0.0), vec3(0.88)) +
    clamp(textureCube(uSkyCube, d2).rgb, vec3(0.0), vec3(0.88))
  ) * 0.3333333;
  return raw / max(vec3(0.12), vec3(1.0) - raw);
}

mediump vec3 evalCabinEnv(highp vec3 rW, highp float rough) {
  highp vec3 lOverhead = normalize(vec3(0.18, 0.94, 0.28));
  highp vec3 lCyanBand = normalize(vec3(-0.62, 0.18, -0.76));
  highp float wDot = max(dot(rW, lOverhead), 1e-4);
  highp float cDot = max(dot(rW, lCyanBand), 1e-4);
  highp float fDot = max(-rW.y, 1e-4);
  highp float warmLobe = pow(wDot, mix(26.0, 3.6, rough));
  highp float bandProfile = pow(cDot, mix(16.0, 2.8, rough));
  highp float flute = 0.85 + 0.15 * sin(rW.x * 18.0);
  highp float floorLobe = pow(fDot, mix(6.0, 1.8, rough));
  mediump vec3 dome = mix(vec3(0.032, 0.038, 0.052), vec3(0.068, 0.076, 0.098), clamp(rW.y * 0.5 + 0.5, 0.0, 1.0));
  mediump vec3 warmCol = vec3(1.00, 0.85, 0.62) * (warmLobe * 1.18);
  mediump vec3 cyanCol = vec3(0.30, 0.86, 1.00) * (bandProfile * flute * 0.82);
  mediump vec3 floorCol = vec3(0.15, 0.19, 0.27) * (floorLobe * 0.68);
  return dome + (warmCol + cyanCol + floorCol) * mix(1.0, 0.45, rough);
}`;

export const HUMANOID_METAL_VERT = /* glsl */ `
precision highp float;
uniform highp mat4 uPartMats[12];
attribute vec3 aColor;
attribute vec4 aMatProps;
attribute vec3 aObjPos;
varying highp vec3 vWorldPos;
varying highp vec3 vNormalW;
varying highp vec3 vObjPos;
varying mediump vec3 vColor;
varying mediump vec4 vMatProps;
${PART_MAT_HELPER}
void main() {
  int idx = int(clamp(aMatProps.w + 0.5, 0.0, 11.0));
  highp mat4 pm = pickPartMat(idx);
  highp vec4 wp = modelMatrix * (pm * vec4(position, 1.0));
  highp vec3 wn = mat3(modelMatrix) * (mat3(pm) * normal);
  vWorldPos = wp.xyz;
  vNormalW = wn * inversesqrt(max(dot(wn, wn), 1e-8));
  vObjPos = aObjPos;
  vColor = aColor;
  vMatProps = aMatProps;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const HUMANOID_METAL_FRAG = /* glsl */ `
precision highp float;
uniform samplerCube uSkyCube;
uniform highp float uHasSky, uCabinMix, uPulse, uTime;
uniform highp vec3 uSunDir, uLightColor;
varying highp vec3 vWorldPos, vNormalW, vObjPos;
varying mediump vec3 vColor;
varying mediump vec4 vMatProps;
${ENV_AND_TONE_HELPERS}
void main() {
  mediump float metal = clamp(vMatProps.x, 0.0, 1.0);
  mediump float rough = clamp(vMatProps.y, 0.04, 0.98);
  mediump float emStr = max(vMatProps.z, 0.0);
  mediump float nonEm = 1.0 - step(0.05, emStr);

  highp vec3 N = vNormalW * inversesqrt(max(dot(vNormalW, vNormalW), 1e-8));
  highp vec3 vVec = cameraPosition - vWorldPos;
  highp vec3 V = vVec * inversesqrt(max(dot(vVec, vVec), 1e-8));
  highp vec3 L = uSunDir * inversesqrt(max(dot(uSunDir, uSunDir), 1e-8));
  highp vec3 hRaw = L + V;
  highp vec3 H = hRaw * inversesqrt(max(dot(hRaw, hRaw), 1e-8));
  highp vec3 rW = reflect(-V, N);
  rW *= inversesqrt(max(dot(rW, rW), 1e-8));

  highp float micro = sin(vObjPos.y * 280.0 + vObjPos.x * 92.0) * 0.012 * metal * nonEm;
  highp float seamY = smoothstep(0.032, 0.095, abs(sin(vObjPos.y * 18.0 + 0.45)));
  highp float seamX = smoothstep(0.026, 0.082, abs(sin(vObjPos.x * 24.0)));
  mediump float seamAo = mix(1.0, 0.80 + 0.20 * min(seamY, seamX), metal * nonEm);
  highp float rEff = clamp(rough + micro * 0.5, 0.04, 0.98);

  highp float ndv = clamp(dot(N, V), 0.001, 1.0);
  highp float ndl = max(dot(N, L), 0.0);
  highp float ndh = max(dot(N, H), 0.0);
  mediump float omv = max(1.0 - ndv, 0.0);
  mediump float omv2 = omv * omv;
  mediump float omv5 = omv2 * omv2 * omv;

  mediump vec3 f0 = mix(vec3(0.04), vColor, metal);
  mediump vec3 fres = f0 + (vec3(1.0) - f0) * omv5;

  // Dual-lobe GGX in highp denominator to prevent FP16 underflow on Mali-G57 MC2.
  highp float alpha1 = max(rEff * rEff, 0.0025);
  highp float a1Sq = alpha1 * alpha1;
  highp float d1 = ndh * ndh * (a1Sq - 1.0) + 1.0;
  highp float ggxSharp = min(a1Sq / max(3.14159265 * d1 * d1, 0.0005), 14.0);
  highp float rSatin = clamp(rEff * 1.85 + 0.14, 0.16, 0.96);
  highp float alpha2 = max(rSatin * rSatin, 0.0256);
  highp float a2Sq = alpha2 * alpha2;
  highp float d2 = ndh * ndh * (a2Sq - 1.0) + 1.0;
  highp float ggxSatin = min(a2Sq / max(3.14159265 * d2 * d2, 0.002), 4.0);
  highp float specLobe = (ggxSharp * 0.24 + ggxSatin * 0.08 * metal) * ndl;
  mediump vec3 spec = uLightColor * specLobe * fres * seamAo;

  mediump float wrapNdl = clamp((ndl + 0.35) / 1.35, 0.0, 1.0);
  mediump vec3 diff = vColor * (1.0 - metal * 0.88) * (0.20 + 0.80 * wrapNdl) * uLightColor * seamAo;

  highp vec3 skyEnv = vec3(0.018, 0.024, 0.042) + vec3(0.032, 0.052, 0.088) * clamp(rW.y * 0.5 + 0.5, 0.0, 1.0);
  if (uHasSky > 0.5) skyEnv = fetchSkyBlur(rW, rEff) * 1.15;
  mediump vec3 cabinEnv = evalCabinEnv(rW, rEff);
  mediump vec3 envCol = mix(skyEnv, cabinEnv, clamp(uCabinMix, 0.0, 1.0));
  mediump vec3 envTerm = envCol * fres * mix(0.60, 1.42, metal) * seamAo;

  mediump vec3 rimTint = mix(vec3(0.56, 0.78, 1.0), vec3(0.44, 0.84, 0.96), clamp(uCabinMix, 0.0, 1.0));
  mediump vec3 rim = rimTint * (omv2 * omv * 0.16) * (0.35 + 0.65 * metal) * seamAo;

  mediump float pulseWave = 0.84 + 0.16 * sin(uTime * 2.6 + vObjPos.y * 5.0);
  mediump vec3 emCol = vColor * (emStr * (0.66 + 0.64 * clamp(uPulse, 0.0, 1.0) * pulseWave));

  mediump vec3 col = (diff + spec + envTerm + rim) * (1.0 + micro * 1.35) + emCol;
  gl_FragColor = vec4(toSrgb(softToneMap(col)), 1.0);
}`;

export const HUMANOID_FROST_VERT = HUMANOID_METAL_VERT;

export const HUMANOID_FROST_FRAG = /* glsl */ `
precision highp float;
uniform samplerCube uSkyCube;
uniform highp float uHasSky, uCabinMix, uPulse, uTime, uFrostLevel;
uniform highp vec3 uSunDir, uLightColor;
varying highp vec3 vWorldPos, vNormalW, vObjPos;
varying mediump vec3 vColor;
varying mediump vec4 vMatProps;
${ENV_AND_TONE_HELPERS}
highp float hash31(highp vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
}
highp float noise3D(highp vec3 p) {
  highp vec3 i = floor(p);
  highp vec3 f = fract(p);
  highp vec3 u = f * f * (vec3(3.0) - 2.0 * f);
  highp float n00 = mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), u.x);
  highp float n10 = mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), u.x);
  highp float n01 = mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), u.x);
  highp float n11 = mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(n00, n10, u.y), mix(n01, n11, u.y), u.z);
}
void main() {
  highp float frost = clamp(uFrostLevel, 0.0, 1.0);
  highp float rough = clamp(vMatProps.y, 0.08, 0.92);

  highp vec3 N = vNormalW * inversesqrt(max(dot(vNormalW, vNormalW), 1e-8));
  highp vec3 vVec = cameraPosition - vWorldPos;
  highp vec3 V = vVec * inversesqrt(max(dot(vVec, vVec), 1e-8));
  highp vec3 L = uSunDir * inversesqrt(max(dot(uSunDir, uSunDir), 1e-8));
  highp vec3 rW = reflect(-V, N);
  rW *= inversesqrt(max(dot(rW, rW), 1e-8));

  highp float ndv = clamp(dot(N, V), 0.001, 1.0);
  mediump float omv = max(1.0 - ndv, 0.0);
  mediump float omv2 = omv * omv;
  mediump float omv3 = omv2 * omv;
  mediump float omv5 = omv3 * omv2;

  highp float grain = noise3D(vObjPos * 64.0) * 0.65 + hash31(floor(vObjPos * 185.0)) * 0.35;

  highp vec3 skyEnv = vec3(0.032, 0.044, 0.070) + vec3(0.06, 0.09, 0.14) * clamp(rW.y * 0.5 + 0.5, 0.0, 1.0);
  if (uHasSky > 0.5) {
    highp vec3 raw = clamp(textureCube(uSkyCube, rW).rgb, vec3(0.0), vec3(0.88));
    skyEnv = raw / max(vec3(0.12), vec3(1.0) - raw);
  }
  mediump vec3 envCol = mix(skyEnv, evalCabinEnv(rW, rough * 0.85 + frost * 0.15), clamp(uCabinMix, 0.0, 1.0));

  highp float rDotL = max(dot(rW, L), 1e-4);
  mediump float spec = pow(rDotL, mix(38.0, 8.0, frost)) * (0.48 + 0.32 * (1.0 - frost));
  mediump float rimMilk = (omv3 * 0.52 + omv5 * 0.48) * (0.42 + 0.58 * frost);
  mediump float fres = 0.04 + 0.96 * omv5;

  mediump vec3 milkTint = mix(vec3(0.76, 0.86, 0.95), vColor, 0.32);
  mediump vec3 scatter = milkTint * (0.12 + 0.44 * rimMilk + (grain - 0.5) * 0.07 * frost);
  mediump vec3 coreGlow = vec3(0.32, 0.82, 0.98) * (0.04 + 0.08 * clamp(uPulse, 0.0, 1.0) * (0.85 + 0.15 * sin(uTime * 2.2))) * omv3;
  mediump vec3 col = scatter + envCol * (fres * 0.85 + 0.08) + uLightColor * spec + coreGlow;

  highp float alpha = clamp(0.042 + frost * 0.052 + rimMilk * 0.54 + (grain - 0.5) * 0.07 * frost, 0.032, 0.62);
  gl_FragColor = vec4(toSrgb(softToneMap(col)), alpha);
}`;

function buildBaseUniforms(skyCube: THREE.CubeTexture | null): Record<string, THREE.IUniform> {
  const mats: THREE.Matrix4[] = [];
  for (let i = 0; i < 12; i++) mats.push(new THREE.Matrix4());
  return {
    uPartMats: { value: mats },
    uSkyCube: { value: skyCube },
    uHasSky: { value: skyCube ? 1.0 : 0.0 },
    uCabinMix: { value: 1.0 },
    uPulse: { value: 0.0 },
    uTime: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.72, -0.52).normalize() },
    uLightColor: { value: new THREE.Color(0xfff2e0) },
  };
}

export function createHumanoidMetalMaterial(skyCube: THREE.CubeTexture | null): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: buildBaseUniforms(skyCube),
    vertexShader: HUMANOID_METAL_VERT,
    fragmentShader: HUMANOID_METAL_FRAG,
    side: THREE.FrontSide,
  });
}

export function createHumanoidFrostMaterial(skyCube: THREE.CubeTexture | null): THREE.ShaderMaterial {
  const uniforms = buildBaseUniforms(skyCube);
  uniforms.uFrostLevel = { value: 0.65 };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: HUMANOID_FROST_VERT,
    fragmentShader: HUMANOID_FROST_FRAG,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
  });
}
