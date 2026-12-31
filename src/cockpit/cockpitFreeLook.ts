import * as THREE from 'three';

const MAX_YAW = Math.PI;
const MAX_PITCH = (75 * Math.PI) / 180;
const MIN_PITCH = -(95 * Math.PI) / 180;
const TOUCH_SENS = 0.0065;
const MOUSE_SENS = 0.0042;
const DOUBLE_TAP_MS = 320;
const TAP_MAX_DIST_SQ = 100;

export class CockpitFreeLook {
  yaw = 0;
  pitch = 0;
  readonly quat = new THREE.Quaternion();
  private readonly targetQuat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  private activePointerId: number | null = null;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private maxDragDistSq = 0;
  private lastTapTime = 0;
  private returningForward = false;
  private readonly element: HTMLElement;
  private readonly isControlPointer: (id: number) => boolean;

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.activePointerId !== null || this.isControlPointer(e.pointerId)) return;
    this.activePointerId = e.pointerId;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.maxDragDistSq = 0;
    this.returningForward = false;
    this.element.setPointerCapture?.(e.pointerId);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;

    const totalDx = e.clientX - this.downX;
    const totalDy = e.clientY - this.downY;
    const distSq = totalDx * totalDx + totalDy * totalDy;
    if (distSq > this.maxDragDistSq) this.maxDragDistSq = distSq;

    const sens = e.pointerType === 'touch' ? TOUCH_SENS : MOUSE_SENS;
    this.yaw = Math.max(-MAX_YAW, Math.min(MAX_YAW, this.yaw - dx * sens));
    this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.pitch - dy * sens));
  };

  private readonly onPointerEnd = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    this.element.releasePointerCapture?.(e.pointerId);
    this.activePointerId = null;

    // Require tap travel below threshold so quick consecutive drags never trigger double-tap recenter.
    if (e.type === 'pointerup' && this.maxDragDistSq <= TAP_MAX_DIST_SQ) {
      const now = performance.now();
      if (now - this.lastTapTime < DOUBLE_TAP_MS) {
        this.recenter();
        this.lastTapTime = 0;
      } else {
        this.lastTapTime = now;
      }
    } else if (this.maxDragDistSq > TAP_MAX_DIST_SQ) {
      this.lastTapTime = 0;
    }
  };

  private readonly onLostPointerCapture = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    this.activePointerId = null;
  };

  constructor(element: HTMLElement, isControlPointer: (id: number) => boolean = () => false) {
    this.element = element;
    this.isControlPointer = isControlPointer;
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerEnd);
    element.addEventListener('pointercancel', this.onPointerEnd);
    element.addEventListener('lostpointercapture', this.onLostPointerCapture);
  }

  recenter(): void {
    this.returningForward = true;
  }

  resetOrientation(): void {
    if (this.activePointerId !== null) {
      this.element.releasePointerCapture?.(this.activePointerId);
      this.activePointerId = null;
    }
    this.yaw = 0;
    this.pitch = 0;
    this.maxDragDistSq = 0;
    this.lastTapTime = 0;
    this.returningForward = false;
    this.euler.set(0, 0, 0, 'YXZ');
    this.targetQuat.identity();
    this.quat.identity();
  }

  setLookAngles(yaw: number, pitch: number): void {
    this.returningForward = false;
    this.yaw = Math.max(-MAX_YAW, Math.min(MAX_YAW, yaw));
    this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch));
  }

  update(dt: number, stickActive: boolean, allowAutoRecenter = true): void {
    if (allowAutoRecenter && stickActive && this.activePointerId === null) {
      this.returningForward = true;
    }

    if (this.returningForward) {
      this.euler.set(0, 0, 0, 'YXZ');
      this.targetQuat.setFromEuler(this.euler);
      const t = 1 - Math.exp(-6.5 * dt);
      this.quat.slerp(this.targetQuat, t);
      this.euler.setFromQuaternion(this.quat, 'YXZ');
      this.yaw = this.euler.y;
      this.pitch = this.euler.x;
      if (Math.abs(this.yaw) < 0.002 && Math.abs(this.pitch) < 0.002) {
        this.yaw = 0;
        this.pitch = 0;
        this.quat.identity();
        this.returningForward = false;
      }
      return;
    }

    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.targetQuat.setFromEuler(this.euler);
    const smooth = this.activePointerId !== null ? 1 - Math.exp(-26 * dt) : 1 - Math.exp(-16 * dt);
    this.quat.slerp(this.targetQuat, smooth);
  }

  dispose(): void {
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerEnd);
    this.element.removeEventListener('pointercancel', this.onPointerEnd);
    this.element.removeEventListener('lostpointercapture', this.onLostPointerCapture);
  }
}
