import { forwardRef, useImperativeHandle, useRef } from 'react';

export interface PlanetPipItem {
  x: number;
  y: number;
  color: string;
  label: string;
  dist: string;
  offscreen: boolean;
  active: boolean;
  hideLabel?: boolean;
  clustered?: boolean;
  clusterCount?: number;
}

export interface PlanetPipsHandle {
  update: (items: readonly PlanetPipItem[], visible: boolean) => void;
  setConsoleRect?: (x: number, y: number, w: number, h: number) => void;
}

interface PlanetPipsProps { defaultVisible?: boolean; }
interface ConsoleRect { x: number; y: number; w: number; h: number; }
interface PipSlotRefs {
  root: HTMLDivElement | null; dot: HTMLSpanElement | null; arrow: HTMLSpanElement | null;
  tag: HTMLSpanElement | null; pillActive: boolean; flipped: boolean;
}

const MAX_PIPS = 10;
const PAD_X = 22;
const PAD_TOP = 30;
const PAD_BOTTOM_MOBILE = 178;
const PAD_BOTTOM_WIDE = 148;
const CONSOLE_MARGIN = 8;
const PILL_CLS = 'bg-slate-950/70 border border-sky-300/35 px-1.5 py-[1px] rounded-sm';
const BASE_TAG_CLS = 'pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap font-mono text-[8px] font-semibold tracking-wide drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]';
const PILL_TAG_CLS = `${BASE_TAG_CLS} ${PILL_CLS}`;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function resolveDefaultConsoleRect(vw: number, vh: number, out: ConsoleRect): void {
  // Match Aether's curved diegetic HUD projection (y ~0.38..0.63 across mobile/desktop FOVs).
  if (vw < 640) { out.x = vw * 0.04; out.y = vh * 0.37; out.w = vw * 0.92; out.h = vh * 0.29; }
  else if (vw < vh) { out.x = vw * 0.12; out.y = vh * 0.38; out.w = vw * 0.76; out.h = vh * 0.28; }
  else { out.x = vw * 0.32; out.y = vh * 0.37; out.w = vw * 0.36; out.h = vh * 0.29; }
}

