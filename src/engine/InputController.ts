import type { ControlInput } from '../types/space';

export type EngineToggleListener = (engineOn: boolean) => void;
export type WarpRequestListener = () => void;

export class InputController {
  private readonly keys = new Set<string>();
  private readonly controlPointers = new Set<number>();
  private stickActivePointer = false;
  private stickX = 0;
  private stickY = 0;
  private engineOn = false;
  private readonly listeners = new Set<EngineToggleListener>();
  private readonly warpListeners = new Set<WarpRequestListener>();
  private readonly out: ControlInput = { stickX: 0, stickY: 0, engineOn: false };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    if (code === 'Space' && !e.repeat) {
      this.toggleEngine();
      return;
    }
    if (code === 'KeyJ' && !e.repeat) {
      this.requestWarp();
      return;
    }
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly clearAll = (): void => {
    this.keys.clear();
    this.controlPointers.clear();
    this.stickActivePointer = false;
    this.stickX = 0;
    this.stickY = 0;
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.clearAll();
  };

  constructor() {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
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

  requestWarp(): void {
    this.warpListeners.forEach((fn) => fn());
  }

  toggleEngine(): void {
    this.setEngineOn(!this.engineOn);
  }

  setEngineOn(next: boolean): void {
    if (this.engineOn === next) return;
    this.engineOn = next;
    this.listeners.forEach((fn) => fn(this.engineOn));
  }

  getEngineOn(): boolean {
    return this.engineOn;
  }

  setStick(x: number, y: number): void {
    const len = Math.hypot(x, y);
    if (len > 1) {
      this.stickX = x / len;
      this.stickY = y / len;
    } else {
      this.stickX = x;
      this.stickY = y;
    }
  }

  addControlPointer(id: number, isStick = false): void {
    this.controlPointers.add(id);
    if (isStick) this.stickActivePointer = true;
  }

  removeControlPointer(id: number, isStick = false): void {
    this.controlPointers.delete(id);
    if (isStick) this.stickActivePointer = false;
  }

  isControlPointer(id: number): boolean {
    return this.controlPointers.has(id);
  }

  isStickActive(): boolean {
    return (
      this.stickActivePointer ||
      Math.abs(this.stickX) > 0.05 ||
      Math.abs(this.stickY) > 0.05 ||
      this.keys.has('KeyW') || this.keys.has('KeyA') ||
      this.keys.has('KeyS') || this.keys.has('KeyD') ||
      this.keys.has('ArrowUp') || this.keys.has('ArrowDown') ||
      this.keys.has('ArrowLeft') || this.keys.has('ArrowRight')
    );
  }

  sample(): ControlInput {
    let kx = 0; let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky -= 1;

    let x = this.stickX + kx;
    let y = this.stickY + ky;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }

    this.out.stickX = x;
    this.out.stickY = y;
    this.out.engineOn = this.engineOn;
    return this.out;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearAll);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.clearAll();
    this.listeners.clear();
    this.warpListeners.clear();
  }
}
