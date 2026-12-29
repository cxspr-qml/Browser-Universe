import { useEffect, useRef, useState } from 'react';
import { GravityWellHud, type GravityWellHudHandle } from './components/GravityWellHud';
import { MinimalControls } from './components/MinimalControls';
import { PlanetPips, type PlanetPipsHandle } from './components/PlanetPips';
import type { ThrustLeverHandle } from './components/ThrustLever';
import type { InputController } from './engine/InputController';
import { UniverseEngine } from './engine/UniverseEngine';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const pipsRef = useRef<PlanetPipsHandle | null>(null);
  const gravHudRef = useRef<GravityWellHudHandle | null>(null);
  const leverRef = useRef<ThrustLeverHandle | null>(null);
  const engineRef = useRef<UniverseEngine | null>(null);
  const [input, setInput] = useState<InputController | null>(null);
  const [pipsEnabled, setPipsEnabled] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new UniverseEngine(canvas, flashRef.current);
    engineRef.current = engine;
    engine.setPipsHandle(pipsRef.current);
    engine.setGravityHudHandle(gravHudRef.current);
    engine.setLeverHandle(leverRef.current);
    setInput(engine.input);
    const unsubPips = engine.input.onPipsToggle((enabled) => setPipsEnabled(enabled));

    return () => {
      unsubPips();
      engine.setPipsHandle(null);
      engine.setGravityHudHandle(null);
      engine.setLeverHandle(null);
      engineRef.current = null;
      setInput(null);
      engine.dispose();
    };
  }, []);

  return (
    <main className="relative h-[100dvh] w-screen overflow-hidden bg-[#050810] touch-none">
      <canvas
        ref={canvasRef}
        data-testid="universe-canvas"
        aria-label="Aether Drift 3D universe cockpit viewport"
        className="block h-full w-full touch-none"
      />
      <div
        ref={flashRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[5] opacity-0"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.98) 0%, rgba(110,235,255,0.82) 34%, rgba(18,30,72,0.0) 78%)',
        }}
      />
      <PlanetPips ref={pipsRef} defaultVisible={pipsEnabled} />
      <GravityWellHud ref={gravHudRef} />
      <MinimalControls
        input={input}
        pipsEnabled={pipsEnabled}
        leverRef={leverRef}
        onTogglePips={() => engineRef.current?.input.togglePips()}
        onAudioUnlock={() => engineRef.current?.unlockAudio()}
      />
    </main>
  );
}
