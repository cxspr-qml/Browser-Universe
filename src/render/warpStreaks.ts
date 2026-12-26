import * as THREE from 'three';

const STREAK_COUNT = 360;

const STREAK_VERT = /* glsl */ `
precision highp float;
attribute vec3 aColor;
varying vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const STREAK_FRAG = /* glsl */ `
precision highp float;
uniform float uStrength;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor * (0.85 + uStrength * 0.9), clamp(uStrength, 0.0, 1.0));
}
`;

/**
 * Pre-allocated 360-line LineSegments pool stretched radially during the Warp tunnel.
 * Zero per-frame heap allocations.
 */
export class WarpStreaks {
  readonly lines: THREE.LineSegments;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly angles = new Float32Array(STREAK_COUNT);
  private readonly radii = new Float32Array(STREAK_COUNT);
  private readonly zBase = new Float32Array(STREAK_COUNT);
  private readonly speeds = new Float32Array(STREAK_COUNT);

  constructor() {
    const positions = new Float32Array(STREAK_COUNT * 2 * 3);
    const colors = new Float32Array(STREAK_COUNT * 2 * 3);

    let s = 424242;
    const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

    for (let i = 0; i < STREAK_COUNT; i++) {
      this.angles[i] = rng() * Math.PI * 2;
      this.radii[i] = 14 + rng() * 115;
      this.zBase[i] = -rng() * 520;
      this.speeds[i] = 0.7 + rng() * 1.4;

      const gold = rng() > 0.74;
      const r = gold ? 1.0 : 0.72;
      const g = gold ? 0.88 : 0.91;
      const b = gold ? 0.56 : 1.0;

      // Tail dimmer, head bright
      const base = i * 6;
      colors[base] = r * 0.25; colors[base + 1] = g * 0.35; colors[base + 2] = b * 0.55;
      colors[base + 3] = r; colors[base + 4] = g; colors[base + 5] = b;
    }

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(positions, 3);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    this.mat = new THREE.ShaderMaterial({
      uniforms: { uStrength: { value: 0 } },
      vertexShader: STREAK_VERT,
      fragmentShader: STREAK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.lines = new THREE.LineSegments(this.geo, this.mat);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    this.lines.renderOrder = 20;
  }

  update(strength: number, camQuat: THREE.Quaternion, elapsed: number): void {
    this.lines.visible = strength > 0.01;
    if (!this.lines.visible) return;

    this.lines.quaternion.copy(camQuat);
    this.mat.uniforms.uStrength.value = strength;

    const arr = this.posAttr.array as Float32Array;
    const len = 18 + strength * 240;
    const scroll = elapsed * (220 + strength * 960);

    for (let i = 0; i < STREAK_COUNT; i++) {
      const a = this.angles[i];
      const rad = this.radii[i] * (0.85 + 0.35 * strength);
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      const z = -(((this.zBase[i] - scroll * this.speeds[i]) % 520 + 520) % 520) + 25;

      const idx = i * 6;
      arr[idx] = x; arr[idx + 1] = y; arr[idx + 2] = z - len;
      arr[idx + 3] = x; arr[idx + 4] = y; arr[idx + 5] = z;
    }
    this.posAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
