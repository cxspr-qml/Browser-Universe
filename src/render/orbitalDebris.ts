import * as THREE from 'three';
import { createRng } from '../sim/systemData';
import type { PlanetBody, StarSystem } from '../types/space';
import { HORIZON_D0, HORIZON_L } from './horizonCompress';

const MAX_TROJAN_HOSTS = 4;
const MAX_MOBILE_COUNT = 1400;
const MAX_DESKTOP_COUNT = 1800;
const DEBRIS_BETA_HIDE = 0.15;
const DEBRIS_BETA_SHOW = 0.12;
const KIRKWOOD_RATIOS = [Math.pow(1 / 3, 2 / 3), Math.pow(2 / 5, 2 / 3), Math.pow(3 / 7, 2 / 3), Math.pow(1 / 2, 2 / 3)] as const;

const DEBRIS_VERT = /* glsl */ `
precision highp float;
attribute vec4 aOrbit;
attribute vec4 aPlane;
attribute vec4 aMeta;
uniform float uSimTime;
uniform vec3 uCamPos;
uniform float uHorizonD0;
uniform float uHorizonL;
uniform float uProjScale;
uniform float uPlanetAngle[${MAX_TROJAN_HOSTS}];
varying vec3 vNormal;
varying vec3 vTint;

void main() {
  float semiA = aOrbit.x, ecc = aOrbit.y, m0 = aOrbit.z, rateW = aOrbit.w;
  float inc = aPlane.x, ascN = aPlane.y, argP = aPlane.z, rockSize = aPlane.w;
  float hostTag = aMeta.x, phaseOff = aMeta.y, spinRate = aMeta.z, tintSeed = aMeta.w;
  float theta = 0.0;
  if (hostTag < 0.5) {
    float meanA = m0 + rateW * uSimTime;
    theta = meanA + 2.0 * ecc * sin(meanA) + 1.25 * ecc * ecc * sin(2.0 * meanA);
  } else {
    int hIdx = int(hostTag + 0.5) - 1;
    float hostAng = 0.0;
    for (int k = 0; k < ${MAX_TROJAN_HOSTS}; k++) { if (k == hIdx) hostAng = uPlanetAngle[k]; }
    theta = hostAng + phaseOff + 0.045 * sin(m0 + rateW * uSimTime);
  }
  float rad = semiA * (1.0 - ecc * ecc) / max(0.2, 1.0 + ecc * cos(theta));
  float px = rad * cos(theta), pz = rad * sin(theta);
  float cw = cos(argP), sw = sin(argP);
  float x1 = px * cw - pz * sw, z1 = px * sw + pz * cw;
  float si = sin(inc), ci = cos(inc);
  float y2 = z1 * si, z2 = z1 * ci;
  float cn = cos(ascN), sn = sin(ascN);
  vec3 rel = vec3(x1 * cn - z2 * sn, y2, x1 * sn + z2 * cn) - uCamPos;
  float dist = length(rel);
  if ((2.0 * rockSize * uProjScale) / max(1.0, dist) < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vNormal = vec3(0.0, 1.0, 0.0); vTint = vec3(0.5);
    return;
  }
  float ang = phaseOff + spinRate * uSimTime, ca = cos(ang), sa = sin(ang);
  vec3 lp = vec3(position.x * ca - position.z * sa, position.y, position.x * sa + position.z * ca);
  vec3 ln = vec3(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca);
  float rc = dist <= uHorizonD0 ? dist : uHorizonD0 + uHorizonL * log(1.0 + (dist - uHorizonD0) / uHorizonL);
  float sc = dist > 1e-3 ? rc / dist : 1.0;
  vNormal = normalize(ln);
  vTint = mix(vec3(0.36, 0.34, 0.32), vec3(0.68, 0.64, 0.58), tintSeed);
  gl_Position = projectionMatrix * viewMatrix * vec4(rel * sc + lp * (rockSize * sc), 1.0);
}
`;

const DEBRIS_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uSunDir;
uniform vec3 uLightColor;
varying vec3 vNormal;
varying vec3 vTint;

