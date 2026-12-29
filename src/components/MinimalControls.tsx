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

type LeftFlightKind = 'WARP' | 'SURGE' | 'ESCAPE';

const LEFT_BTN_CLS: Record<LeftFlightKind, string> = {
  WARP: 'border-[#7cc4ff]/80 bg-gradient-to-b from-[#35a6ff] via-[#1a90ff] to-[#06338c] text-[#eaf6ff] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_3px_0_rgba(4,24,68,0.95),0_0_14px_rgba(26,144,255,0.38)] focus-visible:outline-[#7cc4ff]',
  SURGE: 'animate-[pulse_0.3125s_ease-in-out_infinite] border-[#ffaa22] bg-gradient-to-b from-[#3bf0ff] via-[#00e5ff] to-[#005f73] text-[#031b24] ring-2 ring-[#ffaa22]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_3px_0_rgba(0,48,60,0.95),0_0_20px_rgba(0,229,255,0.65)] focus-visible:outline-[#00e5ff]',
  ESCAPE: 'animate-[pulse_0.2s_ease-in-out_infinite] border-[#38f2ff] bg-gradient-to-b from-[#ffd166] via-[#ffb020] to-[#8c2d00] text-[#1c0a00] ring-2 ring-[#38f2ff]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_3px_0_rgba(70,20,0,0.95),0_0_22px_rgba(255,176,32,0.78)] focus-visible:outline-[#ffb020]',
};
const WARP_ACTIVE_CLS =
  'border-[#b5e2ff] bg-gradient-to-b from-[#7cd0ff] via-[#4cb8ff] to-[#0b4bb8] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_3px_0_rgba(6,51,140,0.95),0_0_22px_rgba(76,184,255,0.75)] focus-visible:outline-[#b5e2ff]';
const LEFT_ARIA: Record<LeftFlightKind, string> = {
  WARP: 'Warp Drive',
  SURGE: 'Escape Surge',
  ESCAPE: 'Horizon Escape',
};
const OBSERVED_ATTRS = ['data-left-kind', 'data-surge-armed', 'data-horizon-lock', 'data-warp-active'];

