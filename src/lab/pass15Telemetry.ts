import type { LabEngineHost } from './labTypes';
import { LAB_PILL_CSS } from './pass15Styles';

export interface TelemetryPillHandle {
  readonly el: HTMLDivElement;
  dispose: () => void;
}

export function mountTelemetryPill(host: LabEngineHost): TelemetryPillHandle {
  const el = document.createElement('div');
  el.setAttribute('data-lab-telemetry', 'true');
  el.style.cssText = LAB_PILL_CSS;
  el.textContent = 'FPS -- · DPR -- · β 0.00';

  let lastTs = performance.now();
  let rafFrames = 0;
  let smoothFps = 0;
  let disposed = false;

  const update = (): void => {
    if (disposed) return;
    const now = performance.now();
    const dtMs = Math.max(1, now - lastTs);
    lastTs = now;
    const fps = rafFrames > 0 ? Math.min(240, (rafFrames * 1000) / dtMs) : 0;
    rafFrames = 0;
    smoothFps = smoothFps === 0 ? fps : smoothFps * 0.65 + fps * 0.35;

    const tel = host.getTelemetry?.();
    if (tel) {
      el.textContent =
        `${Math.round(tel.fps || smoothFps)}fps · ${tel.frameMs.toFixed(1)}ms · ` +
        `DPR ${tel.dpr.toFixed(2)} · β ${tel.beta.toFixed(2)} · hR ${tel.starHR.toFixed(3)} · ` +
        `cd ${tel.cockpitDraws} sd ${tel.spaceDraws}`;
    } else {
      const s = host.getState();
      el.textContent =
        `${Math.round(smoothFps)}fps · β ${s.beta.toFixed(2)} · ` +
        `alt ${Math.round(s.altToSurface)} · ${s.biomeName || s.surfacePhase}`;
    }
  };

  let rafId = 0;
  const countRaf = (): void => {
    if (disposed) return;
    rafFrames++;
    rafId = requestAnimationFrame(countRaf);
  };
  rafId = requestAnimationFrame(countRaf);
  const timerId = window.setInterval(update, 250);
  update();

  return {
    el,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      window.clearInterval(timerId);
      cancelAnimationFrame(rafId);
      el.remove();
    },
  };
}
