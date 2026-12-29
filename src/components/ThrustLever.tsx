import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from 'react';
import type { InputController } from '../engine/InputController';
import { LANDING_PARK_THROTTLE, LEVER_T_MAX, LEVER_T_MID, LEVER_U_MID, THROTTLE_DETENTS } from '../sim/constants';
import { computeTargetCruiseSpeed, rawThrottleToU } from '../sim/flightMetrics';
import { formatSpeedInstant } from '../sim/speedUnits';

export interface ThrustLeverHandle {
  setCommandedSpeed: (text: string) => void;
}

export interface ThrustLeverProps {
  input: InputController | null;
  onAudioUnlock?: () => void;
  ref?: Ref<ThrustLeverHandle>;
}

const COMPACT_LABELS = new Set<number>([0, 0.25, 0.5, 0.75, 0.99]);
const FILL_LOW = 'linear-gradient(to top,#0ea5e9,#3ce3f0)';
const FILL_MID = 'linear-gradient(to top,#0ea5e9,#38bdf8,#fbbf24)';
const FILL_MAX = 'linear-gradient(to top,#38bdf8,#f59e0b,#fef08a)';

export function throttleToU(t: number): number {
  return rawThrottleToU(t);
}

export function uToThrottle(u: number): number {
  const c = Number.isFinite(u) ? Math.max(0, Math.min(1, u)) : 0;
  if (c <= LEVER_U_MID) return (c / LEVER_U_MID) * LEVER_T_MID;
  return LEVER_T_MID + ((c - LEVER_U_MID) / (1 - LEVER_U_MID)) * (LEVER_T_MAX - LEVER_T_MID);
}

