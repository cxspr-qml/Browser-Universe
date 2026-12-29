import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { GravityHudData } from '../sim/gravityHudMath';

export interface GravityWellHudHandle {
  update: (data: GravityHudData, nowMs: number) => void;
}

const MAX_ETA_SCALE = 1.25;
const TICK_CIRC_PCT = (0.7071 / MAX_ETA_SCALE) * 100;
const TICK_ESC_PCT = (1.0 / MAX_ETA_SCALE) * 100;
const TEXT_INTERVAL_MS = 80;

const COLOR_BOUND = '#3ce3f0';
const COLOR_ESCAPE = '#fde68a';
const COLOR_INFALL = '#fb7185';

function formatRadialVel(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  if (abs >= 10000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${abs}`;
}

export const GravityWellHud = forwardRef<GravityWellHudHandle>(function GravityWellHud(_props, ref) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLSpanElement | null>(null);
  const chevronRef = useRef<HTMLSpanElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const radRef = useRef<HTMLSpanElement | null>(null);
  const etaRef = useRef<HTMLSpanElement | null>(null);

  const cacheRef = useRef({
    lastTextMs: -1,
    lastOpacity: '',
    lastColor: '',
    lastName: '',
    lastRadInt: Number.NaN,
    lastEtaInt: Number.NaN,
  });

  useImperativeHandle(ref, () => ({
    update(data: GravityHudData, nowMs: number): void {
      const root = rootRef.current;
      if (!root) return;
      const cache = cacheRef.current;

      const op = data.visible ? Math.max(0, Math.min(1, data.opacity)) : 0;
      const opStr = op <= 0.01 ? '0' : op.toFixed(2);
      if (opStr !== cache.lastOpacity) {
        cache.lastOpacity = opStr;
        root.style.opacity = opStr;
      }
      if (opStr === '0') return;

      const isSteepInfall = data.radialVelU < -40 && data.gravG >= 1.5;
      const accent = isSteepInfall
        ? COLOR_INFALL
        : data.escapeRatio >= 0.96
          ? COLOR_ESCAPE
          : COLOR_BOUND;

      if (chevronRef.current) {
        const perpMag = Math.hypot(data.pullX, data.pullY);
        chevronRef.current.style.transform = `rotate(${(-data.pullAngleRad).toFixed(3)}rad)`;
        chevronRef.current.style.opacity = Math.min(1, 0.35 + 0.65 * perpMag).toFixed(2);
      }

      if (fillRef.current) {
        const fill01 = Math.max(0, Math.min(1, data.escapeRatio / MAX_ETA_SCALE));
        fillRef.current.style.transform = `scaleX(${fill01.toFixed(3)})`;
        if (accent !== cache.lastColor) {
          cache.lastColor = accent;
          fillRef.current.style.backgroundColor = accent;
        }
      }

      const due = cache.lastTextMs < 0 || nowMs - cache.lastTextMs >= TEXT_INTERVAL_MS;
      if (!due && data.bodyName === cache.lastName) return;
      cache.lastTextMs = nowMs;

      if (nameRef.current && data.bodyName !== cache.lastName) {
        cache.lastName = data.bodyName;
        nameRef.current.textContent = data.bodyName;
      }

      const radInt = Math.round(data.radialVelU);
      if (radRef.current && radInt !== cache.lastRadInt) {
        cache.lastRadInt = radInt;
        radRef.current.textContent = `${formatRadialVel(radInt)} u/s`;
        radRef.current.style.color = radInt < -10 ? (isSteepInfall ? COLOR_INFALL : '#fca5a5') : '#cbd5e1';
      }

      const etaInt = Math.round(Math.min(999, Math.max(0, data.escapeRatio * 100)));
      if (etaRef.current && etaInt !== cache.lastEtaInt) {
        cache.lastEtaInt = etaInt;
        etaRef.current.textContent = `η ${(etaInt / 100).toFixed(2)}`;
      }
    },
  }), []);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="pointer-events-none fixed left-1/2 z-[8] flex -translate-x-1/2 select-none items-center gap-2 rounded-full border border-sky-300/25 bg-slate-950/68 px-2.5 py-1 font-mono text-[8.5px] leading-none text-slate-200 shadow-[0_2px_12px_rgba(0,0,0,0.45)] backdrop-blur-[2px] will-change-[opacity] sm:gap-2.5 sm:px-3 sm:py-1.5 sm:text-[9px]"
      style={{ top: 'max(8px, env(safe-area-inset-top))', opacity: 0 }}
    >
      <div className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-sky-300/35 bg-slate-900/80">
        <span
          ref={chevronRef}
          className="block h-0 w-0 border-y-[3.5px] border-l-[6px] border-y-transparent border-l-[#3ce3f0] will-change-transform"
          style={{ transform: 'rotate(0rad)' }}
        />
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span
            ref={nameRef}
            className="max-w-[78px] truncate font-semibold uppercase tracking-[0.08em] text-sky-100 sm:max-w-[104px]"
          />
          <span ref={radRef} className="tabular-nums text-slate-300" />
          <span ref={etaRef} className="tabular-nums text-sky-300/90" />
        </div>

        <div className="relative h-[4px] w-[144px] overflow-hidden rounded-full bg-slate-800/90 sm:w-[172px]">
          <div
            ref={fillRef}
            className="h-full w-full origin-left will-change-transform"
            style={{ transform: 'scaleX(0)', backgroundColor: COLOR_BOUND }}
          />
          <span
            className="pointer-events-none absolute inset-y-0 w-[1px] bg-sky-200/65"
            style={{ left: `${TICK_CIRC_PCT.toFixed(2)}%` }}
          />
          <span
            className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-amber-200/85"
            style={{ left: `${TICK_ESC_PCT.toFixed(2)}%` }}
          />
        </div>
      </div>
    </div>
  );
});
