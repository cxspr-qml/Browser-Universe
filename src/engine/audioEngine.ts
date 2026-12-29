interface WebKitWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private loopSource: AudioBufferSourceNode | null = null;
  private thrusterFilter: BiquadFilterNode | null = null;
  private thrusterGain: GainNode | null = null;
  private gravFilter: BiquadFilterNode | null = null;
  private gravGain: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private lastThrottle = -1;
  private lastGrav = -1;
  private lastSurge = false;
  private lastAsteroidImpactTime = -1;
  private lastMicroImpactTime = -1;
  private lastThunderTime = -10;
  private disposed = false;

  unlock(): void {
    if (this.disposed || typeof window === 'undefined') return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtor = window.AudioContext ?? (window as WebKitWindow).webkitAudioContext;
    if (!AudioCtor) return;
    let ctx: AudioContext;
    try { ctx = new AudioCtor(); } catch { return; }

    const master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);

    // Single reusable 1-second white-noise buffer shared across all procedural SFX and loops.
    const length = Math.max(1, ctx.sampleRate);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x5f3759df;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      data[i] = ((seed >>> 0) / 0xffffffff) * 2 - 1;
    }

    const loop = ctx.createBufferSource();
    loop.buffer = buffer;
    loop.loop = true;

    const thrusterFilter = ctx.createBiquadFilter();
    thrusterFilter.type = 'lowpass'; thrusterFilter.frequency.value = 140; thrusterFilter.Q.value = 0.7;
    const thrusterGain = ctx.createGain();
    thrusterGain.gain.value = 0;
    loop.connect(thrusterFilter); thrusterFilter.connect(thrusterGain); thrusterGain.connect(master);

    const gravFilter = ctx.createBiquadFilter();
    gravFilter.type = 'lowpass'; gravFilter.frequency.value = 52; gravFilter.Q.value = 1.8;
    const gravGain = ctx.createGain();
    gravGain.gain.value = 0;
    loop.connect(gravFilter); gravFilter.connect(gravGain); gravGain.connect(master);

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine'; subOsc.frequency.value = 38;
    const subGain = ctx.createGain();
    subGain.gain.value = 0;
    subOsc.connect(subGain); subGain.connect(master);

    try { loop.start(0); subOsc.start(0); } catch { void ctx.close().catch(() => {}); return; }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

    this.ctx = ctx; this.masterGain = master; this.noiseBuffer = buffer; this.loopSource = loop;
    this.thrusterFilter = thrusterFilter; this.thrusterGain = thrusterGain;
    this.gravFilter = gravFilter; this.gravGain = gravGain;
    this.subOsc = subOsc; this.subGain = subGain;
  }

  private playBurst(fStart: number, fPeak: number, fEnd: number, q: number, peak: number, dur: number, offset = 0): void {
    this.unlock();
    const ctx = this.ctx; const master = this.masterGain; const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.setValueAtTime(q, now);
    bp.frequency.setValueAtTime(fStart, now);
    if (fPeak !== fStart) bp.frequency.exponentialRampToValueAtTime(fPeak, now + dur * 0.25);
    if (fEnd !== fPeak) bp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.07, dur * 0.15));
    gain.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    src.connect(bp); bp.connect(gain); gain.connect(master);
    src.start(now, offset % 0.8);
    src.stop(now + dur + 0.04);
  }

  private playTone(f0: number, f1: number, peak: number, dur: number): void {
    const ctx = this.ctx; const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + dur * 0.85);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.02, dur * 0.1));
    gain.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    osc.connect(gain); gain.connect(master);
    osc.start(now); osc.stop(now + dur + 0.03);
  }

  playClick(accent = false): void {
    this.playBurst(accent ? 2200 : 1250, accent ? 2200 : 1250, accent ? 1600 : 900, accent ? 3.2 : 2.0, accent ? 0.22 : 0.14, accent ? 0.045 : 0.032, (this.ctx?.currentTime ?? 0) * 0.37);
  }

  playDetent(index: number): void {
    const idx = Math.max(0, Math.min(5, Math.round(index)));
    const f = 900 + idx * 280;
    this.playBurst(f, f, f * 0.78, 4.5, idx === 5 ? 0.26 : 0.17, 0.028, idx * 0.13);
  }

  playSurgeArm(): void {
    this.playTone(660, 990, 0.11, 0.28);
  }

  playSurgeFire(): void {
    this.playBurst(220, 1900, 180, 1.4, 0.45, 1.25, 0);
    this.playTone(115, 34, 0.28, 0.6);
  }

  playWarp(): void {
    this.playBurst(180, 1400, 260, 2.0, 0.28, 2.3, 0.2);
  }

  playAsteroidImpact(): void {
    this.unlock();
    const ctx = this.ctx; const master = this.masterGain; const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - this.lastAsteroidImpactTime < 0.18) return;
    this.lastAsteroidImpactTime = now;

    // 1. Sub-thump hull punch: 95 -> 28 Hz triangle pitch sweep.
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.26);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0005, now);
    subGain.gain.linearRampToValueAtTime(0.36, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.30);
    osc.connect(subGain); subGain.connect(master);
    osc.start(now); osc.stop(now + 0.33);

    // 2. High-energy crack burst (3.2 - 4.8 kHz bandpass) reusing shared noise buffer.
    const crackFreq = 3200 + (((now * 913.7) % 1 + 1) % 1) * 1600;
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = buffer; crackSrc.loop = true;
    const crackBp = ctx.createBiquadFilter();
    crackBp.type = 'bandpass'; crackBp.Q.setValueAtTime(1.6, now);
    crackBp.frequency.setValueAtTime(crackFreq, now);
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.0005, now);
    crackGain.gain.linearRampToValueAtTime(0.30, now + 0.006);
    crackGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.095);
    crackSrc.connect(crackBp); crackBp.connect(crackGain); crackGain.connect(master);
    crackSrc.start(now, (now * 0.29) % 0.8); crackSrc.stop(now + 0.12);

    // 3. Gravel debris noise tail (1.1 kHz filtered) reusing shared noise buffer.
    const gravelSrc = ctx.createBufferSource();
    gravelSrc.buffer = buffer; gravelSrc.loop = true;
    const gravelBp = ctx.createBiquadFilter();
    gravelBp.type = 'bandpass'; gravelBp.Q.setValueAtTime(1.05, now);
    gravelBp.frequency.setValueAtTime(1100, now);
    gravelBp.frequency.exponentialRampToValueAtTime(520, now + 0.42);
    const gravelGain = ctx.createGain();
    gravelGain.gain.setValueAtTime(0.0005, now + 0.015);
    gravelGain.gain.linearRampToValueAtTime(0.18, now + 0.055);
    gravelGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.44);
    gravelSrc.connect(gravelBp); gravelBp.connect(gravelGain); gravelGain.connect(master);
    gravelSrc.start(now + 0.015, (now * 0.53) % 0.8); gravelSrc.stop(now + 0.48);
  }

  playMicroImpact(): void {
    const ctx = this.ctx; const master = this.masterGain; const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - this.lastMicroImpactTime < 0.09) return;
    this.lastMicroImpactTime = now;

    const src = ctx.createBufferSource();
    src.buffer = buffer; src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.setValueAtTime(3.6, now);
    bp.frequency.setValueAtTime(4600 + (((now * 617.3) % 1 + 1) % 1) * 3200, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.024);
    src.connect(bp); bp.connect(gain); gain.connect(master);
    src.start(now, (now * 0.43) % 0.8); src.stop(now + 0.04);
  }

  playThunder(delayS: number, intensity: number): void {
    const ctx = this.ctx; const master = this.masterGain; const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - this.lastThunderTime < 1.2) return;
    this.lastThunderTime = now;

    const d = Number.isFinite(delayS) ? Math.max(0, Math.min(4.0, delayS)) : 0;
    const amp = Number.isFinite(intensity) ? Math.max(0.1, Math.min(1.0, intensity)) : 0.5;
    const t0 = now + d;
    const offset = (((now * 0.37) % 0.8) + 0.8) % 0.8;

    // Lowpass rumble sweep (180 -> 42 Hz) reusing shared 1s noise buffer.
    const rumbleDur = 1.8 + amp * 1.1;
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = buffer; rumbleSrc.loop = true;
    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = 'lowpass'; rumbleLp.Q.setValueAtTime(1.1, t0);
    rumbleLp.frequency.setValueAtTime(180, t0);
    rumbleLp.frequency.exponentialRampToValueAtTime(42, t0 + rumbleDur);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.0005, t0);
    rumbleGain.gain.linearRampToValueAtTime(0.32 * amp, t0 + 0.08);
    rumbleGain.gain.exponentialRampToValueAtTime(0.0005, t0 + rumbleDur);
    rumbleSrc.connect(rumbleLp); rumbleLp.connect(rumbleGain); rumbleGain.connect(master);
    rumbleSrc.start(t0, offset); rumbleSrc.stop(t0 + rumbleDur + 0.06);

    // Soft rolling crackle tail scaled by storm flash intensity.
    const tailDur = 1.2 + amp * 0.9;
    const crackleSrc = ctx.createBufferSource();
    crackleSrc.buffer = buffer; crackleSrc.loop = true;
    const crackleBp = ctx.createBiquadFilter();
    crackleBp.type = 'bandpass'; crackleBp.Q.setValueAtTime(0.8, t0);
    crackleBp.frequency.setValueAtTime(720, t0);
    crackleBp.frequency.exponentialRampToValueAtTime(190, t0 + tailDur);
    const crackleGain = ctx.createGain();
    crackleGain.gain.setValueAtTime(0.0005, t0);
    crackleGain.gain.linearRampToValueAtTime(0.11 * amp, t0 + 0.045);
    crackleGain.gain.linearRampToValueAtTime(0.055 * amp, t0 + 0.35);
    crackleGain.gain.exponentialRampToValueAtTime(0.0005, t0 + tailDur);
    crackleSrc.connect(crackleBp); crackleBp.connect(crackleGain); crackleGain.connect(master);
    crackleSrc.start(t0, (offset + 0.31) % 0.8); crackleSrc.stop(t0 + tailDur + 0.06);
  }

  update(throttle: number, engineOn: boolean, gravG: number, surgeActive: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (!this.thrusterFilter || !this.thrusterGain || !this.gravFilter || !this.gravGain || !this.subOsc || !this.subGain) return;
    const effT = surgeActive ? 1.0 : (engineOn && Number.isFinite(throttle) ? Math.max(0, Math.min(0.99, throttle)) / 0.99 : 0);
    const effG = Number.isFinite(gravG) ? Math.max(0, Math.min(1, gravG / 14.0)) : 0;
    if (Math.abs(effT - this.lastThrottle) < 0.004 && Math.abs(effG - this.lastGrav) < 0.004 && surgeActive === this.lastSurge) return;
    this.lastThrottle = effT; this.lastGrav = effG; this.lastSurge = surgeActive;
    const now = ctx.currentTime;
    this.thrusterFilter.frequency.setTargetAtTime(120 + effT * 860, now, 0.08);
    this.thrusterGain.gain.setTargetAtTime(effT > 0 ? 0.015 + effT * 0.085 : 0, now, 0.08);
    this.gravFilter.frequency.setTargetAtTime(46 + effG * 52, now, 0.12);
    this.gravGain.gain.setTargetAtTime(effG * effG * 0.24, now, 0.12);
    this.subOsc.frequency.setTargetAtTime(34 + effG * 22, now, 0.12);
    this.subGain.gain.setTargetAtTime(effG * 0.075, now, 0.12);
  }

  dispose(): void {
    this.disposed = true;
    try { this.loopSource?.stop(); } catch { /* already stopped */ }
    try { this.subOsc?.stop(); } catch { /* already stopped */ }
    this.loopSource?.disconnect(); this.thrusterFilter?.disconnect(); this.thrusterGain?.disconnect();
    this.gravFilter?.disconnect(); this.gravGain?.disconnect();
    this.subOsc?.disconnect(); this.subGain?.disconnect(); this.masterGain?.disconnect();
    if (this.ctx) void this.ctx.close().catch(() => {});
    this.ctx = null; this.masterGain = null; this.noiseBuffer = null; this.loopSource = null;
    this.thrusterFilter = null; this.thrusterGain = null;
    this.gravFilter = null; this.gravGain = null;
    this.subOsc = null; this.subGain = null;
  }
}
