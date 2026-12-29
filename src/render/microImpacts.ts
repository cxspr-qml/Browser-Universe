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
precision mediump float;
uniform vec4 uSlots[4];
uniform vec4 uDirs[4];
uniform float uAspect;
uniform float uBeta;
uniform float uTime;
varying vec2 vPos;

void main() {
  vec2 p = vec2(vPos.x * uAspect, vPos.y);
  vec3 col = vec3(0.0);
  float betaC = clamp(uBeta, 0.0, 0.995);
  float coneOn = smoothstep(0.56, 0.64, betaC);
  float coneSlope = mix(0.42, 0.20, smoothstep(0.56, 0.99, betaC));
  float invGamma = sqrt(max(0.002, 1.0 - betaC * betaC));
  float otrSharp = mix(18.0, 90.0, clamp(1.0 - invGamma, 0.0, 1.0));
  float otrGate = smoothstep(0.56, 0.99, betaC);

  for (int i = 0; i < 4; i++) {
    vec4 slot = uSlots[i];
    vec4 dInfo = uDirs[i];
    float life = max(slot.w, 0.01);
    float tNorm = slot.z / life;
    float slotActive = step(0.0, slot.z) * (1.0 - step(1.0, tNorm));

    vec2 dir = dInfo.xy;
    float len = dInfo.z;
    vec2 a = vec2(slot.x * uAspect, slot.y) + dir * (tNorm * len * 0.55);
    vec2 b = a + dir * (len * (0.45 + 0.55 * (1.0 - tNorm)));

    // Scale segments by 10x before dot products so squared distances stay >= 1e-4 in FP16.
    vec2 pa10 = (p - a) * 10.0;
    vec2 ba10 = (b - a) * 10.0;
    float h = clamp(dot(pa10, ba10) / max(dot(ba10, ba10), 0.001), 0.0, 1.0);
    vec2 segOff10 = pa10 - ba10 * h;
    float distSq100 = dot(segOff10, segOff10);

    float w10 = mix(0.022, 0.048, h);
    float wSq100 = max(w10 * w10, 0.0004);
    float core = exp(-min(distSq100 / wSq100, 18.0));
    float env = smoothstep(0.0, 0.14, tNorm) * (1.0 - smoothstep(0.32, 1.0, tNorm));

    // 20,000 K blue-white head cooling through [O III] teal into H-alpha wine-crimson tail.
    vec3 headCol = vec3(0.72, 0.86, 1.0);
    vec3 tealCol = vec3(0.18, 0.78, 0.68);
    vec3 crimsonCol = vec3(0.82, 0.20, 0.34);
    float tealShift = 0.08 + 0.10 * dInfo.w;
    vec3 coolCol = mix(crimsonCol, tealCol, smoothstep(tealShift, 0.58, h));
    vec3 streakCol = mix(coolCol, headCol, smoothstep(0.52, 0.94, h));
    float tailGain = mix(0.45, 1.10, h);

    // Narrow Cherenkov Mach V-wedge trailing leading tip b with chromatic dispersion ridges.
    vec2 pb10 = (p - b) * 10.0;
    float along = -dot(pb10, dir);
    float lateral = abs(pb10.x * (-dir.y) + pb10.y * dir.x);
    float wCone = 0.032 + max(along, 0.0) * 0.024;
    float wConeSq = max(wCone * wCone, 0.001);
    float rBlue = lateral - along * (coneSlope * 0.88);
    float rViolet = lateral - along * (coneSlope * 1.12);
    float blueRidge = exp(-min((rBlue * rBlue) / wConeSq, 16.0));
    float violetRidge = exp(-min((rViolet * rViolet) / wConeSq, 16.0));
    float wedgeMask = smoothstep(0.0, 0.08, along) * (1.0 - smoothstep(0.45, 1.65, along));
    vec3 cherenkov = (vec3(0.18, 0.48, 1.0) * blueRidge + vec3(0.36, 0.22, 0.78) * violetRidge) * (wedgeMask * coneOn * 0.11);

    // Tight 1/gamma OTR boundary glint at leading tip b.
    float tipSq100 = dot(pb10, pb10);
    float otrFlash = exp(-min(tipSq100 * otrSharp, 18.0)) * otrGate * (1.0 - smoothstep(0.0, 0.38, tNorm));

    vec3 filament = streakCol * (core * smoothstep(0.0, 0.72, h) * tailGain * 0.52);
    col += (filament + cherenkov + headCol * (otrFlash * 0.42)) * env * slotActive;
  }

  // Ultra-subtle ionized canopy bezel sheen restricted strictly to the outer rim (0.86c..0.99c).
  float edgeR = length(vPos);
  float rimMask = smoothstep(0.72, 1.0, edgeR);
  float rimBeta = smoothstep(0.86, 0.99, betaC);
  float rimWave = 0.65 + 0.35 * sin(vPos.x * 5.0 + uTime * 1.8) * cos(vPos.y * 4.0 - uTime * 1.3);
  vec3 rimSheen = vec3(0.32, 0.68, 1.0) * (rimMask * rimBeta * rimWave * 0.06);

  col = clamp(col + rimSheen, 0.0, 0.55);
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
  private clock = 0;
  private seed = 0x9e3779b9 >>> 0;
  private disposed = false;

  constructor() {
    this.geo = new THREE.PlaneGeometry(2, 2);
    this.slots = [];
    this.dirs = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      this.slots.push(new THREE.Vector4(0, 0, -1, 0.35));
      this.dirs.push(new THREE.Vector4(1, 0, 0.14, 0.5));
    }

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSlots: { value: this.slots },
        uDirs: { value: this.dirs },
        uAspect: { value: 1 },
        uBeta: { value: 0 },
        uTime: { value: 0 },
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

    // Keep spawns in outer 60% of windshield so central forward viewport stays clear.
    let sx = 0;
    let sy = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      const cx = (this.rand() * 2 - 1) * 0.90;
      const cy = (this.rand() * 2 - 1) * 0.86;
      const outsideRect = Math.abs(cx) >= 0.38 || Math.abs(cy) >= 0.36;
      const outsideRad = Math.hypot(cx, cy) >= 0.48;
      if (outsideRect && outsideRad) {
        sx = cx;
        sy = cy;
        break;
      }
    }
    if (sx === 0 && sy === 0) {
      const angle = this.rand() * Math.PI * 2;
      const r = 0.56 + this.rand() * 0.32;
      sx = Math.max(-0.90, Math.min(0.90, Math.cos(angle) * r));
      sy = Math.max(-0.86, Math.min(0.86, Math.sin(angle) * r));
    }

    const life = 0.25 + this.rand() * 0.30;
    const len = 0.10 + this.rand() * 0.18;
    const hueMix = this.rand();

    // Bias streaks outward from center like grazing hypervelocity plasma on outer canopy glass.
    let dx = sx * Math.max(0.25, aspect) + (this.rand() - 0.5) * 0.28;
    let dy = sy + (this.rand() - 0.5) * 0.28;
    const dLen = Math.hypot(dx, dy);
    if (dLen > 1e-4) {
      dx /= dLen;
      dy /= dLen;
    } else {
      dx = 0.8;
      dy = -0.6;
    }

    this.slots[idx].set(sx, sy, 0, life);
    this.dirs[idx].set(dx, dy, len, hueMix);
  }

  update(dt: number, beta: number, aspect: number, onSpawn?: () => void, elapsed?: number): void {
    if (this.disposed) return;
    const safeDt = Math.max(0, Math.min(0.05, Number.isFinite(dt) ? dt : 0));
    const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 1;
    const betaC = Number.isFinite(beta) ? Math.max(0, Math.min(0.995, beta)) : 0;

    if (elapsed !== undefined && Number.isFinite(elapsed)) {
      this.clock = ((elapsed % 60) + 60) % 60;
    } else {
      this.clock = (this.clock + safeDt) % 60;
    }

    this.mat.uniforms.uAspect.value = safeAspect;
    this.mat.uniforms.uBeta.value = betaC;
    this.mat.uniforms.uTime.value = this.clock;

    const visibleNow = betaC > 0.56;
    this.mesh.visible = visibleNow;
    if (!visibleNow) {
      this.spawnAcc = 0;
      for (let i = 0; i < SLOT_COUNT; i++) this.slots[i].z = -1;
      return;
    }

    for (let i = 0; i < SLOT_COUNT; i++) {
      const slot = this.slots[i];
      if (slot.z >= 0) {
        slot.z += safeDt;
        if (slot.z >= slot.w) slot.z = -1;
      }
    }

    const norm = Math.max(0, (betaC - 0.56) / 0.43);
    const rate = 0.6 + 4.8 * norm * norm;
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
