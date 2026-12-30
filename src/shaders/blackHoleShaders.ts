export const BH_UNIT_VERT = /* glsl */ `
precision highp float;
varying highp vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const BH_VEIL_VERT = BH_UNIT_VERT;
export const BH_ARCHIVE_VERT = BH_UNIT_VERT;
export const BH_CORE_VERT = BH_UNIT_VERT;

export const BH_VEIL_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure; uniform float uBlend; uniform float uDepth; uniform float uEject;
varying highp vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float pole = abs(d.z), rim = 1.0 - pole;
  float pulse = 0.5 + 0.5 * sin(uTime * 3.4 - pole * 9.0 - uEject * 12.0);
  float band = smoothstep(0.28, 0.94, rim) * (0.45 + 0.55 * pulse);
  float wd = abs(rim - (0.62 - 0.18 * uDepth)) * 8.5;
  float warpRing = exp(-(wd * wd));
  vec3 tint = mix(vec3(0.14, 0.42, 0.88), vec3(0.46, 0.24, 0.82), smoothstep(0.2, 0.95, rim + 0.15 * sin(uTime * 1.7 + d.y * 6.0)));
  float veilWave = mix(0.22, 0.92, sin(clamp(uBlend, 0.0, 1.0) * 1.570796));
  float depthDim = mix(1.0, 0.52, smoothstep(0.25, 0.85, uDepth));
  float ejectGlow = 1.0 + uEject * 0.95 * (0.4 + 0.6 * warpRing);
  vec3 deepBase = vec3(0.012, 0.018, 0.052);
  vec3 rgb = (deepBase + (tint * (band * 0.34 + warpRing * 0.48) + vec3(0.55, 0.78, 1.0) * warpRing * 0.12) * depthDim) * uExposure * ejectGlow;
  float alpha = clamp(max(0.72 * veilWave, (band * 0.42 + warpRing * 0.45) * veilWave * smoothstep(0.0, 0.22, rim + uEject * 0.5)), 0.0, 0.92);
  gl_FragColor = vec4(rgb, alpha);
}
`;

