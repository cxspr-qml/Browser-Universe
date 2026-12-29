const IGN_GLSL = /* glsl */ `
highp float ign(highp vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}`;

export const STORM_SHELL_VERT = /* glsl */ `precision highp float;
uniform vec3 uEast, uUpDir, uNorth;
varying vec3 vWorldDir, vLocalDir, vViewDir;
void main() {
  vec3 d = normalize(position);
  vWorldDir = d;
  vLocalDir = vec3(dot(d, uEast), dot(d, uUpDir), dot(d, uNorth));
  vec4 mvPos = modelViewMatrix * vec4(d * 120.0, 1.0);
  vViewDir = mvPos.xyz;
  vec4 clip = projectionMatrix * mvPos;
  gl_Position = vec4(clip.xy, clip.w * 0.999, clip.w);
}`;

export const STORM_SHELL_FRAG = /* glsl */ `precision mediump float;
uniform vec3 uSunDir, uUpperCol, uStormCol, uAbyssCol, uBoltCol, uBoltDir;
uniform vec4 uFlash[4];
uniform float uTime, uAtmo, uDepth, uIsGas, uAtmoInt;
uniform float uExtinction, uAlphaZ, uLightning, uRedLamp;
varying vec3 vWorldDir, vLocalDir, vViewDir;
${IGN_GLSL}
float hash12(vec2 p) {
  highp vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 wd = normalize(vWorldDir);
  vec3 ld = normalize(vLocalDir);
  float mu = ld.y;
  float z = clamp(uDepth, 0.0, 1.0);
  float drift = uTime * 0.11;
  float diveY = z * 3.8;
  vec2 uv = ld.xz * 2.1;

  // 2-octave warped cloud strata scrolling upward as the ship descends.
  float w1 = sin(mu * 8.5 + uv.x * 2.2 + drift + diveY) * 0.65 + cos(uv.y * 2.6 - drift * 0.8 + mu * 4.2) * 0.35;
  float o1 = 0.5 + 0.5 * sin(uv.x * 3.1 + w1 * 1.4 - drift * 1.2 + diveY * 1.3) * cos(uv.y * 2.9 + w1 * 1.1 + drift * 0.7);
  float w2 = sin(uv.x * 6.4 - uv.y * 5.2 + drift * 1.9 + diveY * 2.4 + o1 * 2.2);
  float o2 = 0.5 + 0.5 * cos(mu * 15.0 + uv.y * 5.8 + w2 * 0.9 - drift * 1.5);
  float strata = clamp(o1 * 0.64 + o2 * 0.36, 0.0, 1.0);

  // Beer-Lambert optical extinction drives upper clouds -> storm -> pitch-black abyss.
  float horizonPath = 1.0 + 0.42 * (1.0 - abs(mu));
  float pathD = mix(0.22, 2.35, smoothstep(0.0, 0.85, z)) * horizonPath;
  float trans = exp(-uExtinction * pathD * (1.0 + uAlphaZ * z));
  float sunCos = max(0.0, dot(wd, uSunDir));
  float sunLit = 0.30 + 0.70 * (0.5 + 0.5 * dot(wd, uSunDir));
  float mie = pow(max(1e-4, sunCos), 12.0) * 0.45;
  vec3 upperDeck = uUpperCol * (0.52 + 0.78 * strata) * sunLit + mix(vec3(1.0, 0.92, 0.80), uUpperCol, 0.4) * mie * trans;
  vec3 stormDeck = uStormCol * (0.28 + 0.92 * strata);
  float wStorm = smoothstep(0.16, 0.44, z);
  float wAbyss = smoothstep(0.46, 0.82, z);
  vec3 deckCol = mix(upperDeck, stormDeck, wStorm);
  vec3 col = mix(deckCol * (0.18 + 0.82 * trans), uAbyssCol * (0.65 + 0.7 * strata), wAbyss);

  // Double-flicker megavolt sheet glow plus crisp procedural channel near uBoltDir.
  float fSum = 0.0;
  for (int i = 0; i < 4; i++) {
    float c = max(0.0, dot(wd, uFlash[i].xyz));
    fSum += uFlash[i].w * (0.08 + 0.92 * c * c * c * c);
  }
  float bDot = dot(wd, uBoltDir);
  float bGlow = pow(max(0.0, bDot), 6.0) * uLightning;
  vec3 bRef = abs(uBoltDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 bSide = normalize(cross(bRef, uBoltDir));
  vec3 bUp = cross(uBoltDir, bSide);
  float sx = dot(wd, bSide);
  float sy = dot(wd, bUp);
  float zig = sin(sy * 26.0 + floor(uTime * 11.0) * 4.7) * 0.035 + sin(sy * 61.0 + uTime * 9.0) * 0.015;
  float dx10 = (sx - zig) * 10.0;
  float boltArc = exp(-dot(vec2(dx10, 0.0), vec2(dx10, 0.0)) * 9.5) * smoothstep(-0.35, 0.05, sy) * (1.0 - smoothstep(0.28, 0.42, sy));
  boltArc *= step(0.0, bDot) * uLightning * (0.65 + 0.35 * hash12(vec2(sy * 12.0, floor(uTime * 16.0))));
  col += uBoltCol * (min(fSum, 1.8) * 0.48 + bGlow * 0.72) * (0.35 + 0.95 * strata);
  col += mix(uBoltCol, vec3(0.96, 0.98, 1.0), 0.7) * boltArc * 1.65;

  // Forward red ship lamp catches swirling abyssal mist along view-space -Z.
  float spotCos = max(0.0, -normalize(vViewDir).z);
  float mistLamp = smoothstep(0.60, 0.97, spotCos) * uRedLamp * (0.08 + 0.14 * strata) * (0.3 + 0.7 * wAbyss);
  col += vec3(0.95, 0.14, 0.08) * mistLamp;

  float dither = (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  float gasA = clamp(mix(uAtmo * 0.65, 0.985, smoothstep(0.18, 0.72, z)), 0.0, 0.99);
  float solidHaze = clamp(uAtmo * uAtmoInt * (0.14 + 0.34 * strata) * smoothstep(-0.22, 0.25, mu + 0.15), 0.0, 0.54);
  gl_FragColor = vec4(max(vec3(0.0), col + dither), mix(solidHaze, gasA, uIsGas));
}`;