function nearestDetentIndex(t: number): number {
  const c = Number.isFinite(t) ? Math.max(0, Math.min(LEVER_T_MAX, t)) : 0;
  let bestIdx = 0;
  let bestDist = Math.abs(c - THROTTLE_DETENTS[0]);
  for (let i = 1; i < THROTTLE_DETENTS.length; i++) {
    const d = Math.abs(c - THROTTLE_DETENTS[i]);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  return bestIdx;
}

export function applyMagneticDetent(t: number, isRelease: boolean): number {
  const c = Number.isFinite(t) ? Math.max(0, Math.min(LEVER_T_MAX, t)) : 0;
  const idx = nearestDetentIndex(c);
  const detent = THROTTLE_DETENTS[idx];
  // Avoid fighting subtle drags through 0.02..0.05; snap <= 0.03 cleanly to zero-point hold on release.
  const radius = idx === 0
    ? (isRelease ? LANDING_PARK_THROTTLE : 0.008)
    : idx === THROTTLE_DETENTS.length - 1
      ? (isRelease ? 0.040 : 0.025)
      : (isRelease ? 0.030 : 0.015);
  return Math.abs(c - detent) <= radius ? detent : c;
}

function safeCapture(el: HTMLElement, id: number): void {
  try { el.setPointerCapture?.(id); } catch { /* synthetic pointer */ }
}

function safeRelease(el: HTMLElement, id: number): void {
  if (!el.releasePointerCapture) return;
  try {
    if (!el.hasPointerCapture || el.hasPointerCapture(id)) el.releasePointerCapture(id);
  } catch { /* already released */ }
}

export function ThrustLever({ input, onAudioUnlock, ref }: ThrustLeverProps) {
  const [throttle, setThrottle] = useState(0);
  const [detentIdx, setDetentIdx] = useState(0);
  const inputRef = useRef<InputController | null>(input);
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const thumbLedRef = useRef<HTMLSpanElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);
  const tickRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const leverPid = useRef<number | null>(null);
  const rawThrottleRef = useRef(0);
  const activeIdxRef = useRef(0);
  const trackBoundsRef = useRef({ bottom: 0, height: 100 });
  const hasExternalCmdRef = useRef(false);
  const lastCmdTextRef = useRef('0 m/s');

  useImperativeHandle(ref, () => ({
    setCommandedSpeed(text: string): void {
      hasExternalCmdRef.current = true;
      if (text === lastCmdTextRef.current) return;
      lastCmdTextRef.current = text;
      if (readoutRef.current) readoutRef.current.textContent = text;
    },
  }), []);

  const paintDom = useCallback((t: number, heightPx: number) => {
    const u = throttleToU(t);
    const atMax = t >= 0.985;
    const atHold = t <= LANDING_PARK_THROTTLE;
    const idx = nearestDetentIndex(t);
    const yPx = -u * Math.max(1, heightPx);
    if (fillRef.current) {
      fillRef.current.style.transform = `scaleY(${u.toFixed(4)})`;
      fillRef.current.style.background = atMax ? FILL_MAX : t >= LEVER_T_MID ? FILL_MID : FILL_LOW;
    }
    if (thumbRef.current) thumbRef.current.style.transform = `translate3d(-50%,${yPx.toFixed(2)}px,0px)`;
    if (thumbLedRef.current) thumbLedRef.current.style.backgroundColor = atMax ? '#fcd34d' : t >= LEVER_T_MID ? '#fbbf24' : '#3ce3f0';
    if (readoutRef.current) {
      if (!hasExternalCmdRef.current) {
        const localText = formatSpeedInstant(computeTargetCruiseSpeed(0, t, true, false));
        if (localText !== lastCmdTextRef.current) {
          lastCmdTextRef.current = localText;
          readoutRef.current.textContent = localText;
        }
      }
      readoutRef.current.style.color = atMax ? '#fde68a' : atHold ? '#94a3b8' : t >= LEVER_T_MID ? '#fcd34d' : '#7dd3fc';
    }
    sliderRef.current?.setAttribute('aria-valuenow', t.toFixed(2));
    if (idx !== activeIdxRef.current) {
      const prevEl = tickRefs.current[activeIdxRef.current];
      if (prevEl) prevEl.style.color = 'rgba(148,163,184,0.75)';
      activeIdxRef.current = idx;
    }
    const curEl = tickRefs.current[idx];
    if (curEl) curEl.style.color = atMax ? '#fde68a' : t >= LEVER_T_MID ? '#fcd34d' : '#3ce3f0';
  }, []);

  useEffect(() => {
    inputRef.current = input;
    if (!input) return;
    return input.onThrottleChange((val, idx) => {
      if (leverPid.current !== null) return;
      rawThrottleRef.current = val;
      setThrottle(val);
      setDetentIdx(idx);
    });
  }, [input]);

  useEffect(() => {
    const track = trackRef.current;
    const syncSize = () => {
      const h = track?.getBoundingClientRect().height || trackBoundsRef.current.height;
      trackBoundsRef.current.height = h;
      paintDom(rawThrottleRef.current, h);
    };
    syncSize();
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(track);
    return () => ro.disconnect();
  }, [paintDom]);

  useEffect(() => {
    if (leverPid.current !== null) return;
    rawThrottleRef.current = throttle;
    const h = trackRef.current?.getBoundingClientRect().height || trackBoundsRef.current.height;
    trackBoundsRef.current.height = h;
    paintDom(throttle, h);
  }, [throttle, detentIdx, paintDom]);

  const applyFromClientY = (clientY: number) => {
    const { bottom, height } = trackBoundsRef.current;
    const u = Math.max(0, Math.min(1, (bottom - clientY) / Math.max(1, height)));
    const next = applyMagneticDetent(uToThrottle(u), false);
    rawThrottleRef.current = next;
    paintDom(next, height);
    const ctrl = inputRef.current;
    if (!ctrl) return;
    ctrl.setThrottleContinuous(next);
    if (next > 0.01 && !ctrl.getEngineOn()) ctrl.setEngineOn(true);
  };

  const onLeverDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leverPid.current !== null) return;
    e.preventDefault(); e.stopPropagation(); onAudioUnlock?.();
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    trackBoundsRef.current = { bottom: rect.bottom, height: Math.max(1, rect.height) };
    leverPid.current = e.pointerId;
    inputRef.current?.addControlPointer(e.pointerId, false);
    safeCapture(e.currentTarget, e.pointerId);
    applyFromClientY(e.clientY);
  };

  const onLeverMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leverPid.current !== e.pointerId) return;
    e.preventDefault(); applyFromClientY(e.clientY);
  };

  const finishDrag = (el: HTMLElement | null, pointerId: number, applyReleaseSnap: boolean) => {
    if (leverPid.current !== pointerId) return;
    // Clear active id before releasePointerCapture so synchronous lostpointercapture cannot suppress release snap.
    leverPid.current = null;
    if (el) safeRelease(el, pointerId);
    inputRef.current?.removeControlPointer(pointerId, false);
    const finalT = applyReleaseSnap ? applyMagneticDetent(rawThrottleRef.current, true) : rawThrottleRef.current;
    rawThrottleRef.current = finalT;
    paintDom(finalT, trackBoundsRef.current.height);
    setThrottle(finalT);
    setDetentIdx(nearestDetentIndex(finalT));
    const ctrl = inputRef.current;
    if (!ctrl) return;
    if (applyReleaseSnap) ctrl.setThrottle(finalT);
    if (finalT > 0.01 && !ctrl.getEngineOn()) ctrl.setEngineOn(true);
  };

  const onLeverUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leverPid.current !== e.pointerId) return;
    e.stopPropagation(); finishDrag(e.currentTarget, e.pointerId, true);
  };
  const onLeverCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leverPid.current !== e.pointerId) return;
    e.stopPropagation(); finishDrag(e.currentTarget, e.pointerId, false);
  };

  const onLeverKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = e.key;
    if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Home' && key !== 'End') return;
    e.preventDefault(); e.stopPropagation();
    // Stop native bubble propagation so InputController's window listener does not pitch the ship.
    e.nativeEvent.stopPropagation();
    const ctrl = inputRef.current;
    if (!ctrl) return;
    if (key === 'ArrowUp') ctrl.stepThrottle(1);
    else if (key === 'ArrowDown') ctrl.stepThrottle(-1);
    else if (key === 'Home') ctrl.setThrottle(THROTTLE_DETENTS[0]);
    else ctrl.setThrottle(THROTTLE_DETENTS[THROTTLE_DETENTS.length - 1]);
    if (ctrl.getThrottle() > 0.01 && !ctrl.getEngineOn()) ctrl.setEngineOn(true);
  };

  const initU = throttleToU(throttle);
  const atMax = throttle >= 0.985;

  return (
    <div
      ref={sliderRef} role="slider" tabIndex={0} aria-label="Thrust Lever"
      aria-valuemin={0} aria-valuemax={LEVER_T_MAX} aria-valuenow={Number(throttle.toFixed(2))}
      onKeyDown={onLeverKey} onPointerDown={onLeverDown} onPointerMove={onLeverMove}
      onPointerUp={onLeverUp} onPointerCancel={onLeverCancel}
      onLostPointerCapture={(e) => finishDrag(null, e.pointerId, false)}
      className="pointer-events-auto relative flex h-[138px] w-[78px] touch-none select-none flex-col rounded-md border border-slate-500/60 bg-gradient-to-b from-slate-800/85 via-slate-900/92 to-slate-950/95 px-1.5 pb-2 pt-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_6px_18px_rgba(0,0,0,0.65)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 min-[420px]:w-[90px] sm:h-[156px] sm:w-[102px]"
    >
      <div className="mb-1 flex h-3.5 items-center justify-between gap-1 border-b border-slate-700/60 px-0.5 font-mono text-[6.5px] leading-none tracking-wide min-[420px]:text-[7.5px]">
        <span className="shrink-0 text-slate-400/85">THR</span>
        <span ref={readoutRef} className="truncate whitespace-nowrap tabular-nums font-bold text-slate-400">0 m/s</span>
      </div>
      <div className="relative flex min-h-0 flex-1 items-stretch py-1">
        <div ref={trackRef} className="relative ml-2 h-full w-3 rounded-sm border border-slate-700/80 bg-[#05080f] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)] min-[420px]:w-4">
          <div aria-hidden="true" className="pointer-events-none absolute -left-1 -right-1 h-[1.5px] bg-amber-300/75 shadow-[0_0_4px_rgba(251,191,36,0.45)]" style={{ bottom: `${LEVER_U_MID * 100}%` }} />
          <div ref={fillRef} aria-hidden="true"
            className="absolute inset-x-[2px] inset-y-0 origin-bottom rounded-b-sm will-change-transform min-[420px]:inset-x-[3px]"
            style={{ transform: `scaleY(${initU.toFixed(4)})`, background: atMax ? FILL_MAX : FILL_LOW }} />
          <div ref={thumbRef} aria-hidden="true"
            className="pointer-events-none absolute -bottom-[7px] left-1/2 h-3.5 w-6 rounded-[3px] border border-slate-300/75 bg-gradient-to-b from-slate-500 via-slate-700 to-slate-900 shadow-[0_2px_6px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(255,255,255,0.4)] will-change-transform min-[420px]:w-7 sm:w-8"
            style={{ transform: 'translate3d(-50%,0px,0px)' }}>
            <span ref={thumbLedRef} className="mx-auto mt-[5px] block h-[2px] w-3.5 rounded-full bg-[#3ce3f0] min-[420px]:w-4" />
          </div>
        </div>
        <div aria-hidden="true" className="relative ml-2 flex-1 font-mono text-[7px] font-semibold leading-none tracking-tight min-[420px]:ml-3 min-[420px]:text-[8px] sm:text-[9px]">
          {THROTTLE_DETENTS.map((d, i) => {
            const pct = throttleToU(d) * 100;
            const showCompact = COMPACT_LABELS.has(d);
            const isRelGate = d === LEVER_T_MID;
            return (
              <div key={d} className="absolute inset-x-0 flex translate-y-1/2 items-center gap-0.5" style={{ bottom: `${pct.toFixed(2)}%` }}>
                <span className={`block shrink-0 ${isRelGate ? 'h-[1.5px] w-2 bg-amber-300/80' : showCompact ? 'h-[1px] w-1.5 bg-slate-400/65' : 'h-[1px] w-1 bg-slate-500/45'}`} />
                <span
                  ref={(el) => { tickRefs.current[i] = el; }}
                  className={showCompact ? 'inline tabular-nums' : 'hidden tabular-nums min-[420px]:inline'}
                  style={{ color: i === detentIdx ? (atMax ? '#fde68a' : d >= LEVER_T_MID ? '#fcd34d' : '#3ce3f0') : 'rgba(148,163,184,0.75)' }}
                >
                  {d.toFixed(2)}
                </span>
                {isRelGate && (
                  <span className="pointer-events-none absolute left-2 top-full mt-[1px] text-[5.5px] font-semibold tracking-wider text-amber-300/80 min-[420px]:text-[6px]">
                    0.10c REL
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
