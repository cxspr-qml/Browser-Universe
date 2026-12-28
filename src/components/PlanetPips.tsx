import { forwardRef, useImperativeHandle, useRef } from 'react';

export interface PlanetPipItem {
  x: number;
  y: number;
  color: string;
  label: string;
  dist: string;
  offscreen: boolean;
  active: boolean;
}

export interface PlanetPipsHandle {
  update: (items: readonly PlanetPipItem[], visible: boolean) => void;
}

interface PlanetPipsProps {
  defaultVisible?: boolean;
}

interface PipSlotRefs {
  root: HTMLDivElement | null;
  dot: HTMLSpanElement | null;
  arrow: HTMLSpanElement | null;
  tag: HTMLSpanElement | null;
}

const MAX_PIPS = 10;
const PAD_X = 22;
const PAD_TOP = 30;
const PAD_BOTTOM_MOBILE = 178;
const PAD_BOTTOM_WIDE = 148;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export const PlanetPips = forwardRef<PlanetPipsHandle, PlanetPipsProps>(
  function PlanetPips({ defaultVisible = true }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const slotsRef = useRef<PipSlotRefs[]>(
      Array.from({ length: MAX_PIPS }, () => ({ root: null, dot: null, arrow: null, tag: null })),
    );

    useImperativeHandle(ref, () => ({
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
        const cx = vw * 0.5;
        const cy = vh * 0.45;
        const count = Math.min(MAX_PIPS, items.length);

        for (let i = 0; i < MAX_PIPS; i++) {
          const slot = slotsRef.current[i];
          const root = slot.root;
          if (!root) continue;
          if (i >= count) {
            if (root.style.display !== 'none') root.style.display = 'none';
            continue;
          }

          const item = items[i];
          if (root.style.display !== 'flex') root.style.display = 'flex';
          const sx = clamp(item.x, PAD_X, maxX);
          const sy = clamp(item.y, PAD_TOP, maxY);
          root.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%)`;
          root.style.opacity = item.active ? '0.84' : item.offscreen ? '0.36' : '0.52';

          if (slot.dot) {
            const sz = item.active ? '7px' : '5px';
            slot.dot.style.width = sz;
            slot.dot.style.height = sz;
            slot.dot.style.backgroundColor = item.color;
            slot.dot.style.boxShadow = item.active
              ? `0 0 0 1px rgba(125,211,252,0.85),0 0 8px ${item.color}`
              : '0 0 0 1px rgba(15,23,42,0.7)';
          }

          if (slot.arrow) {
            if (item.offscreen) {
              const ang = Math.atan2(item.y - cy, item.x - cx);
              slot.arrow.style.display = 'block';
              slot.arrow.style.borderLeftColor = item.color;
              slot.arrow.style.transform = `rotate(${ang.toFixed(3)}rad) translateX(7px)`;
            } else {
              slot.arrow.style.display = 'none';
            }
          }

          if (slot.tag) {
            const text = item.active || !item.offscreen ? `${item.label} ${item.dist}` : item.label;
            if (slot.tag.textContent !== text) slot.tag.textContent = text;
            slot.tag.style.color = item.active ? '#e0f2fe' : 'rgba(203,213,225,0.72)';
            slot.tag.style.display = item.active || vw >= 420 || !item.offscreen ? 'block' : 'none';
            // Flip tag inward near the right edge so labels stay inside safe bounds.
            const flip = sx > vw - 86;
            slot.tag.style.left = flip ? 'auto' : '9px';
            slot.tag.style.right = flip ? '9px' : 'auto';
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
            <span
              ref={(el) => { slotsRef.current[i].tag = el; }}
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap font-mono text-[8px] font-semibold tracking-wide drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
              style={{ left: '9px' }}
            />
          </div>
        ))}
      </div>
    );
  },
);
