import * as THREE from 'three';

const TETHER_VERT = /* glsl */ `
precision highp float;
uniform highp vec3 uAnchorA;
uniform highp vec3 uAnchorB;
uniform highp float uSag;
uniform highp float uTime;
uniform highp float uTension;

varying highp vec3 vWorldPos;
varying highp vec3 vNormalW;
varying highp float vT;
varying highp float vU;

void main() {
  highp float t = clamp(position.y + 0.5, 0.0, 1.0);
  highp float omt = 1.0 - t;
  highp vec3 mid = (uAnchorA + uAnchorB) * 0.5;
  highp float swayDamp = 1.0 - clamp(uTension, 0.0, 1.0) * 0.78;
  highp float swayScale = min(abs(uSag) + 0.04, 0.32) * swayDamp;
  highp vec3 sway = vec3(
    sin(uTime * 0.72) * 0.014,
    cos(uTime * 0.54) * 0.008,
    sin(uTime * 0.43 + 1.3) * 0.010
  ) * swayScale;
  highp vec3 ctrl = mid - vec3(0.0, uSag, 0.0) + sway;

  highp vec3 center = omt * omt * uAnchorA + 2.0 * omt * t * ctrl + t * t * uAnchorB;
  highp vec3 deriv = 2.0 * omt * (ctrl - uAnchorA) + 2.0 * t * (uAnchorB - ctrl);
  highp vec3 tangent = deriv * inversesqrt(max(dot(deriv, deriv), 1e-8));
  highp vec3 refUp = mix(vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), step(0.92, abs(tangent.y)));
  highp vec3 axisB = cross(refUp, tangent);
  axisB *= inversesqrt(max(dot(axisB, axisB), 1e-8));
  highp vec3 axisN = cross(tangent, axisB);

  highp float collar = 1.0 + 0.65 * (smoothstep(0.055, 0.016, t) + smoothstep(0.945, 0.984, t));
  highp vec3 offset = (axisB * position.x + axisN * position.z) * collar;
  highp vec3 localNrm = axisB * normal.x + axisN * normal.z;
  highp vec4 wp = modelMatrix * vec4(center + offset, 1.0);
  highp vec3 wn = mat3(modelMatrix) * localNrm;

  vWorldPos = wp.xyz;
  vNormalW = wn * inversesqrt(max(dot(wn, wn), 1e-8));
  vT = t;
  vU = uv.x;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const TETHER_FRAG = /* glsl */ `
precision highp float;
uniform highp float uPulsePhase;
uniform highp float uTension;

varying highp vec3 vWorldPos;
varying highp vec3 vNormalW;
varying highp float vT;
varying highp float vU;

mediump vec3 toSrgb(mediump vec3 c) {
  mediump vec3 k = clamp(c, vec3(0.0), vec3(1.0));
  return mix(
    k * 12.92,
    1.055 * pow(max(k, vec3(1e-4)), vec3(1.0 / 2.4)) - vec3(0.055),
    step(vec3(0.0031308), k)
  );
}