export const BH_ARCHIVE_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure; uniform float uWeight; uniform float uDepth;
varying highp vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 g = abs(fract(d * 6.0 + vec3(0.0, uTime * 0.14, uTime * 0.09)) - 0.5);
  float latEdge = 1.0 - smoothstep(0.03, 0.14, min(min(g.x, g.y), g.z));
  float facet = 1.0 - smoothstep(0.02, 0.11, abs(g.x + g.y + g.z - 0.75));
  float cd = (abs(d.y) - 0.48 - 0.06 * sin(uTime * 0.9 + atan(d.z, d.x + 1e-6) * 4.0)) * 14.0;
  float coneStrand = exp(-(cd * cd));
  float merid = pow(max(abs(sin(atan(d.x, d.z + 1e-6) * 6.0 + uTime * 0.22)), 1e-5), 14.0);
  float strata = merid * (0.35 + 0.65 * (0.5 + 0.5 * sin(d.y * 28.0 - uTime * 1.15))) * smoothstep(0.05, 0.85, 1.0 - abs(d.y));
  vec3 rgb = vec3(0.027, 0.054, 0.108)
    + vec3(0.32, 0.86, 0.98) * (latEdge * 0.48 + coneStrand * 0.55)
    + vec3(0.95, 0.76, 0.42) * (facet * 0.62 + strata * 0.45);
  float pulse = 0.82 + 0.18 * sin(uTime * 1.3 + uDepth * 6.28318);
  float alpha = clamp((0.28 + latEdge * 0.35 + facet * 0.38 + coneStrand * 0.3) * uWeight, 0.0, 0.92);
  gl_FragColor = vec4(rgb * uExposure * pulse * uWeight, alpha);
}
`;

export const BH_FOLD_VERT = /* glsl */ `
precision highp float;
attribute vec4 aPos4A; attribute vec4 aPos4B;
attribute float aEdgeEnd; attribute float aEdgeSide; attribute float aEdgeKind;
uniform float uTime; uniform float uDepth;
varying highp vec2 vUvEdge; varying float vKind; varying float vWDepth;
vec3 project4D(vec4 p4, float aXW, float aYZ, float aZW) {
  float cx = cos(aXW), sx = sin(aXW), cy = cos(aYZ), sy = sin(aYZ), cz = cos(aZW), sz = sin(aZW);
  vec4 r = vec4(p4.x * cx - p4.w * sx, p4.y, p4.z, p4.x * sx + p4.w * cx);
  r = vec4(r.x, r.y * cy - r.z * sy, r.y * sy + r.z * cy, r.w);
  r = vec4(r.x, r.y, r.z * cz - r.w * sz, r.z * sz + r.w * cz);
  return (r.xyz / max(3.05 - r.w * 0.72, 0.75)) * (3.1 + 0.8 * uDepth);
}
void main() {
  float t = uTime * 0.55;
  vec3 pA = project4D(aPos4A, t * 0.85 + uDepth * 1.5, t * 0.52 - uDepth * 0.9, t * 0.34);
  vec3 pB = project4D(aPos4B, t * 0.85 + uDepth * 1.5, t * 0.52 - uDepth * 0.9, t * 0.34);
  vec4 mvA = modelViewMatrix * vec4(pA, 1.0);
  vec4 mvB = modelViewMatrix * vec4(pB, 1.0);
  vec4 mvC = modelViewMatrix * vec4(mix(pA, pB, aEdgeEnd), 1.0);
  mvA.z -= 11.5; mvB.z -= 11.5; mvC.z -= 11.5;
  float mvLen = length(mvC.xyz);
  vec3 viewDir = mvLen > 1e-4 ? mvC.xyz / mvLen : vec3(0.0, 0.0, -1.0);
  vec3 side = cross(mvB.xyz - mvA.xyz, viewDir);
  float sLen = length(side);
  side = sLen > 1e-4 ? side / sLen : vec3(1.0, 0.0, 0.0);
  mvC.xyz += side * aEdgeSide * mix(0.065, 0.105, aEdgeKind);
  vUvEdge = vec2(aEdgeEnd, aEdgeSide * 0.5 + 0.5);
  vKind = aEdgeKind;
  vWDepth = clamp((mvC.z + 18.0) / 14.0, 0.0, 1.0);
  gl_Position = projectionMatrix * mvC;
}
`;

export const BH_FOLD_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure; uniform float uWeight;
varying highp vec2 vUvEdge; varying float vKind; varying float vWDepth;
void main() {
  float across = abs(vUvEdge.y * 2.0 - 1.0);
  float core = 1.0 - smoothstep(0.05, 0.42, across);
  float halo = 1.0 - smoothstep(0.20, 1.0, across);
  float travel = 0.5 + 0.5 * sin(vUvEdge.x * 12.56637 - uTime * 3.1 + vKind * 2.1);
  vec3 col = mix(vec3(0.20, 0.72, 1.0), vec3(0.84, 0.36, 0.96), clamp(vKind * 0.75 + 0.25 * travel, 0.0, 1.0));
  vec3 rgb = (col * (halo * 0.22 + core * 0.48) + vec3(0.76, 0.90, 1.0) * core * 0.14) * uExposure * (0.45 + 0.55 * vWDepth);
  rgb = rgb / (vec3(1.0) + rgb * 0.65);
  gl_FragColor = vec4(rgb * uWeight, clamp((halo * 0.35 + core * 0.45) * uWeight, 0.0, 0.85));
}
`;

