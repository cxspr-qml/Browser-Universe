import * as THREE from 'three';
import { computeSectorCoords } from './Physics';
import type { ShipState } from './types';

const WIDTH = 512;
const HEIGHT = 256;
const UPDATE_INTERVAL = 0.1; // Max 10 Hz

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
    if (!ctx) {
      throw new Error('Could not initialize 2D context for CockpitScreen');
    }
    this.ctx = ctx;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
  }

  update(state: ShipState, dt: number, force = false): void {
    this.accumulator += dt;
    if (!force && this.accumulator < UPDATE_INTERVAL) {
      return;
    }
    this.accumulator = 0;
    this.draw(state);
    this.texture.needsUpdate = true;
  }

  private draw(state: ShipState): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    // Opaque deep aerospace glass backing
    const bg = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    bg.addColorStop(0, '#09111c');
    bg.addColorStop(1, '#050a12');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Outer technical frame & corner ticks
    ctx.strokeStyle = 'rgba(108, 198, 240, 0.38)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, WIDTH - 16, HEIGHT - 16);

    ctx.strokeStyle = state.engineOn ? '#f59e0b' : 'rgba(125, 211, 252, 0.55)';
    ctx.lineWidth = 3;
    const c = 16;
    ctx.beginPath();
    ctx.moveTo(8, 8 + c); ctx.lineTo(8, 8); ctx.lineTo(8 + c, 8);
    ctx.moveTo(WIDTH - 8 - c, 8); ctx.lineTo(WIDTH - 8, 8); ctx.lineTo(WIDTH - 8, 8 + c);
    ctx.moveTo(8, HEIGHT - 8 - c); ctx.lineTo(8, HEIGHT - 8); ctx.lineTo(8 + c, HEIGHT - 8);
    ctx.moveTo(WIDTH - 8 - c, HEIGHT - 8); ctx.lineTo(WIDTH - 8, HEIGHT - 8); ctx.lineTo(WIDTH - 8, HEIGHT - 8 - c);
    ctx.stroke();

    // Vertical divider separating avionics from gravity radar
    ctx.strokeStyle = 'rgba(108, 198, 240, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(318, 24);
    ctx.lineTo(318, HEIGHT - 24);
    ctx.stroke();

    // Top row: Engine status label & hover cushion flag
    ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = state.engineOn ? '#fbbf24' : '#7ea2bf';
    ctx.fillText(state.engineOn ? 'ENGINE ON' : 'ENGINE OFF', 24, 42);

    // Status bar pip
    ctx.fillStyle = state.engineOn ? '#f59e0b' : '#26394e';
    ctx.fillRect(24, 50, 128, 5);
    if (state.engineOn) {
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(24, 50, Math.min(128, Math.round(128 * state.throttleBlend)), 5);
    }

    if (state.cushionActive) {
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#fb7185';
      ctx.textAlign = 'right';
      ctx.fillText('CUSHION', 302, 41);
    }

    // Hero speed readout
    ctx.textAlign = 'left';
    ctx.font = '700 68px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#f1f5f9';
    const spdStr = String(Math.round(state.speed)).padStart(3, '0');
    ctx.fillText(spdStr, 22, 124);

    ctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText('U/S', 152, 92);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
    ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('VELOCITY', 152, 114);

    // Speed bar meter (0..80 u/s) with altitude-ramped target tick & cruise marker at 64
    const barX = 24;
    const barY = 136;
    const barW = 276;
    const barH = 10;
    const maxSpd = 80;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.fillRect(barX, barY, barW, barH);
    const fillRatio = Math.min(1, state.speed / maxSpd);
    ctx.fillStyle = state.engineOn ? '#f59e0b' : '#38bdf8';
    ctx.fillRect(barX, barY, Math.round(barW * fillRatio), barH);
    if (state.engineOn) {
      const targetX = Math.round(barX + barW * Math.min(1, state.targetSpeed / maxSpd));
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(targetX - 1, barY - 2, 2, barH + 4);
    }
    const cruiseX = Math.round(barX + barW * (64 / maxSpd));
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(cruiseX - 1, barY - 3, 2, barH + 6);

    // Nearest body section
    ctx.fillStyle = 'rgba(125, 211, 252, 0.72)';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('NEAREST BODY', 24, 174);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(state.nearestName, 24, 198);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`${Math.round(state.nearestSurfaceDist)} M`, 300, 198);

    // Sector coordinates bottom line + local star class
    const sector = computeSectorCoords(state.posX, state.posY, state.posZ);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`SECTOR ${sector.sx} · ${sector.sy} · ${sector.sz}`, 24, 232);
    ctx.textAlign = 'right';
    ctx.fillStyle = `rgb(${Math.round(state.starLightR * 255)}, ${Math.round(state.starLightG * 255)}, ${Math.round(state.starLightB * 255)})`;
    ctx.fillText(`${state.starClass}-STAR`, 300, 232);

    // Right panel: 2D Gravity-pull indicator
    const cx = 412;
    const cy = 122;
    const rad = 64;

    ctx.textAlign = 'center';
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(125, 211, 252, 0.78)';
    ctx.fillText('GRAV PULL', cx, 38);

    // Polar rings & crosshairs
    ctx.strokeStyle = 'rgba(108, 198, 240, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - rad - 6, cy); ctx.lineTo(cx + rad + 6, cy);
    ctx.moveTo(cx, cy - rad - 6); ctx.lineTo(cx, cy + rad + 6);
    ctx.stroke();

    // Local gravity pull vector projected to cockpit X/Y plane
    const gNorm = Math.min(1, state.gravMag / 14);
    if (gNorm > 0.015) {
      const len = Math.max(8, gNorm * (rad - 8));
      const inv = 1 / Math.max(0.0001, Math.hypot(state.gravLocalX, state.gravLocalY, state.gravLocalZ * 0.25));
      const vx = state.gravLocalX * inv * len;
      const vy = -state.gravLocalY * inv * len;
      const ex = cx + vx;
      const ey = cy + vy;

      ctx.strokeStyle = state.gravMag > 8 ? '#fb7185' : '#fbbf24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.fillStyle = state.gravMag > 8 ? '#fda4af' : '#fde68a';
      ctx.beginPath();
      ctx.arc(ex, ey, 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(125, 211, 252, 0.4)';
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Keep G magnitude safely inside the radar bezel ring
    ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = state.gravMag > 8 ? '#fda4af' : '#e2e8f0';
    ctx.fillText(`${state.gravMag.toFixed(1)} G`, cx, cy + 44);

    ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
    const dirTag = state.gravLocalZ < -0.5 ? 'FWD WELL' : state.gravLocalZ > 0.5 ? 'AFT WELL' : 'LATERAL';
    ctx.fillText(state.gravMag > 0.1 ? dirTag : 'NOMINAL', cx, 232);
  }

  dispose(): void {
    this.texture.dispose();
  }
}
