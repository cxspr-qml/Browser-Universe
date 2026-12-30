import { applyPass15Preset } from '../engine/labBridge';
import type { LabEngineHost, LabPresetDef, LabTabId, Pass15LabHandle, Pass15PresetId } from './labTypes';
import {
  LAB_BADGE_CSS, LAB_BTN_BASE_CSS, LAB_DRAWER_CSS, LAB_GRID_CSS,
  LAB_ROOT_CSS, LAB_STATUS_CSS, LAB_TAB_BAR_CSS, LAB_TOGGLE_CSS, LAB_TOP_ROW_CSS, LAB_TOUR_CSS,
} from './pass15Styles';
import { mountTelemetryPill } from './pass15Telemetry';
import { FUTURE_BADGES, LAB_PRESETS, LAB_TABS } from './seedBank';

interface LabApi {
  goto: (id: Pass15PresetId) => string;
  list: () => readonly Pass15PresetId[];
  current: () => Pass15PresetId | null;
  tab: (id: LabTabId) => void;
  getPresetMeta: (id: Pass15PresetId) => LabPresetDef | undefined;
  triggerEscape: () => boolean;
  triggerWormholeTransit: () => boolean;
}

declare global {
  interface Window {
    __pass15Lab?: LabApi;
    __pass12Lab?: LabApi;
  }
}

