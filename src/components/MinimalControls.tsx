import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { InputController } from '../engine/InputController';

interface MinimalControlsProps {
  input: InputController | null;
}

function safeSetPointerCapture(el: HTMLElement, pointerId: number): void {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic pointer events have no active browser pointer ID.
  }
}

function safeReleasePointerCapture(el: HTMLElement, pointerId: number): void {
  if (!el.releasePointerCapture) return;
  try {
    if (!el.hasPointerCapture || el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Pointer capture may already have been cleared by the platform.
  }
}

export function MinimalControls({ input }: MinimalControlsProps) {
  const [engineOn, setEngineOn] = useState(false);
  const stickBaseRef = useRef<HTMLDivElement | null>(null);
  const stickKnobRef = useRef<HTMLDivElement | null>(null);
  const stickPointerIdRef = useRef<number | null>(null);
  const stickCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const stickMaxRadiusRef = useRef<number>(40);
  const inputRef = useRef<InputController | null>(input);

  useEffect(() => {
    inputRef.current = input;
    if (!input) return;
    return input.onEngineChange((next) => setEngineOn(next));
  }, [input]);

  const handleEnginePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    inputRef.current?.addControlPointer(e.pointerId, false);
    safeSetPointerCapture(e.currentTarget, e.pointerId);
    inputRef.current?.toggleEngine();
    e.currentTarget.blur();
  };

  const handleEnginePointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    safeReleasePointerCapture(e.currentTarget, e.pointerId);
    inputRef.current?.removeControlPointer(e.pointerId, false);
  };

  const handleWarpPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    inputRef.current?.addControlPointer(e.pointerId, false);
    safeSetPointerCapture(e.currentTarget, e.pointerId);
    inputRef.current?.requestWarp();
    e.currentTarget.blur();
  };

  const handleWarpPointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    safeReleasePointerCapture(e.currentTarget, e.pointerId);
    inputRef.current?.removeControlPointer(e.pointerId, false);
  };

  const resetStick = (pointerId?: number) => {
    const pid = pointerId ?? stickPointerIdRef.current;
    if (pid !== null) inputRef.current?.removeControlPointer(pid, true);
    stickPointerIdRef.current = null;
    inputRef.current?.setStick(0, 0);
    if (stickKnobRef.current) stickKnobRef.current.style.transform = 'translate3d(0px, 0px, 0px)';
  };

  const updateStickFromEvent = (clientX: number, clientY: number) => {
    const maxR = stickMaxRadiusRef.current;
    let dx = clientX - stickCenterRef.current.x;
    let dy = clientY - stickCenterRef.current.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) { const s = maxR / dist; dx *= s; dy *= s; }
    if (stickKnobRef.current) {
      stickKnobRef.current.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`;
    }
    inputRef.current?.setStick(dx / maxR, -dy / maxR);
  };

  const handleStickPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (stickPointerIdRef.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    const base = stickBaseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    stickCenterRef.current.x = rect.left + rect.width * 0.5;
    stickCenterRef.current.y = rect.top + rect.height * 0.5;
    stickMaxRadiusRef.current = Math.max(28, rect.width * 0.34);
    stickPointerIdRef.current = e.pointerId;
    inputRef.current?.addControlPointer(e.pointerId, true);
    safeSetPointerCapture(e.currentTarget, e.pointerId);
    updateStickFromEvent(e.clientX, e.clientY);
    e.currentTarget.blur();
  };

  const handleStickPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (stickPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateStickFromEvent(e.clientX, e.clientY);
  };

  const handleStickPointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (stickPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    safeReleasePointerCapture(e.currentTarget, e.pointerId);
    resetStick(e.pointerId);
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex items-end justify-between px-4 pb-3.5 sm:px-7 sm:pb-6"
      style={{
        minHeight: 'clamp(136px, 20dvh, 176px)',
        paddingBottom: 'max(14px, env(safe-area-inset-bottom))',
      }}
    >
      {/* Left Cluster: WARP stacked 10px above Engine On on portrait; side-by-side on landscape */}
      <div className="mb-2 flex flex-col-reverse items-start gap-[10px] sm:mb-4 sm:flex-row sm:items-center sm:gap-3">
        <button
          type="button"
          aria-pressed={engineOn}
          aria-label="Engine On"
          onPointerDown={handleEnginePointerDown}
          onPointerUp={handleEnginePointerEnd}
          onPointerCancel={handleEnginePointerEnd}
          onLostPointerCapture={handleEnginePointerEnd}
          onClick={(e) => { if (e.detail === 0) inputRef.current?.toggleEngine(); }}
          className={`pointer-events-auto flex h-12 w-[164px] touch-none select-none items-center justify-center rounded-full border-2 px-5 text-xs font-bold tracking-wider transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 sm:h-14 sm:w-[148px] sm:text-sm ${
            engineOn
              ? 'border-amber-300 bg-amber-500/85 text-slate-950 shadow-[0_0_24px_rgba(245,158,11,0.45)]'
              : 'border-sky-300/45 bg-slate-950/75 text-sky-100 hover:border-sky-300/80'
          }`}
        >
          <span className="whitespace-nowrap">{engineOn ? 'ENGINE ON' : 'Engine On'}</span>
        </button>

        <button
          type="button"
          aria-label="Warp Drive"
          onPointerDown={handleWarpPointerDown}
          onPointerUp={handleWarpPointerEnd}
          onPointerCancel={handleWarpPointerEnd}
          onLostPointerCapture={handleWarpPointerEnd}
          onClick={(e) => { if (e.detail === 0) inputRef.current?.requestWarp(); }}
          className="pointer-events-auto flex h-[40px] w-[164px] touch-none select-none items-center justify-center rounded-full border-2 border-[#3ce3f0]/65 bg-slate-950/78 px-4 text-xs font-bold tracking-[0.18em] text-[#3ce3f0] transition-colors duration-150 hover:border-[#3ce3f0] hover:bg-[#3ce3f0]/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3ce3f0] sm:h-14 sm:w-[116px] sm:text-sm"
        >
          <span className="whitespace-nowrap">WARP</span>
        </button>
      </div>

      {/* Right Control: Continuous Radial Flight Stick (112x112 portrait, 128x128 landscape) */}
      <div
        ref={stickBaseRef}
        className="pointer-events-none relative flex h-[112px] w-[112px] items-center justify-center rounded-full border-2 border-sky-300/35 bg-slate-950/65 sm:h-[128px] sm:w-[128px]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-4 rounded-full border border-dashed border-sky-300/20"
        />
        <button
          type="button"
          aria-label="Flight Stick"
          onPointerDown={handleStickPointerDown}
          onPointerMove={handleStickPointerMove}
          onPointerUp={handleStickPointerEnd}
          onPointerCancel={handleStickPointerEnd}
          onLostPointerCapture={() => resetStick()}
          className="pointer-events-auto relative flex h-full w-full touch-none select-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        >
          <div
            ref={stickKnobRef}
            className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-sky-200/80 bg-slate-800/90 shadow-[0_4px_14px_rgba(0,0,0,0.55)] will-change-transform sm:h-12 sm:w-12"
          >
            <span className="text-[9px] font-bold tracking-wider text-sky-200">STICK</span>
          </div>
        </button>
      </div>
    </div>
  );
}
