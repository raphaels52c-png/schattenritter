import type { SurfaceType } from './types';
import { getLang } from './i18n';

export type BgmZone =
  | 'title'
  | 'intro_village'
  | 'intro_storm'
  | 'nightmare_calm'
  | 'nightmare_storm'
  | 'river_flashback'
  | 'village'
  | 'forest'
  | 'city'
  | 'finale';

export type VoicePersona = 'narrator' | 'mother' | 'father' | 'intruder' | 'kael' | 'npc';

export interface SpeakOptions {
  onStart?: (durationSec: number) => void;
  onEnd?: (reason: 'ended' | 'fallback' | 'muted' | 'error') => void;
}

interface ZoneAmbientSpec {
  chordDurationMs: number;
  filterHz: number;
  padGain: number;
  subGain: number;
  windLevel: number;
  rainLevel: number;
  subRoots: number[];
  chords: [number, number, number, number][];
  bellScale: number[];
  hasHeartbeatOrDrum?: 'combat' | 'forest';
}

const ZONE_SPECS: Record<BgmZone | 'combat', ZoneAmbientSpec> = {
  title: {
    chordDurationMs: 8200,
    filterHz: 540,
    padGain: 0.14,
    subGain: 0.15,
    windLevel: 0.035,
    rainLevel: 0,
    // Dm9 -> Bbmaj7 -> Gm7 -> A7sus4
    subRoots: [73.42, 58.27, 49.0, 55.0],
    chords: [
      [146.83, 220.0, 261.63, 329.63],
      [116.54, 174.61, 220.0, 293.66],
      [98.0, 146.83, 174.61, 233.08],
      [110.0, 164.81, 220.0, 293.66],
    ],
    bellScale: [293.66, 329.63, 349.23, 440.0, 523.25],
  },
  intro_village: {
    chordDurationMs: 7600,
    filterHz: 640,
    padGain: 0.12,
    subGain: 0.11,
    windLevel: 0.018,
    rainLevel: 0,
    // Em9 -> Cmaj7 -> G -> Dsus4
    subRoots: [82.41, 65.41, 49.0, 73.42],
    chords: [
      [164.81, 196.0, 246.94, 369.99],
      [130.81, 196.0, 246.94, 329.63],
      [98.0, 146.83, 196.0, 246.94],
      [146.83, 196.0, 220.0, 293.66],
    ],
    bellScale: [246.94, 293.66, 329.63, 392.0, 440.0],
  },
  intro_storm: {
    chordDurationMs: 6800,
    filterHz: 440,
    padGain: 0.13,
    subGain: 0.16,
    windLevel: 0.11,
    rainLevel: 0.18,
    // Am -> F -> Dm -> E7b9
    subRoots: [55.0, 43.65, 73.42, 41.2],
    chords: [
      [110.0, 164.81, 220.0, 261.63],
      [87.31, 130.81, 174.61, 220.0],
      [146.83, 174.61, 220.0, 293.66],
      [82.41, 123.47, 155.56, 174.61],
    ],
    bellScale: [220.0, 246.94, 261.63, 329.63],
  },
  nightmare_calm: {
    chordDurationMs: 7400,
    filterHz: 560,
    padGain: 0.11,
    subGain: 0.11,
    windLevel: 0.025,
    rainLevel: 0,
    // Em9 -> Cmaj7 -> Bm7 -> F#m7b5
    subRoots: [82.41, 65.41, 61.74, 46.25],
    chords: [
      [164.81, 196.0, 246.94, 369.99],
      [130.81, 196.0, 246.94, 329.63],
      [123.47, 146.83, 185.0, 220.0],
      [92.5, 130.81, 164.81, 220.0],
    ],
    bellScale: [246.94, 293.66, 329.63, 369.99],
  },
  nightmare_storm: {
    chordDurationMs: 6200,
    filterHz: 420,
    padGain: 0.13,
    subGain: 0.17,
    windLevel: 0.12,
    rainLevel: 0.18,
    // Am -> F -> Dm -> E7b9
    subRoots: [55.0, 43.65, 73.42, 41.2],
    chords: [
      [110.0, 164.81, 220.0, 261.63],
      [87.31, 130.81, 174.61, 220.0],
      [146.83, 174.61, 220.0, 293.66],
      [82.41, 123.47, 155.56, 174.61],
    ],
    bellScale: [220.0, 246.94, 261.63, 329.63],
  },
  river_flashback: {
    chordDurationMs: 7800,
    filterHz: 500,
    padGain: 0.12,
    subGain: 0.13,
    windLevel: 0.06,
    rainLevel: 0.045,
    // Dm9 -> Bbmaj7 -> Gm9 -> Asus4
    subRoots: [73.42, 58.27, 49.0, 55.0],
    chords: [
      [146.83, 174.61, 220.0, 329.63],
      [116.54, 174.61, 220.0, 293.66],
      [98.0, 146.83, 174.61, 220.0],
      [110.0, 146.83, 164.81, 220.0],
    ],
    bellScale: [220.0, 261.63, 293.66, 349.23],
  },
  village: {
    chordDurationMs: 8800,
    filterHz: 580,
    padGain: 0.11,
    subGain: 0.11,
    windLevel: 0.022,
    rainLevel: 0,
    // Am9 -> Fmaj7 -> Dm9 -> E5
    subRoots: [55.0, 43.65, 73.42, 82.41],
    chords: [
      [110.0, 164.81, 246.94, 261.63],
      [87.31, 130.81, 164.81, 220.0],
      [146.83, 174.61, 220.0, 329.63],
      [164.81, 246.94, 329.63, 329.63],
    ],
    bellScale: [220.0, 261.63, 293.66, 329.63, 392.0],
  },
  forest: {
    chordDurationMs: 9200,
    filterHz: 430,
    padGain: 0.13,
    subGain: 0.15,
    windLevel: 0.09,
    rainLevel: 0,
    // C#m -> D/C# -> Aadd9 -> G#sus4
    subRoots: [69.3, 69.3, 55.0, 51.91],
    chords: [
      [138.59, 164.81, 207.65, 277.18],
      [138.59, 146.83, 220.0, 293.66],
      [110.0, 164.81, 246.94, 277.18],
      [103.83, 138.59, 155.56, 207.65],
    ],
    bellScale: [207.65, 220.0, 277.18, 293.66],
    hasHeartbeatOrDrum: 'forest',
  },
  city: {
    chordDurationMs: 8400,
    filterHz: 720,
    padGain: 0.13,
    subGain: 0.14,
    windLevel: 0.018,
    rainLevel: 0,
    // Dm -> G/D -> Bbmaj7 -> A5
    subRoots: [73.42, 73.42, 58.27, 55.0],
    chords: [
      [146.83, 220.0, 261.63, 349.23],
      [146.83, 196.0, 246.94, 293.66],
      [116.54, 174.61, 220.0, 293.66],
      [110.0, 164.81, 220.0, 329.63],
    ],
    bellScale: [293.66, 349.23, 392.0, 440.0],
  },
  finale: {
    chordDurationMs: 6500,
    filterHz: 780,
    padGain: 0.15,
    subGain: 0.16,
    windLevel: 0.025,
    rainLevel: 0,
    // Dm -> Bb -> C -> Dsus4 -> D
    subRoots: [73.42, 58.27, 65.41, 73.42, 73.42],
    chords: [
      [146.83, 220.0, 261.63, 349.23],
      [116.54, 174.61, 233.08, 293.66],
      [130.81, 196.0, 261.63, 329.63],
      [146.83, 196.0, 220.0, 293.66],
      [146.83, 220.0, 293.66, 369.99],
    ],
    bellScale: [293.66, 369.99, 440.0, 523.25],
  },
  combat: {
    chordDurationMs: 6600,
    filterHz: 760,
    padGain: 0.13,
    subGain: 0.18,
    windLevel: 0.015,
    rainLevel: 0,
    // Dm -> Bb -> C -> Am
    subRoots: [73.42, 58.27, 65.41, 55.0],
    chords: [
      [146.83, 220.0, 261.63, 349.23],
      [116.54, 174.61, 233.08, 293.66],
      [130.81, 196.0, 261.63, 329.63],
      [110.0, 164.81, 220.0, 261.63],
    ],
    bellScale: [220.0, 261.63, 293.66],
    hasHeartbeatOrDrum: 'combat',
  },
};

