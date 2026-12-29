import * as THREE from 'three';

const SLOT_COUNT = 4;

const MICRO_VERT = /* glsl */ `
precision highp float;
varying vec2 vPos;

void main() {
  vPos = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const MICRO_FRAG = /* glsl */ `
precision highp float;
uniform vec4 uSlots[4];
uniform vec4 uDirs[4];
uniform float uAspect;
varying vec2 vPos;

void main() {
  vec2 p = vec2(vPos.x * uAspect, vPos.y);
  vec3 col = vec3(0.0);

  for (int i = 0; i < 4; i++) {
    vec4 slot = uSlots[i];
    vec4 dInfo = uDirs[i];
    float life = max(slot.w, 1e-4);
    float tNorm = slot.z / life;
    float slotActive = step(0.0, slot.z) * (1.0 - step(1.0, tNorm));

    vec2 dir = dInfo.xy;
    float len = dInfo.z;
    vec2 a = vec2(slot.x * uAspect, slot.y) + dir * (tNorm * len * 0.55);
    vec2 b = a + dir * (len * (0.45 + 0.55 * (1.0 - tNorm)));

    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    float dist = length(pa - ba * h);

    float width = mix(0.0022, 0.0052, h);
    float core = exp(-dist * dist / max(width * width, 1e-7));
    float env = smoothstep(0.0, 0.14, tNorm) * (1.0 - smoothstep(0.32, 1.0, tNorm));

    // White-cyan leading plasma head cooling into amber-violet spall tail.
    vec3 headCol = vec3(0.76, 0.96, 1.0);
    vec3 tailCol = mix(vec3(1.0, 0.62, 0.24), vec3(0.68, 0.44, 1.0), dInfo.w);
    vec3 streakCol = mix(tailCol, headCol, smoothstep(0.25, 0.95, h));

    float sparkD = length(p - a);
    float flash = exp(-sparkD * sparkD * 2200.0) * (1.0 - smoothstep(0.0, 0.35, tNorm));
    col += (streakCol * (core * smoothstep(0.0, 0.85, h) * 1.15) + headCol * flash * 0.9) * env * slotActive;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export class MicroImpacts {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.PlaneGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly slots: THREE.Vector4[];
  private readonly dirs: THREE.Vector4[];
  private spawnAcc = 0;
  private nextSlot = 0;
  private seed = 0x9e3779b9 >>> 0;
  private disposed = false;

  constructor() {
    this.geo = new THREE.PlaneGeometry(2, 2);
    this.slots = [];
    this.dirs = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      this.slots.push(new THREE.Vector4(0, 0, -1, 0.2));
      this.dirs.push(new THREE.Vector4(1, 0, 0.12, 0.5));
    }

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSlots: { value: this.slots },
        uDirs: { value: this.dirs },
        uAspect: { value: 1 },
      },
      vertexShader: MICRO_VERT,
      fragmentShader: MICRO_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private spawn(aspect: number): void {
    const idx = this.nextSlot;
    this.nextSlot = (this.nextSlot + 1) & (SLOT_COUNT - 1);

    const sx = (this.rand() * 2 - 1) * 0.88;
    const sy = (this.rand() * 2 - 1) * 0.82;
    const life = 0.14 + this.rand() * 0.16;
    const len = 0.08 + this.rand() * 0.18;
    const hueMix = this.rand();

    // Bias streak outward from screen center like deflected hypervelocity dust on the canopy.
    let dx = sx * Math.max(0.2, aspect) + (this.rand() - 0.5) * 0.45;
    let dy = sy + (this.rand() - 0.5) * 0.45;
    const dLen = Math.hypot(dx, dy);
    if (dLen > 1e-4) { dx /= dLen; dy /= dLen; }
    else { dx = 0.8; dy = -0.6; }

    this.slots[idx].set(sx, sy, 0, life);
    this.dirs[idx].set(dx, dy, len, hueMix);
  }

  update(dt: number, beta: number, aspect: number, onSpawn?: () => void): void {
    if (this.disposed) return;
    const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 1;
    this.mat.uniforms.uAspect.value = safeAspect;

    const active = beta > 0.60;
    this.mesh.visible = active;
    if (!active) {
      this.spawnAcc = 0;
      for (let i = 0; i < SLOT_COUNT; i++) this.slots[i].z = -1;
      return;
    }

    const safeDt = Math.max(0, Math.min(0.05, dt));
    for (let i = 0; i < SLOT_COUNT; i++) {
      const slot = this.slots[i];
      if (slot.z >= 0) {
        slot.z += safeDt;
        if (slot.z >= slot.w) slot.z = -1;
      }
    }

    const norm = Math.max(0, (beta - 0.6) / 0.39);
    const rate = 0.8 + 5.5 * norm * norm;
    this.spawnAcc += rate * safeDt;
    let spawned = 0;
    while (this.spawnAcc >= 1 && spawned < 2) {
      this.spawnAcc -= 1;
      this.spawn(safeAspect);
      onSpawn?.();
      spawned++;
    }
    if (this.spawnAcc > 2) this.spawnAcc = 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.visible = false;
    this.geo.dispose();
    this.mat.dispose();
  }
}
