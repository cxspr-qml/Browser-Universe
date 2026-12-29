import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, Ref } from 'react';
import type { InputController } from '../engine/InputController';
import { ThrustLever, type ThrustLeverHandle } from './ThrustLever';

export interface MinimalControlsProps {
  input: InputController | null;
  pipsEnabled?: boolean;
  onTogglePips?: () => void;
  onAudioUnlock?: () => void;
  leverRef?: Ref<ThrustLeverHandle>;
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

export function MinimalControls({ input, pipsEnabled, onTogglePips, onAudioUnlock, leverRef }: MinimalControlsProps) {
  const [engineOn, setEngineOn] = useState(false);
  const [localPips, setLocalPips] = useState(true);
  const [engineSurgeArmed, setEngineSurgeArmed] = useState(false);
  const [horizonLocked, setHorizonLocked] = useState(false);
  const inputRef = useRef<InputController | null>(input);
  const surgeBtnRef = useRef<HTMLButtonElement | null>(null);
  const stickBaseRef = useRef<HTMLDivElement | null>(null);
  const stickKnobRef = useRef<HTMLDivElement | null>(null);
  const stickPid = useRef<number | null>(null);
  const stickCenter = useRef({ x: 0, y: 0, r: 36 });

  useEffect(() => {
    inputRef.current = input;
    if (!input) return;
    const unsubEngine = input.onEngineChange((next) => setEngineOn(next));
    const unsubPips = input.onPipsToggle((enabled) => setLocalPips(enabled));
    return () => { unsubEngine(); unsubPips(); };
  }, [input]);

  useEffect(() => {
    const el = surgeBtnRef.current;
    if (!el) return;
    // Seed defaults only when absent so engineHelpers.syncSurgeAttributes exclusively owns both attributes.
    if (!el.hasAttribute('data-surge-armed')) el.setAttribute('data-surge-armed', 'false');
    if (!el.hasAttribute('data-horizon-lock')) el.setAttribute('data-horizon-lock', 'false');
    const sync = () => {
      setEngineSurgeArmed(el.getAttribute('data-surge-armed') === 'true');
      setHorizonLocked(el.getAttribute('data-horizon-lock') === 'true');
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(el, { attributes: true, attributeFilter: ['data-surge-armed', 'data-horizon-lock'] });
    return () => observer.disconnect();
  }, []);

  const effectivePips = pipsEnabled ?? localPips;

  const btnDown = (fn: () => void) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault(); e.stopPropagation(); onAudioUnlock?.();
    inputRef.current?.addControlPointer(e.pointerId, false);
    safeCapture(e.currentTarget, e.pointerId);
    fn(); e.currentTarget.blur();
  };
  const btnEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation(); safeRelease(e.currentTarget, e.pointerId);
    inputRef.current?.removeControlPointer(e.pointerId, false);
  };

