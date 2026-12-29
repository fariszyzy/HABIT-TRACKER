/**
 * «كريستال وندى» (Crystal & Dew) Web Audio API Sound Engine
 * Zero-dependency procedural glassy bell & dew synthesizer with studio stereo
 * convolution reverb, dynamics compression, and Safari/iPadOS gesture unlocking.
 */

export const CRYSTAL_STEP_SCALE = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.00, // A5
  987.77, // B5
  1174.66, // D6
  1318.51, // E6
] as const;

export type CrystalCueType = 'step' | 'penultimate' | 'complete' | 'all-done' | 'undo';

export interface CrystalNoteSpec {
  freq: number;
  offsetSec: number;
  decaySec: number;
  gain: number;
  attackSec?: number;
  shimmer?: number;
  warmth?: boolean;
}

/**
 * Pure scale resolver for multi-step habit progress.
 * Maps stepIndex (1-based) cleanly onto the ascending Crystal & Dew scale.
 */
export function getStepNoteFrequency(stepIndex: number, target?: number): number {
  const safeStep = Math.max(1, Math.floor(Number.isFinite(stepIndex) ? stepIndex : 1));
  const maxIndex = CRYSTAL_STEP_SCALE.length - 1;
  if (target && target > CRYSTAL_STEP_SCALE.length) {
    const progress = Math.min(1, (safeStep - 1) / Math.max(1, target - 1));
    return CRYSTAL_STEP_SCALE[Math.min(maxIndex, Math.round(progress * maxIndex))];
  }
  return CRYSTAL_STEP_SCALE[Math.min(maxIndex, safeStep - 1)];
}

/**
 * Deterministic musical note plans for all 5 Crystal & Dew cues.
 */
export function getCueNotePlan(cue: CrystalCueType, stepIndex = 1, target?: number): CrystalNoteSpec[] {
  switch (cue) {
    case 'step': {
      const freq = getStepNoteFrequency(stepIndex, target);
      return [{ freq, offsetSec: 0, decaySec: 0.42, gain: 0.2, attackSec: 0.004, shimmer: 1.0 }];
    }
    case 'penultimate':
      // Uplifting two-note rising crystal shimmer: A5 → D6 (65ms stagger)
      return [
        { freq: 880.0, offsetSec: 0, decaySec: 0.56, gain: 0.21, attackSec: 0.004, shimmer: 1.15 },
        { freq: 1174.66, offsetSec: 0.065, decaySec: 0.72, gain: 0.24, attackSec: 0.004, shimmer: 1.25 },
      ];
    case 'complete':
      // Luminous 5-note cascading crystal major-9th arpeggio: C5 → E5 → G5 → B5 → D6
      return [
        { freq: 523.25, offsetSec: 0.00, decaySec: 0.78, gain: 0.19, attackSec: 0.004, shimmer: 1.0 },
        { freq: 659.25, offsetSec: 0.048, decaySec: 0.80, gain: 0.20, attackSec: 0.004, shimmer: 1.05 },
        { freq: 783.99, offsetSec: 0.096, decaySec: 0.84, gain: 0.21, attackSec: 0.004, shimmer: 1.1 },
        { freq: 987.77, offsetSec: 0.144, decaySec: 0.90, gain: 0.21, attackSec: 0.004, shimmer: 1.2 },
        { freq: 1174.66, offsetSec: 0.194, decaySec: 1.05, gain: 0.23, attackSec: 0.005, shimmer: 1.3 },
      ];
    case 'all-done':
      // Grand two-wave sparkling crystal chime fanfare resolving on lush high chord + warm octave pad
      return [
        // Wave 1: sparkling ascending arpeggio
        { freq: 523.25, offsetSec: 0.00, decaySec: 0.78, gain: 0.17, attackSec: 0.004, shimmer: 1.0 },
        { freq: 659.25, offsetSec: 0.05, decaySec: 0.80, gain: 0.18, attackSec: 0.004, shimmer: 1.05 },
        { freq: 783.99, offsetSec: 0.10, decaySec: 0.84, gain: 0.19, attackSec: 0.004, shimmer: 1.1 },
        { freq: 987.77, offsetSec: 0.15, decaySec: 0.90, gain: 0.19, attackSec: 0.004, shimmer: 1.15 },
        { freq: 1174.66, offsetSec: 0.20, decaySec: 0.98, gain: 0.20, attackSec: 0.004, shimmer: 1.25 },
        // Wave 2: lush resonant chord bloom + warm C4 octave harmonic underneath (~1.4s bloom)
        { freq: 261.63, offsetSec: 0.27, decaySec: 1.38, gain: 0.14, attackSec: 0.006, shimmer: 0.2, warmth: true },
        { freq: 783.99, offsetSec: 0.28, decaySec: 1.26, gain: 0.15, attackSec: 0.005, shimmer: 1.1 },
        { freq: 987.77, offsetSec: 0.33, decaySec: 1.30, gain: 0.16, attackSec: 0.005, shimmer: 1.2 },
        { freq: 1174.66, offsetSec: 0.38, decaySec: 1.36, gain: 0.18, attackSec: 0.005, shimmer: 1.25 },
        { freq: 1567.98, offsetSec: 0.44, decaySec: 1.42, gain: 0.19, attackSec: 0.005, shimmer: 1.35 },
      ];
    case 'undo':
      // Quiet, soft downward two-tone dew pluck: E5 → C5 (45ms stagger)
      return [
        { freq: 659.25, offsetSec: 0, decaySec: 0.22, gain: 0.10, attackSec: 0.005, shimmer: 0.45 },
        { freq: 523.25, offsetSec: 0.045, decaySec: 0.28, gain: 0.09, attackSec: 0.005, shimmer: 0.35 },
      ];
  }
}

