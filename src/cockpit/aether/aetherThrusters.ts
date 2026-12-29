import * as THREE from 'three';
import { applyAtlasUv } from './aetherMaterials';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const PI = Math.PI, _up = new THREE.Vector3(0, 1, 0), _zAxis = new THREE.Vector3(0, 0, 1);
const _dir = new THREE.Vector3(), _mid = new THREE.Vector3(), _quat = new THREE.Quaternion(), _mat = new THREE.Matrix4(), _scale = new THREE.Vector3(1, 1, 1);

const BH_DISK_VERT = /* glsl */ `precision highp float; varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const BH_DISK_FRAG = /* glsl */ `
precision highp float;
uniform float uTime, uPower, uWarp, uSpin; varying vec2 vUv;
float h21(vec2 p){ p=fract(p*vec2(234.34,435.345)); p+=dot(p,p+34.23); return fract(p.x*p.y); }
float nz(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1.0,0.0)),f.x),mix(h21(i+vec2(0.0,1.0)),h21(i+vec2(1.0,1.0)),f.x),f.y); }
float fbm(vec2 p){ float v=0.0,a=0.5; mat2 rm=mat2(0.8,-0.6,0.6,0.8); for(int i=0;i<3;i++){ v+=a*nz(p); p=rm*p*2.05; a*=0.5; } return v; }
void main(){
  vec2 p=vUv*2.0-1.0; float r=length(p), mask=smoothstep(0.32,0.35,r)*(1.0-smoothstep(0.92,0.96,r));
  float rIn=0.395, rOut=0.895, iFade=smoothstep(0.34,rIn+0.055,r), oFade=1.0-smoothstep(0.48,rOut,r);
  float sw=atan(p.y,p.x)+uSpin*uTime*(0.55+uWarp*0.85)*(1.85/(r*r+0.15))*0.38+log(max(r,0.05))*8.4;
  float st=fbm(vec2(cos(sw),sin(sw))*(2.8+r*4.4)+vec2(r*6.5-uTime*0.55,0.0));
  float fil=fbm(vec2(cos(sw*2.0),sin(sw*2.0))*(3.8+r*6.2)+vec2(st*2.4,-uTime*0.42));
  float den=iFade*oFade*(0.34+0.78*st+0.52*fil)*(0.54+0.46*sin(sw*4.0+st*5.5+r*22.0));
  float dDir=clamp((p.x*uSpin)/max(r,0.001),-1.0,1.0), t=clamp(1.0-(r-rIn)/max(rOut-rIn,0.001),0.0,1.0);
  float isco=exp(-pow((r-(rIn+0.022))/0.034,2.0))*1.18;
  vec3 c=mix(mix(vec3(0.36,0.08,0.02),vec3(0.78,0.28,0.06),smoothstep(0.0,0.38,t+0.18*fil)),vec3(0.98,0.66,0.26),smoothstep(0.26,0.74,t+0.24*st));
  c=mix(mix(c,vec3(1.0,0.97,0.90),smoothstep(0.64,1.0,clamp(t+0.22*st+0.42*isco,0.0,1.0))),vec3(0.62,0.82,1.0),uWarp*0.24*(1.0-t*0.5));
  float a=(den*1.16+isco*iFade*0.82)*(1.0+0.36*dDir*(1.0-0.42*smoothstep(rIn,rOut,r)))*uPower*(1.0+uWarp*0.35)*mask;
  vec3 fc=mix(c,c*vec3(1.12,1.05,0.94),max(dDir,0.0)*0.42)*a;
  gl_FragColor=vec4(clamp(fc/(1.0+0.32*abs(fc)),0.0,2.2),clamp(a,0.0,1.0));
}`;

const BH_LENS_FRAG = /* glsl */ `
precision highp float; uniform float uTime, uPower, uWarp; varying vec2 vUv;
void main(){
  vec2 p=vUv*2.0-1.0; float r=length(p), mask=smoothstep(0.27,0.30,r)*(1.0-smoothstep(0.90,0.95,r));
  float photon=exp(-pow((r-0.335)/0.022,2.0))*1.35, arch=exp(-pow((r-0.425)/0.082,2.0))*0.62, halo=exp(-pow((r-0.52)/0.16,2.0))*0.22;
  float lobe=pow(max(abs(p.y)/max(r,0.001),0.0001),0.72), sh=0.78+0.22*sin(atan(p.y,p.x)*12.0-uTime*(2.1+uWarp*2.8)+r*24.0);
  vec3 col=mix(mix(vec3(0.51,0.38,0.72),vec3(0.91,0.63,0.31),smoothstep(0.58,0.38,r)),vec3(0.93,0.83,0.67),smoothstep(0.42,0.34,r));
  col=mix(mix(col,vec3(1.0,0.96,0.88),clamp(photon*0.75,0.0,1.0)),vec3(0.73,0.55,1.0),uWarp*0.28*(1.0-clamp(photon,0.0,1.0)));
  float a=(photon+arch*(0.38+0.72*lobe)+halo*lobe)*sh*(1.0+0.26*(p.x/max(r,0.001)))*uPower*(1.0+uWarp*0.35)*mask;
  vec3 fc=col*a; gl_FragColor=vec4(clamp(fc/(1.0+0.35*abs(fc)),0.0,2.2),clamp(a,0.0,1.0));
}`;

const BEAM_VERT = /* glsl */ `precision highp float; varying vec2 vUv; varying vec3 vN, vV; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.0); vV=-mv.xyz; vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*mv; }`;
const BEAM_FRAG = /* glsl */ `
precision highp float; uniform float uTime, uPower, uWarp, uCore, uFP; varying vec2 vUv; varying vec3 vN, vV;
float h21(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p+19.19); return fract(p.x*p.y); }
float nz(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1.0,0.0)),f.x),mix(h21(i+vec2(0.0,1.0)),h21(i+vec2(1.0,1.0)),f.x),f.y); }
void main(){
  float y=vUv.y, edge=pow(max(abs(dot(normalize(vN),normalize(vV))),0.0001),uFP);
  float spd=3.8+uWarp*5.2, ang=vUv.x*6.2831853, pn=nz(vec2(cos(ang)*2.2+3.0,y*7.0-uTime*spd*0.85));
  float hel=0.55+0.45*(sin(ang*3.0+y*15.0-uTime*spd*1.1)*0.6+sin(ang*5.0-y*10.0-uTime*spd*0.85)*0.4);
  float knots=pow(max(sin(y*24.0-uTime*(5.5+uWarp*4.5))*0.5+0.5,0.0001),5.5)*(1.0-y*0.62);
  float pat=mix(hel*(0.62+0.65*pn)+knots*0.28,(0.82+0.35*pn)+knots*1.35,uCore);
  vec3 cSpine=mix(vec3(0.68,0.88,1.0),vec3(0.98,0.99,1.0),clamp((1.0-y)*0.72+knots*0.45,0.0,1.0));
  vec3 cSheath=mix(vec3(0.28,0.58,0.96),vec3(0.55,0.80,1.0),smoothstep(0.0,0.65,1.0-y)*0.65+pn*0.35);
  float a=edge*smoothstep(0.0,0.14,y)*pow(max(1.0-y,0.0001),mix(1.35,1.8,uCore))*pat*(0.58+0.42*sin(ang*4.0+y*11.0-uTime*spd*0.75+pn*3.2))*uPower*mix(0.54,1.15,uCore)*(1.0+uWarp*0.38);
  vec3 fc=mix(cSheath,cSpine,uCore)*a; gl_FragColor=vec4(clamp(fc/(1.0+0.34*abs(fc)),0.0,2.2),clamp(a,0.0,1.0));
}`;

const P_VERT = /* glsl */ `precision highp float; uniform float uTime, uWarp; attribute float aSeed; varying float vLife; void main(){ vec3 p=position; float cyc=fract(aSeed+uTime*(0.7+uWarp*1.1)); vLife=cyc; p.z=0.92+cyc*0.95; p.xy*=(1.0+cyc*0.65); vec4 mv=modelViewMatrix*vec4(p,1.0); gl_PointSize=clamp((12.0+uWarp*8.0)*(1.0-cyc*0.5)/max(-mv.z,0.2),1.5,14.0); gl_Position=projectionMatrix*mv; }`;
const P_FRAG = /* glsl */ `precision highp float; uniform float uPower; varying float vLife; void main(){ float a=(1.0-smoothstep(0.2,1.0,length(gl_PointCoord-0.5)*2.0))*(1.0-vLife)*smoothstep(0.0,0.12,vLife)*uPower*0.72; gl_FragColor=vec4(vec3(0.68,0.86,1.0)*a,a); }`;

function addOrient(ub: UberBatchBuilder, geo: THREE.BufferGeometry, a: THREE.Vector3, b: THREE.Vector3, col: number, m: number, r: number, mode = MAT_MODE_LINEAR, pm?: THREE.Matrix4): void {
  _dir.subVectors(b, a); _mid.addVectors(a, b).multiplyScalar(0.5); _quat.setFromUnitVectors(_up, _dir.normalize());
  _mat.compose(_mid, _quat, _scale); if (pm) _mat.premultiply(pm); ub.add(geo, col, m, r, mode, 0.94, _mat);
}
function addLocal(ub: UberBatchBuilder, geo: THREE.BufferGeometry, col: number, m: number, r: number, mode: number, pm: THREE.Matrix4, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
  _quat.setFromEuler(new THREE.Euler(rx, ry, rz)); _mid.set(x, y, z); _mat.compose(_mid, _quat, _scale).premultiply(pm);
  ub.add(geo, col, m, r, mode, 0.92, _mat);
}
function addPipe(ub: UberBatchBuilder, pts: THREE.Vector3[], rad: number, col: number, m: number, r: number, clamps: number[], bellows: number[], nozCol: number | null, pm: THREE.Matrix4): void {
  const cv = new THREE.CatmullRomCurve3(pts);
  ub.add(new THREE.TubeGeometry(cv, 18, rad, 6, false), col, m, r, MAT_MODE_LINEAR, 0.92, pm);
  const rings = (ts: number[], tr: number, tt: number, rc: number): void => {
    for (const t of ts) { _quat.setFromUnitVectors(_zAxis, cv.getTangentAt(t)); _mat.compose(cv.getPointAt(t), _quat, _scale).premultiply(pm); ub.add(new THREE.TorusGeometry(tr, tt, 5, 10), rc, 0.92, 0.28, MAT_MODE_RADIAL, 1.0, _mat); }
  };
  rings(clamps, rad * 1.36, rad * 0.32, 0xb08a48); rings(bellows, rad * 1.30, rad * 0.24, 0x8d939f);
  if (nozCol !== null) {
    const pEnd = pts[pts.length - 1].clone(); pEnd.z = 0.56;
    addOrient(ub, new THREE.CylinderGeometry(rad * 1.4, rad * 1.05, 0.052, 8), cv.getPointAt(0.9), pEnd, nozCol, 0.92, 0.26, MAT_MODE_RADIAL, pm);
  }
}

export function buildAetherThrusters(
  studioMat: THREE.ShaderMaterial, atlasTex: THREE.CanvasTexture,
): { group: THREE.Group; update: (elapsed: number, throttle: number, warpPulse: number, surgeActive: boolean) => void; dispose: () => void } {
  const group = new THREE.Group(); group.name = 'Aether_Thrusters';
  const ub = new UberBatchBuilder();
  const HULL = 0xdfe2e8, FRAME = 0xd6dae3, CHROME = 0xeef0f5, SATIN = 0x8d939f;
  const BRASS = 0xb08a48, BRONZE = 0x9e7242, FOIL = 0xe6eaf0, CRYO = 0xe7ebf0, CARBON = 0x1b1d22, RUBBER = 0x111114;

  const bhU = { uTime: { value: 0 }, uPower: { value: 0.58 }, uWarp: { value: 0 } };
  const bhDiskGeo = new THREE.PlaneGeometry(0.56, 0.56, 1, 1), bhLensGeo = new THREE.PlaneGeometry(0.56, 0.56, 1, 1);
  const jetCoreGeo = new THREE.CylinderGeometry(0.048, 0.02, 1, 16, 1, true).rotateX(PI * 0.5).translate(0, 0, 0.5);
  const jetSheathGeo = new THREE.CylinderGeometry(0.105, 0.044, 1, 18, 1, true).rotateX(PI * 0.5).translate(0, 0, 0.5);
  const ehGeo = new THREE.SphereGeometry(0.088, 24, 16), ehMat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });

  const mkAddMat = (vert: string, frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
  const bhLensMat = mkAddMat(BH_DISK_VERT, BH_LENS_FRAG, { uTime: bhU.uTime, uPower: bhU.uPower, uWarp: bhU.uWarp });
  const beamCoreMat = mkAddMat(BEAM_VERT, BEAM_FRAG, { uTime: bhU.uTime, uPower: bhU.uPower, uWarp: bhU.uWarp, uCore: { value: 1.0 }, uFP: { value: 1.55 } });
  const beamSheathMat = mkAddMat(BEAM_VERT, BEAM_FRAG, { uTime: bhU.uTime, uPower: bhU.uPower, uWarp: bhU.uWarp, uCore: { value: 0.0 }, uFP: { value: 2.25 } });
  const pMat = mkAddMat(P_VERT, P_FRAG, { uTime: bhU.uTime, uPower: bhU.uPower, uWarp: bhU.uWarp });

  const pPos = new Float32Array(28 * 3), pSeed = new Float32Array(28);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * PI * 6.0, rad = 0.015 + ((i * 7) % 10) * 0.004;
    pPos[i * 3] = Math.cos(a) * rad; pPos[i * 3 + 1] = Math.sin(a) * rad; pSeed[i] = i / 28;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeed, 1));

  const diskMats: THREE.ShaderMaterial[] = [], jets: THREE.Mesh[] = [];
  const ribSh = new THREE.Shape(); ribSh.absarc(0, 0, 0.216, 0, PI * 2, false);
  const ribH = new THREE.Path(); ribH.absarc(0, 0, 0.172, 0, PI * 2, true); ribSh.holes.push(ribH);
  const podLathe = (pts: [number, number][], col: number, m: number, r: number, pm: THREE.Matrix4, segs = 24): void =>
    addLocal(ub, new THREE.LatheGeometry(pts.map(([rv, z]) => new THREE.Vector2(rv, z)), segs), col, m, r, MAT_MODE_RADIAL, pm, 0, 0, 0, PI * 0.5);

  for (const m of [-1, 1]) {
    const pm = new THREE.Matrix4().compose(new THREE.Vector3(m * 1.64, -0.8, 1.6), new THREE.Quaternion(), new THREE.Vector3(1.08, 1.08, 1.08));
    const podPt = (rad: number, th: number, z: number): THREE.Vector3 => new THREE.Vector3(-m * rad * Math.cos(th), rad * Math.sin(th), z);
    // Intake nose, lip, spike, vanes
    podLathe([[0.115, -0.96], [0.135, -1.13], [0.165, -1.15], [0.195, -1.04], [0.228, -0.82], [0.245, -0.58]], HULL, 1.0, 0.16, pm);
    podLathe([[0.115, -0.96], [0.135, -1.13], [0.118, -1.12], [0.095, -0.86], [0.01, -0.82]], RUBBER, 0.0, 0.85, pm, 18);
    addLocal(ub, new THREE.TorusGeometry(0.152, 0.012, 8, 32), CHROME, 1.0, 0.07, MAT_MODE_RADIAL, pm, 0, 0, -1.14);
    podLathe([[0.004, -1.19], [0.026, -1.08], [0.046, -0.92], [0.032, -0.82]], CHROME, 1.0, 0.07, pm, 16);
    for (let k = 0; k < 3; k++) { const a = (k * PI * 2) / 3; addLocal(ub, new THREE.BoxGeometry(0.008, 0.095, 0.14), SATIN, 1.0, 0.34, MAT_MODE_LINEAR, pm, Math.cos(a) * 0.078, Math.sin(a) * 0.078, -0.97, 0, 0, a - PI * 0.5); }
    // Ribbed core & stiffener bands
    addLocal(ub, new THREE.CylinderGeometry(0.168, 0.168, 1.14, 24), SATIN, 1.0, 0.34, MAT_MODE_LINEAR, pm, 0, 0, -0.01, PI * 0.5);
    for (let k = 0; k < 16; k++) { const a = (k * PI * 2) / 16; addLocal(ub, new THREE.BoxGeometry(0.006, 0.009, 1.08), HULL, 1.0, 0.16, MAT_MODE_LINEAR, pm, Math.cos(a) * 0.17, Math.sin(a) * 0.17, -0.01, 0, 0, a - PI * 0.5); }
    for (const z of [-0.52, -0.36, -0.08, 0.08, 0.24, 0.38, 0.5]) { const rg = new THREE.ExtrudeGeometry(ribSh, { depth: 0.018, bevelEnabled: false, curveSegments: 20 }); rg.center(); addLocal(ub, rg, FRAME, 1.0, 0.12, MAT_MODE_RADIAL, pm, 0, 0, z); }
    podLathe([[0.245, -0.58], [0.256, -0.555], [0.256, -0.52], [0.218, -0.5]], HULL, 1.0, 0.16, pm);
    podLathe([[0.216, -0.285], [0.266, -0.275], [0.266, -0.188], [0.216, -0.178]], FRAME, 1.0, 0.12, pm);
    addLocal(ub, new THREE.TorusGeometry(0.268, 0.006, 6, 32), CHROME, 1.0, 0.07, MAT_MODE_RADIAL, pm, 0, 0, -0.2315);

    if (m < 0) {
      addLocal(ub, new THREE.CylinderGeometry(0.22, 0.222, 0.2, 24), FOIL, 1.0, 0.22, MAT_MODE_ISO, pm, 0, 0, 0.36, PI * 0.5);
      const tp = podPt(0.242, (134 * PI) / 180, -0.34);
      addLocal(ub, new THREE.SphereGeometry(0.074, 14, 10), BRONZE, 0.92, 0.26, MAT_MODE_RADIAL, pm, tp.x, tp.y, tp.z);
      addPipe(ub, [podPt(0.21, (128 * PI) / 180, -0.54), tp, podPt(0.26, (140 * PI) / 180, -0.06), podPt(0.254, (136 * PI) / 180, 0.24), podPt(0.212, (126 * PI) / 180, 0.545)], 0.028, BRONZE, 0.92, 0.26, [0.22, 0.56, 0.86], [0.64, 0.68], BRONZE, pm);
      addPipe(ub, [podPt(0.206, (-54 * PI) / 180, -0.55), podPt(0.248, (-56 * PI) / 180, -0.3), podPt(0.256, (-52 * PI) / 180, 0.02), podPt(0.244, (-50 * PI) / 180, 0.32), podPt(0.204, (-48 * PI) / 180, 0.545)], 0.022, CRYO, 0.06, 0.72, [0.14, 0.48, 0.82], [], BRASS, pm);
      addPipe(ub, [podPt(0.205, (52 * PI) / 180, -0.56), podPt(0.24, (52 * PI) / 180, -0.32), podPt(0.246, (52 * PI) / 180, 0.04), podPt(0.232, (52 * PI) / 180, 0.36), podPt(0.2, (52 * PI) / 180, 0.545)], 0.016, CHROME, 1.0, 0.08, [0.12, 0.52, 0.84], [0.66, 0.7], BRASS, pm);
      for (const z of [-0.02, 0.17]) { const p = podPt(0.236, (-130 * PI) / 180, z); addLocal(ub, new THREE.CylinderGeometry(0.029, 0.029, 0.12, 12), CHROME, 1.0, 0.08, MAT_MODE_LINEAR, pm, p.x, p.y, p.z, PI * 0.5, 0, (130 * PI) / 180); }
      addLocal(ub, new THREE.CylinderGeometry(0.222, 0.222, 0.34, 12, 1, true, -PI * 0.18, PI * 0.36), CARBON, 0.16, 0.78, MAT_MODE_ISO, pm, 0, 0, 0.22, PI * 0.5, PI);
      addLocal(ub, new THREE.CylinderGeometry(0.02, 0.024, 0.145, 10), CHROME, 1.0, 0.08, MAT_MODE_LINEAR, pm, 0, 0.345, -0.15);
      const antM = new THREE.Matrix4().compose(new THREE.Vector3(0, 0.442, -0.15), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.52, 0, 0)), _scale).premultiply(pm);
      const dPts: THREE.Vector2[] = []; for (let i = 0; i <= 10; i++) { const u = i / 10; dPts.push(new THREE.Vector2(u * 0.165, 0.042 + u * u * 0.068)); }
      ub.add(new THREE.LatheGeometry(dPts, 22), 0xd8dde4, 0.82, 0.26, MAT_MODE_RADIAL, 1.0, antM);
      addLocal(ub, new THREE.TorusGeometry(0.165, 0.0065, 6, 24), BRASS, 0.9, 0.3, MAT_MODE_RADIAL, antM, 0, 0.11, 0, PI * 0.5);
      addLocal(ub, new THREE.SphereGeometry(0.0085, 8, 6), 0x7ad8ff, 0.0, 0.2, MAT_MODE_EMISSIVE, antM, 0, 0.184, 0);
    } else {
      addLocal(ub, new THREE.CylinderGeometry(0.22, 0.222, 0.18, 24), FOIL, 1.0, 0.22, MAT_MODE_ISO, pm, 0, 0, -0.41, PI * 0.5);
      addPipe(ub, [podPt(0.208, (-128 * PI) / 180, -0.55), podPt(0.254, (-116 * PI) / 180, -0.3), podPt(0.264, (-98 * PI) / 180, -0.04), podPt(0.254, (-124 * PI) / 180, 0.2), podPt(0.212, (-128 * PI) / 180, 0.545)], 0.024, CRYO, 0.06, 0.72, [0.22, 0.5, 0.72], [0.35, 0.45, 0.6], BRONZE, pm);
      const ac = podPt(0.236, (-52 * PI) / 180, -0.35);
      addLocal(ub, new THREE.SphereGeometry(0.066, 14, 10), BRONZE, 0.92, 0.26, MAT_MODE_RADIAL, pm, ac.x, ac.y, ac.z);
      addPipe(ub, [ac, podPt(0.248, (-52 * PI) / 180, -0.08), podPt(0.244, (-52 * PI) / 180, 0.22), podPt(0.204, (-52 * PI) / 180, 0.545)], 0.02, CHROME, 1.0, 0.08, [0.25, 0.56, 0.84], [0.64, 0.68], BRASS, pm);
      addPipe(ub, [podPt(0.205, (124 * PI) / 180, -0.55), podPt(0.238, (124 * PI) / 180, -0.28), podPt(0.242, (124 * PI) / 180, 0.1), podPt(0.204, (124 * PI) / 180, 0.545)], 0.015, CHROME, 1.0, 0.08, [0.15, 0.55, 0.85], [0.4], BRASS, pm);
      addLocal(ub, new THREE.CylinderGeometry(0.222, 0.222, 0.36, 12, 1, true, PI * 0.16, PI * 0.34), CARBON, 0.16, 0.78, MAT_MODE_ISO, pm, 0, 0, 0.2, PI * 0.5);
      addLocal(ub, new THREE.CylinderGeometry(0.11, 0.095, 0.12, 18), FRAME, 1.0, 0.12, MAT_MODE_RADIAL, pm, 0, 0.295, 0.05);
      addLocal(ub, new THREE.SphereGeometry(0.08, 16, 10), 0x0a1428, 0.9, 0.05, MAT_MODE_ISO, pm, 0, 0.39, 0.05);
      addLocal(ub, new THREE.CylinderGeometry(0.009, 0.009, 1.1, 8), CHROME, 1.0, 0.07, MAT_MODE_LINEAR, pm, 0.2, 0.14, -1.1, PI * 0.5);
      addLocal(ub, new THREE.BoxGeometry(0.032, 0.25, 0.5), FRAME, 1.0, 0.12, MAT_MODE_LINEAR, pm, 0.265, 0, 0.18);
    }
    // Throat bulkhead, X-cage & pylons
    podLathe([[0.22, 0.56], [0.266, 0.58], [0.266, 0.635], [0.232, 0.65], [0.175, 0.65], [0.165, 0.6]], FRAME, 1.0, 0.12, pm);
    addLocal(ub, new THREE.CircleGeometry(0.168, 24), RUBBER, 0.0, 0.85, MAT_MODE_ISO, pm, 0, 0, 0.615);
    addLocal(ub, new THREE.TorusGeometry(0.216, 0.019, 8, 28), BRASS, 0.9, 0.3, MAT_MODE_RADIAL, pm, 0, 0, 0.636);
    const rProng = (t: number): number => 0.22 + 0.045 * t + 0.0725 * Math.sin(PI * t);
    for (const a of [PI / 4, (3 * PI) / 4, (5 * PI) / 4, (7 * PI) / 4]) {
      const pts: THREE.Vector3[] = [], inPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 10; k++) { const t = k / 10, z = 0.64 + 0.44 * t, rv = rProng(t); pts.push(new THREE.Vector3(Math.cos(a) * rv, Math.sin(a) * rv, z)); inPts.push(new THREE.Vector3(Math.cos(a) * (rv - 0.02), Math.sin(a) * (rv - 0.02), z)); }
      ub.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.021, 6, false), FRAME, 1.0, 0.12, MAT_MODE_LINEAR, 0.95, pm);
      ub.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(inPts), 14, 0.006, 5, false), CHROME, 1.0, 0.07, MAT_MODE_LINEAR, 1.0, pm);
      addLocal(ub, new THREE.TorusGeometry(0.262, 0.019, 6, 12, 0.58), FRAME, 1.0, 0.12, MAT_MODE_RADIAL, pm, 0, 0, 1.06, 0, 0, a - 0.29);
    }
    for (const z of [0.76, 0.99]) addLocal(ub, new THREE.TorusGeometry(rProng((z - 0.64) / 0.44) - 0.004, 0.007, 6, 28), CHROME, 1.0, 0.07, MAT_MODE_RADIAL, pm, 0, 0, z);
    for (const [pA, pB, ch, th] of [[new THREE.Vector3(m * 0.91, -0.935, 1.35), new THREE.Vector3(m * 1.39, -0.815, 1.35), 0.24, 0.072], [new THREE.Vector3(m * 1.22, -0.64, 2.0), new THREE.Vector3(m * 1.41, -0.74, 2.0), 0.19, 0.064]] as const) {
      const sh = new THREE.Shape(), hc = ch * 0.5, ht = th * 0.5;
      sh.moveTo(-hc, 0); sh.lineTo(-hc * 0.62, ht); sh.lineTo(hc * 0.55, ht * 0.85); sh.lineTo(hc, 0); sh.lineTo(hc * 0.55, -ht * 0.85); sh.lineTo(-hc * 0.62, -ht); sh.closePath();
      const len = pA.distanceTo(pB);
      addOrient(ub, new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false }).translate(0, 0, -len * 0.5).rotateY(-PI * 0.5).rotateZ(PI * 0.5), pA, pB, HULL, 1.0, 0.16);
      const off = new THREE.Vector3(0, 0, hc * 0.52);
      addOrient(ub, new THREE.CylinderGeometry(0.012, 0.012, len, 6), pA.clone().add(off), pB.clone().add(off), BRASS, 0.9, 0.3);
    }
    const podFx = new THREE.Group(); podFx.position.set(m * 1.64, -0.8, 1.6); podFx.scale.setScalar(1.08);
    const eh = new THREE.Mesh(ehGeo, ehMat); eh.position.set(0, 0, 0.88); eh.renderOrder = 2;
    const diskMat = mkAddMat(BH_DISK_VERT, BH_DISK_FRAG, { uTime: bhU.uTime, uPower: bhU.uPower, uWarp: bhU.uWarp, uSpin: { value: m } });
    diskMats.push(diskMat);
    const disk = new THREE.Mesh(bhDiskGeo, diskMat); disk.position.set(0, 0, 0.88); disk.rotation.set(0.28, -0.24 * m, 0); disk.renderOrder = 3;
    const lens = new THREE.Mesh(bhLensGeo, bhLensMat); lens.position.set(0, 0, 0.88); lens.renderOrder = 3;
    const jCore = new THREE.Mesh(jetCoreGeo, beamCoreMat); jCore.position.set(0, 0, 0.91); jCore.renderOrder = 4;
    const jSheath = new THREE.Mesh(jetSheathGeo, beamSheathMat); jSheath.position.set(0, 0, 0.91); jSheath.renderOrder = 4;
    const pts = new THREE.Points(pGeo, pMat); pts.renderOrder = 4;
    jets.push(jCore, jSheath); podFx.add(eh, disk, lens, jCore, jSheath, pts); group.add(podFx);
  }
  const podsMesh = ub.build(studioMat, 'Aether_Thrusters_Uber'); group.add(podsMesh);
  const badgeGeo = applyAtlasUv(new THREE.PlaneGeometry(0.11, 0.045), 'scale');
  const badgeMat = new THREE.MeshBasicMaterial({ map: atlasTex, toneMapped: false });
  const badge = new THREE.Mesh(badgeGeo, badgeMat); badge.position.set(-1.16, -0.82, 1.48); badge.rotation.y = PI; group.add(badge);

  return {
    group,
    update: (elapsed: number, throttle: number, warpPulse: number, surgeActive: boolean): void => {
      bhU.uTime.value = elapsed; bhU.uPower.value = 0.36 + throttle * 0.64 + (surgeActive ? 0.32 : 0.0); bhU.uWarp.value = warpPulse;
      const zLen = 0.30 + throttle * 0.48 + warpPulse * 0.70 + (surgeActive ? 0.36 : 0.0);
      for (let i = 0; i < jets.length; i++) jets[i].scale.z = zLen;
    },
    dispose: (): void => {
      podsMesh.geometry.dispose();
      bhDiskGeo.dispose(); bhLensGeo.dispose(); jetCoreGeo.dispose(); jetSheathGeo.dispose(); ehGeo.dispose(); pGeo.dispose(); badgeGeo.dispose();
      ehMat.dispose(); bhLensMat.dispose(); beamCoreMat.dispose(); beamSheathMat.dispose(); pMat.dispose(); badgeMat.dispose();
      for (let i = 0; i < diskMats.length; i++) diskMats[i].dispose();
    },
  };
}