  const resetStick = (pid?: number) => {
    const id = pid ?? stickPid.current;
    if (id !== null) inputRef.current?.removeControlPointer(id, true);
    stickPid.current = null;
    inputRef.current?.setStick(0, 0);
    if (stickKnobRef.current) stickKnobRef.current.style.transform = 'translate3d(0px,0px,0px)';
  };
  const applyStick = (cx: number, cy: number) => {
    const { x, y, r } = stickCenter.current;
    let dx = cx - x; let dy = cy - y;
    const dist = Math.hypot(dx, dy);
    if (dist > r) { dx *= r / dist; dy *= r / dist; }
    if (stickKnobRef.current) {
      stickKnobRef.current.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0px)`;
    }
    inputRef.current?.setStick(dx / r, -dy / r);
  };
  const onStickDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (stickPid.current !== null) return;
    e.preventDefault(); e.stopPropagation(); onAudioUnlock?.();
    const rect = stickBaseRef.current?.getBoundingClientRect();
    if (!rect) return;
    stickCenter.current = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5, r: Math.max(24, rect.width * 0.34) };
    stickPid.current = e.pointerId;
    inputRef.current?.addControlPointer(e.pointerId, true);
    safeCapture(e.currentTarget, e.pointerId);
    applyStick(e.clientX, e.clientY); e.currentTarget.blur();
  };
  const onStickMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (stickPid.current !== e.pointerId) return;
    e.preventDefault(); applyStick(e.clientX, e.clientY);
  };
  const onStickEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (stickPid.current !== e.pointerId) return;
    e.preventDefault(); safeRelease(e.currentTarget, e.pointerId); resetStick(e.pointerId);
  };

  const togglePips = () => { if (onTogglePips) onTogglePips(); else inputRef.current?.togglePips(); };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex items-end justify-between gap-1 min-[420px]:gap-2 sm:gap-4"
      style={{
        paddingLeft: 'max(6px, env(safe-area-inset-left))',
        paddingRight: 'max(6px, env(safe-area-inset-right))',
        paddingBottom: 'max(6px, env(safe-area-inset-bottom))',
      }}
    >
      <div className="pointer-events-none flex flex-col items-start gap-1.5">
        <button
          ref={surgeBtnRef} type="button" data-surge-control="true"
          aria-label={horizonLocked ? 'Escape Surge — Horizon Lock' : 'Escape Surge'}
          aria-disabled={!engineSurgeArmed && !horizonLocked}
          onPointerDown={btnDown(() => inputRef.current?.requestSurge())}
          onPointerUp={btnEnd} onPointerCancel={btnEnd} onLostPointerCapture={btnEnd}
          onClick={(e) => { if (e.detail === 0) inputRef.current?.requestSurge(); }}
          className="pointer-events-auto flex h-7 w-[78px] touch-none select-none items-center justify-center rounded-sm border border-slate-600/70 bg-slate-950/78 font-mono text-[8.5px] font-bold tracking-[0.14em] text-slate-500 opacity-70 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 data-[surge-armed=true]:border-amber-300 data-[surge-armed=true]:bg-amber-500/30 data-[surge-armed=true]:text-amber-100 data-[surge-armed=true]:opacity-100 data-[surge-armed=true]:shadow-[0_0_16px_rgba(245,158,11,0.55)] data-[horizon-lock=true]:animate-pulse data-[horizon-lock=true]:border-rose-400 data-[horizon-lock=true]:bg-rose-600/45 data-[horizon-lock=true]:text-rose-50 data-[horizon-lock=true]:opacity-100 data-[horizon-lock=true]:ring-2 data-[horizon-lock=true]:ring-rose-400/75 data-[horizon-lock=true]:shadow-[0_0_20px_rgba(244,63,94,0.75)] min-[420px]:w-[90px] min-[420px]:text-[9px] min-[420px]:tracking-[0.16em] sm:w-[102px]"
        >
          {horizonLocked ? 'LOCK' : 'SURGE'}
        </button>
        <ThrustLever ref={leverRef} input={input} onAudioUnlock={onAudioUnlock} />
      </div>

      <div className="pointer-events-none flex flex-col items-center rounded-t-md border border-b-0 border-slate-500/45 bg-gradient-to-b from-slate-800/82 to-slate-950/92 px-1.5 pb-1 pt-1.5 shadow-[0_-4px_20px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.14)] min-[420px]:px-2 sm:px-2.5 sm:pb-1 sm:pt-1">
        <div className="flex items-start gap-1 min-[420px]:gap-2">
          <button
            type="button" aria-label="Warp Drive"
            onPointerDown={btnDown(() => inputRef.current?.requestWarp())}
            onPointerUp={btnEnd} onPointerCancel={btnEnd} onLostPointerCapture={btnEnd}
            onClick={(e) => { if (e.detail === 0) inputRef.current?.requestWarp(); }}
            className="pointer-events-auto flex h-10 w-[54px] touch-none select-none items-center justify-center rounded-[5px] border border-red-300/70 bg-gradient-to-b from-red-500/90 via-red-600/90 to-red-900/95 font-mono text-[9px] font-bold tracking-[0.10em] text-red-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_3px_0_rgba(69,10,10,0.95),0_0_14px_rgba(239,68,68,0.28)] active:translate-y-[1px] active:shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_1px_0_rgba(69,10,10,0.95)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300 min-[420px]:w-[66px] min-[420px]:text-[10px] min-[420px]:tracking-[0.14em] sm:h-7 sm:w-[74px] sm:text-[10px]"
          >
            WARP
          </button>
          <div className="flex flex-col items-center gap-1 sm:gap-[3px]">
            <button
              type="button" aria-pressed={engineOn} aria-label="Engine On"
              onPointerDown={btnDown(() => inputRef.current?.toggleEngine())}
              onPointerUp={btnEnd} onPointerCancel={btnEnd} onLostPointerCapture={btnEnd}
              onClick={(e) => { if (e.detail === 0) inputRef.current?.toggleEngine(); }}
              className={`pointer-events-auto flex h-10 w-[64px] touch-none select-none items-center justify-center rounded-[5px] border font-mono text-[8.5px] font-bold leading-tight tracking-[0.04em] active:translate-y-[1px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 min-[420px]:w-[72px] min-[420px]:text-[9.5px] min-[420px]:tracking-[0.08em] sm:h-7 sm:w-[86px] sm:text-[9.5px] ${
                engineOn
                  ? 'border-amber-200/90 bg-gradient-to-b from-amber-300 via-amber-500 to-amber-700 text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.55),0_3px_0_rgba(120,53,15,0.95),0_0_18px_rgba(245,158,11,0.52)]'
                  : 'border-amber-500/45 bg-gradient-to-b from-amber-950/85 to-slate-950/95 text-amber-200/80 shadow-[inset_0_1px_0_rgba(251,191,36,0.18),0_3px_0_rgba(15,23,42,0.95)]'
              }`}
            >
              <span className="whitespace-nowrap">{engineOn ? 'ENGINE ON' : 'ENGINE'}</span>
            </button>
            {/* Reserved blank socket slot directly beneath ENGINE ON for the future physical ignition key. */}
            <div aria-hidden="true" className="flex h-3.5 w-9 items-center justify-center rounded-sm border border-slate-600/55 bg-[#070b12] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)] sm:h-2.5 sm:w-8">
              <span className="h-1.5 w-1.5 rounded-full border border-slate-500/50 bg-slate-900" />
            </div>
          </div>
        </div>
      </div>

      <div className="pointer-events-none flex flex-col items-end gap-1.5">
        <button
          type="button" aria-pressed={effectivePips} aria-label="Toggle Planet Pips"
          onPointerDown={btnDown(togglePips)} onPointerUp={btnEnd} onPointerCancel={btnEnd} onLostPointerCapture={btnEnd}
          onClick={(e) => { if (e.detail === 0) togglePips(); }}
          className={`pointer-events-auto flex h-6 touch-none select-none items-center justify-center rounded-full border px-2.5 font-mono text-[8.5px] font-bold tracking-[0.14em] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${
            effectivePips ? 'border-[#3ce3f0]/65 bg-slate-900/82 text-[#3ce3f0]' : 'border-slate-600/60 bg-slate-950/75 text-slate-400'
          }`}
        >
          PIPS
        </button>
        <div
          ref={stickBaseRef}
          className="pointer-events-none relative flex h-[82px] w-[82px] items-center justify-center rounded-full border-2 border-slate-400/45 bg-gradient-to-b from-slate-800/75 to-slate-950/88 shadow-[inset_0_2px_10px_rgba(0,0,0,0.8),0_4px_14px_rgba(0,0,0,0.55)] min-[420px]:h-[96px] min-[420px]:w-[96px] sm:h-[118px] sm:w-[118px]"
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-sky-300/20 min-[420px]:inset-3.5" />
          <button
            type="button" aria-label="Flight Stick"
            onPointerDown={onStickDown} onPointerMove={onStickMove} onPointerUp={onStickEnd}
            onPointerCancel={onStickEnd} onLostPointerCapture={() => resetStick()}
            className="pointer-events-auto relative flex h-full w-full touch-none select-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            <div ref={stickKnobRef} className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-slate-200/75 bg-gradient-to-b from-slate-600 via-slate-800 to-slate-950 shadow-[0_4px_12px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.3)] will-change-transform min-[420px]:h-10 min-[420px]:w-10 sm:h-11 sm:w-11">
              <span className="font-mono text-[7.5px] font-bold tracking-wider text-sky-200 min-[420px]:text-[8.5px]">STICK</span>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
