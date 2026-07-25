/**
 * Sound cues, synthesised on the fly with WebAudio.
 *
 * There are no asset files: every cue is an oscillator (or a deterministic
 * noise burst) shaped by a gain envelope, which keeps the shipped bundle to
 * plain JavaScript and the container to static files.
 *
 * Two browser realities drive the design:
 *
 *  - An `AudioContext` may only be started from a user gesture, so the context
 *    is constructed lazily on the first `play()` and never at module load.
 *  - Environments without WebAudio (jsdom, locked-down browsers) must degrade
 *    to silence rather than throw, so a failing factory is remembered and never
 *    retried.
 *
 * While muted, `play()` returns before touching the factory at all — a muted
 * session never creates an audio context.
 */

/** The cues the game can fire. */
export type SfxCue = 'launch' | 'land' | 'crash' | 'gate' | 'warn' | 'click'

export type Sfx = {
  play(cue: SfxCue): void
  setMuted(m: boolean): void
  muted(): boolean
}

/** A swept oscillator voice. */
type ToneSpec = {
  kind: 'tone'
  wave: OscillatorType
  /** Starting frequency, Hz. */
  from: number
  /** Frequency at the end of the cue, Hz. Must be > 0 (exponential sweep). */
  to: number
  /** Cue length, seconds. */
  duration: number
  /** Envelope peak, 0..1. */
  peak: number
}

/** A low-passed noise-burst voice. */
type NoiseSpec = {
  kind: 'noise'
  /** Lowpass cutoff at the start of the burst, Hz. */
  cutoffFrom: number
  /** Lowpass cutoff at the end of the burst, Hz. */
  cutoffTo: number
  duration: number
  peak: number
}

type CueSpec = ToneSpec | NoiseSpec

const CUES: Readonly<Record<SfxCue, CueSpec>> = {
  /** Heavy descending saw — the commitment of a launch. */
  launch: { kind: 'tone', wave: 'sawtooth', from: 80, to: 40, duration: 0.35, peak: 0.32 },
  /** Rising two-note chime — you made it down intact. */
  land: { kind: 'tone', wave: 'sine', from: 440, to: 660, duration: 0.25, peak: 0.28 },
  /** Filtered noise burst — impact. */
  crash: { kind: 'noise', cutoffFrom: 1800, cutoffTo: 160, duration: 0.45, peak: 0.4 },
  /** Bright blip — a gate has been flown. */
  gate: { kind: 'tone', wave: 'square', from: 880, to: 880, duration: 0.12, peak: 0.2 },
  /** Low sour tone — a warning readout tripped. */
  warn: { kind: 'tone', wave: 'triangle', from: 320, to: 220, duration: 0.18, peak: 0.22 },
  /** Very short tick — UI feedback. */
  click: { kind: 'tone', wave: 'square', from: 1200, to: 900, duration: 0.045, peak: 0.12 },
}

/**
 * Exponential ramps are undefined at zero, so envelopes rest here instead of
 * at silence. -80 dB is inaudible.
 */
const MIN_GAIN = 1e-4

/** Envelope attack, seconds. Long enough to avoid a click, short enough to feel instant. */
const ATTACK = 0.008

/** Length of the shared noise buffer, seconds. Longer than the longest noise cue. */
const NOISE_SECONDS = 0.6

/** Fixed seed for the noise LCG — the same burst every time, no `Math.random()`. */
const NOISE_SEED = 0x9e3779b9

/** Fill a channel with deterministic white noise from a seeded LCG (Numerical Recipes). */
function fillNoise(data: Float32Array): void {
  let s = NOISE_SEED >>> 0
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    data[i] = (s / 0x100000000) * 2 - 1
  }
}

type AudioContextCtor = new () => AudioContext

/** Construct a real `AudioContext`, throwing where WebAudio is unavailable. */
function defaultContextFactory(): AudioContext {
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextCtor
    webkitAudioContext?: AudioContextCtor
  }
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext
  if (!Ctor) throw new Error('sfx: WebAudio is unavailable')
  return new Ctor()
}

/**
 * Create the sound engine.
 *
 * @param ctxFactory - injected for tests; defaults to a real `AudioContext`.
 */
export function createSfx(ctxFactory: () => AudioContext = defaultContextFactory): Sfx {
  let isMuted = false
  let ctx: AudioContext | null = null
  let unavailable = false
  let noise: AudioBuffer | null = null

  /** The context, created on first use. `null` once the environment has refused. */
  const context = (): AudioContext | null => {
    if (ctx) return ctx
    if (unavailable) return null
    try {
      ctx = ctxFactory()
    } catch {
      unavailable = true
      return null
    }
    return ctx
  }

  /** Browsers hand back a suspended context until a gesture unlocks it. */
  const unlock = (c: AudioContext): void => {
    if (c.state === 'suspended') void c.resume().catch(() => undefined)
  }

  /** One shared noise buffer per context — generating it per burst would stutter. */
  const noiseBuffer = (c: AudioContext): AudioBuffer => {
    if (noise) return noise
    const frames = Math.max(1, Math.floor(NOISE_SECONDS * c.sampleRate))
    const buf = c.createBuffer(1, frames, c.sampleRate)
    fillNoise(buf.getChannelData(0))
    noise = buf
    return buf
  }

  /** A gain node already wired to the destination, with the cue envelope scheduled on it. */
  const envelope = (c: AudioContext, t0: number, peak: number, duration: number): GainNode => {
    const g = c.createGain()
    g.gain.setValueAtTime(MIN_GAIN, t0)
    g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(ATTACK, duration * 0.5))
    g.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + duration)
    g.connect(c.destination)
    return g
  }

  const playTone = (c: AudioContext, spec: ToneSpec): void => {
    const t0 = c.currentTime
    const gain = envelope(c, t0, spec.peak, spec.duration)
    const osc = c.createOscillator()
    osc.type = spec.wave
    osc.frequency.setValueAtTime(spec.from, t0)
    osc.frequency.exponentialRampToValueAtTime(spec.to, t0 + spec.duration)
    osc.connect(gain)
    osc.onended = (): void => {
      osc.disconnect()
      gain.disconnect()
    }
    osc.start(t0)
    osc.stop(t0 + spec.duration)
  }

  const playNoise = (c: AudioContext, spec: NoiseSpec): void => {
    const t0 = c.currentTime
    const gain = envelope(c, t0, spec.peak, spec.duration)
    const filter = c.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(spec.cutoffFrom, t0)
    filter.frequency.exponentialRampToValueAtTime(spec.cutoffTo, t0 + spec.duration)
    filter.connect(gain)
    const src = c.createBufferSource()
    src.buffer = noiseBuffer(c)
    src.connect(filter)
    src.onended = (): void => {
      src.disconnect()
      filter.disconnect()
      gain.disconnect()
    }
    src.start(t0)
    src.stop(t0 + spec.duration)
  }

  return {
    play(cue) {
      if (isMuted) return
      const c = context()
      if (!c) return
      unlock(c)
      const spec = CUES[cue]
      if (spec.kind === 'tone') playTone(c, spec)
      else playNoise(c, spec)
    },
    setMuted(m) {
      isMuted = m
    },
    muted() {
      return isMuted
    },
  }
}