const BGM_FILE_CANDIDATES: Record<BgmZone | 'combat', string[]> = {
  title: ['bgm_menu'],
  intro_village: ['bgm_intro_village', 'bgm_village'],
  intro_storm: ['bgm_storm', 'bgm_forest'],
  nightmare_calm: ['music_nightmare_calm', 'bgm_intro_village', 'bgm_village'],
  nightmare_storm: ['music_nightmare_storm', 'bgm_storm', 'bgm_forest'],
  river_flashback: ['music_river_flashback', 'bgm_forest', 'bgm_village'],
  village: ['bgm_village'],
  forest: ['bgm_forest'],
  combat: ['bgm_combat'],
  city: ['bgm_city'],
  finale: ['bgm_finale', 'bgm_city'],
};

function resolveAudioUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const cleanRel = relativePath.replace(/^\/+/, '');
  return base.endsWith('/') ? `${base}${cleanRel}` : `${base}/${cleanRel}`;
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private proceduralBedGain: GainNode | null = null;
  private fileBgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  private softNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSendGain: GainNode | null = null;

  private windSource: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;

  private padFilter: BiquadFilterNode | null = null;
  private padDryGain: GainNode | null = null;
  private padLfo: OscillatorNode | null = null;
  private padVoiceOscs: [OscillatorNode, OscillatorNode][] = [];
  private subFilter: BiquadFilterNode | null = null;
  private subGainNode: GainNode | null = null;
  private subOscA: OscillatorNode | null = null;
  private subOscB: OscillatorNode | null = null;

  private activeFileBgmSource: AudioBufferSourceNode | null = null;
  private activeFileTrackName: string | null = null;
  private bgmLoadToken = 0;

  private activeVoiceSource: AudioBufferSourceNode | null = null;
  private voiceLoadToken = 0;

  private readonly trackUrlCache = new Map<string, string | null>();
  private readonly audioBufferCache = new Map<string, AudioBuffer>();

  private muted = false;
  private volume = 0.72;
  private activeZone: BgmZone = 'title';
  private combatActive = false;
  private chordIndex = 0;
  private nextChordAtMs = 0;
  private nextBellAtMs = 0;
  private nextPulseAtMs = 0;
  private pulseStep = 0;
  private ambientTimer: number | null = null;

  private lastFootstepMs = 0;
  private lastGruntMs = 0;
  private lastCueMs = 0;
  private disposed = false;

  public unlock(): void {
    if (this.disposed) return;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();

        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.knee.value = 18;
        comp.ratio.value = 3.5;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = 0.48;

        this.proceduralBedGain = this.ctx.createGain();
        this.proceduralBedGain.gain.value = 1.0;

        this.fileBgmGain = this.ctx.createGain();
        this.fileBgmGain.gain.value = 0.0;

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.85;

        this.proceduralBedGain.connect(this.bgmGain);
        this.fileBgmGain.connect(this.bgmGain);
        this.bgmGain.connect(comp);
        this.sfxGain.connect(comp);
        comp.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.softNoiseBuffer = this.buildSoftNoiseBuffer(this.ctx, 3.5);
        this.whiteNoiseBuffer = this.buildWhiteNoiseBuffer(this.ctx, 2.2);
        this.initHallReverb();
        this.initAmbientBed();
        this.startAmbientLoop();
        void this.syncBgmTrackForCurrentMode();
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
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

  /** Rosa-/Braun-gefärbtes, warmes Rauschen für natürlichen Wind und Regen. */
  private buildSoftNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + white * 0.055;
      b1 = 0.985 * b1 + white * 0.075;
      b2 = 0.955 * b2 + white * 0.11;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2) * 0.55));
    }
    return buffer;
  }

  /** Prozeduraler 3.2s Stereo-Hall mit warmem Tiefpass-Abfall für cineastische Tiefe. */
  private createHallReverbBuffer(ctx: AudioContext, seconds = 3.2): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const channel = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(Math.max(0.0001, 1 - t), 2.55);
        const raw = (Math.random() * 2 - 1) * env;
        lp = lp * 0.72 + raw * 0.28;
        channel[i] = lp * 0.65;
      }
    }
    return impulse;
  }

  private initHallReverb(): void {
    if (!this.ctx || !this.proceduralBedGain) return;
    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = this.createHallReverbBuffer(this.ctx, 3.2);

    const reverbTailFilter = this.ctx.createBiquadFilter();
    reverbTailFilter.type = 'lowpass';
    reverbTailFilter.frequency.value = 1150;

    const wetGain = this.ctx.createGain();
    wetGain.gain.value = 0.54;

    this.reverbSendGain = this.ctx.createGain();
    this.reverbSendGain.gain.value = 0.62;

    this.reverbSendGain.connect(this.reverbNode);
    this.reverbNode.connect(reverbTailFilter);
    reverbTailFilter.connect(wetGain);
    wetGain.connect(this.proceduralBedGain);
  }

  private initAmbientBed(): void {
    if (!this.ctx || !this.bgmGain || !this.proceduralBedGain || !this.softNoiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Organischer Wald-/Unwetter-Wind (direkt in bgmGain, damit auch bei MP3-BGM leichte Atmosphäre bleibt)
    this.windSource = this.ctx.createBufferSource();
    this.windSource.buffer = this.softNoiseBuffer;
    this.windSource.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 320;
    this.windFilter.Q.value = 1.6;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.02;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.bgmGain);
    this.windSource.start(now);

    // 2. Weicher Regen-Teppich für Intro-Unwetter
    this.rainSource = this.ctx.createBufferSource();
    this.rainSource.buffer = this.softNoiseBuffer;
    this.rainSource.loop = true;
    const rainBand = this.ctx.createBiquadFilter();
    rainBand.type = 'bandpass';
    rainBand.frequency.value = 1350;
    rainBand.Q.value = 0.7;
    const rainLp = this.ctx.createBiquadFilter();
    rainLp.type = 'lowpass';
    rainLp.frequency.value = 2600;
    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rainSource.connect(rainBand);
    rainBand.connect(rainLp);
    rainLp.connect(this.rainGain);
    this.rainGain.connect(this.bgmGain);
    this.rainSource.start(now);

    // 3. Tiefer Sub-Bass-Layer (Oktave 1-2 durch 175 Hz Lowpass)
    this.subFilter = this.ctx.createBiquadFilter();
    this.subFilter.type = 'lowpass';
    this.subFilter.frequency.value = 175;
    this.subFilter.Q.value = 0.6;
    this.subGainNode = this.ctx.createGain();
    this.subGainNode.gain.value = 0.14;
    this.subFilter.connect(this.subGainNode);
    this.subGainNode.connect(this.proceduralBedGain);

    const spec = ZONE_SPECS[this.activeZone];
    const initialRoot = spec.subRoots[0] ?? 73.42;

    this.subOscA = this.ctx.createOscillator();
    this.subOscA.type = 'sine';
    this.subOscA.frequency.value = initialRoot;
    this.subOscA.connect(this.subFilter);
    this.subOscA.start(now);

    this.subOscB = this.ctx.createOscillator();
    this.subOscB.type = 'triangle';
    this.subOscB.frequency.value = initialRoot * 1.997;
    const subBTrim = this.ctx.createGain();
    subBTrim.gain.value = 0.28;
    this.subOscB.connect(subBTrim);
    subBTrim.connect(this.subFilter);
    this.subOscB.start(now);

    // 4. Warmes, tiefpassgefiltertes 4-stimmiges Multi-Layer-Ambient-Pad + langsamer Filter-LFO
    this.padFilter = this.ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = spec.filterHz;
    this.padFilter.Q.value = 0.7;

    this.padLfo = this.ctx.createOscillator();
    this.padLfo.type = 'sine';
    this.padLfo.frequency.value = 0.08;
    const lfoDepth = this.ctx.createGain();
    lfoDepth.gain.value = 55;
    this.padLfo.connect(lfoDepth);
    lfoDepth.connect(this.padFilter.frequency);
    this.padLfo.start(now);

    this.padDryGain = this.ctx.createGain();
    this.padDryGain.gain.value = 0.46;
    this.padFilter.connect(this.padDryGain);
    this.padDryGain.connect(this.proceduralBedGain);
    if (this.reverbSendGain) {
      this.padFilter.connect(this.reverbSendGain);
    }

    const chord0 = spec.chords[0] ?? [146.83, 220.0, 261.63, 329.63];
    for (let i = 0; i < 4; i++) {
      const freq = chord0[i] ?? 220;
      const voiceMix = this.ctx.createGain();
      voiceMix.gain.value = 0.16;
      voiceMix.connect(this.padFilter);

      const oscA = this.ctx.createOscillator();
      oscA.type = 'triangle';
      oscA.frequency.value = freq;
      oscA.detune.value = -6;
      oscA.connect(voiceMix);
      oscA.start(now);

      const oscB = this.ctx.createOscillator();
      oscB.type = 'sawtooth';
      oscB.frequency.value = freq;
      oscB.detune.value = 6;
      const sawTrim = this.ctx.createGain();
      sawTrim.gain.value = 0.28;
      oscB.connect(sawTrim);
      sawTrim.connect(voiceMix);
      oscB.start(now);

      this.padVoiceOscs.push([oscA, oscB]);
    }

    this.applyAtmosphereToBed(true);
  }

  private getCurrentMode(): BgmZone | 'combat' {
    return this.combatActive ? 'combat' : this.activeZone;
  }

  private applyAtmosphereToBed(immediate = false): void {
    if (!this.ctx) return;
    const mode = this.getCurrentMode();
    const spec = ZONE_SPECS[mode];
    const now = this.ctx.currentTime;
    const tau = immediate ? 0.05 : 1.4;

    const cIdx = this.chordIndex % spec.chords.length;
    const chord = spec.chords[cIdx];
    const root = spec.subRoots[this.chordIndex % spec.subRoots.length] ?? 73.42;

    this.padVoiceOscs.forEach(([oscA, oscB], i) => {
      const targetFreq = chord[i] ?? chord[0];
      oscA.frequency.setTargetAtTime(targetFreq, now, tau);
      oscB.frequency.setTargetAtTime(targetFreq, now, tau);
    });

    this.subOscA?.frequency.setTargetAtTime(root, now, tau);
    this.subOscB?.frequency.setTargetAtTime(root * 1.997, now, tau);
    this.padFilter?.frequency.setTargetAtTime(spec.filterHz, now, 1.1);
    this.padDryGain?.gain.setTargetAtTime(spec.padGain, now, 0.9);
    this.subGainNode?.gain.setTargetAtTime(spec.subGain, now, 0.9);
    this.windGain?.gain.setTargetAtTime(spec.windLevel, now, 0.8);
    this.rainGain?.gain.setTargetAtTime(spec.rainLevel, now, 0.4);
  }

  private startAmbientLoop(): void {
    if (this.ambientTimer !== null) window.clearInterval(this.ambientTimer);
    const nowMs = performance.now();
    const initSpec = ZONE_SPECS[this.getCurrentMode()];
    this.nextChordAtMs = nowMs + initSpec.chordDurationMs;
    this.nextBellAtMs = nowMs + 4200;
    this.nextPulseAtMs = nowMs + 500;

    this.ambientTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted || this.disposed) return;
      const now = performance.now();
      const mode = this.getCurrentMode();
      const spec = ZONE_SPECS[mode];

      if (this.windFilter) {
        const howl = 290 + Math.sin(now * 0.00075) * 110 + Math.cos(now * 0.00035) * 55;
        this.windFilter.frequency.setTargetAtTime(howl, this.ctx.currentTime, 0.4);
      }

      // Langsame Akkord-Fortschreitung
      if (now >= this.nextChordAtMs) {
        this.chordIndex = (this.chordIndex + 1) % spec.chords.length;
        this.nextChordAtMs = now + spec.chordDurationMs;
        this.applyAtmosphereToBed(false);
      }

      // Falls eine externe MP3/OGG-BGM läuft, keine prozeduralen Zusatzimpulse triggern
      if (this.activeFileTrackName !== null) return;

      // Gelegentlicher stiller Dark-Fantasy-Bogen-/Glocken-Nachhall (nicht im Kampf)
      if (!this.combatActive && now >= this.nextBellAtMs) {
        this.nextBellAtMs = now + 8200 + Math.random() * 4800;
        const note = spec.bellScale[Math.floor(Math.random() * spec.bellScale.length)] ?? 293.66;
        this.triggerAmbientSwellNote(note);
      }

      // Tiefer dumpfer Puls im Kampf oder ruhiger Herzschlag im Tannenwald
      if (spec.hasHeartbeatOrDrum === 'combat' && now >= this.nextPulseAtMs) {
        this.nextPulseAtMs = now + 580;
        const isAccent = this.pulseStep % 4 === 0;
        this.triggerDeepDrum(isAccent ? 86 : 68, isAccent ? 0.16 : 0.095, isAccent ? 0.34 : 0.24);
        this.pulseStep = (this.pulseStep + 1) % 8;
      } else if (spec.hasHeartbeatOrDrum === 'forest' && now >= this.nextPulseAtMs) {
        const isSecondBeat = this.pulseStep % 2 === 1;
        this.nextPulseAtMs = now + (isSecondBeat ? 2600 : 340);
        this.triggerDeepDrum(isSecondBeat ? 48 : 54, isSecondBeat ? 0.055 : 0.08, 0.22);
        this.pulseStep = (this.pulseStep + 1) % 2;
      }
    }, 120);
  }

  private triggerAmbientSwellNote(freq: number): void {
    if (!this.ctx || !this.proceduralBedGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(620, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.048, t + 1.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 5.6);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.proceduralBedGain);
    if (this.reverbSendGain) g.connect(this.reverbSendGain);

    osc.start(t);
    osc.stop(t + 5.8);
  }

  private triggerDeepDrum(startHz: number, peakGain: number, dur: number): void {
    if (!this.ctx || !this.proceduralBedGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + dur);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peakGain, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.proceduralBedGain);
    if (this.reverbSendGain) g.connect(this.reverbSendGain);

    osc.start(t);
    osc.stop(t + dur + 0.04);
  }

  // -------------------------------------------------------------------------
  // DROP-IN SUPPORT FÜR ECHTE MP3 / OGG DATEIEN IN public/audio/
  // -------------------------------------------------------------------------

  private async resolveDropInAudioUrl(baseName: string): Promise<string | null> {
    if (this.trackUrlCache.has(baseName)) {
      return this.trackUrlCache.get(baseName) ?? null;
    }

    for (const ext of ['mp3', 'ogg']) {
      const url = resolveAudioUrl(`audio/${baseName}.${ext}`);
      try {
        const res = await fetch(url, { method: 'HEAD' });
        if (!res.ok) continue;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        // Vite dev/preview SPA fallback liefert 200 text/html für fehlende Dateien!
        if (ct.includes('text/html') || ct.includes('application/javascript') || ct.includes('text/plain')) {
          continue;
        }
        this.trackUrlCache.set(baseName, url);
        return url;
      } catch {
        // Ignorieren, nächstes Format probieren
      }
    }

    this.trackUrlCache.set(baseName, null);
    return null;
  }

  private async loadAudioBufferFromUrl(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    const cached = this.audioBufferCache.get(url);
    if (cached) return cached;

    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) return null;
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength < 64) return null;
      const decoded = await this.ctx.decodeAudioData(arrayBuf);
      this.audioBufferCache.set(url, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private async syncBgmTrackForCurrentMode(): Promise<void> {
    if (!this.ctx || !this.fileBgmGain || !this.proceduralBedGain || this.disposed) return;

    const token = ++this.bgmLoadToken;
    const mode = this.getCurrentMode();
    const candidates = BGM_FILE_CANDIDATES[mode] ?? [];

    let foundName: string | null = null;
    let foundUrl: string | null = null;
    for (const name of candidates) {
      const url = await this.resolveDropInAudioUrl(name);
      if (token !== this.bgmLoadToken || this.disposed) return;
      if (url) {
        foundName = name;
        foundUrl = url;
        break;
      }
    }

    if (!foundUrl || !foundName) {
      this.fadeBackToProceduralBed();
      return;
    }

    if (this.activeFileTrackName === foundName && this.activeFileBgmSource) {
      const now = this.ctx.currentTime;
      this.fileBgmGain.gain.setTargetAtTime(1.0, now, 0.45);
      this.proceduralBedGain.gain.setTargetAtTime(0.0, now, 0.45);
      return;
    }

    const buffer = await this.loadAudioBufferFromUrl(foundUrl);
    if (token !== this.bgmLoadToken || this.disposed || !this.ctx || !this.fileBgmGain || !this.proceduralBedGain) {
      return;
    }
    if (!buffer) {
      this.fadeBackToProceduralBed();
      return;
    }

    try {
      this.activeFileBgmSource?.stop();
    } catch {
      // Ignore
    }
    this.activeFileBgmSource = null;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(this.fileBgmGain);
    src.start(this.ctx.currentTime);

    this.activeFileBgmSource = src;
    this.activeFileTrackName = foundName;

    const now = this.ctx.currentTime;
    this.fileBgmGain.gain.setTargetAtTime(1.0, now, 0.55);
    this.proceduralBedGain.gain.setTargetAtTime(0.0, now, 0.55);
  }

  private fadeBackToProceduralBed(): void {
    if (!this.ctx || !this.fileBgmGain || !this.proceduralBedGain) return;
    const now = this.ctx.currentTime;
    this.fileBgmGain.gain.setTargetAtTime(0.0, now, 0.45);
    this.proceduralBedGain.gain.setTargetAtTime(1.0, now, 0.55);
    if (this.activeFileBgmSource) {
      const old = this.activeFileBgmSource;
      this.activeFileBgmSource = null;
      this.activeFileTrackName = null;
      window.setTimeout(() => {
        try {
          old.stop();
        } catch {
          // Ignore
        }
      }, 650);
    }
  }

  // -------------------------------------------------------------------------
  // INTERNE SFX-HELFER (SAUBER TIEF-/BANDPASSGEFILTERT)
  // -------------------------------------------------------------------------

  private triggerNoiseBurst(
    freq: number,
    filterType: BiquadFilterType,
    peakGain: number,
    dur: number,
    toBgm = false,
    q = 1.2
  ): void {
    if (!this.ctx || !this.whiteNoiseBuffer || (!this.sfxGain && !this.bgmGain)) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;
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
    delay = 0,
    lowpassHz = 1800
  ): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), t);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    }

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(lowpassHz, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peakGain, t + Math.min(0.02, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  public setMusicZone(zone: BgmZone): void {
    if (this.activeZone === zone) return;
    this.activeZone = zone;
    this.chordIndex = 0;
    const spec = ZONE_SPECS[this.getCurrentMode()];
    this.nextChordAtMs = performance.now() + spec.chordDurationMs;
    this.applyAtmosphereToBed(false);
    void this.syncBgmTrackForCurrentMode();
  }

  public setCombatActive(active: boolean): void {
    if (this.combatActive === active) return;
    this.combatActive = active;
    this.chordIndex = 0;
    this.pulseStep = 0;
    const spec = ZONE_SPECS[this.getCurrentMode()];
    this.nextChordAtMs = performance.now() + spec.chordDurationMs;
    this.nextPulseAtMs = performance.now() + 260;
    this.applyAtmosphereToBed(false);
    void this.syncBgmTrackForCurrentMode();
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
    this.playTone(comboStep === 3 ? 240 : 310, 110, 0.16, 'triangle', 0.15, 0, 900);
  }

  public playHitImpact(isCrit: boolean, isSkill = false): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(isCrit ? 185 : 148, 42, 0.14, 'sine', isCrit ? 0.42 : 0.3);
    this.triggerNoiseBurst(isCrit || isSkill ? 1350 : 900, 'bandpass', isCrit ? 0.3 : 0.2, 0.1, false, 1.4);
    if (isCrit) {
      this.playTone(620, 380, 0.12, 'triangle', 0.11, 0, 1100);
    }
  }

  public playSkillQWave(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(260, 82, 0.42, 'triangle', 0.22, 0, 720);
    this.triggerNoiseBurst(1100, 'bandpass', 0.32, 0.38, false, 2.0);
    this.playTone(460, 160, 0.36, 'sine', 0.18, 0.05, 850);
  }

  public playSkillELunge(): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(1550, 'bandpass', 0.36, 0.26, false, 1.4);
    this.playTone(190, 420, 0.18, 'triangle', 0.14, 0, 900);
    this.playTone(420, 140, 0.22, 'sine', 0.18, 0.08, 900);
  }

  public playSkillRTempest(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(125, 34, 0.72, 'triangle', 0.4, 0, 520);
    this.playTone(420, 140, 0.65, 'sine', 0.2, 0.08, 760);
    this.triggerNoiseBurst(1400, 'bandpass', 0.34, 0.72, false, 1.5);
    for (let i = 0; i < 4; i++) {
      this.playTone(480 + i * 95, 220, 0.18, 'triangle', 0.1, 0.14 + i * 0.12, 920);
    }
  }

  public playShiftAimStart(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(360, 86, 0.34, 'sine', 0.22, 0, 680);
    this.triggerNoiseBurst(540, 'lowpass', 0.18, 0.3, false, 1.0);
  }

  public playShiftTeleport(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(130, 580, 0.14, 'sine', 0.22, 0, 900);
    this.playTone(540, 150, 0.24, 'triangle', 0.2, 0.07, 820);
    this.triggerNoiseBurst(1700, 'bandpass', 0.24, 0.22, false, 1.2);
  }

  // -------------------------------------------------------------------------
  // WELT-, SCHRITT- & UI-SFX
  // -------------------------------------------------------------------------

  public playFootstep(surface: SurfaceType): void {
    if (!this.ctx || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFootstepMs < 160) return;
    this.lastFootstepMs = nowMs;
    if (surface === 'grass') {
      this.triggerNoiseBurst(980, 'bandpass', 0.07, 0.07, false, 1.8);
      this.playTone(90, 54, 0.06, 'sine', 0.05, 0, 420);
    } else if (surface === 'earth') {
      this.triggerNoiseBurst(480, 'lowpass', 0.1, 0.08, false, 1.2);
      this.playTone(108, 58, 0.07, 'triangle', 0.065, 0, 420);
    } else if (surface === 'wood') {
      this.playTone(170, 86, 0.085, 'triangle', 0.11, 0, 520);
      this.triggerNoiseBurst(620, 'bandpass', 0.075, 0.06, false, 2.2);
    } else {
      this.triggerNoiseBurst(1450, 'bandpass', 0.095, 0.055, false, 2.6);
      this.playTone(210, 102, 0.065, 'triangle', 0.09, 0, 620);
    }
  }

  public playJump(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(148, 280, 0.12, 'triangle', 0.12, 0, 650);
    this.triggerNoiseBurst(680, 'bandpass', 0.08, 0.09, false, 1.4);
  }

  public playLand(): void {
    if (!this.ctx || this.muted) return;
    this.playTone(110, 42, 0.12, 'sine', 0.22, 0, 420);
    this.triggerNoiseBurst(400, 'lowpass', 0.16, 0.11, false, 1.0);
  }

  public playItemPickup(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(440, 440, 0.14, 'sine', 0.14, 0, 900);
    this.playTone(587.33, 587.33, 0.16, 'sine', 0.15, 0.07, 980);
    this.playTone(880, 880, 0.26, 'triangle', 0.13, 0.14, 1100);
  }

  public playPotionDrink(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(240, 380, 0.12, 'sine', 0.16, 0, 750);
    this.playTone(320, 490, 0.14, 'sine', 0.16, 0.1, 820);
    this.playTone(440, 660, 0.26, 'triangle', 0.14, 0.2, 920);
  }

  public playWhetstoneUse(): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(2600, 'bandpass', 0.2, 0.26, false, 4.5);
    this.playTone(880, 1120, 0.22, 'triangle', 0.11, 0, 1400);
  }

  public playBarricadeCrack(destroyed: boolean): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(destroyed ? 680 : 880, 'bandpass', destroyed ? 0.42 : 0.26, destroyed ? 0.48 : 0.18, false, 1.1);
    this.playTone(destroyed ? 135 : 175, 36, destroyed ? 0.42 : 0.16, 'triangle', destroyed ? 0.34 : 0.18, 0, 540);
    if (destroyed) {
      this.playTone(290, 82, 0.44, 'triangle', 0.2, 0.06, 680);
    }
  }

  public playInventoryToggle(open: boolean): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(open ? 240 : 320, open ? 340 : 210, 0.09, 'sine', 0.09, 0, 580);
    this.triggerNoiseBurst(720, 'bandpass', 0.045, 0.06, false, 1.4);
  }

  public playUiClick(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(280, 175, 0.055, 'sine', 0.075, 0, 480);
    this.triggerNoiseBurst(620, 'lowpass', 0.035, 0.035, false, 1.0);
  }

  public playLevelUp(): void {
    this.unlock();
    if (this.muted) return;
    const notes = [293.66, 369.99, 440.0, 587.33];
    notes.forEach((f, idx) => {
      this.playTone(f, f, 0.36, 'triangle', 0.16, idx * 0.1, 1050);
    });
  }

  public playRuneTick(): void {
    if (!this.ctx || this.muted) return;
    this.playTone(340, 240, 0.038, 'sine', 0.036, 0, 480);
  }

  // -------------------------------------------------------------------------
  // CUTSCENE-SFX
  // -------------------------------------------------------------------------

  public playThunderCrack(): void {
    this.unlock();
    if (this.muted) return;
    this.triggerNoiseBurst(1100, 'lowpass', 0.46, 0.25, false, 0.8);
    this.triggerNoiseBurst(240, 'lowpass', 0.42, 1.9, false, 0.7);
    this.playTone(68, 26, 1.7, 'triangle', 0.24, 0, 260);
  }

  public playDoorSmash(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(118, 30, 0.36, 'triangle', 0.42, 0, 420);
    this.triggerNoiseBurst(560, 'bandpass', 0.48, 0.38, false, 1.0);
  }

  public playHeavyBootStep(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(88, 36, 0.14, 'sine', 0.26, 0, 320);
    this.triggerNoiseBurst(310, 'lowpass', 0.18, 0.1, false, 1.2);
  }

  public playBladeClash(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(1240, 780, 0.24, 'triangle', 0.15, 0, 1750);
    this.playTone(1780, 1260, 0.22, 'sine', 0.12, 0.02, 2000);
    this.triggerNoiseBurst(2900, 'bandpass', 0.2, 0.16, false, 2.5);
  }

  public playCabinetCreak(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(165, 225, 0.28, 'triangle', 0.07, 0, 420);
    this.triggerNoiseBurst(380, 'bandpass', 0.045, 0.28, false, 2.8);
  }

  public playTimeSkipBoom(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(86, 26, 2.3, 'sine', 0.46, 0, 280);
    this.playTone(172, 62, 1.9, 'triangle', 0.2, 0.08, 420);
    this.playTone(293.66, 293.66, 1.5, 'sine', 0.085, 0.35, 620);
  }

  public playShockWakeBoom(): void {
    this.unlock();
    if (this.muted) return;
    // Deep sub shock drop + rapid two-beat heartbeat thump
    this.playTone(88, 24, 1.6, 'sine', 0.5, 0, 240);
    this.playTone(150, 48, 0.9, 'triangle', 0.18, 0.03, 360);
    this.playTone(62, 32, 0.18, 'sine', 0.32, 0.18, 180);
    this.playTone(58, 30, 0.22, 'sine', 0.28, 0.42, 180);
  }

  public playDistantRaidAmbience(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted) return;
    // Distant muffled raid chaos: thunder rumble, wood crash, faint horn/shouts & distant steel clangs
    this.playTone(64, 30, 2.8, 'sine', 0.22, 0.0, 220);
    this.playTone(115, 78, 1.4, 'sawtooth', 0.055, 0.45, 420);
    this.playTone(215, 165, 0.65, 'triangle', 0.048, 1.15, 580);
    this.playTone(188, 138, 0.75, 'triangle', 0.045, 2.25, 540);
    this.playTone(460, 310, 0.32, 'triangle', 0.04, 1.7, 620);
    this.playTone(520, 355, 0.28, 'triangle', 0.035, 3.05, 620);
    this.triggerNoiseBurst(260, 'lowpass', 0.14, 0.75, false, 1.1);
    window.setTimeout(() => {
      if (!this.disposed && !this.muted) {
        this.triggerNoiseBurst(320, 'lowpass', 0.12, 0.55, false, 1.2);
      }
    }, 1850);
    window.setTimeout(() => {
      if (!this.disposed && !this.muted) {
        this.playTone(72, 28, 1.6, 'sine', 0.18, 0, 240);
        this.triggerNoiseBurst(290, 'lowpass', 0.1, 0.6, false, 1.1);
      }
    }, 3150);
  }

  public playDoorBraceThud(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(72, 28, 0.24, 'sine', 0.36, 0, 210);
    this.playTone(240, 175, 0.22, 'triangle', 0.09, 0.03, 420);
    this.triggerNoiseBurst(240, 'lowpass', 0.16, 0.16, false, 1.4);
  }

  public playHelmetEquip(): void {
    this.unlock();
    if (this.muted) return;
    this.playTone(290, 145, 0.12, 'triangle', 0.19, 0, 620);
    this.playTone(460, 260, 0.16, 'sine', 0.16, 0.09, 760);
    this.triggerNoiseBurst(1250, 'bandpass', 0.14, 0.11, false, 2.8);
  }

  // -------------------------------------------------------------------------
  // KAMPF-GRUNZER & DEZENTE DARK-FANTASY DIALOG-SIGNALTÖNE (KEIN BILLIG-TTS!)
  // -------------------------------------------------------------------------

  public playCombatGrunt(who: 'kael' | 'bandit' | 'enemy', kind: 'attack' | 'heavy' | 'hurt' | 'hit'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGruntMs < 140) return;
    this.lastGruntMs = nowMs;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';

    const isHurt = kind === 'hurt' || kind === 'hit';
    const isHeavy = kind === 'heavy';
    const isKael = who === 'kael';

    const startHz = isKael ? (isHurt ? 185 : isHeavy ? 152 : 168) : isHurt ? 128 : 114;
    const endHz = isHurt ? startHz * 0.62 : isHeavy ? startHz * 0.72 : startHz * 0.78;
    const dur = isHurt ? 0.15 : isHeavy ? 0.16 : 0.11;

    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(endHz, t + dur);

    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(isKael ? 480 : 380, t);
    formant.Q.value = 2.2;

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(720, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(isKael ? (isHeavy ? 0.13 : 0.1) : 0.085, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(formant);
    formant.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** Extrem dezenter, dumpf gefilterter RPG-Sprecher-Impuls (Dark Souls / Hollow Knight inspiriert). */
  public playDialogueCue(persona: VoicePersona = 'npc'): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || this.disposed) return;

    const nowMs = performance.now();
    if (nowMs - this.lastCueMs < 110) return;
    this.lastCueMs = nowMs;

    const t = this.ctx.currentTime;
    const baseHz =
      persona === 'mother'
        ? 185
        : persona === 'kael'
          ? 148
          : persona === 'father'
            ? 122
            : persona === 'intruder'
              ? 105
              : persona === 'narrator'
                ? 132
                : 156;

    // 1. Leiser dumpfer Resonanzton (tiefpassgefiltert 320-440 Hz, keinesfalls piepsig)
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseHz, t);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.86, t + 0.12);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(persona === 'mother' ? 420 : 340, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.068, t + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.14);

    // 2. Kurzes weiches Pergament-/Holzklicken
    this.triggerNoiseBurst(440, 'lowpass', 0.036, 0.038, false, 0.9);
  }

  public async preloadVoices(voiceIds: string[]): Promise<void> {
    if (this.disposed || this.muted || getLang() !== 'en') return;
    await Promise.allSettled(
      voiceIds.map(async (voiceId) => {
        const url = await this.resolveDropInAudioUrl(voiceId);
        if (url && this.ctx && !this.disposed) {
          await this.loadAudioBufferFromUrl(url);
        }
      })
    );
  }

  public speak(
    _text: string,
    persona: VoicePersona = 'narrator',
    voiceId?: string,
    options?: SpeakOptions
  ): void {
    this.unlock();
    this.stopSpeech();
    if (this.muted || this.disposed) {
      options?.onEnd?.('muted');
      return;
    }

    if (voiceId && getLang() === 'en') {
      void this.playDropInVoiceOrCue(voiceId, persona, options);
      return;
    }
    this.playDialogueCue(persona);
    options?.onEnd?.('fallback');
  }

  private setVoiceDucking(active: boolean): void {
    if (!this.ctx || !this.bgmGain) return;
    const target = active ? 0.17 : 0.48;
    const tau = active ? 0.08 : 0.35;
    this.bgmGain.gain.setTargetAtTime(target, this.ctx.currentTime, tau);
  }

  private async playDropInVoiceOrCue(
    voiceId: string,
    persona: VoicePersona,
    options?: SpeakOptions
  ): Promise<void> {
    const token = ++this.voiceLoadToken;
    try {
      const url = await this.resolveDropInAudioUrl(voiceId);
      if (token !== this.voiceLoadToken || this.disposed) return;
      if (this.muted) {
        options?.onEnd?.('muted');
        return;
      }

      if (!url || !this.ctx || !this.sfxGain) {
        this.playDialogueCue(persona);
        options?.onEnd?.('fallback');
        return;
      }

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume().catch(() => {});
        if (token !== this.voiceLoadToken || this.disposed) return;
        if (this.muted) {
          options?.onEnd?.('muted');
          return;
        }
        if (this.ctx.state === 'suspended') {
          this.playDialogueCue(persona);
          options?.onEnd?.('fallback');
          return;
        }
      }

      const buffer = await this.loadAudioBufferFromUrl(url);
      if (token !== this.voiceLoadToken || this.disposed) return;
      if (this.muted) {
        options?.onEnd?.('muted');
        return;
      }

      if (!buffer || !this.ctx || !this.sfxGain) {
        this.playDialogueCue(persona);
        options?.onEnd?.('fallback');
        return;
      }

      try {
        this.activeVoiceSource?.stop();
      } catch {
        // Ignore
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const voiceGain = this.ctx.createGain();
      voiceGain.gain.value = 1.0;
      src.connect(voiceGain);
      voiceGain.connect(this.sfxGain);
      src.onended = () => {
        if (this.activeVoiceSource === src) {
          this.activeVoiceSource = null;
          this.setVoiceDucking(false);
        }
        if (token === this.voiceLoadToken && !this.disposed) {
          options?.onEnd?.('ended');
        }
      };
      this.activeVoiceSource = src;
      this.setVoiceDucking(true);
      options?.onStart?.(buffer.duration);
      src.start(this.ctx.currentTime);
    } catch {
      if (token === this.voiceLoadToken && !this.disposed) {
        this.playDialogueCue(persona);
        options?.onEnd?.('error');
      }
    }
  }

  public stopSpeech(): void {
    this.voiceLoadToken += 1;
    this.setVoiceDucking(false);
    if (this.activeVoiceSource) {
      try {
        this.activeVoiceSource.stop();
      } catch {
        // Ignore
      }
      this.activeVoiceSource = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.bgmLoadToken += 1;
    this.stopSpeech();
    if (this.ambientTimer !== null) {
      window.clearInterval(this.ambientTimer);
      this.ambientTimer = null;
    }
    try {
      this.activeFileBgmSource?.stop();
      this.windSource?.stop();
      this.rainSource?.stop();
      this.padLfo?.stop();
      this.subOscA?.stop();
      this.subOscB?.stop();
      this.padVoiceOscs.forEach(([a, b]) => {
        a.stop();
        b.stop();
      });
      void this.ctx?.close();
    } catch {
      // Ignore
    }
    this.ctx = null;
  }
}
