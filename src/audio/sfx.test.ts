import { describe, it, expect } from 'vitest'
import { createSfx } from './sfx'
import type { SfxCue } from './sfx'

// ---------------------------------------------------------------------------
// A fake WebAudio graph. It records every node, every scheduled parameter event
// and every connection, so the tests can assert on the synthesis without ever
// touching a real AudioContext (jsdom has none, and a real one refuses to start
// outside a user gesture).
// ---------------------------------------------------------------------------

type ParamEvent = { kind: 'set' | 'linear' | 'exp'; value: number; time: number }

class FakeParam {
  value: number
  readonly events: ParamEvent[] = []

  constructor(initial: number) {
    this.value = initial
  }

  setValueAtTime(value: number, time: number): this {
    this.value = value
    this.events.push({ kind: 'set', value, time })
    return this
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.value = value
    this.events.push({ kind: 'linear', value, time })
    return this
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    this.value = value
    this.events.push({ kind: 'exp', value, time })
    return this
  }

  cancelScheduledValues(): this {
    this.events.length = 0
    return this
  }
}

class FakeNode {
  readonly outputs: FakeNode[] = []
  disconnects = 0

  connect(destination: FakeNode): FakeNode {
    this.outputs.push(destination)
    return destination
  }

  disconnect(): void {
    this.disconnects++
  }
}

class FakeScheduled extends FakeNode {
  readonly startTimes: number[] = []
  readonly stopTimes: number[] = []
  onended: (() => void) | null = null

  start(time: number): void {
    this.startTimes.push(time)
  }

  stop(time: number): void {
    this.stopTimes.push(time)
  }
}

class FakeOscillator extends FakeScheduled {
  type: OscillatorType = 'sine'
  readonly frequency = new FakeParam(440)
}

class FakeBuffer {
  private readonly data: Float32Array

  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = new Float32Array(length)
  }

  getChannelData(): Float32Array {
    return this.data
  }
}

class FakeBufferSource extends FakeScheduled {
  buffer: FakeBuffer | null = null
  loop = false
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1)
}

class FakeFilter extends FakeNode {
  type = 'allpass'
  readonly frequency = new FakeParam(350)
  readonly Q = new FakeParam(1)
}

class FakeCtx {
  currentTime = 12.5
  state: 'suspended' | 'running' | 'closed' = 'suspended'
  sampleRate = 44100
  resumeCalls = 0
  readonly destination = new FakeNode()
  readonly oscillators: FakeOscillator[] = []
  readonly gains: FakeGain[] = []
  readonly filters: FakeFilter[] = []
  readonly sources: FakeBufferSource[] = []
  readonly buffers: FakeBuffer[] = []

  createOscillator(): FakeOscillator {
    const o = new FakeOscillator()
    this.oscillators.push(o)
    return o
  }

  createGain(): FakeGain {
    const g = new FakeGain()
    this.gains.push(g)
    return g
  }

  createBiquadFilter(): FakeFilter {
    const f = new FakeFilter()
    this.filters.push(f)
    return f
  }

  createBufferSource(): FakeBufferSource {
    const s = new FakeBufferSource()
    this.sources.push(s)
    return s
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeBuffer {
    const b = new FakeBuffer(numberOfChannels, length, sampleRate)
    this.buffers.push(b)
    return b
  }

  resume(): Promise<void> {
    this.resumeCalls++
    this.state = 'running'
    return Promise.resolve()
  }
}

type Harness = { created: FakeCtx[]; factory: () => AudioContext; calls: () => number }

function harness(): Harness {
  const created: FakeCtx[] = []
  let calls = 0
  const factory = (): AudioContext => {
    calls++
    const c = new FakeCtx()
    created.push(c)
    return c as unknown as AudioContext
  }
  return { created, factory, calls: () => calls }
}

function reaches(node: FakeNode, target: FakeNode): boolean {
  return node.outputs.some((o) => o === target || reaches(o, target))
}

const ALL_CUES: SfxCue[] = ['launch', 'land', 'crash', 'gate', 'warn', 'click']

// ---------------------------------------------------------------------------

describe('createSfx muting', () => {
  it('starts unmuted', () => {
    expect(createSfx(harness().factory).muted()).toBe(false)
  })

  it('never constructs a context while muted', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.setMuted(true)
    for (const cue of ALL_CUES) sfx.play(cue)
    expect(h.calls()).toBe(0)
    expect(h.created).toHaveLength(0)
  })

  it('reports the muted flag back', () => {
    const sfx = createSfx(harness().factory)
    sfx.setMuted(true)
    expect(sfx.muted()).toBe(true)
    sfx.setMuted(false)
    expect(sfx.muted()).toBe(false)
  })

  it('makes no new nodes after being muted mid-session', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.play('launch')
    const ctx = h.created[0]!
    const before = ctx.oscillators.length
    sfx.setMuted(true)
    sfx.play('launch')
    sfx.play('gate')
    expect(ctx.oscillators.length).toBe(before)
  })