type AudioGraph = {
  ctx: AudioContext;
  dryBus: GainNode;
  wetSend: GainNode;
  compressor: DynamicsCompressorNode;
  masterGain: GainNode;
};

let graph: AudioGraph | null = null;
let audioEnabled = true;
let gestureHooked = false;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * Generates a warm, silky stereo studio reverb impulse response (~1.4s tail)
 * using exponentially decaying 1-pole low-pass filtered noise.
 */
function createStudioReverbBuffer(ctx: AudioContext, durationSec = 1.4): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    const smoothing = ch === 0 ? 0.24 : 0.21;
    // Slight deterministic LCG per channel for warm, smooth stereo diffusion without harsh peaks
    let seed = ch === 0 ? 1337 : 7919;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      lp += (white - lp) * smoothing;
      const progress = i / length;
      const env = Math.pow(1 - progress, 2.75);
      // Gentle 8ms pre-delay bloom so initial crystalline attack stays crisp
      const preDelay = i < sampleRate * 0.008 ? i / (sampleRate * 0.008) : 1;
      data[i] = lp * env * preDelay * 0.72;
    }
  }
  return buffer;
}

function ensureGraph(): AudioGraph | null {
  if (graph && graph.ctx.state !== 'closed') return graph;
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  try {
    const ctx = new Ctor();
    const dryBus = ctx.createGain();
    dryBus.gain.value = 0.77;

    const wetSend = ctx.createGain();
    wetSend.gain.value = 0.24;

    const convolver = ctx.createConvolver();
    convolver.buffer = createStudioReverbBuffer(ctx, 1.4);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.16;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.84;

    dryBus.connect(compressor);
    wetSend.connect(convolver);
    convolver.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    graph = { ctx, dryBus, wetSend, compressor, masterGain };
    return graph;
  } catch {
    return null;
  }
}

/**
 * Safely creates and resumes the AudioContext on a user touch/click gesture.
 */
export function unlockCrystalDewAudio(): void {
  const g = ensureGraph();
  if (!g) return;
  if (g.ctx.state === 'suspended') {
    void g.ctx.resume().catch(() => {});
  }
}

function installGestureUnlock(): void {
  if (gestureHooked || typeof window === 'undefined') return;
  gestureHooked = true;
  const onGesture = () => {
    if (!audioEnabled) return;
    unlockCrystalDewAudio();
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('touchstart', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
}

function scheduleVoice(g: AudioGraph, spec: CrystalNoteSpec, baseTime: number): void {
  const { ctx, dryBus, wetSend } = g;
  const start = baseTime + spec.offsetSec;
  const attack = spec.attackSec ?? 0.004;
  const decay = Math.max(0.18, spec.decaySec);
  const shimmer = spec.shimmer ?? 1.0;

  const voiceOut = ctx.createGain();
  voiceOut.gain.value = 1;
  voiceOut.connect(dryBus);
  voiceOut.connect(wetSend);

  const partials: Array<{ mult: number; amp: number; decayMult: number }> = spec.warmth
    ? [
        { mult: 1.0, amp: spec.gain, decayMult: 1.0 },
        { mult: 2.0, amp: spec.gain * 0.22, decayMult: 0.72 },
      ]
    : [
        // Fundamental sine
        { mult: 1.0, amp: spec.gain, decayMult: 1.0 },
        // Bell harmonic overtone at 2x
        { mult: 2.0, amp: spec.gain * 0.24, decayMult: 0.70 },
        // Crystalline shimmer partial at 3x
        { mult: 3.0, amp: spec.gain * 0.09 * shimmer, decayMult: 0.42 },
        // Airy glass/dew inharmonic sparkle at 4.07x
        { mult: 4.07, amp: spec.gain * 0.055 * shimmer, decayMult: 0.28 },
      ];

  const nyquist = ctx.sampleRate * 0.48;
  let longestOsc: OscillatorNode | null = null;
  let longestEnd = 0;

  for (const partial of partials) {
    const freq = spec.freq * partial.mult;
    if (freq >= nyquist || partial.amp <= 0.0005) continue;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);

    const end = start + Math.max(0.09, decay * partial.decayMult);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(partial.amp, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(env);
    env.connect(voiceOut);
    osc.start(start);
    osc.stop(end + 0.025);

    if (end > longestEnd) {
      longestEnd = end;
      longestOsc = osc;
    }
  }

  if (longestOsc) {
    longestOsc.onended = () => {
      try {
        voiceOut.disconnect();
      } catch {
        // Already disconnected
      }
    };
  }
}

function playCue(cue: CrystalCueType, stepIndex?: number, target?: number): void {
  if (!audioEnabled) return;
  installGestureUnlock();
  const g = ensureGraph();
  if (!g) return;

  const trigger = () => {
    const baseTime = g.ctx.currentTime + 0.006;
    for (const note of getCueNotePlan(cue, stepIndex, target)) {
      scheduleVoice(g, note, baseTime);
    }
  };

  if (g.ctx.state === 'suspended') {
    void g.ctx.resume().then(trigger).catch(() => {});
  } else {
    trigger();
  }
}

export const crystalDewAudio = {
  setEnabled(enabled: boolean): void {
    audioEnabled = enabled;
    if (enabled) installGestureUnlock();
  },
  isEnabled(): boolean {
    return audioEnabled;
  },
  unlock: unlockCrystalDewAudio,
  playStep(stepIndex: number, target?: number): void {
    playCue('step', stepIndex, target);
  },
  playPenultimate(): void {
    playCue('penultimate');
  },
  playComplete(): void {
    playCue('complete');
  },
  playAllDone(): void {
    playCue('all-done');
  },
  playUndo(): void {
    playCue('undo');
  },
};
