import * as THREE from 'three';
import { solveKeplerHighE } from '../sim/orbits';
import type { CoreClusterSpec, StarSystem, Vec3d } from '../types/space';
import { compressWorldToCamera, type CompressedPoint } from './horizonCompress';
import type { RelativisticWarpState } from './relativisticWarp';
import { applyWarpExpand, type InterstellarRenderState } from './systemNodes';

const STAR_VERT = /* glsl */ `precision highp float;
attribute vec3 aCenter, aColor; attribute float aSize, aGain; uniform float uScale;
varying mediump vec3 vColor; varying mediump vec2 vUv; varying mediump float vGain;
void main() {
  vColor = aColor; vUv = position.xy; vGain = aGain;
  vec4 mvCenter = modelViewMatrix * vec4(aCenter, 1.0);
  mvCenter.xy += position.xy * (aSize * uScale);
  gl_Position = projectionMatrix * mvCenter;
}`;

// Zero discard: additive soft Airy core + halo decays strictly to zero before quad edge.
const STAR_FRAG = /* glsl */ `precision mediump float;
uniform float uAlpha; varying vec3 vColor; varying vec2 vUv; varying float vGain;
void main() {
  float d2 = dot(vUv, vUv), core = exp(-d2 * 26.0), halo = exp(-d2 * 5.8) * 0.44;
  float a = clamp(uAlpha * vGain * clamp((core + halo) * smoothstep(1.0, 0.36, d2), 0.0, 1.0), 0.0, 1.0);
  gl_FragColor = vec4(vColor * (0.9 + core * 1.15) * a, a);
}`;

const CLUSTER_COLORS: readonly [number, number, number][] = [
  [1.0, 0.88, 0.68], [1.0, 0.78, 0.56], [0.98, 0.94, 0.88],
  [0.78, 0.88, 1.0], [0.64, 0.80, 1.0], [1.0, 0.68, 0.44],
];

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeInstancedQuad(base: THREE.PlaneGeometry, count: number): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index; geo.setAttribute('position', base.getAttribute('position')); geo.instanceCount = count;
  return geo;
}

export class CoreClusterLayer {
  readonly group = new THREE.Group();
  private readonly baseQuad = new THREE.PlaneGeometry(2, 2);
  private readonly clusterMat = this.makeMat(0.88);
  private readonly sStarMat = this.makeMat(1.0);
  private clusterMesh: THREE.Mesh | null = null; private clusterGeo: THREE.InstancedBufferGeometry | null = null;
  private sStarMesh: THREE.Mesh | null = null; private sStarGeo: THREE.InstancedBufferGeometry | null = null;
  private sCount = 0; private sCenters = new Float32Array(0); private sSizes = new Float32Array(0);
  private sCenterAttr: THREE.InstancedBufferAttribute | null = null; private sSizeAttr: THREE.InstancedBufferAttribute | null = null;
  // Precomputed Float64 orbital scalars (stride 12: a, b, e, M0, omega, cosW, sinW, cosI, sinI, cosN, sinN, radius).
  private sOrb = new Float64Array(0);
  private readonly cp: CompressedPoint = { rx: 0, ry: 0, rz: 0, trueDist: 1, renderDist: 1, scale: 1 };
  private readonly abDir: Vec3d = { x: 0, y: 0, z: -1 };

  constructor() { this.group.name = 'Core_Cluster_Layer'; this.group.visible = false; }