export function MinimalControls({ input, pipsEnabled, onTogglePips, onAudioUnlock, leverRef }: MinimalControlsProps) {
  const [engineOn, setEngineOn] = useState(false);
  const [localPips, setLocalPips] = useState(true);
  const [leftKind, setLeftKind] = useState<LeftFlightKind>('WARP');
  const [warpActive, setWarpActive] = useState(false);
  const inputRef = useRef<InputController | null>(input);
  const leftBtnRef = useRef<HTMLButtonElement | null>(null);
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
    const el = leftBtnRef.current;
    if (!el) return;
    // Seed defaults only when absent so CockpitRig exclusively owns these DOM attributes.
    if (!el.hasAttribute('data-left-kind')) el.setAttribute('data-left-kind', 'WARP');
    if (!el.hasAttribute('data-surge-armed')) el.setAttribute('data-surge-armed', 'false');
    if (!el.hasAttribute('data-horizon-lock')) el.setAttribute('data-horizon-lock', 'false');
    if (!el.hasAttribute('data-warp-active')) el.setAttribute('data-warp-active', 'false');
    const sync = () => {
      const raw = el.getAttribute('data-left-kind');
      const locked = el.getAttribute('data-horizon-lock') === 'true';
      const nextKind: LeftFlightKind = locked ? 'ESCAPE' : raw === 'ESCAPE' || raw === 'SURGE' ? raw : 'WARP';
      setLeftKind(nextKind);
      setWarpActive(el.getAttribute('data-warp-active') === 'true');
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(el, { attributes: true, attributeFilter: OBSERVED_ATTRS });
    return () => observer.disconnect();
  }, []);

  const effectivePips = pipsEnabled ?? localPips;
  const triggerLeftAction = () => {
    const el = leftBtnRef.current;
    const raw = el?.getAttribute('data-left-kind');
    const locked = el?.getAttribute('data-horizon-lock') === 'true';
    if (locked || raw === 'ESCAPE' || raw === 'SURGE') inputRef.current?.requestSurge();
    else inputRef.current?.requestWarp();
  };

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
  const leftBtnClass = leftKind === 'WARP' && warpActive ? WARP_ACTIVE_CLS : LEFT_BTN_CLS[leftKind];

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex items-end justify-between gap-1 min-[420px]:gap-2 sm:gap-4"
      style={{
        paddingLeft: 'max(6px, env(safe-area-inset-left))',
        paddingRight: 'max(6px, env(safe-area-inset-right))',
        paddingBottom: 'max(6px, env(safe-area-inset-bottom))',
      }}
    >
      <div className="pointer-events-none flex flex-col items-start">
        <ThrustLever ref={leverRef} input={input} onAudioUnlock={onAudioUnlock} />
      </div>

      <div className="pointer-events-none flex flex-col items-center rounded-t-md border border-b-0 border-slate-500/45 bg-gradient-to-b from-slate-800/82 to-slate-950/92 px-1.5 pb-1 pt-1.5 shadow-[0_-4px_20px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.14)] min-[420px]:px-2 sm:px-2.5 sm:pb-1 sm:pt-1">
        <div className="flex items-start gap-1 min-[420px]:gap-2">
          <button
            ref={leftBtnRef} type="button"
            data-left-flight-btn="true" data-surge-control="true"
            aria-label={LEFT_ARIA[leftKind]}
            onPointerDown={btnDown(triggerLeftAction)}
            onPointerUp={btnEnd} onPointerCancel={btnEnd} onLostPointerCapture={btnEnd}
            onClick={(e) => { if (e.detail === 0) triggerLeftAction(); }}
            className={`pointer-events-auto flex h-10 w-[58px] touch-none select-none items-center justify-center rounded-[5px] border font-mono text-[9px] font-bold tracking-[0.06em] active:translate-y-[1px] focus-visible:outline-2 focus-visible:outline-offset-2 min-[420px]:w-[68px] min-[420px]:text-[10px] min-[420px]:tracking-[0.12em] sm:h-7 sm:w-[78px] sm:text-[10px] ${leftBtnClass}`}
          >
            <span className="whitespace-nowrap">{leftKind}</span>
          </button>
          <div className="flex flex-col items-center gap-1 sm:gap-[3px]">
            <button
              type="button" aria-pressed={engineOn} aria-label="Engine On"
              onPointerDown={btnDown(() => inputRef.current?.toggleEngine())}
              onPointerUp={btnEnd} onPointerCancel={btnEnd} onLostPointerCapture={btnEnd}
              onClick={(e) => { if (e.detail === 0) inputRef.current?.toggleEngine(); }}
              className={`pointer-events-auto flex h-10 w-[58px] touch-none select-none items-center justify-center rounded-[5px] border font-mono text-[9px] font-bold leading-tight tracking-[0.08em] active:translate-y-[1px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6b74] min-[420px]:w-[68px] min-[420px]:text-[10px] min-[420px]:tracking-[0.12em] sm:h-7 sm:w-[78px] sm:text-[10px] ${
                engineOn
                  ? 'border-[#ff9aa1]/95 bg-gradient-to-b from-[#ff5a64] via-[#ff2230] to-[#9b0812] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.55),0_3px_0_rgba(88,4,10,0.95),0_0_20px_rgba(255,34,48,0.68)]'
                  : 'border-[#b02832]/55 bg-gradient-to-b from-[#780610] to-[#320308] text-[#ffb8be]/80 shadow-[inset_0_1px_0_rgba(255,120,130,0.18),0_3px_0_rgba(20,4,8,0.95)]'
              }`}
            >
              <span className="whitespace-nowrap">START</span>
            </button>
            {/* Reserved blank socket slot directly beneath START for the future physical ignition key. */}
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
