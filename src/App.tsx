import { useEffect, useRef, useState } from 'react';
import { MinimalControls } from './components/MinimalControls';
import type { InputController } from './engine/InputController';
import { UniverseEngine } from './engine/UniverseEngine';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [input, setInput] = useState<InputController | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new UniverseEngine(canvas);
    setInput(engine.input);

    return () => {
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
      <MinimalControls input={input} />
    </main>
  );
}