export const PlanetPips = forwardRef<PlanetPipsHandle, PlanetPipsProps>(
  function PlanetPips({ defaultVisible = true }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const customRectRef = useRef<ConsoleRect>({ x: 0, y: 0, w: 0, h: 0 });
    const activeRectRef = useRef<ConsoleRect>({ x: 0, y: 0, w: 0, h: 0 });
    const slotsRef = useRef<PipSlotRefs[]>(
      Array.from({ length: MAX_PIPS }, () => ({
        root: null, dot: null, arrow: null, tag: null, pillActive: false, flipped: false,
      })),
    );

    useImperativeHandle(ref, () => ({
      setConsoleRect(x: number, y: number, w: number, h: number): void {
        const r = customRectRef.current;
        if (w > 0 && h > 0 && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h)) {
          r.x = x; r.y = y; r.w = w; r.h = h;
        } else {
          r.x = 0; r.y = 0; r.w = 0; r.h = 0;
        }
      },
      update(items: readonly PlanetPipItem[], visible: boolean): void {
        const container = containerRef.current;
        if (!container) return;
        const targetOpacity = !visible || items.length === 0 ? '0' : '1';
        if (container.style.opacity !== targetOpacity) container.style.opacity = targetOpacity;
        if (targetOpacity === '0') return;

        const vw = window.innerWidth || 390;
        const vh = window.innerHeight || 844;
        const maxX = Math.max(PAD_X, vw - PAD_X);
        const maxY = Math.max(PAD_TOP, vh - (vw < 640 ? PAD_BOTTOM_MOBILE : PAD_BOTTOM_WIDE));
        const cx = vw * 0.5, cy = vh * 0.45;
        const count = Math.min(MAX_PIPS, items.length);
        const custom = customRectRef.current, rect = activeRectRef.current;
        if (custom.w > 0 && custom.h > 0) {
          rect.x = custom.x; rect.y = custom.y; rect.w = custom.w; rect.h = custom.h;
        } else {
          resolveDefaultConsoleRect(vw, vh, rect);
        }
        const rx0 = rect.x - CONSOLE_MARGIN, rx1 = rect.x + rect.w + CONSOLE_MARGIN;
        const ry0 = rect.y - CONSOLE_MARGIN, ry1 = rect.y + rect.h + CONSOLE_MARGIN;

        for (let i = 0; i < MAX_PIPS; i++) {
          const slot = slotsRef.current[i], root = slot.root;
          if (!root) continue;
          if (i >= count) {
            if (root.style.display !== 'none') root.style.display = 'none';
            continue;
          }

          const item = items[i];
          if (root.style.display !== 'flex') root.style.display = 'flex';
          const sx = clamp(item.x, PAD_X, maxX), sy = clamp(item.y, PAD_TOP, maxY);
          const inConsole = sx >= rx0 && sx <= rx1 && sy >= ry0 && sy <= ry1;
          root.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%)`;
          const op = inConsole ? '0.14' : item.active ? '0.88' : item.clustered ? '0.78' : item.offscreen ? '0.36' : '0.52';
          if (root.style.opacity !== op) root.style.opacity = op;

          if (slot.dot) {
            const sz = item.active ? '7px' : item.clustered ? '6px' : '5px';
            if (slot.dot.style.width !== sz) { slot.dot.style.width = sz; slot.dot.style.height = sz; }
            if (slot.dot.style.backgroundColor !== item.color) slot.dot.style.backgroundColor = item.color;
            slot.dot.style.boxShadow = item.active
              ? `0 0 0 1px rgba(125,211,252,0.85),0 0 8px ${item.color}`
              : '0 0 0 1px rgba(15,23,42,0.7)';
          }
          if (slot.arrow) {
            if (item.offscreen) {
              const ang = Math.atan2(item.y - cy, item.x - cx);
              if (slot.arrow.style.display !== 'block') slot.arrow.style.display = 'block';
              if (slot.arrow.style.borderLeftColor !== item.color) slot.arrow.style.borderLeftColor = item.color;
              slot.arrow.style.transform = `rotate(${ang.toFixed(3)}rad) translateX(7px)`;
            } else if (slot.arrow.style.display !== 'none') {
              slot.arrow.style.display = 'none';
            }
          }
          const tag = slot.tag;
          if (tag) {
            const isCluster = Boolean(item.clustered);
            const showTag = !inConsole && !item.hideLabel && (item.active || isCluster || !item.offscreen);
            if (!showTag) {
              if (tag.style.display !== 'none') tag.style.display = 'none';
              continue;
            }
            if (tag.style.display !== 'block') tag.style.display = 'block';
            if (isCluster !== slot.pillActive) {
              slot.pillActive = isCluster;
              tag.className = isCluster ? PILL_TAG_CLS : BASE_TAG_CLS;
            }
            const text = isCluster
              ? (item.clusterCount && item.clusterCount > 1 ? `${item.label} ×${item.clusterCount}` : item.label)
              : (item.active || !item.offscreen ? `${item.label} ${item.dist}` : item.label);
            if (tag.textContent !== text) tag.textContent = text;
            const fg = item.active || isCluster ? '#e0f2fe' : 'rgba(203,213,225,0.72)';
            if (tag.style.color !== fg) tag.style.color = fg;
            const flip = sx > vw - 130;
            if (flip !== slot.flipped) {
              slot.flipped = flip;
              tag.style.left = flip ? 'auto' : '9px';
              tag.style.right = flip ? '9px' : 'auto';
            }
          }
        }
      },
    }), []);

    return (
      <div
        ref={containerRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[4] overflow-hidden transition-opacity duration-200"
        style={{
          opacity: defaultVisible ? 1 : 0,
          paddingLeft: 'env(safe-area-inset-left)',
          paddingRight: 'env(safe-area-inset-right)',
        }}
      >
        {Array.from({ length: MAX_PIPS }, (_, i) => (
          <div
            key={i}
            ref={(el) => { slotsRef.current[i].root = el; }}
            className="pointer-events-none absolute left-0 top-0 items-center justify-center will-change-transform"
            style={{ display: 'none' }}
          >
            <span ref={(el) => { slotsRef.current[i].dot = el; }} className="block rounded-full" style={{ width: '5px', height: '5px' }} />
            <span
              ref={(el) => { slotsRef.current[i].arrow = el; }}
              className="pointer-events-none absolute left-1/2 top-1/2 -mt-[3px] h-0 w-0 border-y-[3px] border-l-[5px] border-y-transparent"
              style={{ display: 'none', transformOrigin: '0 50%' }}
            />
            <span ref={(el) => { slotsRef.current[i].tag = el; }} className={BASE_TAG_CLS} style={{ left: '9px' }} />
          </div>
        ))}
      </div>
    );
  },
);
