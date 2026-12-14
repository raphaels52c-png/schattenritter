import type { SurfaceType } from './types';

export type BgmZone =
  | 'title'
  | 'intro_village'
  | 'intro_storm'
  | 'village'
  | 'forest'
  | 'city'
  | 'finale';

export type VoicePersona = 'narrator' | 'mother' | 'father' | 'intruder' | 'kael' | 'npc';

interface ZonePalette {
  tempoMs: number;
  bassNotes: number[];
  leadNotes: number[];
  padChord: number[];
  waveLead: OscillatorType;
  waveBass: OscillatorType;
  filterHz: number;
  padGain: number;
  windLevel: number;
  rainLevel: number;
}

const ZONE_PALETTES: Record<BgmZone | 'combat', ZonePalette> = {
  title: {
    tempoMs: 420,
    bassNotes: [73.42, 73.42, 65.41, 55.0],
    leadNotes: [293.66, 0, 349.23, 329.63, 293.66, 0, 440.0, 392.0],
    padChord: [146.83, 220.0, 349.23],
    waveLead: 'triangle',
    waveBass: 'sawtooth',
    filterHz: 780,
    padGain: 0.08,
    windLevel: 0.04,
    rainLevel: 0,
  },
  intro_village: {
    tempoMs: 360,
    bassNotes: [98.0, 82.41, 73.42, 82.41],
    leadNotes: [392.0, 440.0, 493.88, 587.33, 493.88, 440.0, 392.0, 0],
    padChord: [196.0, 246.94, 392.0],
    waveLead: 'sine',
    waveBass: 'triangle',
    filterHz: 1100,
    padGain: 0.06,
    windLevel: 0.01,
    rainLevel: 0,
  },
  intro_storm: {
    tempoMs: 260,
    bassNotes: [55.0, 55.0, 51.91, 49.0],
    leadNotes: [220.0, 0, 0, 233.08, 0, 207.65, 0, 0],
    padChord: [110.0, 155.56, 207.65],
    waveLead: 'sawtooth',
    waveBass: 'sawtooth',
    filterHz: 520,
    padGain: 0.07,
    windLevel: 0.11,
    rainLevel: 0.22,
  },
  village: {
    tempoMs: 400,
    bassNotes: [110.0, 87.31, 98.0, 82.41],
    leadNotes: [440.0, 523.25, 493.88, 392.0, 440.0, 0, 329.63, 0],
    padChord: [220.0, 261.63, 329.63],
    waveLead: 'sine',
    waveBass: 'triangle',
    filterHz: 960,
    padGain: 0.055,
    windLevel: 0.02,
    rainLevel: 0,
  },
  forest: {
    tempoMs: 380,
    bassNotes: [69.3, 69.3, 65.41, 61.74],
    leadNotes: [277.18, 0, 0, 293.66, 0, 261.63, 0, 246.94],
    padChord: [138.59, 207.65, 293.66],
    waveLead: 'sine',
    waveBass: 'sawtooth',
    filterHz: 580,
    padGain: 0.075,
    windLevel: 0.09,
    rainLevel: 0,
  },
  city: {
    tempoMs: 320,
    bassNotes: [73.42, 73.42, 87.31, 98.0],
    leadNotes: [293.66, 440.0, 587.33, 523.25, 440.0, 493.88, 587.33, 659.25],
    padChord: [146.83, 220.0, 293.66],
    waveLead: 'triangle',
    waveBass: 'sawtooth',
    filterHz: 1450,
    padGain: 0.08,
    windLevel: 0.015,
    rainLevel: 0,
  },
  finale: {
    tempoMs: 300,
    bassNotes: [73.42, 87.31, 98.0, 110.0],
    leadNotes: [293.66, 369.99, 440.0, 587.33, 587.33, 659.25, 739.99, 880.0],
    padChord: [146.83, 220.0, 369.99],
    waveLead: 'sawtooth',
    waveBass: 'sawtooth',
    filterHz: 1800,
    padGain: 0.09,
    windLevel: 0.02,
    rainLevel: 0,
  },
  combat: {
    tempoMs: 165,
    bassNotes: [73.42, 73.42, 87.31, 73.42, 98.0, 73.42, 65.41, 82.41],
    leadNotes: [293.66, 349.23, 440.0, 587.33, 523.25, 440.0, 349.23, 392.0],
    padChord: [146.83, 220.0, 293.66],
    waveLead: 'sawtooth',
    waveBass: 'sawtooth',
    filterHz: 1650,
    padGain: 0.075,
    windLevel: 0.01,
    rainLevel: 0,
  },
};

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private windSource: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private padOscs: OscillatorNode[] = [];
  private padGain: GainNode | null = null;

  private muted = false;
  private volume = 0.72;
  private activeZone: BgmZone = 'title';
  private combatActive = false;
  private stepIdx = 0;
  private lastStepTime = 0;
  private seqTimer: number | null = null;
  private cachedVoices: SpeechSynthesisVoice[] = [];
  private lastFootstepMs = 0;
  private lastGruntMs = 0;
  private disposed = false;

  public unlock(): void {
    if (this.disposed) return;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();

        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = 0.36;

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.85;

        this.bgmGain.connect(comp);
        this.sfxGain.connect(comp);
        comp.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.noiseBuffer = this.buildWhiteNoiseBuffer(this.ctx, 2.2);
        this.initAmbientBed();
        this.startSequencer();
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window && this.cachedVoices.length === 0) {
        this.cachedVoices = window.speechSynthesis.getVoices();
        window.speechSynthesis.onvoiceschanged = () => {
          this.cachedVoices = window.speechSynthesis.getVoices();
        };
      }
    } catch {
      // Browser without Web Audio support
    }
  }

  private buildWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private initAmbientBed(): void {
    if (!this.ctx || !this.bgmGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Modulated wind
    this.windSource = this.ctx.createBufferSource();
    this.windSource.buffer = this.noiseBuffer;
    this.windSource.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 3.2;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.02;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.bgmGain);
    this.windSource.start(now);

    // Rain loop
    this.rainSource = this.ctx.createBufferSource();
    this.rainSource.buffer = this.noiseBuffer;
    this.rainSource.loop = true;
    const rainFilter = this.ctx.createBiquadFilter();
    rainFilter.type = 'highpass';
    rainFilter.frequency.value = 1400;
    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rainSource.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.bgmGain);
    this.rainSource.start(now);

    // Sustained warm/dark atmospheric chord pad
    this.padGain = this.ctx.createGain();
    this.padGain.gain.value = 0.05;
    const padFilter = this.ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 540;
    this.padGain.connect(padFilter);
    padFilter.connect(this.bgmGain);

    const pal = ZONE_PALETTES[this.activeZone];
    for (let i = 0; i < 3; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.value = pal.padChord[i] ?? 220;
      osc.connect(this.padGain);
      osc.start(now);
      this.padOscs.push(osc);
    }
    this.applyAtmosphereToBed();
  }

  private applyAtmosphereToBed(): void {
    if (!this.ctx) return;
    const pal = this.combatActive ? ZONE_PALETTES.combat : ZONE_PALETTES[this.activeZone];
    const now = this.ctx.currentTime;
    this.padOscs.forEach((osc, i) => {
      const targetFreq = pal.padChord[i] ?? 220;
      osc.frequency.setTargetAtTime(targetFreq, now, 0.35);
    });
    this.padGain?.gain.setTargetAtTime(pal.padGain, now, 0.45);
    this.windGain?.gain.setTargetAtTime(pal.windLevel, now, 0.45);
    this.rainGain?.gain.setTargetAtTime(pal.rainLevel, now, 0.25);
  }

  private startSequencer(): void {
    if (this.seqTimer !== null) window.clearInterval(this.seqTimer);
    this.lastStepTime = performance.now();
    this.seqTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted || this.disposed) return;
      const mode = this.combatActive ? 'combat' : this.activeZone;
      const pal = ZONE_PALETTES[mode];
      const nowMs = performance.now();
      if (nowMs - this.lastStepTime < pal.tempoMs) return;
      this.lastStepTime = nowMs;

      if (this.windFilter) {
        const howl = 360 + Math.sin(nowMs * 0.0012) * 180;
        this.windFilter.frequency.setTargetAtTime(howl, this.ctx.currentTime, 0.25);
      }

      this.playMusicStep(mode, pal, this.stepIdx);
      this.stepIdx = (this.stepIdx + 1) % 16;
    }, 55);
  }

  private playMusicStep(mode: BgmZone | 'combat', pal: ZonePalette, step: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const t = this.ctx.currentTime;

    // Bass / pulse
    if (step % 2 === 0 || mode === 'combat') {
      const bassF = pal.bassNotes[step % pal.bassNotes.length];
      if (bassF > 0) {
        const osc = this.ctx.createOscillator();
        const filt = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = pal.waveBass;
        osc.frequency.setValueAtTime(bassF, t);
        filt.type = 'lowpass';
        filt.frequency.setValueAtTime(mode === 'combat' ? 680 : 340, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(mode === 'combat' ? 0.16 : 0.11, t + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, t + (mode === 'combat' ? 0.18 : 0.45));
        osc.connect(filt);
        filt.connect(g);
        g.connect(this.bgmGain);
        osc.start(t);
        osc.stop(t + 0.48);
      }
    }

    // Melody / motif
    const leadF = pal.leadNotes[step % pal.leadNotes.length];
    if (leadF > 0 && (mode === 'combat' || step % 2 === 0)) {
      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = pal.waveLead;
      osc.frequency.setValueAtTime(leadF, t);
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(pal.filterHz, t);
      const dur = mode === 'combat' ? 0.16 : 0.55;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(mode === 'combat' ? 0.11 : 0.085, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.bgmGain);
      osc.start(t);
      osc.stop(t + dur + 0.04);
    }

    // Forest heartbeat thump or combat war-drum percussion
    if (mode === 'combat') {
      if (step % 2 === 0) {
        this.triggerDrum(step % 4 === 0 ? 115 : 75, step % 4 === 0 ? 0.22 : 0.12, 0.14);
      }
      if (step % 4 === 2 && this.noiseBuffer) {
        this.triggerNoiseBurst(2600, 'highpass', 0.08, 0.06, true);
      }
    } else if (mode === 'forest' && (step === 0 || step === 2 || step === 8 || step === 10)) {
      // Heartbeat lub-dub
      this.triggerDrum(step % 8 === 0 ? 58 : 50, step % 8 === 0 ? 0.16 : 0.1, 0.16);
    }
  }

  private triggerDrum(startHz: number, peakGain: number, dur: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(32, t + dur);
    g.gain.setValueAtTime(peakGain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.bgmGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private triggerNoiseBurst(
    freq: number,
    filterType: BiquadFilterType,
    peakGain: number,
    dur: number,
    toBgm = false,
    q = 1.2
  ): void {
    if (!this.ctx || !this.noiseBuffer || (!this.sfxGain && !this.bgmGain)) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t);
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, peakGain), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect((toBgm ? this.bgmGain : this.sfxGain)!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.03);
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    dur: number,
    type: OscillatorType,
    peakGain: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), t);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peakGain, t + Math.min(0.02, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  public setMusicZone(zone: BgmZone): void {
    if (this.activeZone === zone) return;
    this.activeZone = zone;
    this.stepIdx = 0;
    this.applyAtmosphereToBed();
  }

  public setCombatActive(active: boolean): void {
    if (this.combatActive === active) return;
    this.combatActive = active;
    this.stepIdx = 0;
    this.applyAtmosphereToBed();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.06);
    }
    if (muted) this.stopSpeech();
  }

  public toggleMute(): boolean {
    this.unlock();
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setVolume(vol: number): void {
    this.unlock();
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.muted && this.volume > 0) this.muted = false;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.06);
    }
  }

  public getState(): { muted: boolean; volume: number } {
    return { muted: this.muted, volume: this.volume };
  }

  // -------------------------------------------------------------------------
  // KAMPF-SFX
  // -------------------------------------------------------------------------

  public playSwordSwing(comboStep: 1 | 2 | 3): void {
    this.unlock();
    if (this.muted) return;
    const baseHz = comboStep === 3 ? 420 : comboStep === 2 ? 620 : 540;
    this.triggerNoiseBurst(baseHz, 'bandpass', comboStep === 3 ? 0.34 : 0.25, 0.18, false, 1.8);
    this.playTone(comboStep === 3 ? 260 : 340, 120, 0.16, 'triangle', 0.16);
  }

  public playHitImpact(isCrit: boolean, isSkill = false): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(isCrit ? 195 : 155, 42, 0.14, 'sine', isCrit ? 0.42 : 0.3);
    this.triggerNoiseBurst(isCrit || isSkill ? 1450 : 950, 'bandpass', isCrit ? 0.32 : 0.22, 0.1, false, 1.4);
    if (isCrit) {
      this.playTone(880, 520, 0.12, 'triangle', 0.14);
    }
  }

  public playSkillQWave(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(320, 95, 0.42, 'sawtooth', 0.22);
    this.triggerNoiseBurst(1250, 'bandpass', 0.34, 0.38, false, 2.2);
    this.playTone(620, 220, 0.36, 'sine', 0.18, 0.05);
  }

  public playSkillELunge(): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(1800, 'bandpass', 0.38, 0.26, false, 1.4);
    this.playTone(220, 680, 0.18, 'sawtooth', 0.15);
    this.playTone(480, 160, 0.22, 'triangle', 0.18, 0.08);
  }

  public playSkillRTempest(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(135, 34, 0.72, 'sawtooth', 0.42);
    this.playTone(540, 180, 0.65, 'triangle', 0.22, 0.08);
    this.triggerNoiseBurst(1700, 'bandpass', 0.36, 0.72, false, 1.6);
    for (let i = 0; i < 4; i++) {
      this.playTone(720 + i * 160, 320, 0.18, 'sawtooth', 0.12, 0.14 + i * 0.12);
    }
  }

  public playShiftAimStart(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(460, 92, 0.34, 'sine', 0.24);
    this.triggerNoiseBurst(620, 'lowpass', 0.2, 0.3, false, 1.0);
  }

  public playShiftTeleport(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(140, 920, 0.14, 'sine', 0.26);
    this.playTone(760, 180, 0.24, 'triangle', 0.22, 0.07);
    this.triggerNoiseBurst(2100, 'highpass', 0.26, 0.22, false, 1.2);
  }

  // -------------------------------------------------------------------------
  // WELT-, SCHRITT- & UI-SFX
  // -------------------------------------------------------------------------

  public playFootstep(surface: SurfaceType): void {
    if (!this.ctx || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastStepMsCheck(surface) < 160) return;
    this.lastFootstepMs = nowMs;
    if (surface === 'grass') {
      this.triggerNoiseBurst(1100, 'bandpass', 0.075, 0.07, false, 1.8);
      this.playTone(95, 58, 0.06, 'sine', 0.05);
    } else if (surface === 'earth') {
      this.triggerNoiseBurst(520, 'lowpass', 0.1, 0.08, false, 1.2);
      this.playTone(115, 62, 0.07, 'triangle', 0.07);
    } else if (surface === 'wood') {
      this.playTone(185, 92, 0.085, 'triangle', 0.12);
      this.triggerNoiseBurst(680, 'bandpass', 0.08, 0.06, false, 2.2);
    } else {
      // stone
      this.triggerNoiseBurst(1650, 'bandpass', 0.11, 0.055, false, 2.8);
      this.playTone(230, 110, 0.065, 'triangle', 0.095);
    }
  }

  private lastStepMsCheck(_s: SurfaceType): number {
    return this.lastFootstepMs;
  }

  public playJump(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(160, 320, 0.12, 'triangle', 0.13);
    this.triggerNoiseBurst(750, 'bandpass', 0.08, 0.09, false, 1.4);
  }

  public playLand(): void {
    if (!this.ctx || this.muted) return;
    this.playTone(115, 44, 0.12, 'sine', 0.22);
    this.triggerNoiseBurst(440, 'lowpass', 0.16, 0.11, false, 1.0);
  }

  public playItemPickup(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(660, 660, 0.12, 'sine', 0.18, 0);
    this.playTone(880, 880, 0.14, 'sine', 0.2, 0.07);
    this.playTone(1318, 1318, 0.24, 'triangle', 0.22, 0.14);
  }

  public playPotionDrink(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(260, 420, 0.12, 'sine', 0.18, 0);
    this.playTone(340, 560, 0.14, 'sine', 0.18, 0.1);
    this.playTone(523.25, 783.99, 0.28, 'triangle', 0.2, 0.2);
  }

  public playWhetstoneUse(): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(3200, 'bandpass', 0.24, 0.26, false, 5.5);
    this.playTone(1180, 1480, 0.22, 'triangle', 0.16);
  }

  public playBarricadeCrack(destroyed: boolean): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(destroyed ? 750 : 950, 'bandpass', destroyed ? 0.44 : 0.28, destroyed ? 0.48 : 0.18, false, 1.1);
    this.playTone(destroyed ? 150 : 190, 38, destroyed ? 0.42 : 0.16, 'sawtooth', destroyed ? 0.36 : 0.2);
    if (destroyed) {
      this.playTone(440, 110, 0.44, 'triangle', 0.22, 0.06);
    }
  }

  public playInventoryToggle(open: boolean): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(open ? 340 : 480, open ? 520 : 300, 0.11, 'triangle', 0.12);
  }

  public playUiClick(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(620, 460, 0.06, 'triangle', 0.11);
  }

  public playLevelUp(): void {
    this.unlock();
    if (this.muted) return;
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((f, idx) => {
      this.playTone(f, f, 0.28, 'triangle', 0.2, idx * 0.08);
    });
  }

  public playRuneTick(): void {
    if (!this.ctx || this.muted) return;
    this.playTone(840, 720, 0.032, 'sine', 0.045);
  }

  // -------------------------------------------------------------------------
  // CUTSCENE-SFX
  // -------------------------------------------------------------------------

  public playThunderCrack(): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(1200, 'lowpass', 0.48, 0.25, false, 0.8);
    this.triggerNoiseBurst(260, 'lowpass', 0.42, 1.85, false, 0.7);
    this.playTone(75, 28, 1.65, 'sawtooth', 0.24);
  }

  public playDoorSmash(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(125, 32, 0.36, 'sawtooth', 0.42);
    this.triggerNoiseBurst(620, 'bandpass', 0.48, 0.38, false, 1.0);
  }

  public playHeavyBootStep(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(92, 38, 0.14, 'sine', 0.28);
    this.triggerNoiseBurst(340, 'lowpass', 0.18, 0.1, false, 1.2);
  }

  public playBladeClash(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(1680, 1120, 0.24, 'sawtooth', 0.18);
    this.playTone(2340, 1780, 0.22, 'triangle', 0.15, 0.02);
    this.triggerNoiseBurst(3600, 'highpass', 0.22, 0.16, false, 2.5);
  }

  public playCabinetCreak(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(240, 380, 0.28, 'sawtooth', 0.08);
    this.playTone(380, 290, 0.22, 'sawtooth', 0.07, 0.24);
  }

  public playTimeSkipBoom(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(96, 26, 2.2, 'sine', 0.48);
    this.playTone(192, 65, 1.8, 'triangle', 0.22, 0.08);
    this.playTone(587.33, 587.33, 1.4, 'sine', 0.1, 0.35);
  }

  public playHelmetEquip(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(720, 380, 0.11, 'triangle', 0.24);
    this.playTone(1480, 920, 0.16, 'sine', 0.22, 0.09);
    this.triggerNoiseBurst(2400, 'bandpass', 0.18, 0.12, false, 3.6);
  }

  // -------------------------------------------------------------------------
  // STIMMEN: SYNTHETISIERTE KAMPF-GRUNZER & DEUTSCHE SPRACHAUSGABE
  // -------------------------------------------------------------------------

  public playCombatGrunt(who: 'kael' | 'bandit' | 'enemy', kind: 'attack' | 'heavy' | 'hurt' | 'hit'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGruntMs < 140) return;
    this.lastGruntMs = nowMs;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';

    const isHurt = kind === 'hurt' || kind === 'hit';
    const isHeavy = kind === 'heavy';
    const isKael = who === 'kael';

    const startHz = isKael ? (isHurt ? 210 : isHeavy ? 168 : 185) : isHurt ? 140 : 125;
    const endHz = isHurt ? startHz * 0.62 : isHeavy ? startHz * 0.72 : startHz * 0.78;
    const dur = isHurt ? 0.16 : isHeavy ? 0.17 : 0.12;

    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(endHz, t + dur);

    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(isKael ? 680 : 480, t);
    formant.Q.value = 3.5;

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(isKael ? (isHeavy ? 0.15 : 0.12) : 0.1, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(formant);
    formant.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  public speak(text: string, persona: VoicePersona = 'narrator'): void {
    if (this.muted || this.disposed) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'de-DE';
      utt.volume = Math.max(0, Math.min(1, this.volume));

      const deVoice =
        this.cachedVoices.find((v) => v.lang.toLowerCase().startsWith('de')) ??
        this.cachedVoices.find((v) => /german|deutsch/i.test(v.name));
      if (deVoice) utt.voice = deVoice;

      switch (persona) {
        case 'narrator':
          utt.pitch = 0.85;
          utt.rate = 0.94;
          break;
        case 'mother':
          utt.pitch = 1.28;
          utt.rate = 1.04;
          break;
        case 'father':
          utt.pitch = 0.82;
          utt.rate = 0.98;
          break;
        case 'intruder':
          utt.pitch = 0.62;
          utt.rate = 0.92;
          break;
        case 'kael':
          utt.pitch = 0.92;
          utt.rate = 1.0;
          break;
        default:
          utt.pitch = 1.0;
          utt.rate = 1.02;
          break;
      }
      window.speechSynthesis.speak(utt);
    } catch {
      // Speech synthesis not supported or blocked
    }
  }

  public stopSpeech(): void {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopSpeech();
    if (this.seqTimer !== null) {
      window.clearInterval(this.seqTimer);
      this.seqTimer = null;
    }
    try {
      this.windSource?.stop();
      this.rainSource?.stop();
      this.padOscs.forEach((o) => o.stop());
      void this.ctx?.close();
    } catch {
      // Ignore
    }
    this.ctx = null;
  }
}
