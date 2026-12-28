import * as THREE from 'three';

const GLINT_VERT = /* glsl */ `
precision highp float;

attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;

varying mediump vec3 vColor;
varying mediump float vAlpha;

void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
  gl_PointSize = aAlpha > 0.001 ? clamp(aSize, 1.5, 8.0) : 0.0;
}
`;

// Zero discard: additive soft pinpoint falls off cleanly to zero before quad edge.
const GLINT_FRAG = /* glsl */ `
precision mediump float;

uniform float uMagCutoff;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 p = gl_PointCoord - vec2(0.5);
  float d2 = dot(p, p);
  float core = exp(-d2 * 28.0);
  float halo = exp(-d2 * 8.0) * 0.42;
  float edge = smoothstep(0.25, 0.11, d2);
  float falloff = clamp((core + halo) * edge, 0.0, 1.0);
  float a = clamp(vAlpha * falloff * uMagCutoff, 0.0, 1.0);
  gl_FragColor = vec4(vColor * (0.85 + core * 0.95) * a, a);
}
`;

export class PlanetGlints {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private capacity = 0;
  private positions: Float32Array = new Float32Array(0);
  private colors: Float32Array = new Float32Array(0);
  private sizes: Float32Array = new Float32Array(0);
  private alphas: Float32Array = new Float32Array(0);

  constructor() {
    this.geometry = new THREE.BufferGeometry();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMagCutoff: { value: 1.0 },
      },
      vertexShader: GLINT_VERT,
      fragmentShader: GLINT_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    // Camera-relative positions are rewritten every frame; avoid stale sphere culling.
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.init(16);
  }

  init(count: number): void {
    const needed = Math.max(1, Math.floor(count));
    if (needed > this.capacity) {
      this.capacity = needed;
      this.positions = new Float32Array(needed * 3);
      this.colors = new Float32Array(needed * 3);
      this.sizes = new Float32Array(needed);
      this.alphas = new Float32Array(needed);

      const posAttr = new THREE.BufferAttribute(this.positions, 3);
      const colAttr = new THREE.BufferAttribute(this.colors, 3);
      const sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
      const alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      sizeAttr.setUsage(THREE.DynamicDrawUsage);
      alphaAttr.setUsage(THREE.DynamicDrawUsage);

      this.geometry.setAttribute('position', posAttr);
      this.geometry.setAttribute('aColor', colAttr);
      this.geometry.setAttribute('aSize', sizeAttr);
      this.geometry.setAttribute('aAlpha', alphaAttr);
    }
    this.alphas.fill(0);
    this.sizes.fill(0);
    this.geometry.setDrawRange(0, 0);
  }

  setGlint(
    index: number,
    rx: number,
    ry: number,
    rz: number,
    r: number,
    g: number,
    b: number,
    sizePx: number,
    alpha: number
  ): void {
    if (index < 0 || index >= this.capacity) return;
    const i3 = index * 3;
    this.positions[i3] = rx;
    this.positions[i3 + 1] = ry;
    this.positions[i3 + 2] = rz;
    this.colors[i3] = r;
    this.colors[i3 + 1] = g;
    this.colors[i3 + 2] = b;
    this.sizes[index] = sizePx;
    this.alphas[index] = alpha;
  }

  // magCutoff is a linear [0, 1] visibility factor driven by glare adaptation (1 = dark sky).
  finalize(count: number, magCutoff = 1.0): void {
    const drawCount = Math.max(0, Math.min(Math.floor(count), this.capacity));
    this.geometry.setDrawRange(0, drawCount);
    this.material.uniforms.uMagCutoff.value = Math.max(0, Math.min(1, magCutoff));
    if (drawCount === 0) return;

    const posAttr = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.geometry.getAttribute('aColor') as THREE.BufferAttribute;
    const sizeAttr = this.geometry.getAttribute('aSize') as THREE.BufferAttribute;
    const alphaAttr = this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