void main() {
  float ndl = max(0.0, dot(normalize(vNormal), normalize(uSunDir)));
  gl_FragColor = vec4(vTint * (0.22 + 0.88 * ndl) * uLightColor, 1.0);
}
`;

function inKirkwoodGap(r: number, refA: number): boolean {
  const halfW = refA * 0.012;
  for (let i = 0; i < KIRKWOOD_RATIOS.length; i++) {
    if (Math.abs(r - refA * KIRKWOOD_RATIOS[i]) < halfW) return true;
  }
  return false;
}

export class OrbitalDebris {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;
  private mat: THREE.ShaderMaterial | null = null;
  private hosts: PlanetBody[] = [];
  private count = 0;
  private hiddenByBeta = false;
  private readonly planetAngles = new Float32Array(MAX_TROJAN_HOSTS);

  loadSystem(sys: StarSystem, isMobile: boolean): void {
    this.clear();
    const rng = createRng((sys.seed ^ 0x51f15e3d) >>> 0);
    const maxCap = isMobile ? MAX_MOBILE_COUNT : MAX_DESKTOP_COUNT;
    let firstGiant: PlanetBody | null = null;
    for (let i = 0; i < sys.planets.length; i++) {
      const pl = sys.planets[i];
      if (pl.biome === 'gas' || pl.biome === 'icegiant') {
        if (!firstGiant) firstGiant = pl;
        if (this.hosts.length < MAX_TROJAN_HOSTS && rng() < 0.30) this.hosts.push(pl);
      }
    }

    const hasBelt = rng() < 0.28;
    const hostCount = this.hosts.length;
    if (!hasBelt && hostCount === 0) return;
    const trojanPerHost = hostCount > 0 ? Math.min(260, Math.floor((hasBelt ? maxCap * 0.42 : maxCap) / hostCount)) : 0;
    const beltCount = hasBelt ? Math.min(maxCap - trojanPerHost * hostCount, isMobile ? 1050 : 1400) : 0;
    const total = beltCount + trojanPerHost * hostCount;
    if (total <= 0) return;

    const aOrbit = new Float32Array(total * 4);
    const aPlane = new Float32Array(total * 4);
    const aMeta = new Float32Array(total * 4);
    const refA = firstGiant ? firstGiant.semiMajor : sys.belt.outerR / 0.65;
    const beltIn = firstGiant ? Math.max(sys.belt.innerR * 0.65, refA * 0.43) : sys.belt.innerR;
    const beltOut = firstGiant ? Math.max(beltIn + 40000, refA * 0.66) : sys.belt.outerR;
    const beltOmega = firstGiant ? firstGiant.omega * 2.1 : sys.belt.spinSpeed;
    let idx = 0;
    for (let i = 0; i < beltCount; i++) {
      let r = beltIn + rng() * (beltOut - beltIn);
      for (let tries = 0; tries < 8 && inKirkwoodGap(r, refA); tries++) r = beltIn + rng() * (beltOut - beltIn);
      const o = idx++ * 4;
      aOrbit[o] = r; aOrbit[o + 1] = 0.02 + rng() * 0.14; aOrbit[o + 2] = rng() * Math.PI * 2;
      aOrbit[o + 3] = beltOmega * Math.pow((refA * 0.54) / Math.max(1, r), 1.5);
      aPlane[o] = (rng() - 0.5) * 0.16; aPlane[o + 1] = rng() * Math.PI * 2; aPlane[o + 2] = rng() * Math.PI * 2; aPlane[o + 3] = 65 + rng() * 165;
      aMeta[o] = 0; aMeta[o + 1] = rng() * Math.PI * 2; aMeta[o + 2] = (rng() - 0.5) * 0.35; aMeta[o + 3] = rng();
    }
    for (let h = 0; h < hostCount; h++) {
      const host = this.hosts[h];
      for (let j = 0; j < trojanPerHost; j++) {
        const o = idx++ * 4;
        aOrbit[o] = host.semiMajor * (0.94 + rng() * 0.12); aOrbit[o + 1] = host.eccentricity;
        aOrbit[o + 2] = rng() * Math.PI * 2; aOrbit[o + 3] = 0.008 + rng() * 0.015;
        aPlane[o] = host.inclination + (rng() - 0.5) * 0.14; aPlane[o + 1] = host.ascNode; aPlane[o + 2] = host.argPeriapsis; aPlane[o + 3] = 75 + rng() * 190;
        aMeta[o] = h + 1; aMeta[o + 1] = ((j & 1) === 0 ? 1 : -1) * (Math.PI / 3) + (rng() - 0.5) * 0.48;
        aMeta[o + 2] = (rng() - 0.5) * 0.32; aMeta[o + 3] = rng();
      }
    }

    const geo = new THREE.IcosahedronGeometry(1, 0);
    geo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(aOrbit, 4));
    geo.setAttribute('aPlane', new THREE.InstancedBufferAttribute(aPlane, 4));
    geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(aMeta, 4));
    this.planetAngles.fill(0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSimTime: { value: 0 }, uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uLightColor: { value: new THREE.Color(1, 1, 1) },
        uHorizonD0: { value: HORIZON_D0 }, uHorizonL: { value: HORIZON_L },
        uProjScale: { value: 400 }, uPlanetAngle: { value: this.planetAngles },
      },
      vertexShader: DEBRIS_VERT, fragmentShader: DEBRIS_FRAG, side: THREE.FrontSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, total);
    this.mesh.frustumCulled = false;
    this.count = total; this.hiddenByBeta = false;
    this.group.add(this.mesh);
  }

  update(
    camX: number, camY: number, camZ: number, simTime: number, beta: number,
    starCol: [number, number, number], viewHeightPx: number, fovDeg: number,
  ): void {
    if (beta > DEBRIS_BETA_HIDE) this.hiddenByBeta = true;
    else if (beta < DEBRIS_BETA_SHOW) this.hiddenByBeta = false;
    if (!this.mesh || !this.mat || this.count === 0 || this.hiddenByBeta) {
      if (this.mesh) this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    const u = this.mat.uniforms;
    u.uSimTime.value = simTime;
    u.uCamPos.value.set(camX, camY, camZ);
    u.uLightColor.value.setRGB(starCol[0], starCol[1], starCol[2]);
    u.uProjScale.value = (0.5 * Math.max(1, viewHeightPx)) / Math.tan((fovDeg * Math.PI) / 360);
    const len = Math.hypot(camX, camY, camZ);
    if (len > 1e-3) u.uSunDir.value.set(-camX / len, -camY / len, -camZ / len);
    for (let h = 0; h < this.hosts.length; h++) {
      const p = this.hosts[h];
      const m = p.meanAnomaly0 + p.omega * simTime;
      this.planetAngles[h] = m + 2 * p.eccentricity * Math.sin(m) + 1.25 * p.eccentricity * p.eccentricity * Math.sin(2 * m);
    }
  }

  getCount(): number { return this.count; }
  isVisible(): boolean { return Boolean(this.mesh && this.mesh.visible); }

  clear(): void {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
      const im = this.mesh.instanceMatrix as { dispose?: () => void };
      if (typeof im.dispose === 'function') im.dispose();
      this.mesh.dispose(); this.mesh = null;
    }
    if (this.mat) { this.mat.dispose(); this.mat = null; }
    this.hosts.length = 0; this.count = 0;
  }

  dispose(): void { this.clear(); }
}