export const BH_CORE_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure; uniform float uWeight; uniform float uEject;
varying highp vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float r = max(length(d.xy), 1e-4);
  float ang = atan(d.y, d.x + 1e-6);
  float logR = log(r);
  float spiralA = 0.5 + 0.5 * sin(ang * 5.0 - logR * 6.5 - uTime * 2.4);
  float spiralB = 0.5 + 0.5 * sin(ang * 3.0 + logR * 9.0 + uTime * 1.7);
  float arms = pow(max(spiralA, 1e-5), 4.0) * 0.62 + pow(max(spiralB, 1e-5), 4.8) * 0.44;
  float rings = 0.5 + 0.5 * sin(logR * 18.0 + uTime * 3.6 + uEject * 10.0);
  float pr = r * 5.2, wd = (abs(d.z) - 0.85) * 3.6;
  float poleGlow = exp(-(pr * pr)), well = exp(-(wd * wd));
  vec3 armCol = mix(vec3(0.54, 0.26, 0.96), vec3(0.18, 0.82, 0.98), spiralA);
  vec3 rgb = armCol * arms * (0.45 + 0.55 * rings) * 0.92;
  rgb += vec3(0.98, 0.68, 0.28) * (poleGlow * 0.42 + well * 0.22) + vec3(0.95, 0.90, 0.78) * (poleGlow * poleGlow) * 0.24;
  rgb *= uExposure * (1.0 + uEject * 0.45) * uWeight;
  rgb = rgb / (vec3(1.0) + rgb * 0.88);
  gl_FragColor = vec4(rgb, clamp((arms * 0.52 + poleGlow * 0.48 + well * 0.22) * uWeight, 0.0, 0.88));
}
`;

export const BH_LENS_VERT = /* glsl */ `
precision highp float;
uniform float uShellScale;
varying highp vec3 vLocalPos; varying highp vec3 vCamLocal;
void main() {
  vec3 c0 = modelMatrix[0].xyz, c1 = modelMatrix[1].xyz, c2 = modelMatrix[2].xyz;
  float invS2 = 1.0 / max(dot(c0, c0), 1e-8);
  vec3 dCam = cameraPosition - modelMatrix[3].xyz;
  // Unit sphere (r=1) is scaled by rs * uShellScale in world space; multiply back by uShellScale so coordinates are in exact r_s units.
  vCamLocal = vec3(dot(c0, dCam), dot(c1, dCam), dot(c2, dCam)) * invS2 * uShellScale;
  vLocalPos = position * uShellScale;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const BH_LENS_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure; uniform float uVariant;
uniform vec3 uColorA; uniform vec3 uColorB;
varying highp vec3 vLocalPos; varying highp vec3 vCamLocal;
void main() {
  vec3 ro = vCamLocal;
  vec3 dRay = vLocalPos - ro;
  float rdLen = length(dRay);
  vec3 rd = rdLen > 1e-5 ? dRay / rdLen : vec3(0.0, 0.0, -1.0);
  float tClose = dot(-ro, rd);
  float frontGate = smoothstep(-0.35, 0.25, tClose);
  vec3 bVec = ro + rd * max(tClose, 0.0);
  float b = length(bVec);
  float isGarg = smoothstep(0.5, 1.0, uVariant), isAgn = smoothstep(1.5, 2.0, uVariant);
  float shadowEdge = mix(1.50, 1.44, isGarg);
  float shadowMask = 1.0 - smoothstep(shadowEdge - 0.11, shadowEdge + 0.03, b);
  float pd = abs(b - 1.50) * 16.0, cd = abs(b - 2.598) * 5.2, od = max(b - 1.48, 0.0) * 0.78;
  float photonRing = exp(-(pd * pd)), critCaustic = exp(-(cd * cd));
  float outerLens = exp(-(od * od)) * smoothstep(1.38, 1.58, b);
  float tilt = 1.0 - abs(bVec.y / max(b, 1e-4));
  float ad = abs(b - 2.12) * 2.15;
  float archBand = exp(-(ad * ad)) * (1.0 - (tilt * tilt) * 0.52);
  float ang = atan(bVec.y, bVec.x + 1e-6);
  float ripple = 0.86 + 0.14 * sin(ang * 6.0 - uTime * 0.9);
  vec3 archCol = mix(uColorB, vec3(0.98, 0.95, 0.88), clamp(0.5 + 0.5 * (bVec.x / max(b, 1e-4)), 0.0, 1.0) * 0.6);
  vec3 dormantCol = vec3(0.54, 0.78, 1.0);
  vec3 baseCol = mix(dormantCol, mix(uColorA, vec3(1.0, 0.94, 0.82), 0.35), isGarg);
  baseCol = mix(baseCol, vec3(0.84, 0.92, 1.0), isAgn * 0.38);
  float ringGain = mix(1.15, 1.30, isGarg) + isAgn * 0.25;
  float critGain = mix(0.42, 0.45, isGarg) + isAgn * 0.18;
  float archGain = isGarg * 0.60 + isAgn * 0.32;
  vec3 haloGlow = (baseCol * (critCaustic * critGain * ripple + outerLens * mix(0.28, 0.30, isGarg))
    + archCol * archBand * archGain * ripple) * uExposure;
  vec3 ringGlow = mix(baseCol, vec3(1.0, 0.96, 0.86), 0.30) * photonRing * ringGain * uExposure;
  // Keep photon ring unattenuated right at shadowEdge so it reads razor-sharp against the black event horizon.
  vec3 rgb = mix(haloGlow, vec3(0.0), shadowMask) + ringGlow * smoothstep(1.22, 1.46, b);
  float glowLum = clamp(max(rgb.r, max(rgb.g, rgb.b)) * 1.12, 0.0, 0.94);
  float edgeFade = 1.0 - smoothstep(4.5, 5.45, b);
  float alpha = clamp(max(shadowMask, glowLum), 0.0, 1.0) * edgeFade * frontGate;
  gl_FragColor = vec4(rgb * edgeFade, alpha);
}
`;

export const BH_DISC_VERT = /* glsl */ `
precision highp float;
attribute float aPart;
varying highp vec3 vPos; varying highp vec3 vWorldPos; varying highp vec3 vTangW; varying float vPart;
void main() {
  vPos = position; vPart = aPart;
  vec3 tLoc = vec3(-position.z, 0.0, position.x);
  vec3 tW = mat3(modelMatrix) * tLoc;
  float tLen = length(tW);
  vTangW = tLen > 1e-5 ? tW / tLen : vec3(1.0, 0.0, 0.0);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const BH_DISC_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure; uniform float uInnerR; uniform float uOuterR;
uniform float uIsAgn; uniform vec3 uColorA; uniform vec3 uColorB;
varying highp vec3 vPos; varying highp vec3 vWorldPos; varying highp vec3 vTangW; varying float vPart;
void main() {
  float r = length(vPos.xz);
  float rNorm = r / max(uInnerR, 1e-4);
  float yNorm = vPos.y / max(uInnerR, 1e-4);
  float ang = atan(vPos.z, vPos.x + 1e-6);
  float span = max(uOuterR - uInnerR, 1e-4);
  float t = clamp((r - uInnerR) / span, 0.0, 1.0);
  float omega = 1.6 / pow(max(rNorm, 0.5), 1.5);
  float s1 = 0.5 + 0.5 * sin(ang * 3.0 - uTime * omega * 1.1 + rNorm * 5.2);
  float s2 = 0.5 + 0.5 * sin(ang * 7.0 - uTime * omega * 0.7 - rNorm * 11.4);
  float streaks = 0.35 + 0.65 * (s1 * 0.6 + s2 * 0.4);
  vec3 dv = cameraPosition - vWorldPos;
  float dvLen = length(dv);
  vec3 viewDir = dvLen > 1e-5 ? dv / dvLen : vec3(0.0, 0.0, 1.0);
  float doppler = clamp(dot(vTangW, viewDir), -1.0, 1.0);
  float beam = pow(max(1.0 + 0.34 * doppler, 0.35), 1.45);
  vec3 hot = mix(vec3(1.0, 0.90, 0.72), vec3(0.84, 0.94, 1.0), clamp(doppler * 0.5, 0.0, 1.0));
  vec3 plasma = mix(hot, mix(uColorA, uColorB, smoothstep(0.1, 0.85, t)), smoothstep(0.04, 0.68, t)) * streaks * beam * (1.05 - 0.45 * t) * 0.64;
  float pAlpha = clamp(smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.76, 1.0, t)) * (0.42 + 0.58 * streaks), 0.0, 0.94);
  float dustBand = 0.5 + 0.5 * sin(yNorm * 16.0 + ang * 2.0 - uTime * 0.25);
  float dustLane = smoothstep(0.2, 0.85, 1.0 - abs(yNorm) * 2.2);
  float subEdge = 1.0 - smoothstep(0.0, 0.32, clamp((r - uInnerR * 1.85) / span, 0.0, 1.0));
  vec3 irCool = mix(vec3(0.32, 0.08, 0.05), vec3(0.74, 0.24, 0.08), dustBand * dustLane);
  vec3 torusCol = mix(irCool, vec3(1.0, 0.62, 0.26), subEdge * 0.55) * (0.55 + 0.35 * beam) * 0.68;
  float tAlpha = clamp((0.35 + 0.45 * dustLane) * (1.0 - smoothstep(0.72, 1.0, t)) * uIsAgn, 0.0, 0.88);
  float isTorus = smoothstep(0.4, 0.6, vPart);
  gl_FragColor = vec4(mix(plasma, torusCol, isTorus) * uExposure, mix(pAlpha, tAlpha, isTorus));
}
`;

export const BH_JET_VERT = /* glsl */ `
precision highp float;
attribute float aJetSign;
varying highp vec2 vUv; varying highp vec3 vNormalV; varying highp vec3 vViewV; varying float vSign;
void main() {
  vUv = uv; vSign = aJetSign;
  vec4 wp = modelMatrix * vec4(position.x, position.y * aJetSign, position.z, 1.0);
  vec3 nw = mat3(modelMatrix) * vec3(normal.x, normal.y * aJetSign, normal.z);
  float nLen = length(nw);
  vNormalV = nLen > 1e-5 ? nw / nLen : vec3(0.0, 1.0, 0.0);
  vec3 vw = cameraPosition - wp.xyz;
  float vLen = length(vw);
  vViewV = vLen > 1e-5 ? vw / vLen : vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const BH_JET_FRAG = /* glsl */ `
precision highp float;
uniform float uTime; uniform float uExposure;
varying highp vec2 vUv; varying highp vec3 vNormalV; varying highp vec3 vViewV; varying float vSign;
void main() {
  float h = clamp(vUv.y, 0.0, 1.0), ang = vUv.x * 6.283185;
  float helixA = pow(max(0.5 + 0.5 * sin(ang * 3.0 - h * 15.0 + uTime * 3.4 * vSign), 1e-5), 2.5);
  float helixB = pow(max(0.5 + 0.5 * sin(ang * 2.0 + h * 10.0 - uTime * 2.3), 1e-5), 3.0);
  float coreFade = pow(max(abs(dot(normalize(vNormalV), normalize(vViewV))), 1e-5), 0.72);
  float lenFade = smoothstep(0.0, 0.09, h) * (1.0 - smoothstep(0.42, 1.0, h));
  float intensity = (0.30 + 0.62 * helixA + 0.38 * helixB) * coreFade * lenFade;
  vec3 rgb = mix(vec3(0.48, 0.28, 0.96), vec3(0.42, 0.88, 1.0), clamp(helixA * 0.65 + (1.0 - h) * 0.35, 0.0, 1.0)) * intensity * uExposure * 0.78;
  gl_FragColor = vec4(rgb, clamp(intensity * 0.80, 0.0, 0.86));
}
`;