  it('resumes making sound after unmuting', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.setMuted(true)
    sfx.play('launch')
    sfx.setMuted(false)
    sfx.play('launch')
    expect(h.created).toHaveLength(1)
    expect(h.created[0]!.oscillators).toHaveLength(1)
  })
})

describe('createSfx context lifecycle', () => {
  it('creates the context lazily on the first play, not at construction', () => {
    const h = harness()
    createSfx(h.factory)
    expect(h.calls()).toBe(0)
  })

  it('creates the context once and reuses it', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.play('launch')
    sfx.play('land')
    sfx.play('click')
    expect(h.calls()).toBe(1)
    expect(h.created).toHaveLength(1)
    expect(h.created[0]!.oscillators).toHaveLength(3)
  })

  it('resumes a suspended context exactly once', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.play('launch')
    const ctx = h.created[0]!
    expect(ctx.resumeCalls).toBe(1)
    expect(ctx.state).toBe('running')
    sfx.play('launch')
    expect(ctx.resumeCalls).toBe(1)
  })

  it('survives a context factory that throws and does not retry it', () => {
    let calls = 0
    const sfx = createSfx(() => {
      calls++
      throw new Error('no WebAudio here')
    })
    expect(() => sfx.play('launch')).not.toThrow()
    expect(() => sfx.play('crash')).not.toThrow()
    expect(calls).toBe(1)
  })

  it('is silent but safe with the default factory under jsdom', () => {
    const sfx = createSfx()
    expect(() => sfx.play('launch')).not.toThrow()
  })
})