export function mountPass15Lab(host: LabEngineHost): Pass15LabHandle {
  let current: Pass15PresetId | null = null;
  let activeTab: LabTabId = 'stars';
  let open = false;
  let disposed = false;
  let autoTimer: number | null = null;

  const root = document.createElement('div');
  root.setAttribute('data-pass15-lab', 'true');
  root.style.cssText = LAB_ROOT_CSS;

  const topRow = document.createElement('div');
  topRow.style.cssText = LAB_TOP_ROW_CSS;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'LAB ▸';
  toggle.style.cssText = LAB_TOGGLE_CSS;

  const pill = mountTelemetryPill(host);
  topRow.appendChild(toggle);
  topRow.appendChild(pill.el);

  const drawer = document.createElement('div');
  drawer.style.cssText = LAB_DRAWER_CSS;

  const status = document.createElement('div');
  status.style.cssText = LAB_STATUS_CSS;
  status.textContent = 'Master Seed Suite Ready';

  const tabBar = document.createElement('div');
  tabBar.style.cssText = LAB_TAB_BAR_CSS;
  const tabBtns = new Map<LabTabId, HTMLButtonElement>();

  const grid = document.createElement('div');
  grid.style.cssText = LAB_GRID_CSS;
  const presetBtns = new Map<Pass15PresetId, HTMLButtonElement>();

  const tourBar = document.createElement('div');
  tourBar.style.cssText = LAB_TOUR_CSS;

  const stopAuto = (): void => {
    if (autoTimer !== null) {
      window.clearInterval(autoTimer);
      autoTimer = null;
      autoBtn.textContent = 'Auto';
    }
  };

  const renderTab = (tabId: LabTabId): void => {
    activeTab = tabId;
    tabBtns.forEach((b, id) => {
      const on = id === tabId;
      b.style.borderColor = on ? '#3ce3f0' : 'rgba(148,184,208,0.28)';
      b.style.background = on ? 'rgba(18,86,110,0.9)' : 'rgba(10,20,34,0.82)';
      b.style.color = on ? '#ffffff' : '#9cc0da';
    });
    grid.innerHTML = '';
    presetBtns.clear();
    for (const p of LAB_PRESETS) {
      if (p.tab !== tabId) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = p.label;
      btn.setAttribute('data-lab-preset', p.id);
      const active = current === p.id;
      btn.style.cssText = `${LAB_BTN_BASE_CSS};border-color:${active ? '#3ce3f0' : 'rgba(148,184,208,0.28)'};background:${active ? 'rgba(18,86,110,0.9)' : 'rgba(12,24,42,0.84)'};color:${active ? '#fff' : '#cfe6f7'}`;
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => { e.stopPropagation(); stopAuto(); goto(p.id); });
      presetBtns.set(p.id, btn);
      grid.appendChild(btn);
    }
    for (const badge of FUTURE_BADGES) {
      if (badge.tab !== tabId) continue;
      const row = document.createElement('div');
      row.style.cssText = LAB_BADGE_CSS;
      const left = document.createElement('span');
      left.textContent = badge.label;
      const right = document.createElement('span');
      right.textContent = badge.note;
      row.appendChild(left);
      row.appendChild(right);
      grid.appendChild(row);
    }
  };

  const formatGalacticSuffix = (): string => {
    const tel = host.getTelemetry?.();
    const sys = host.getSystem();
    const region = tel?.region ?? sys.galactic?.region;
    const rCore = tel?.rCore ?? sys.galactic?.rCore;
    const voidFactor = tel?.voidFactor ?? sys.galactic?.voidFactor;
    const sStars = tel?.sStarCount ?? sys.coreCluster?.sStars.length ?? 0;
    if (!region) return '';
    const rText = rCore !== undefined ? ` r=${Math.round(rCore)}` : '';
    const vText = voidFactor !== undefined && voidFactor > 0.05 ? ` v=${voidFactor.toFixed(2)}` : '';
    const sText = sStars > 0 ? ` S=${sStars}` : '';
    return ` · ${region}${rText}${vText}${sText}`;
  };

  const goto = (id: Pass15PresetId): string => {
    if (disposed) return 'disposed';
    const def = LAB_PRESETS.find((p) => p.id === id);
    const label = applyPass15Preset(host, id);
    current = id;
    status.textContent = `${label}${formatGalacticSuffix()}`;
    if (def && def.tab !== activeTab) renderTab(def.tab);
    else presetBtns.forEach((b, k) => {
      const on = k === id;
      b.style.borderColor = on ? '#3ce3f0' : 'rgba(148,184,208,0.28)';
      b.style.background = on ? 'rgba(18,86,110,0.9)' : 'rgba(12,24,42,0.84)';
      b.style.color = on ? '#fff' : '#cfe6f7';
    });
    return label;
  };

  const stepTour = (dir: 1 | -1): void => {
    const idx = current ? LAB_PRESETS.findIndex((p) => p.id === current) : -1;
    const next = (idx + dir + LAB_PRESETS.length) % LAB_PRESETS.length;
    goto(LAB_PRESETS[next].id);
  };

  for (const t of LAB_TABS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t.label;
    b.setAttribute('data-lab-tab', t.id);
    b.style.cssText = `${LAB_BTN_BASE_CSS};padding:3px 6px;font-weight:700;`;
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); renderTab(t.id); });
    tabBtns.set(t.id, b);
    tabBar.appendChild(b);
  }

  const mkTourBtn = (txt: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = txt;
    b.style.cssText = `${LAB_BTN_BASE_CSS};text-align:center;flex:1;padding:3px 4px;`;
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return b;
  };

  const prevBtn = mkTourBtn('Prev', () => { stopAuto(); stepTour(-1); });
  const nextBtn = mkTourBtn('Next', () => { stopAuto(); stepTour(1); });
  const autoBtn = mkTourBtn('Auto', () => {
    if (autoTimer !== null) stopAuto();
    else {
      autoBtn.textContent = 'Stop';
      stepTour(1);
      autoTimer = window.setInterval(() => stepTour(1), 3500);
    }
  });
  tourBar.appendChild(prevBtn);
  tourBar.appendChild(nextBtn);
  tourBar.appendChild(autoBtn);

  const onToggle = (e: MouseEvent): void => {
    e.stopPropagation();
    open = !open;
    drawer.style.display = open ? 'flex' : 'none';
    toggle.textContent = open ? 'LAB ▾' : 'LAB ▸';
  };
  const stopProp = (e: PointerEvent): void => e.stopPropagation();
  toggle.addEventListener('pointerdown', stopProp);
  toggle.addEventListener('click', onToggle);

  drawer.appendChild(status);
  drawer.appendChild(tabBar);
  drawer.appendChild(grid);
  drawer.appendChild(tourBar);
  root.appendChild(topRow);
  root.appendChild(drawer);
  document.body.appendChild(root);
  renderTab('stars');

  const api: LabApi = {
    goto,
    list: () => LAB_PRESETS.map((p) => p.id),
    current: () => current,
    tab: renderTab,
    getPresetMeta: (id) => LAB_PRESETS.find((p) => p.id === id),
    triggerEscape: () => host.triggerEscape?.() ?? false,
    triggerWormholeTransit: () => host.triggerWormholeTransit?.() ?? false,
  };
  window.__pass15Lab = api;
  window.__pass12Lab = api;

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stopAuto();
      toggle.removeEventListener('pointerdown', stopProp);
      toggle.removeEventListener('click', onToggle);
      pill.dispose();
      root.remove();
      delete window.__pass15Lab;
      delete window.__pass12Lab;
    },
  };
}
