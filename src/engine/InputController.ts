import { LEVER_T_MAX, THROTTLE_DETENTS } from '../sim/constants';
import type { ControlInput } from '../types/space';

export type EngineToggleListener = (engineOn: boolean) => void;
export type WarpRequestListener = () => void;
export type ThrottleChangeListener = (throttle: number, detentIndex: number) => void;
export type SurgeRequestListener = () => void;
export type PipsToggleListener = (enabled: boolean) => void;

const DETENT_SNAP_EPS = 0.005;

function clampThrottle(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(LEVER_T_MAX, value)) : 0;
}

function nearestDetentIndex(value: number): number {
  const clamped = clampThrottle(value);
  let bestIdx = 0;
  let bestDist = Math.abs(clamped - THROTTLE_DETENTS[0]);
  for (let i = 1; i < THROTTLE_DETENTS.length; i++) {
    const d = Math.abs(clamped - THROTTLE_DETENTS[i]);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  return bestIdx;
}

const SURGE_BUFFER_S = 0.25;

export class InputController {
  private readonly keys = new Set<string>();
  private readonly controlPointers = new Set<number>();
  private stickActivePointer = false;
  private stickX = 0;
  private stickY = 0;
  private engineOn = false;
  private detentIndex = 0;
  private throttle: number = THROTTLE_DETENTS[0];
  private pendingSurgeTimer = 0;
  private lastSampleMs = 0;
  private pipsEnabled = true;
  private wheelAccum = 0;
  private readonly listeners = new Set<EngineToggleListener>();
  private readonly warpListeners = new Set<WarpRequestListener>();
  private readonly throttleListeners = new Set<ThrottleChangeListener>();
  private readonly surgeListeners = new Set<SurgeRequestListener>();
  private readonly pipsListeners = new Set<PipsToggleListener>();
  private readonly out: ControlInput = { stickX: 0, stickY: 0, engineOn: false, throttle: 0, surgeTrigger: false };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
      e.preventDefault();
    }
    if (!e.repeat) {
      if (code === 'Space') { this.toggleEngine(); return; }
      if (code === 'KeyJ') { this.requestWarp(); return; }
      if (code === 'KeyQ') { this.stepThrottle(-1); return; }
      if (code === 'KeyE') { this.stepThrottle(1); return; }
      if (code === 'KeyR' || code === 'Enter') { this.requestSurge(); return; }
      if (code === 'KeyP') { this.togglePips(); return; }
    }
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => { this.keys.delete(e.code); };

  private readonly onWheel = (e: WheelEvent): void => {
    if (Math.abs(e.deltaY) < 1) return;
    this.wheelAccum += e.deltaY;
    if (Math.abs(this.wheelAccum) >= 40) {
      this.stepThrottle(this.wheelAccum < 0 ? 1 : -1);
      this.wheelAccum = 0;
    }
  };

  private readonly clearAll = (): void => {
    this.keys.clear();
    this.controlPointers.clear();
    this.stickActivePointer = false;
    this.stickX = 0; this.stickY = 0; this.wheelAccum = 0;
    this.pendingSurgeTimer = 0; this.lastSampleMs = 0;
  };

  private readonly onVisibilityChange = (): void => { if (document.hidden) this.clearAll(); };

  constructor() {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', this.clearAll);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  onEngineChange(listener: EngineToggleListener): () => void {
    this.listeners.add(listener);
    listener(this.engineOn);
    return () => { this.listeners.delete(listener); };
  }

  onWarpRequest(listener: WarpRequestListener): () => void {
    this.warpListeners.add(listener);
    return () => { this.warpListeners.delete(listener); };
  }

  onThrottleChange(listener: ThrottleChangeListener): () => void {
    this.throttleListeners.add(listener);
    listener(this.throttle, this.detentIndex);
    return () => { this.throttleListeners.delete(listener); };
  }

  onSurgeRequest(listener: SurgeRequestListener): () => void {
    this.surgeListeners.add(listener);
    return () => { this.surgeListeners.delete(listener); };
  }

  onPipsToggle(listener: PipsToggleListener): () => void {
    this.pipsListeners.add(listener);
    listener(this.pipsEnabled);
    return () => { this.pipsListeners.delete(listener); };
  }

  requestWarp(): void { this.warpListeners.forEach((fn) => fn()); }

  requestSurge(): void {
    this.pendingSurgeTimer = SURGE_BUFFER_S;
    this.lastSampleMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.surgeListeners.forEach((fn) => fn());
  }

  clearSurge(): void {
    this.pendingSurgeTimer = 0;
  }

  toggleEngine(): void { this.setEngineOn(!this.engineOn); }

  setEngineOn(next: boolean): void {
    if (this.engineOn === next) return;
    this.engineOn = next;
    if (next && this.throttle <= 0.01) this.setThrottle(0.25);
    this.listeners.forEach((fn) => fn(this.engineOn));
  }

  getEngineOn(): boolean { return this.engineOn; }
  getThrottle(): number { return this.throttle; }
  getDetentIndex(): number { return this.detentIndex; }

  setThrottleContinuous(val: number): void {
    const next = clampThrottle(val);
    const nextIdx = nearestDetentIndex(next);
    const crossed = nextIdx !== this.detentIndex;
    if (next === this.throttle && !crossed) return;
    this.throttle = next;
    if (crossed) {
      this.detentIndex = nextIdx;
      // Notify only on detent crossings so detent audio ticks once per notch during drag.
      this.throttleListeners.forEach((fn) => fn(this.throttle, this.detentIndex));
    }
  }

  setThrottle(val: number): void {
    const clamped = clampThrottle(val);
    const idx = nearestDetentIndex(clamped);
    const detent = THROTTLE_DETENTS[idx];
    const next = Math.abs(clamped - detent) <= DETENT_SNAP_EPS ? detent : clamped;
    if (next === this.throttle && idx === this.detentIndex) return;
    this.throttle = next;
    this.detentIndex = idx;
    this.throttleListeners.forEach((fn) => fn(this.throttle, this.detentIndex));
  }

  stepThrottle(dir: number): void {
    if (dir === 0) return;
    if (dir > 0) {
      for (let i = 0; i < THROTTLE_DETENTS.length; i++) {
        if (THROTTLE_DETENTS[i] > this.throttle + DETENT_SNAP_EPS) {
          this.setThrottle(THROTTLE_DETENTS[i]);
          return;
        }
      }
      this.setThrottle(THROTTLE_DETENTS[THROTTLE_DETENTS.length - 1]);
      return;
    }
    for (let i = THROTTLE_DETENTS.length - 1; i >= 0; i--) {
      if (THROTTLE_DETENTS[i] < this.throttle - DETENT_SNAP_EPS) {
        this.setThrottle(THROTTLE_DETENTS[i]);
        return;
      }
    }
    this.setThrottle(THROTTLE_DETENTS[0]);
  }

  isPipsEnabled(): boolean { return this.pipsEnabled; }

  togglePips(): void {
    this.pipsEnabled = !this.pipsEnabled;
    this.pipsListeners.forEach((fn) => fn(this.pipsEnabled));
  }

  setStick(x: number, y: number): void {
    const len = Math.hypot(x, y);
    this.stickX = len > 1 ? x / len : x;
    this.stickY = len > 1 ? y / len : y;
  }

  addControlPointer(id: number, isStick = false): void {
    this.controlPointers.add(id);
    if (isStick) this.stickActivePointer = true;
  }

  removeControlPointer(id: number, isStick = false): void {
    this.controlPointers.delete(id);
    if (isStick) this.stickActivePointer = false;
  }

  isControlPointer(id: number): boolean { return this.controlPointers.has(id); }

  isStickActive(): boolean {
    return (
      this.stickActivePointer || Math.abs(this.stickX) > 0.05 || Math.abs(this.stickY) > 0.05 ||
      this.keys.has('KeyW') || this.keys.has('KeyA') || this.keys.has('KeyS') || this.keys.has('KeyD') ||
      this.keys.has('ArrowUp') || this.keys.has('ArrowDown') || this.keys.has('ArrowLeft') || this.keys.has('ArrowRight')
    );
  }

  sample(dtOverride?: number): ControlInput {
    let kx = 0; let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky -= 1;
    let x = this.stickX + kx; let y = this.stickY + ky;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rawDt = dtOverride !== undefined
      ? dtOverride
      : (this.lastSampleMs > 0 ? (now - this.lastSampleMs) * 0.001 : 0);
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    this.lastSampleMs = now;
    const surgeTrigger = this.pendingSurgeTimer > 0;
    if (surgeTrigger) this.pendingSurgeTimer = Math.max(0, this.pendingSurgeTimer - dt);
    this.out.stickX = x; this.out.stickY = y;
    this.out.engineOn = this.engineOn;
    this.out.throttle = this.throttle;
    this.out.surgeTrigger = surgeTrigger;
    return this.out;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('blur', this.clearAll);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.clearAll();
    this.listeners.clear(); this.warpListeners.clear();
    this.throttleListeners.clear(); this.surgeListeners.clear(); this.pipsListeners.clear();
  }
}