void main() {
  highp vec3 N = vNormalW * inversesqrt(max(dot(vNormalW, vNormalW), 1e-8));
  highp vec3 vVec = cameraPosition - vWorldPos;
  highp vec3 V = vVec * inversesqrt(max(dot(vVec, vVec), 1e-8));
  highp vec3 L = normalize(vec3(0.45, 0.72, -0.52));
  highp vec3 hRaw = L + V;
  highp vec3 H = hRaw * inversesqrt(max(dot(hRaw, hRaw), 1e-8));

  highp float angle = vU * 6.2831853;
  highp float braidA = 0.5 + 0.5 * sin(vT * 210.0 + angle * 4.0);
  highp float braidB = 0.5 + 0.5 * sin(vT * 210.0 - angle * 4.0);
  mediump float weave = mix(0.62, 1.0, braidA * 0.5 + braidB * 0.5);

  mediump float endCollar = max(smoothstep(0.06, 0.035, vT), smoothstep(0.94, 0.965, vT));
  mediump vec3 sheathBase = mix(vec3(0.24, 0.27, 0.31) * weave, vec3(0.11, 0.13, 0.16), endCollar);

  highp float ndv = clamp(dot(N, V), 0.001, 1.0);
  mediump float ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  mediump float omv = max(1.0 - ndv, 0.0);
  mediump float omv3 = omv * omv * omv;
  highp float ndh = max(dot(N, H), 1e-4);
  mediump float spec = pow(ndh, mix(18.0, 42.0, endCollar)) * mix(0.45, 0.85, endCollar);

  mediump vec3 lit = sheathBase * (0.28 + 0.72 * ndl) + vec3(0.88, 0.92, 1.0) * (spec + omv3 * 0.24);

  // Seamless traveling amber-cyan status pulse accelerating with tether tension.
  highp float ten = clamp(uTension, 0.0, 1.0);
  highp float dMain = abs(fract(vT - uPulsePhase * 0.38) - 0.5);
  highp float pulseMain = exp(-dMain * dMain * 88.0);
  highp float dSub = abs(fract(vT - uPulsePhase * 0.21 + 0.35) - 0.5);
  highp float pulseSub = exp(-dSub * dSub * 140.0) * 0.45;
  highp float strand = smoothstep(0.76, 0.96, sin(angle * 2.0 + vT * 26.0));
  mediump vec3 basePulse = mix(vec3(0.98, 0.68, 0.24), vec3(0.26, 0.88, 0.98), smoothstep(0.15, 0.85, vT));
  mediump vec3 pulseCol = mix(basePulse, vec3(1.0, 0.66, 0.22), ten * 0.32);
  mediump float pulseGain = (pulseMain + pulseSub) * (0.45 + 0.85 * strand) + 0.12 * strand;
  mediump vec3 emissive = pulseCol * pulseGain * (1.0 + ten * 0.35) * (1.0 - endCollar);

  mediump vec3 col = lit + emissive;
  gl_FragColor = vec4(toSrgb(col / (vec3(1.0) + col * 0.28)), 1.0);
}`;

const TETHER_MAX_LEN = 1.65;

export interface SpaceTetherHandle {
  mesh: THREE.Mesh;
  update(a: THREE.Vector3, b: THREE.Vector3, sag: number, elapsed: number, visible: boolean, tension?: number): void;
  dispose(): void;
}

export function createSpaceTether(): SpaceTetherHandle {
  const geometry = new THREE.CylinderGeometry(0.0085, 0.0085, 1, 8, 28, true);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uAnchorA: { value: new THREE.Vector3() },
      uAnchorB: { value: new THREE.Vector3(0, -0.5, 0) },
      uSag: { value: 0.18 },
      uTime: { value: 0.0 },
      uPulsePhase: { value: 0.0 },
      uTension: { value: 0.0 },
    },
    vertexShader: TETHER_VERT,
    fragmentShader: TETHER_FRAG,
    side: THREE.FrontSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Humanoid_SpaceTether';
  mesh.frustumCulled = false;
  mesh.visible = false;

  const uA = material.uniforms.uAnchorA.value as THREE.Vector3;
  const uB = material.uniforms.uAnchorB.value as THREE.Vector3;
  let lastElapsed = -1;
  let pulsePhase = 0;

  return {
    mesh,
    update(a: THREE.Vector3, b: THREE.Vector3, sag: number, elapsed: number, visible: boolean, tension = 0): void {
      mesh.visible = visible;
      if (!visible) return;
      const ten = Math.min(1, Math.max(0, tension));
      const d = a.distanceTo(b);
      const dynSag = Math.min(0.34, Math.max(0.04, 0.06 + (TETHER_MAX_LEN - d) * 0.14));
      const blendedSag = sag > 0 ? sag * 0.5 + dynSag * 0.5 : dynSag;
      const effSag = blendedSag * (1.0 - ten * 0.78);

      if (lastElapsed < 0 || elapsed < lastElapsed) {
        pulsePhase = elapsed;
      } else {
        const dt = Math.min(0.1, elapsed - lastElapsed);
        pulsePhase += dt * (1.0 + ten * 1.45);
      }
      lastElapsed = elapsed;

      uA.copy(a);
      uB.copy(b);
      material.uniforms.uSag.value = effSag;
      material.uniforms.uTime.value = elapsed;
      material.uniforms.uPulsePhase.value = pulsePhase;
      material.uniforms.uTension.value = ten;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
