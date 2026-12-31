import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ShipZone } from '../cockpit/humanoid/zoneChoreography';
import type { InputController } from '../engine/InputController';

export interface ShipZoneButtonsProps {
  zone: ShipZone;
  busy: boolean;
  viewMode: '1p' | '3p';
  warpActive: boolean;
  input: InputController | null;
  onSelectZone: (z: ShipZone) => void;
  onToggleView: () => void;
}

const BTN_BASE =
  'pointer-events-auto rounded border px-2 py-1 font-mono text-[10px] font-semibold leading-none tracking-[0.04em] whitespace-nowrap touch-none select-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3ce3f0]';
const BTN_IDLE =
  'border-sky-300/40 bg-slate-950/78 text-sky-100 hover:border-[#3ce3f0]/75 hover:bg-slate-900/90 active:translate-y-[1px]';
const BTN_LOCKED =
  'cursor-not-allowed border-slate-700/50 bg-slate-950/45 text-slate-500';
const TOGGLE_IDLE =
  'border-amber-300/55 bg-slate-950/82 text-amber-200 hover:border-amber-200/85 hover:bg-slate-900/90 active:translate-y-[1px]';

function safeCapture(el: HTMLElement, id: number): void {
  try { el.setPointerCapture?.(id); } catch { /* synthetic pointer */ }
}

function safeRelease(el: HTMLElement, id: number): void {
  if (!el.releasePointerCapture) return;
  try {
    if (!el.hasPointerCapture || el.hasPointerCapture(id)) el.releasePointerCapture(id);
  } catch { /* already released */ }
}

export function ShipZoneButtons({
  zone,
  busy,
  viewMode,
  warpActive,
  input,
  onSelectZone,
  onToggleView,
}: ShipZoneButtonsProps) {
  const locked = busy || warpActive;

  const onDown = (fn: () => void) => (e: ReactPointerEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    input?.addControlPointer(e.pointerId, false);
    safeCapture(e.currentTarget, e.pointerId);
    if (!locked) fn();
    e.currentTarget.blur();
  };

  const onEnd = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    safeRelease(e.currentTarget, e.pointerId);
    input?.removeControlPointer(e.pointerId, false);
  };

  const zoneBtn = (target: ShipZone, label: string) => (
    <button
      key={target}
      type="button"
      disabled={locked}
      aria-busy={busy ? 'true' : undefined}
      onPointerDown={onDown(() => onSelectZone(target))}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onLostPointerCapture={onEnd}
      onClick={(e) => { if (!locked && e.detail === 0) onSelectZone(target); }}
      className={`${BTN_BASE} ${locked ? BTN_LOCKED : BTN_IDLE}`}
    >
      {label}
    </button>
  );

  const showViewToggle = zone !== 'SEATED_PILOT';

  return (
    <div
      data-ship-zone-buttons="true"
      aria-label="Ship zone controls"
      aria-busy={busy ? 'true' : undefined}
      className="pointer-events-none fixed bottom-[86px] left-1/2 z-20 flex w-[184px] -translate-x-1/2 flex-wrap justify-center gap-1 sm:bottom-auto sm:left-auto sm:right-2 sm:top-2 sm:w-auto sm:translate-x-0 sm:flex-nowrap"
    >
      {zone === 'SEATED_PILOT' && (
        <>
          {zoneBtn('CHARGING_RECLINER', 'Back of Ship')}
          {zoneBtn('EVA_TETHER', 'Exit on Tether')}
        </>
      )}
      {zone === 'CHARGING_RECLINER' && (
        <>
          {zoneBtn('SEATED_PILOT', 'Front Cockpit')}
          {zoneBtn('EVA_TETHER', 'Exit on Tether')}
        </>
      )}
      {zone === 'EVA_TETHER' && (
        <>
          {zoneBtn('SEATED_PILOT', 'Front Cockpit')}
          {zoneBtn('CHARGING_RECLINER', 'Back of Ship')}
        </>
      )}
      {showViewToggle && (
        <button
          type="button"
          disabled={locked}
          aria-busy={busy ? 'true' : undefined}
          aria-label={`Switch camera view, currently ${viewMode.toUpperCase()}`}
          onPointerDown={onDown(onToggleView)}
          onPointerUp={onEnd}
          onPointerCancel={onEnd}
          onLostPointerCapture={onEnd}
          onClick={(e) => { if (!locked && e.detail === 0) onToggleView(); }}
          className={`${BTN_BASE} ${locked ? BTN_LOCKED : TOGGLE_IDLE}`}
        >
          {viewMode === '1p' ? '1P / 3P' : '3P / 1P'}
        </button>
      )}
    </div>
  );
}
