import * as THREE from 'three';
import { AetherHudCanvas } from './aetherHudCanvas';
import { applyAtlasUv } from './aetherMaterials';
import type { AetherConsoleHandle, AetherHudState } from './aetherTypes';
import { MAT_MODE_EMISSIVE, MAT_MODE_ISO, MAT_MODE_LINEAR, MAT_MODE_RADIAL, UberBatchBuilder } from './aetherUberMerge';

const HALF_PI = Math.PI * 0.5;
const RAD_VERT = `precision highp float;\nvarying vec2 vUv;\nvoid main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const RAD_FRAG = `precision mediump float;\nuniform vec3 uColor;\nuniform float uAlpha;\nvarying vec2 vUv;\nvoid main(){float r=length(vUv-0.5)*2.0;float a=smoothstep(1.0,0.12,r)*uAlpha;gl_FragColor=vec4(uColor*a,a);}`;

const makeRadialMat = (hex: number, alpha: number): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(hex) }, uAlpha: { value: alpha } },
  vertexShader: RAD_VERT, fragmentShader: RAD_FRAG, transparent: true,
  blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
});

function makeLampTex(label: string, coreCol: string, edgeCol: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d'); if (!g) throw new Error('Could not create 2D context for lamp texture');
  const bg = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  bg.addColorStop(0, coreCol); bg.addColorStop(0.52, edgeCol); bg.addColorStop(1, '#050306');
  g.fillStyle = bg; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(0,0,0,0.62)'; g.lineWidth = 3.2;
  for (let i = 0; i <= 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 1;
  for (let i = 8; i <= 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = 7; g.beginPath(); g.arc(128, 128, 96, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 3.5; g.beginPath(); g.arc(128, 128, 87, 0, Math.PI * 2); g.stroke();
  g.font = 'bold 42px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.85)'; g.shadowBlur = 8; g.fillStyle = '#ffffff'; g.fillText(label, 128, 129);
  const tx = new THREE.CanvasTexture(c);
  tx.generateMipmaps = false; tx.minFilter = THREE.LinearFilter; tx.magFilter = THREE.LinearFilter;
  tx.wrapS = THREE.ClampToEdgeWrapping; tx.wrapT = THREE.ClampToEdgeWrapping;
  tx.anisotropy = 1; tx.colorSpace = THREE.NoColorSpace;
  return tx;
}

const domeZ = (y: number): number => 0.016 + 0.036 * Math.cos((y / 0.17) * 1.15);

function buildWingShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.39, 0.44); s.lineTo(0.39, 0.44); s.quadraticCurveTo(0.45, 0.44, 0.45, 0.36);
  s.lineTo(0.46, 0.1); s.lineTo(0.72, 0.1); s.quadraticCurveTo(0.8, 0.1, 0.8, 0.02);
  s.lineTo(0.8, -0.25); s.quadraticCurveTo(0.8, -0.32, 0.72, -0.32); s.lineTo(0.44, -0.32);
  s.bezierCurveTo(0.26, -0.32, 0.28, -0.43, 0.13, -0.43); s.lineTo(-0.13, -0.43);
  s.bezierCurveTo(-0.28, -0.43, -0.26, -0.32, -0.44, -0.32); s.lineTo(-0.72, -0.32);
  s.quadraticCurveTo(-0.8, -0.32, -0.8, -0.25); s.lineTo(-0.8, 0.02); s.quadraticCurveTo(-0.8, 0.1, -0.72, 0.1);
  s.lineTo(-0.46, 0.1); s.lineTo(-0.45, 0.36); s.quadraticCurveTo(-0.45, 0.44, -0.39, 0.44);
  return s;
}

function makeQuadRib(w: number): THREE.BufferGeometry {
  const s = new THREE.Shape(); s.moveTo(-0.17, 0);
  for (let i = 0; i <= 20; i++) { const u = -0.17 + (i / 20) * 0.34; s.lineTo(u, domeZ(u)); }
  s.lineTo(0.17, 0); s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.0025, bevelSize: 0.002, bevelSegments: 2 });
  geo.translate(0, 0, -w * 0.5); geo.rotateX(HALF_PI); geo.rotateZ(HALF_PI); return geo;
}

function buildCurvedScalePlates(): THREE.BufferGeometry {
  const sg = 20, pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  for (const xc of [-0.104, 0.104]) {
    const base = pos.length / 3;
    for (let i = 0; i <= sg; i++) {
      const v = i / sg, u = -0.164 + v * 0.328, z = domeZ(u) + 0.0032;
      pos.push(xc - 0.039, u, z, xc + 0.039, u, z);
      // Transpose UVs so horizontal tick marks in ATLAS_UVS.scale run perpendicular to lever travel.
      uvs.push(v, 0, v, 1);
    }
    for (let i = 0; i < sg; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx); geo.computeVertexNormals(); return applyAtlasUv(geo, 'scale');
}

function buildCurvedHudGeo(): THREE.BufferGeometry {
  const hudW = 1.04, hudH = 0.52, hudR = 2.4;
  const geo = new THREE.PlaneGeometry(hudW, hudH, 12, 1), pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const a = pos.getX(i) / hudR; pos.setX(i, Math.sin(a) * hudR); pos.setZ(i, (1 - Math.cos(a)) * hudR);
  }
  geo.computeVertexNormals(); return geo;
}

function buildStaticConsole(ub: UberBatchBuilder): void {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const put = (geo: THREE.BufferGeometry, col: number, mt: number, rg: number, mode: number, x: number, y: number, z: number, rx = 0): void => {
    e.set(rx, 0, 0); q.setFromEuler(e); p.set(x, y, z); m.compose(p, q, sc); ub.add(geo, col, mt, rg, mode, 1, m);
  };
  put(new THREE.ExtrudeGeometry(buildWingShape(), { depth: 0.06, bevelSize: 0.016, bevelThickness: 0.016, bevelSegments: 3, curveSegments: 20 }), 0xc8ced8, 0.92, 0.22, MAT_MODE_LINEAR, 0, 0, -0.08);
  put(new THREE.BoxGeometry(0.32, 0.37, 0.012), 0x8d939f, 1.0, 0.34, MAT_MODE_LINEAR, -0.6, -0.11, 0);
  put(new THREE.BoxGeometry(0.32, 0.37, 0.012), 0x8d939f, 1.0, 0.34, MAT_MODE_LINEAR, 0.6, -0.11, 0);
  put(new THREE.BoxGeometry(0.022, 0.145, 0.016), 0xd4dae4, 0.95, 0.20, MAT_MODE_LINEAR, -0.28, 0.024, 0.018, -0.20);
  put(new THREE.BoxGeometry(0.022, 0.145, 0.016), 0xd4dae4, 0.95, 0.20, MAT_MODE_LINEAR, 0.28, 0.024, 0.018, -0.20);
  put(new THREE.BoxGeometry(0.296, 0.336, 0.012), 0x090b0f, 0.15, 0.92, MAT_MODE_ISO, -0.61, -0.10, 0.020);
  put(makeQuadRib(0.088), 0x3e4652, 0.84, 0.34, MAT_MODE_LINEAR, -0.714, -0.10, 0.014);
  put(makeQuadRib(0.052), 0x3e4652, 0.84, 0.34, MAT_MODE_LINEAR, -0.610, -0.10, 0.014);
  put(makeQuadRib(0.088), 0x3e4652, 0.84, 0.34, MAT_MODE_LINEAR, -0.506, -0.10, 0.014);
  put(new THREE.BoxGeometry(0.300, 0.008, 0.010), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, -0.61, -0.269, 0.024);
  put(new THREE.BoxGeometry(0.300, 0.008, 0.010), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, -0.61, 0.069, 0.024);
  const jb = new THREE.LatheGeometry([[0.132, 0], [0.130, 0.009], [0.118, 0.014], [0.104, 0.014], [0.098, 0.007], [0.084, 0.007], [0.078, 0.002], [0, 0.002]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
  jb.rotateX(HALF_PI); put(jb, 0x1b2028, 0.86, 0.30, MAT_MODE_RADIAL, 0.61, -0.11, 0.014);
  for (const [r, tb, z] of [[0.123, 0.0032, 0.0265], [0.101, 0.0024, 0.028], [0.081, 0.0022, 0.0212]]) put(new THREE.TorusGeometry(r, tb, 8, 36), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 0.61, -0.11, z);
  for (const px of [-0.105, 0.105]) {
    const bz = new THREE.LatheGeometry([[0.074, 0], [0.072, 0.020], [0.066, 0.029], [0.058, 0.029], [0.053, 0.016], [0.051, 0.004], [0, 0.004]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
    bz.rotateX(HALF_PI); put(bz, 0x1a202a, 0.85, 0.24, MAT_MODE_RADIAL, px, -0.225, 0.014);
  }
  put(new THREE.TorusGeometry(0.026, 0.005, 8, 24), 0xc8ced8, 0.94, 0.22, MAT_MODE_RADIAL, 0, -0.455, -0.01);
  put(new THREE.BoxGeometry(0.006, 0.05, 0.006), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, 0, -0.5, -0.01);
  put(new THREE.BoxGeometry(0.034, 0.095, 0.022), 0xf0a030, 0.1, 0.3, MAT_MODE_EMISSIVE, 0, -0.572, -0.01);
  put(new THREE.BoxGeometry(0.042, 0.012, 0.03), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, 0, -0.522, -0.01);
  put(new THREE.BoxGeometry(0.042, 0.012, 0.03), 0xc8ced8, 0.94, 0.22, MAT_MODE_LINEAR, 0, -0.622, -0.01);
}

function buildHandleMesh(studioMat: THREE.ShaderMaterial): THREE.Mesh {
  const ub = new UberBatchBuilder(), m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, HALF_PI)), p = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const armS = new THREE.Shape(); armS.moveTo(-0.022, 0.006); armS.lineTo(0.022, 0.006); armS.lineTo(0.017, 0.095); armS.lineTo(0.012, 0.168); armS.lineTo(-0.012, 0.168); armS.lineTo(-0.018, 0.095); armS.closePath();
  for (const ax of [-0.043, 0.043]) {
    const ag = new THREE.ExtrudeGeometry(armS, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 });
    ag.translate(0, 0, -0.008); ag.rotateX(HALF_PI); ag.rotateZ(HALF_PI); m.makeTranslation(ax, 0, 0); ub.add(ag, 0x1b2028, 0.86, 0.30, MAT_MODE_LINEAR, 1, m);
  }
  const lv = new THREE.CylinderGeometry(0.026, 0.026, 0.20, 20); lv.rotateZ(HALF_PI); m.makeTranslation(0, 0, 0.174); ub.add(lv, 0x171a20, 0.35, 0.72, MAT_MODE_ISO, 1, m);
  for (const cx of [-0.101, 0.101]) { p.set(cx, 0, 0.174); m.compose(p, q, sc); ub.add(new THREE.CylinderGeometry(0.023, 0.027, 0.010, 18), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 1, m); }
  return ub.build(studioMat, 'Aether_Throttle_Handle');
}

function buildStickMesh(studioMat: THREE.ShaderMaterial): THREE.Mesh {
  const ub = new UberBatchBuilder(), pts: THREE.Vector2[] = [new THREE.Vector2(0.060, 0.003)];
  for (let i = 0; i < 5; i++) {
    const t0 = i / 5, t1 = (i + 0.5) / 5, t2 = (i + 1) / 5, rO = 0.056 - t0 * 0.016, rI = 0.040 - t0 * 0.012;
    pts.push(new THREE.Vector2(rO, 0.009 + t0 * 0.076), new THREE.Vector2(rI, 0.006 + t1 * 0.076), new THREE.Vector2(Math.max(0.030, rO - 0.003), 0.004 + t2 * 0.076));
  }
  pts.push(new THREE.Vector2(0.027, 0.088));
  const boot = new THREE.LatheGeometry(pts, 28); boot.rotateX(HALF_PI); ub.add(boot, 0x111317, 0.04, 0.90, MAT_MODE_RADIAL);
  const sh = new THREE.LatheGeometry([[0.026, 0.084], [0.029, 0.098], [0.025, 0.122], [0.027, 0.155], [0.034, 0.178], [0.040, 0.188]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
  sh.rotateX(HALF_PI); ub.add(sh, 0x272e38, 0.80, 0.35, MAT_MODE_RADIAL);
  const kb = new THREE.LatheGeometry([[0.038, 0.184], [0.052, 0.194], [0.059, 0.208], [0.058, 0.220], [0.050, 0.230], [0.041, 0.234], [0.023, 0.2385], [0, 0.2415]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
  kb.rotateX(HALF_PI); ub.add(kb, 0x1b2028, 0.86, 0.30, MAT_MODE_RADIAL);
  const m = new THREE.Matrix4().makeTranslation(0, 0, 0.092); ub.add(new THREE.TorusGeometry(0.030, 0.0026, 8, 28), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 1, m);
  m.makeTranslation(0, 0, 0.214); ub.add(new THREE.TorusGeometry(0.0575, 0.0018, 8, 36), 0xd4dae4, 0.95, 0.20, MAT_MODE_RADIAL, 1, m);
  return ub.build(studioMat, 'Aether_Flight_Stick');
}

export function buildAetherConsole(studioMat: THREE.ShaderMaterial, atlasTex: THREE.CanvasTexture): AetherConsoleHandle {
  const con = new THREE.Group(); con.name = 'Cockpit_Console';
  con.position.set(0, -0.04, -3.05); con.rotation.x = -0.65; con.scale.setScalar(0.55);

  const staticUb = new UberBatchBuilder(); buildStaticConsole(staticUb);
  const staticMesh = staticUb.build(studioMat, 'Aether_Console_Static'); con.add(staticMesh);
  const disposables: Array<{ dispose: () => void }> = [staticMesh.geometry];

  const scaleGeo = buildCurvedScalePlates(), scaleMat = new THREE.MeshBasicMaterial({ map: atlasTex, toneMapped: false });
  const scaleMesh = new THREE.Mesh(scaleGeo, scaleMat); scaleMesh.position.set(-0.61, -0.10, 0.014); con.add(scaleMesh); disposables.push(scaleGeo, scaleMat);
  const backGeo = new THREE.PlaneGeometry(1.75, 1.05), backMat = makeRadialMat(0xffe2b8, 0.45);
  const back = new THREE.Mesh(backGeo, backMat); back.position.set(0, 0, -0.14); con.add(back); disposables.push(backGeo, backMat);

  const hudCanvas = new AetherHudCanvas();
  const hudPivot = new THREE.Group(); hudPivot.name = 'Cockpit_HUD'; hudPivot.position.set(0, 0.340, 0.096); hudPivot.rotation.x = 0.24; con.add(hudPivot);
  const hudGeo = buildCurvedHudGeo(), hudMat = new THREE.MeshBasicMaterial({ map: hudCanvas.texture, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  hudPivot.add(new THREE.Mesh(hudGeo, hudMat)); disposables.push(hudGeo, hudMat);

  const lampTex = {
    WARP: makeLampTex('WARP', '#1a90ff', '#06338c'), SURGE: makeLampTex('SURGE', '#00e5ff', '#005f73'),
    ESCAPE: makeLampTex('ESCAPE', '#ffb020', '#8c2d00'), START: makeLampTex('START', '#ff2230', '#780610'),
  };
  disposables.push(lampTex.WARP, lampTex.SURGE, lampTex.ESCAPE, lampTex.START);

  const mkLamp = (tex: THREE.CanvasTexture, hex: number, px: number) => {
    const grp = new THREE.Group(); grp.position.set(px, -0.225, 0.014); con.add(grp);
    const colGeo = new THREE.TorusGeometry(0.051, 0.0044, 8, 32), colMat = new THREE.MeshBasicMaterial({ color: hex, toneMapped: false });
    const collar = new THREE.Mesh(colGeo, colMat); collar.position.z = 0.015; grp.add(collar);
    const haloGeo = new THREE.PlaneGeometry(0.175, 0.175), haloMat = makeRadialMat(hex, 0.34);
    const halo = new THREE.Mesh(haloGeo, haloMat); halo.position.z = 0.016; grp.add(halo);
    const capGeo = new THREE.CircleGeometry(0.048, 32), capMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 0.96, toneMapped: false });
    const cap = new THREE.Mesh(capGeo, capMat); cap.position.z = 0.019; grp.add(cap);
    disposables.push(colGeo, colMat, haloGeo, haloMat, capGeo, capMat); return { colMat, haloMat, capMat };
  };
  const leftLamp = mkLamp(lampTex.WARP, 0x1a90ff, -0.105), rightLamp = mkLamp(lampTex.START, 0xff2230, 0.105);

  const handle = new THREE.Group(); handle.position.set(-0.61, -0.23, 0.014); con.add(handle);
  const handleMesh = buildHandleMesh(studioMat); handle.add(handleMesh); disposables.push(handleMesh.geometry);
  const indGeo = new THREE.BoxGeometry(0.165, 0.006, 0.003), indMat = new THREE.MeshBasicMaterial({ color: 0x224a62, toneMapped: false });
  const indStrip = new THREE.Mesh(indGeo, indMat); indStrip.position.set(0, -0.006, 0.200); handle.add(indStrip); disposables.push(indGeo, indMat);

  const stick = new THREE.Group(); stick.position.set(0.61, -0.11, 0.014); con.add(stick);
  const stickMesh = buildStickMesh(studioMat); stick.add(stickMesh); disposables.push(stickMesh.geometry);
  const jGlowGeo = new THREE.RingGeometry(0.048, 0.076, 32), jGlowMat = new THREE.MeshBasicMaterial({ color: 0x48d8ff, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const jGlow = new THREE.Mesh(jGlowGeo, jGlowMat); jGlow.position.set(0.61, -0.11, 0.0185); con.add(jGlow); disposables.push(jGlowGeo, jGlowMat);

  let lastLeftKind: 'WARP' | 'SURGE' | 'ESCAPE' = 'WARP', disposed = false;
  return {
    group: con, hudTexture: hudCanvas.texture,
    update(hud: AetherHudState, throttle: number, stickX: number, stickY: number, elapsed: number, dt: number, forceRedraw = false): void {
      if (disposed) return;
      hudCanvas.update(hud, elapsed, dt, forceRedraw);
      const t = Math.max(0, Math.min(0.99, throttle)), sx = Math.max(-1, Math.min(1, stickX)), sy = Math.max(-1, Math.min(1, stickY));
      handle.position.y = -0.23 + t * 0.26; stick.rotation.set(-sy * 0.26, sx * 0.28, 0);
      const b = hud.btnState;
      if (b.leftKind !== lastLeftKind) {
        lastLeftKind = b.leftKind; leftLamp.capMat.map = lampTex[b.leftKind]; leftLamp.capMat.needsUpdate = true;
        const lHex = b.leftKind === 'ESCAPE' ? 0xffb020 : b.leftKind === 'SURGE' ? 0x00e5ff : 0x1a90ff;
        leftLamp.colMat.color.setHex(lHex); leftLamp.haloMat.uniforms.uColor.value.setHex(lHex);
      }
      const pulse = b.pulseHz > 0 ? 0.55 + 0.45 * Math.sin(elapsed * b.pulseHz * Math.PI * 2) : b.warpActive ? 1.0 : 0.72;
      leftLamp.capMat.color.setScalar(b.pulseHz > 0 ? 0.65 + 0.35 * pulse : b.warpActive ? 1.0 : 0.78);
      leftLamp.haloMat.uniforms.uAlpha.value = b.warpActive ? 0.62 : b.pulseHz > 0 ? 0.24 + 0.46 * pulse : 0.28;
      const eng = b.engineOn;
      rightLamp.capMat.color.setScalar(eng ? 1.0 : 0.42); rightLamp.colMat.color.setHex(eng ? 0xff2230 : 0x5c0c14);
      rightLamp.haloMat.uniforms.uAlpha.value = eng ? 0.48 : 0.08;
      indMat.color.setHex(b.warpActive ? 0x1a90ff : b.leftKind === 'ESCAPE' ? 0xff8800 : b.leftKind === 'SURGE' ? 0x00e5ff : eng ? 0xff2230 : 0x224a62);
    },
    setAnisotropy(n: number): void { hudCanvas.setAnisotropy(n); },
    dispose(): void { if (disposed) return; disposed = true; hudCanvas.dispose(); for (let i = 0; i < disposables.length; i++) disposables[i].dispose(); },
  };
}
