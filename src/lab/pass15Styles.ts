export const LAB_ROOT_CSS = [
  'position:fixed',
  'top:max(8px,env(safe-area-inset-top))',
  'left:max(8px,env(safe-area-inset-left))',
  'z-index:40',
  'font-family:ui-monospace,SFMono-Regular,Menlo,monospace',
  'font-size:11px',
  'color:#e2f4ff',
  'pointer-events:auto',
  'display:flex',
  'flex-direction:column',
  'align-items:flex-start',
  'gap:5px',
].join(';');

export const LAB_TOP_ROW_CSS = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';

export const LAB_TOGGLE_CSS = [
  'padding:4px 9px',
  'border-radius:6px',
  'border:1px solid rgba(56,227,240,0.55)',
  'background:rgba(4,12,24,0.88)',
  'color:#3ce3f0',
  'font-weight:700',
  'letter-spacing:0.1em',
  'cursor:pointer',
  'backdrop-filter:blur(6px)',
].join(';');

export const LAB_PILL_CSS = [
  'padding:3px 7px',
  'border-radius:5px',
  'border:1px solid rgba(148,184,208,0.32)',
  'background:rgba(4,12,24,0.82)',
  'color:#cbe8fb',
  'font-size:10px',
  'line-height:1.2',
  'font-variant-numeric:tabular-nums',
  'white-space:nowrap',
].join(';');

export const LAB_DRAWER_CSS = [
  'display:none',
  'flex-direction:column',
  'gap:6px',
  'padding:7px',
  'border-radius:8px',
  'border:1px solid rgba(56,227,240,0.35)',
  'background:rgba(4,10,22,0.92)',
  'width:min(286px,calc(100vw - 16px))',
  'max-height:58vh',
  'overflow-y:auto',
].join(';');

export const LAB_TAB_BAR_CSS = 'display:flex;gap:3px;flex-wrap:wrap;';
export const LAB_GRID_CSS = 'display:grid;grid-template-columns:1fr 1fr;gap:4px;';
export const LAB_TOUR_CSS = 'display:flex;gap:4px;align-items:center;border-top:1px solid rgba(148,184,208,0.2);padding-top:5px;';
export const LAB_STATUS_CSS = 'font-size:10px;color:#94b8d0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
export const LAB_BADGE_CSS = [
  'grid-column:1 / -1',
  'padding:3px 5px',
  'border-radius:4px',
  'border:1px dashed rgba(245,158,11,0.45)',
  'background:rgba(48,28,6,0.52)',
  'color:#fcd34d',
  'font-size:9.5px',
  'display:flex',
  'justify-content:space-between',
  'gap:6px',
].join(';');

export const LAB_BTN_BASE_CSS = [
  'padding:4px 6px',
  'border-radius:4px',
  'border:1px solid rgba(148,184,208,0.28)',
  'background:rgba(12,24,42,0.84)',
  'color:#cfe6f7',
  'font-size:10px',
  'text-align:left',
  'cursor:pointer',
  'white-space:nowrap',
  'overflow:hidden',
  'text-overflow:ellipsis',
].join(';');
