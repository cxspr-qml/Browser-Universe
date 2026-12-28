import * as THREE from 'three';
import { AU_TO_U, CRUISE_MAX, MAX_C_FRACTION } from '../sim/constants';
import type { ShipState, StarSystem, WarpSnapshot } from '../types/space';

const WIDTH = 512;
const HEIGHT = 256;
const UPDATE_INTERVAL = 0.1;
const LOG_MAX_SPEED = Math.log10(1 + CRUISE_MAX);
const AU_DISPLAY_THRESHOLD = AU_TO_U * 0.1;

function formatSpeedC(speed: number): string {
  const cFrac = Math.min(MAX_C_FRACTION, (Math.max(0, speed) / CRUISE_MAX) * MAX_C_FRACTION);
  return cFrac.toFixed(2);
}

function formatDistance(dist: number): string {
  if (dist >= AU_DISPLAY_THRESHOLD) {
    const au = dist / AU_TO_U;
    return `${au.toFixed(au >= 10 ? 1 : 2)} AU`;
  }
  return `${Math.round(Math.max(0, dist)).toLocaleString('en-US')} U`;
}

export class CockpitScreen {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private accumulator = UPDATE_INTERVAL;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context for CockpitScreen');
    this.ctx = ctx;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
  }

  update(state: ShipState, system: StarSystem, warp: WarpSnapshot, dt: number, force = false): void {
    this.accumulator += dt;
    if (!force && this.accumulator < UPDATE_INTERVAL) return;
    this.accumulator = 0;
    this.draw(state, system, warp);
    this.texture.needsUpdate = true;
  }

  private draw(state: ShipState, system: StarSystem, warp: WarpSnapshot): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    const bg = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    bg.addColorStop(0, '#08121f');
    bg.addColorStop(1, '#040911');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const isWarping = warp.phase !== 'idle';
    const accent = isWarping ? '#3ce3f0' : state.engineOn ? '#f59e0b' : 'rgba(125, 211, 252, 0.58)';

    ctx.strokeStyle = 'rgba(60, 227, 240, 0.34)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, WIDTH - 16, HEIGHT - 16);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    const c = 16;
    ctx.beginPath();
    ctx.moveTo(8, 8 + c); ctx.lineTo(8, 8); ctx.lineTo(8 + c, 8);
    ctx.moveTo(WIDTH - 8 - c, 8); ctx.lineTo(WIDTH - 8, 8); ctx.lineTo(WIDTH - 8, 8 + c);
    ctx.moveTo(8, HEIGHT - 8 - c); ctx.lineTo(8, HEIGHT - 8); ctx.lineTo(8 + c, HEIGHT - 8);
    ctx.moveTo(WIDTH - 8 - c, HEIGHT - 8); ctx.lineTo(WIDTH - 8, HEIGHT - 8); ctx.lineTo(WIDTH - 8, HEIGHT - 8 - c);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(108, 198, 240, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(324, 24);
    ctx.lineTo(324, HEIGHT - 24);
    ctx.stroke();

    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    if (isWarping) {
      ctx.fillStyle = '#3ce3f0';
      const label = warp.phase === 'spool'
        ? `WARP SPOOL · ${warp.targetGx}·${warp.targetGy}·${warp.targetGz}`
        : warp.phase === 'tunnel' ? 'HYPERSPACE TRANSIT' : 'ARRIVING · LOCKED';
      ctx.fillText(label, 22, 42, 286);
    } else {
      ctx.fillStyle = state.engineOn ? '#fbbf24' : '#7ea2bf';
      ctx.fillText(state.engineOn ? 'SUPERCRUISE ON' : 'ENGINE OFF', 22, 42);
    }

    ctx.fillStyle = isWarping ? '#3ce3f0' : state.engineOn ? '#f59e0b' : '#26394e';
    ctx.fillRect(22, 50, 146, 5);
    if (state.engineOn && !isWarping) {
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(22, 50, Math.min(146, Math.round(146 * state.throttleBlend)), 5);
    }

    if (state.starHeat > 0.05) {
      ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#fb923c';
      ctx.textAlign = 'right';
      ctx.fillText('THERMAL', 310, 41);
    } else if (state.cushionActive) {
      ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#fb7185';
      ctx.textAlign = 'right';
      ctx.fillText('CUSHION', 310, 41);
    }

    // Hero speed readout mapped cleanly to 0.00c..0.99c inside the existing box.
    const showSpd = state.activeFrame.blend > 0.2 ? state.relSpeed : state.speed;
    const speedStr = isWarping ? '---' : formatSpeedC(showSpd);
    const speedFontPx = speedStr.length <= 4 ? 52 : 48;
    ctx.textAlign = 'left';
    ctx.font = `700 ${speedFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = isWarping ? '#a5f3fc' : '#f1f5f9';
    ctx.fillText(speedStr, 20, 118, 174);

    ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText('c', 202, 92);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(state.activeFrame.blend > 0.2 ? 'SOI REL VEL' : 'VELOCITY', 202, 112);

    // Logarithmic supercruise bar spanning 0..CRUISE_MAX (600,000 u/s)
    const barX = 22;
    const barY = 134;
    const barW = 286;
    const barH = 10;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.fillRect(barX, barY, barW, barH);
    const speedNorm = Math.min(1, Math.log10(1 + Math.max(0, showSpd)) / LOG_MAX_SPEED);
    const ratio = isWarping ? warp.progress : speedNorm;
    ctx.fillStyle = isWarping ? '#3ce3f0' : state.engineOn ? '#f59e0b' : '#38bdf8';
    ctx.fillRect(barX, barY, Math.round(barW * ratio), barH);
    if (!isWarping && state.engineOn) {
      const targetNorm = Math.min(1, Math.log10(1 + Math.max(0, state.targetSpeed)) / LOG_MAX_SPEED);
      const tx = Math.round(barX + barW * targetNorm);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(tx - 1, barY - 2, 2, barH + 4);
    }

    ctx.fillStyle = 'rgba(125, 211, 252, 0.72)';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('NEAREST BODY', 22, 172);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(state.nearestName.slice(0, 14), 22, 196, 170);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(formatDistance(state.nearestSurfaceDist), 308, 196, 114);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#3ce3f0';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    const sysLine = `${system.gx}·${system.gy}·${system.gz} · ${system.name} · ${system.badge}`;
    ctx.fillText(sysLine, 22, 232, 290);

    const cx = 416;
    const cy = 122;
    const rad = 64;
    ctx.textAlign = 'center';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(125, 211, 252, 0.78)';
    ctx.fillText('GRAV WELL', cx, 38);

    ctx.strokeStyle = 'rgba(60, 227, 240, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - rad - 6, cy); ctx.lineTo(cx + rad + 6, cy);
    ctx.moveTo(cx, cy - rad - 6); ctx.lineTo(cx, cy + rad + 6);
    ctx.stroke();

    const gNorm = Math.min(1, state.gravG / 2.8);
    if (gNorm > 0.02) {
      const len = Math.max(8, gNorm * (rad - 8));
      const inv = 1 / Math.max(0.0001, Math.hypot(state.gravLocalX, state.gravLocalY, state.gravLocalZ * 0.25));
      const ex = cx + state.gravLocalX * inv * len;
      const ey = cy - state.gravLocalY * inv * len;
      ctx.strokeStyle = state.gravG > 1.8 ? '#fb7185' : '#fbbf24';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.fillStyle = state.gravG > 1.8 ? '#fda4af' : '#fde68a';
      ctx.beginPath(); ctx.arc(ex, ey, 6, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(60, 227, 240, 0.45)';
      ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI * 2); ctx.fill();
    }

    ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = state.gravG > 1.8 ? '#fda4af' : '#e2e8f0';
    ctx.fillText(`${state.gravG.toFixed(1)} G`, cx, cy + 44);

    ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
    const dirTag = state.gravLocalZ < -0.5 ? 'FWD WELL' : state.gravLocalZ > 0.5 ? 'AFT WELL' : 'LATERAL';
    ctx.fillText(state.gravG > 0.05 ? dirTag : 'NOMINAL', cx, 232);
  }

  dispose(): void {
    this.texture.dispose();
  }
}
