import * as THREE from 'three';

function applyScratchWear(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, seed: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  let s = seed;
  const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    const x = (rng() - 0.5) * w * 1.1;
    const y = (rng() - 0.5) * h * 1.1;
    const len = 8 + rng() * 26;
    const a = -0.65 + (rng() - 0.5) * 0.45;
    ctx.strokeStyle = `rgba(0,0,0,${0.25 + rng() * 0.55})`;
    ctx.lineWidth = 0.7 + rng() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(a) * len * 0.5, y - Math.sin(a) * len * 0.5);
    ctx.lineTo(x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPaleBlueDot(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(62, 454);
  ctx.rotate((-8 * Math.PI) / 180);
  ctx.beginPath(); ctx.arc(0, 0, 35, 0, Math.PI * 2);
  ctx.fillStyle = '#ddd3bd'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#6c7c89'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.fillStyle = '#4b8fb0'; ctx.fill();
  ctx.fillStyle = '#d4d0be';
  ctx.beginPath();
  ctx.ellipse(-9, -6, 11, 7, 0.35, 0, Math.PI * 2);
  ctx.ellipse(10, 7, 9, 6, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(245, 243, 235, 0.72)';
  ctx.beginPath(); ctx.ellipse(3, -12, 12, 3.5, 0.15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#bfb196';
  ctx.beginPath(); ctx.moveTo(15, -31); ctx.lineTo(31, -15); ctx.lineTo(14, -14); ctx.closePath(); ctx.fill();
  applyScratchWear(ctx, 72, 72, 18, 101);
  ctx.restore();
}

function drawVoyagerRecord(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(452, 454);
  ctx.rotate((10 * Math.PI) / 180);
  const grad = ctx.createRadialGradient(-8, -10, 4, 0, 0, 34);
  grad.addColorStop(0, '#f3d47a'); grad.addColorStop(0.65, '#c89b3c'); grad.addColorStop(1, '#8a6420');
  ctx.beginPath(); ctx.arc(0, 0, 33, 0, Math.PI * 2);
  ctx.fillStyle = grad; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = '#5a4014'; ctx.stroke();
  ctx.strokeStyle = '#3b2b0e'; ctx.lineWidth = 1.4;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const len = 12 + (i % 3) * 6;
    ctx.beginPath(); ctx.moveTo(-6, -2); ctx.lineTo(-6 + Math.cos(a) * len, -2 + Math.sin(a) * len); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(13, -10, 8, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(13, 12, 6, 0, Math.PI * 2); ctx.stroke();
  applyScratchWear(ctx, 68, 68, 6, 202);
  ctx.restore();
}

function drawSolIIIAirmail(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(68, 366);
  ctx.rotate((-11 * Math.PI) / 180);
  ctx.fillStyle = '#e7dec9'; ctx.fillRect(-48, -27, 96, 54);
  ctx.strokeStyle = '#2d6296'; ctx.lineWidth = 2.5;
  ctx.setLineDash([4, 3]); ctx.strokeRect(-45, -24, 90, 48); ctx.setLineDash([]);
  for (let x = -40; x < 38; x += 16) {
    ctx.fillStyle = '#d45d4f'; ctx.fillRect(x, -23, 8, 6); ctx.fillRect(x, 17, 8, 6);
    ctx.fillStyle = '#2d6296'; ctx.fillRect(x + 8, -23, 8, 6); ctx.fillRect(x + 8, 17, 8, 6);
  }
  ctx.fillStyle = '#1e2c44'; ctx.textAlign = 'center';
  ctx.font = '700 13px ui-monospace, Menlo, monospace'; ctx.fillText('SOL-III', 0, -2);
  ctx.font = '700 11px ui-monospace, Menlo, monospace'; ctx.fillText('EARTH', 0, 12);
  ctx.strokeStyle = 'rgba(28, 34, 48, 0.52)'; ctx.lineWidth = 1.2;
  for (let row = 0; row < 3; row++) {
    ctx.beginPath();
    for (let x = 14; x <= 44; x += 3) {
      const y = -8 + row * 6 + Math.sin(x * 0.6) * 1.8;
      if (x === 14) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  applyScratchWear(ctx, 96, 54, 11, 303);
  ctx.restore();
}

function drawPostcardWYWH(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(440, 366);
  ctx.rotate((7 * Math.PI) / 180);
  const sky = ctx.createLinearGradient(0, -30, 0, 30);
  sky.addColorStop(0, '#c86a7c'); sky.addColorStop(0.55, '#e6a063'); sky.addColorStop(1, '#3f6a82');
  ctx.fillStyle = sky; ctx.fillRect(-54, -30, 108, 60);
  ctx.strokeStyle = '#efe5d2'; ctx.lineWidth = 4; ctx.strokeRect(-52, -28, 104, 56);
  ctx.fillStyle = '#fbe3a4'; ctx.beginPath(); ctx.arc(0, 6, 12, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#252635'; ctx.textAlign = 'center';
  ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('WISH YOU', 0, -10); ctx.fillText('WERE HERE', 0, 2);
  ctx.fillStyle = '#d3c5aa';
  ctx.beginPath(); ctx.moveTo(-54, -30); ctx.lineTo(-34, -30); ctx.lineTo(-54, -12); ctx.closePath(); ctx.fill();
  applyScratchWear(ctx, 108, 60, 19, 404);
  ctx.restore();
}

function drawPolaroidCassette(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(178, 468);
  ctx.rotate((13 * Math.PI) / 180);
  ctx.fillStyle = '#dfd8c8'; ctx.fillRect(-41, -26, 82, 52);
  ctx.fillStyle = '#2a303c'; ctx.fillRect(-32, -19, 64, 34);
  ctx.fillStyle = '#d98a42'; ctx.fillRect(-26, -15, 52, 9);
  ctx.fillStyle = '#ebe4d6'; ctx.fillRect(-18, -3, 36, 12);
  ctx.fillStyle = '#14171d';
  ctx.beginPath(); ctx.arc(-11, 3, 4.5, 0, Math.PI * 2); ctx.arc(11, 3, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.rotate(-0.14);
  ctx.fillStyle = 'rgba(138, 152, 168, 0.58)'; ctx.fillRect(-20, -34, 42, 14);
  ctx.restore();
  applyScratchWear(ctx, 82, 52, 10, 505);
  ctx.restore();
}

function drawSmileyCoffeeRing(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(352, 470);
  ctx.rotate((-12 * Math.PI) / 180);
  ctx.beginPath(); ctx.arc(0, 0, 21, 0, Math.PI * 2);
  ctx.fillStyle = '#d8b44c'; ctx.fill();
  ctx.strokeStyle = '#332c20'; ctx.lineWidth = 2.2; ctx.stroke();
  ctx.fillStyle = '#332c20';
  ctx.beginPath(); ctx.arc(-7, -5, 2.5, 0, Math.PI * 2); ctx.arc(7, -5, 2.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 1, 10, 0.25, Math.PI - 0.25); ctx.stroke();
  ctx.strokeStyle = 'rgba(104, 66, 38, 0.48)'; ctx.lineWidth = 3.2;
  ctx.beginPath(); ctx.arc(10, -8, 16, 0, Math.PI * 2); ctx.stroke();
  applyScratchWear(ctx, 52, 52, 16, 606);
  ctx.restore();
}

export function createRearStickersTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D context for rear stickers');

  // >= 89% completely clear glass in center & top
  ctx.clearRect(0, 0, 512, 512);
  drawPaleBlueDot(ctx);
  drawVoyagerRecord(ctx);
  drawSolIIIAirmail(ctx);
  drawPostcardWYWH(ctx);
  drawPolaroidCassette(ctx);
  drawSmileyCoffeeRing(ctx);

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createRearStickersMesh(): {
  mesh: THREE.Mesh;
  geometry: THREE.PlaneGeometry;
  material: THREE.MeshBasicMaterial;
  texture: THREE.CanvasTexture;
} {
  const texture = createRearStickersTexture();
  const geometry = new THREE.PlaneGeometry(1.75, 1.32);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, 0.18, 1.38);
  mesh.rotation.y = Math.PI;
  return { mesh, geometry, material, texture };
}
