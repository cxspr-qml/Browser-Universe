import { applyPass12Preset, PASS12_PRESETS, type LabEngineHost, type Pass12PresetId } from '../engine/labBridge';

export interface Pass12LabHandle {
  dispose: () => void;
}

declare global {
  interface Window {
    __pass12Lab?: {
      goto: (id: Pass12PresetId) => string;
      list: () => readonly Pass12PresetId[];
      current: () => Pass12PresetId | null;
    };
  }
}

export function mountPass12Lab(host: LabEngineHost): Pass12LabHandle {
  let current: Pass12PresetId | null = null;
  let open = false;
  let disposed = false;

  const root = document.createElement('div');
  root.setAttribute('data-pass12-lab', 'true');
  root.style.cssText = [
    'position:fixed',
    'top:max(8px,env(safe-area-inset-top))',
    'left:max(8px,env(safe-area-inset-left))',
    'z-index:40',
    'font-family:ui-monospace,SFMono-Regular,Menlo,monospace',
    'font-size:11px',
    'color:#e2f4ff',
    'pointer-events:auto',
  ].join(';');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'LAB ▸';
  toggle.style.cssText = [
    'padding:4px 9px',
    'border-radius:6px',
    'border:1px solid rgba(56,227,240,0.55)',
    'background:rgba(4,12,24,0.86)',
    'color:#3ce3f0',
    'font-weight:700',
    'letter-spacing:0.12em',
    'cursor:pointer',
    'backdrop-filter:blur(6px)',
  ].join(';');

  const drawer = document.createElement('div');
  drawer.style.cssText = [
    'display:none',
    'margin-top:6px',
    'padding:6px',
    'border-radius:8px',
    'border:1px solid rgba(56,227,240,0.35)',
    'background:rgba(4,10,22,0.9)',
    'width:196px',
    'max-height:56vh',
    'overflow-y:auto',
    'gap:4px',
    'grid-template-columns:1fr 1fr',
  ].join(';');

  const status = document.createElement('div');
  status.style.cssText = [
    'grid-column:1 / -1',
    'padding:2px 4px',
    'font-size:9.5px',
    'color:#94b8d0',
    'border-bottom:1px solid rgba(148,184,208,0.2)',
    'margin-bottom:2px',
  ].join(';');
  status.textContent = 'Pass 12 QA Ready';
  drawer.appendChild(status);

  const buttons = new Map<Pass12PresetId, HTMLButtonElement>();
  const goto = (id: Pass12PresetId): string => {
    if (disposed) return 'disposed';
    const label = applyPass12Preset(host, id);
    current = id;
    status.textContent = label;
    buttons.forEach((btn, key) => {
      const active = key === id;
      btn.style.borderColor = active ? '#3ce3f0' : 'rgba(148,184,208,0.28)';
      btn.style.background = active ? 'rgba(18,86,110,0.88)' : 'rgba(12,24,42,0.82)';
      btn.style.color = active ? '#ffffff' : '#cfe6f7';
    });
    return label;
  };

  for (const preset of PASS12_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = preset.label;
    btn.setAttribute('data-lab-preset', preset.id);
    btn.style.cssText = [
      'padding:4px 5px',
      'border-radius:4px',
      'border:1px solid rgba(148,184,208,0.28)',
      'background:rgba(12,24,42,0.82)',
      'color:#cfe6f7',
      'font-size:10px',
      'text-align:left',
      'cursor:pointer',
      'white-space:nowrap',
      'overflow:hidden',
      'text-overflow:ellipsis',
    ].join(';');
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      goto(preset.id);
    });
    buttons.set(preset.id, btn);
    drawer.appendChild(btn);
  }

  const onToggle = (e: MouseEvent): void => {
    e.stopPropagation();
    open = !open;
    drawer.style.display = open ? 'grid' : 'none';
    toggle.textContent = open ? 'LAB ▾' : 'LAB ▸';
  };
  const stopProp = (e: PointerEvent): void => e.stopPropagation();
  toggle.addEventListener('pointerdown', stopProp);
  toggle.addEventListener('click', onToggle);

  root.appendChild(toggle);
  root.appendChild(drawer);
  document.body.appendChild(root);

  window.__pass12Lab = {
    goto,
    list: () => PASS12_PRESETS.map((p) => p.id),
    current: () => current,
  };

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      toggle.removeEventListener('pointerdown', stopProp);
      toggle.removeEventListener('click', onToggle);
      root.remove();
      delete window.__pass12Lab;
    },
  };
}