  private makeMat(alpha: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: { uAlpha: { value: alpha }, uScale: { value: 1.0 } },
      vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, toneMapped: false,
    });
  }

  private clearMeshes(): void {
    if (this.clusterMesh) { this.group.remove(this.clusterMesh); this.clusterMesh = null; }
    if (this.sStarMesh) { this.group.remove(this.sStarMesh); this.sStarMesh = null; }
    this.clusterGeo?.dispose(); this.clusterGeo = null; this.sStarGeo?.dispose(); this.sStarGeo = null;
    this.sCenterAttr = null; this.sSizeAttr = null; this.sCount = 0; this.group.visible = false;
  }

  private buildClusterMesh(spec: CoreClusterSpec): void {
    const count = Math.max(0, Math.floor(spec.starCount));
    if (count === 0) return;
    const rng = createRng(spec.seed), isExt = spec.kind === 'extreme';
    const centers = new Float32Array(count * 3), colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count), gains = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const u = rng() * 2 - 1, phi = rng() * Math.PI * 2, sinT = Math.sqrt(Math.max(0, 1 - u * u));
      const dx = sinT * Math.cos(phi), dy = u * (isExt ? 0.85 : 0.72), dz = sinT * Math.sin(phi);
      const inv = 1 / Math.max(1e-4, Math.hypot(dx, dy, dz));
      const dist = (isExt ? 16000 : 18000) + rng() * (isExt ? 24000 : 28000), i3 = i * 3;
      centers[i3] = dx * inv * dist; centers[i3 + 1] = dy * inv * dist; centers[i3 + 2] = dz * inv * dist;
      const c = CLUSTER_COLORS[Math.floor(rng() * (isExt ? CLUSTER_COLORS.length : 4))];
      colors[i3] = c[0]; colors[i3 + 1] = c[1]; colors[i3 + 2] = c[2];
      const mag = Math.pow(rng(), 2.2);
      sizes[i] = dist * (0.0022 + mag * (isExt ? 0.0068 : 0.0052));
      gains[i] = (isExt ? 0.48 : 0.36) + mag * 0.62;
    }
    const geo = makeInstancedQuad(this.baseQuad, count);
    geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centers, 3));
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1));
    geo.setAttribute('aGain', new THREE.InstancedBufferAttribute(gains, 1));
    this.clusterGeo = geo;
    const mesh = new THREE.Mesh(geo, this.clusterMat);
    mesh.name = 'Core_Cluster_BgStars'; mesh.frustumCulled = false; mesh.renderOrder = 1;
    this.clusterMesh = mesh; this.group.add(mesh);
  }

  private buildSStarMesh(spec: CoreClusterSpec): void {
    const stars = spec.sStars, count = stars.length;
    if (count === 0) return;
    this.sCount = count; this.sCenters = new Float32Array(count * 3);
    this.sSizes = new Float32Array(count); this.sOrb = new Float64Array(count * 12);
    const colors = new Float32Array(count * 3), gains = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const s = stars[i], el = s.elements, e = Math.max(0, Math.min(0.995, el.eccentricity)), o = i * 12, i3 = i * 3;
      this.sOrb[o] = el.semiMajor; this.sOrb[o + 1] = el.semiMajor * Math.sqrt(Math.max(0, 1 - e * e));
      this.sOrb[o + 2] = e; this.sOrb[o + 3] = el.meanAnomaly0; this.sOrb[o + 4] = el.omega;
      this.sOrb[o + 5] = Math.cos(el.argPeriapsis); this.sOrb[o + 6] = Math.sin(el.argPeriapsis);
      this.sOrb[o + 7] = Math.cos(el.inclination); this.sOrb[o + 8] = Math.sin(el.inclination);
      this.sOrb[o + 9] = Math.cos(el.ascNode); this.sOrb[o + 10] = Math.sin(el.ascNode); this.sOrb[o + 11] = s.radius;
      colors[i3] = s.color[0]; colors[i3 + 1] = s.color[1]; colors[i3 + 2] = s.color[2]; gains[i] = 1.0;
    }
    this.sCenterAttr = new THREE.InstancedBufferAttribute(this.sCenters, 3).setUsage(THREE.DynamicDrawUsage);
    this.sSizeAttr = new THREE.InstancedBufferAttribute(this.sSizes, 1).setUsage(THREE.DynamicDrawUsage);
    const geo = makeInstancedQuad(this.baseQuad, count);
    geo.setAttribute('aCenter', this.sCenterAttr); geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geo.setAttribute('aSize', this.sSizeAttr); geo.setAttribute('aGain', new THREE.InstancedBufferAttribute(gains, 1));
    this.sStarGeo = geo;
    const mesh = new THREE.Mesh(geo, this.sStarMat);
    mesh.name = 'Core_Cluster_SStars'; mesh.frustumCulled = false; mesh.renderOrder = 2;
    this.sStarMesh = mesh; this.group.add(mesh);
  }

  loadSystem(sys: StarSystem | null): void {
    this.clearMeshes();
    const spec = sys?.coreCluster;
    if (!spec) return;
    this.buildClusterMesh(spec);
    if (spec.kind === 'extreme') this.buildSStarMesh(spec);
    this.group.visible = this.clusterMesh !== null || this.sStarMesh !== null;
  }

  update(
    camX: number, camY: number, camZ: number, simTime: number,
    ws?: RelativisticWarpState, ir?: InterstellarRenderState
  ): void {
    const ePos = ir ? ir.expandPos : 1, eScale = ir ? ir.expandScale : 1;
    if ((!this.clusterMesh && !this.sStarMesh) || ir?.hideSystem || eScale <= 0.001) { this.group.visible = false; return; }
    this.group.visible = true;
    this.clusterMat.uniforms.uAlpha.value = 0.88 * eScale;
    this.clusterMat.uniforms.uScale.value = Math.max(0.2, eScale);
    this.sStarMat.uniforms.uAlpha.value = eScale;
    if (this.sCount === 0 || !this.sCenterAttr || !this.sSizeAttr) return;

    let oX = 0, oY = 0, oZ = 0;
    if (ePos < 0.999) {
      compressWorldToCamera(0, 0, 0, camX, camY, camZ, this.cp);
      applyWarpExpand(this.cp, ws, false, this.abDir, 1, 0, 0, 0);
      oX = this.cp.rx; oY = this.cp.ry; oZ = this.cp.rz;
    }
    for (let i = 0; i < this.sCount; i++) {
      const o = i * 12, e = this.sOrb[o + 2], rStar = this.sOrb[o + 11];
      const E = solveKeplerHighE(this.sOrb[o + 3] + this.sOrb[o + 4] * simTime, e);
      const px = this.sOrb[o] * (Math.cos(E) - e), pz = this.sOrb[o + 1] * Math.sin(E);
      const x1 = px * this.sOrb[o + 5] - pz * this.sOrb[o + 6], z1 = px * this.sOrb[o + 6] + pz * this.sOrb[o + 5];
      const wy = z1 * this.sOrb[o + 8], z2 = z1 * this.sOrb[o + 7];
      const wx = x1 * this.sOrb[o + 9] - z2 * this.sOrb[o + 10], wz = x1 * this.sOrb[o + 10] + z2 * this.sOrb[o + 9];
      compressWorldToCamera(wx, wy, wz, camX, camY, camZ, this.cp);
      const tp = applyWarpExpand(this.cp, ws, this.cp.trueDist < rStar * 3.5, this.abDir, ePos, oX, oY, oZ);
      const i3 = i * 3;
      this.sCenters[i3] = this.cp.rx; this.sCenters[i3 + 1] = this.cp.ry; this.sCenters[i3 + 2] = this.cp.rz;
      this.sSizes[i] = Math.min(this.cp.renderDist * 0.14, Math.max(this.cp.renderDist * 0.011, rStar * this.cp.scale * tp * eScale * 3.2));
    }
    this.sCenterAttr.needsUpdate = true; this.sSizeAttr.needsUpdate = true;
  }

  getDrawCount(): number {
    return !this.group.visible ? 0 : (this.clusterMesh?.visible ? 1 : 0) + (this.sStarMesh?.visible ? 1 : 0);
  }

  dispose(): void { this.clearMeshes(); this.baseQuad.dispose(); this.clusterMat.dispose(); this.sStarMat.dispose(); }
}