describe('cue synthesis', () => {
  it('plays launch as a single sawtooth oscillator through a single gain', () => {
    const h = harness()
    createSfx(h.factory).play('launch')
    const ctx = h.created[0]!
    expect(ctx.oscillators).toHaveLength(1)
    expect(ctx.gains).toHaveLength(1)
    expect(ctx.sources).toHaveLength(0)
    const osc = ctx.oscillators[0]!
    expect(osc.type).toBe('sawtooth')
    expect(osc.frequency.events[0]!.value).toBe(80)
    expect(osc.frequency.events.at(-1)!.value).toBe(40)
  })

  it('schedules launch over 0.35 s from the context clock', () => {
    const h = harness()
    createSfx(h.factory).play('launch')
    const ctx = h.created[0]!
    const osc = ctx.oscillators[0]!
    expect(osc.startTimes).toEqual([12.5])
    expect(osc.stopTimes[0]).toBeCloseTo(12.5 + 0.35, 9)
  })

  it('plays land as a rising sine chime', () => {
    const h = harness()
    createSfx(h.factory).play('land')
    const osc = h.created[0]!.oscillators[0]!
    expect(osc.type).toBe('sine')
    expect(osc.frequency.events[0]!.value).toBe(440)
    expect(osc.frequency.events.at(-1)!.value).toBe(660)
  })

  it('plays gate as an 880 Hz blip', () => {
    const h = harness()
    createSfx(h.factory).play('gate')
    const ctx = h.created[0]!
    const osc = ctx.oscillators[0]!
    expect(osc.frequency.events[0]!.value).toBe(880)
    expect(osc.stopTimes[0]! - osc.startTimes[0]!).toBeLessThan(0.2)
  })

  it('plays crash as filtered noise with no oscillator at all', () => {
    const h = harness()
    createSfx(h.factory).play('crash')
    const ctx = h.created[0]!
    expect(ctx.oscillators).toHaveLength(0)
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.filters).toHaveLength(1)
    expect(ctx.filters[0]!.type).toBe('lowpass')
    expect(ctx.sources[0]!.buffer).not.toBeNull()
  })

  it('synthesises the noise buffer deterministically and reuses it', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.play('crash')
    sfx.play('crash')
    const ctx = h.created[0]!
    expect(ctx.buffers).toHaveLength(1)
    expect(ctx.sources[0]!.buffer).toBe(ctx.sources[1]!.buffer)
    const data = ctx.buffers[0]!.getChannelData()
    expect(data.length).toBeGreaterThan(1000)
    let nonZero = 0
    for (const v of data) {
      expect(Number.isFinite(v)).toBe(true)
      expect(Math.abs(v)).toBeLessThanOrEqual(1)
      if (v !== 0) nonZero++
    }
    expect(nonZero).toBeGreaterThan(data.length / 2)
  })

  it('produces one voice for every cue', () => {
    for (const cue of ALL_CUES) {
      const h = harness()
      createSfx(h.factory).play(cue)
      const ctx = h.created[0]!
      expect(ctx.oscillators.length + ctx.sources.length).toBe(1)
      expect(ctx.gains).toHaveLength(1)
    }
  })

  it('routes every voice through to the destination', () => {
    for (const cue of ALL_CUES) {
      const h = harness()
      createSfx(h.factory).play(cue)
      const ctx = h.created[0]!
      const voice: FakeNode | undefined = ctx.oscillators[0] ?? ctx.sources[0]
      expect(voice).toBeDefined()
      expect(reaches(voice!, ctx.destination)).toBe(true)
    }
  })

  it('gives every cue a rising-then-falling gain envelope', () => {
    for (const cue of ALL_CUES) {
      const h = harness()
      createSfx(h.factory).play(cue)
      const events = h.created[0]!.gains[0]!.gain.events
      expect(events.length).toBeGreaterThanOrEqual(3)
      const peak = Math.max(...events.map((e) => e.value))
      expect(peak).toBeGreaterThan(0)
      expect(peak).toBeLessThanOrEqual(1)
      expect(events.at(-1)!.value).toBeLessThan(peak)
      for (let i = 1; i < events.length; i++) {
        expect(events[i]!.time).toBeGreaterThanOrEqual(events[i - 1]!.time)
      }
    }
  })

  it('never schedules an exponential ramp to zero', () => {
    for (const cue of ALL_CUES) {
      const h = harness()
      createSfx(h.factory).play(cue)
      const ctx = h.created[0]!
      const params = [
        ...ctx.gains.map((g) => g.gain),
        ...ctx.oscillators.map((o) => o.frequency),
        ...ctx.filters.map((f) => f.frequency),
      ]
      for (const p of params) {
        for (const e of p.events) {
          if (e.kind === 'exp') expect(e.value).toBeGreaterThan(0)
        }
      }
    }
  })

  it('starts and stops every voice exactly once', () => {
    for (const cue of ALL_CUES) {
      const h = harness()
      createSfx(h.factory).play(cue)
      const ctx = h.created[0]!
      const voice: FakeScheduled | undefined = ctx.oscillators[0] ?? ctx.sources[0]
      expect(voice!.startTimes).toHaveLength(1)
      expect(voice!.stopTimes).toHaveLength(1)
      expect(voice!.stopTimes[0]!).toBeGreaterThan(voice!.startTimes[0]!)
    }
  })

  it('tears the voice down when it ends so nodes do not accumulate', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.play('launch')
    sfx.play('crash')
    const ctx = h.created[0]!
    ctx.oscillators[0]!.onended?.()
    ctx.sources[0]!.onended?.()
    expect(ctx.oscillators[0]!.disconnects).toBeGreaterThan(0)
    expect(ctx.sources[0]!.disconnects).toBeGreaterThan(0)
    expect(ctx.gains.every((g) => g.disconnects > 0)).toBe(true)
    expect(ctx.filters[0]!.disconnects).toBeGreaterThan(0)
  })

  it('keeps voices independent across repeated plays', () => {
    const h = harness()
    const sfx = createSfx(h.factory)
    sfx.play('warn')
    const ctx = h.created[0]!
    ctx.currentTime = 20
    sfx.play('warn')
    expect(ctx.oscillators).toHaveLength(2)
    expect(ctx.oscillators[0]).not.toBe(ctx.oscillators[1])
    expect(ctx.oscillators[1]!.startTimes).toEqual([20])
  })
})