export const PRECIP_VERT = /* glsl */ `precision highp float;
attribute vec3 aOffset;
attribute vec3 aSeed;
uniform vec3 uCameraPos, uVel, uBoxSize, uBoxHalf;
uniform float uTime, uPrecipScale, uPrecipStreak;
varying vec3 vViewDir, vViewNorm, vWorldDir;
varying float vEdgeFade, vTintSeed;
void main() {
  vec3 vel = uVel * (0.72 + 0.58 * aSeed.x);
  vec3 wrapped = mod(aOffset - uCameraPos + vel * uTime + uBoxHalf, uBoxSize) - uBoxHalf;
  vec3 edge = clamp((uBoxHalf - abs(wrapped)) / (uBoxSize * 0.14), 0.0, 1.0);
  vEdgeFade = edge.x * edge.y * edge.z;
  vTintSeed = aSeed.z;

  vec3 dir = normalize(vel);
  vec3 ref = abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 side = normalize(cross(ref, dir));
  vec3 fwd = cross(dir, side);
  float ang = aSeed.z * 6.2831853 + uTime * (1.8 + 2.4 * aSeed.x);
  float ca = cos(ang), sa = sin(ang);
  vec3 s1 = side * ca + fwd * sa;
  vec3 s2 = -side * sa + fwd * ca;

  float sc = uPrecipScale * (0.62 + 0.78 * aSeed.y);
  vec3 local = s1 * (position.x * sc * 0.22) + dir * (position.y * sc * uPrecipStreak) + s2 * (position.z * sc * 0.22);
  vec3 worldPos = wrapped + local;
  vWorldDir = normalize(worldPos);
  vec3 localN = normalize(s1 * normal.x + dir * (normal.y / max(1.0, uPrecipStreak)) + s2 * normal.z);
  vViewNorm = normalize(normalMatrix * localN);
  vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
  vViewDir = mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}`;

export const PRECIP_FRAG = /* glsl */ `precision mediump float;
uniform vec3 uPrecipCol, uBoltCol, uBoltDir;
uniform float uDepth, uAtmo, uEmissive, uVirga, uLightning, uRedLamp;
varying vec3 vViewDir, vViewNorm, vWorldDir;
varying float vEdgeFade, vTintSeed;
void main() {
  float dist = max(0.2, length(vViewDir));
  vec3 vDir = vViewDir / dist;
  vec3 n = normalize(vViewNorm);
  float ndv = max(0.0, dot(n, -vDir));
  float fres = pow(1.0 - ndv, 3.0);

  // Analytic view-space forward red spotlight cone along -Z.
  float spotCos = max(0.0, -vDir.z);
  float spotAtt = exp(-dist * 0.048) * smoothstep(0.68, 0.96, spotCos) * uRedLamp;

  float boltAlign = 0.25 + 0.75 * max(0.0, dot(normalize(vWorldDir), uBoltDir));
  float facetSpark = pow(ndv, 10.0) * 1.45;
  float boltGlint = uLightning * boltAlign * (0.45 + 1.95 * fres + facetSpark);
  vec3 prism = 0.82 + 0.24 * cos(6.2831853 * (vTintSeed + vec3(0.0, 0.33, 0.67)) + ndv * 2.2);

  // Branchless mix: dark-until-lit prismatic specular glints vs self-emissive molten rain.
  vec3 litCol = uPrecipCol * prism * (0.04 + boltGlint * 1.85) * mix(vec3(1.0), uBoltCol, 0.35);
  litCol += vec3(1.0, 0.22, 0.12) * spotAtt * (0.45 + 1.65 * fres + 0.45 * ndv);
  vec3 coreHot = mix(uPrecipCol, vec3(1.0, 0.94, 0.72), pow(ndv, 1.8) * 0.82);
  vec3 emitCol = coreHot * (1.25 + 0.55 * fres) + vec3(1.0, 0.28, 0.12) * spotAtt * 0.32;
  vec3 col = mix(litCol, emitCol, uEmissive);

  float virgaEnv = mix(1.0, 1.0 - smoothstep(0.30, 0.72, uDepth), uVirga);
  float visBoost = mix(clamp(0.18 + boltGlint * 0.9 + spotAtt * 0.95, 0.0, 1.0), 0.92, uEmissive);
  float distFade = 1.0 - smoothstep(26.0, 42.0, dist);
  float alpha = clamp(uAtmo * vEdgeFade * distFade * virgaEnv * visBoost * 0.88, 0.0, 0.92);
  gl_FragColor = vec4(col, alpha);
}`;

export const CORE_DOME_VERT = /* glsl */ `precision highp float;
uniform vec3 uEast, uUpDir, uNorth;
uniform float uTime, uDepth;
varying vec3 vViewDir, vViewNorm, vWorldDir;
varying vec2 vUv;
varying float vRipple;
void main() {
  vUv = uv;
  float rise = smoothstep(0.74, 1.0, uDepth);
  float capDist = mix(32.0, 9.5, rise);
  float domeR = 48.0;
  float rad = length(position.xz);
  float rip = sin(rad * 18.0 - uTime * 0.95) * 0.32 + cos(position.x * 11.0 + uTime * 0.45) * 0.2;
  vRipple = rip;

  vec3 local = vec3(position.x * domeR, (position.y - 1.0) * domeR * 0.36 - capDist + rip, position.z * domeR);
  vec3 worldPos = uEast * local.x + uUpDir * local.y + uNorth * local.z;
  vWorldDir = normalize(worldPos);
  vec3 nLocal = normalize(vec3(position.x, position.y * 1.15, position.z));
  vec3 worldN = normalize(uEast * nLocal.x + uUpDir * nLocal.y + uNorth * nLocal.z);
  vViewNorm = normalize(normalMatrix * worldN);
  vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
  vViewDir = mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}`;

export const CORE_DOME_FRAG = /* glsl */ `precision mediump float;
uniform vec3 uCoreCol, uCoreFissureCol, uBoltCol;
uniform highp float uTime, uDepth;
uniform float uLightning, uRedLamp;
varying vec3 vViewDir, vViewNorm, vWorldDir;
varying vec2 vUv;
varying float vRipple;
${IGN_GLSL}
void main() {
  float dist = max(0.5, length(vViewDir));
  vec3 vDir = vViewDir / dist;
  vec3 n = normalize(vViewNorm);
  float ndv = max(0.0, dot(n, -vDir));

  // Ship forward red spotlight along view-space -Z illuminates the core out of pitch black.
  float spotCos = max(0.0, -vDir.z);
  float spotWide = smoothstep(0.52, 0.93, spotCos);
  float spotCore = pow(max(1e-4, spotCos), 14.0);
  float spotAtt = exp(-dist * 0.032) * (spotWide * 0.72 + spotCore * 1.15) * uRedLamp;

  // Crimson-metallic Schlick Fresnel sheen.
  float fres = 0.08 + 0.92 * pow(1.0 - ndv, 4.0);
  float ripple = 0.5 + 0.5 * sin(vUv.x * 38.0 + vRipple * 3.0 - uTime * 0.7) * cos(vUv.y * 26.0 - uTime * 0.5);

  // Slow-breathing geothermal / superionic fissures.
  vec2 p = vUv * 12.0 + vec2(uTime * 0.03, -uTime * 0.02);
  float f1 = abs(sin(p.x * 2.1 + cos(p.y * 2.7)) * cos(p.y * 1.9 - sin(p.x * 1.6)));
  float f2 = abs(sin((p.x + p.y) * 3.2 - uTime * 0.08) * cos((p.x - p.y) * 2.8));
  float crack = pow(max(0.0, 1.0 - min(f1, f2)), 10.0);
  float breath = 0.55 + 0.45 * sin(uTime * 0.85 + vUv.x * 6.2831853);

  vec3 baseDark = vec3(0.002, 0.003, 0.006);
  vec3 sheen = mix(vec3(0.92, 0.14, 0.08), uCoreCol * 2.6, 0.32) * (0.28 + 0.72 * ripple);
  vec3 col = baseDark + sheen * fres * spotAtt * 1.85;
  col += uCoreCol * spotAtt * (0.35 + 0.45 * ndv);
  col += uCoreFissureCol * crack * breath * (0.18 + 0.85 * spotWide + 0.35 * uLightning);
  col += uBoltCol * uLightning * fres * 0.18;

  float dither = (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  float alpha = smoothstep(0.74, 0.88, uDepth);
  gl_FragColor = vec4(max(vec3(0.0), col + dither), alpha);
}`;
