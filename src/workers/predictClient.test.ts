import { describe, it, expect } from 'vitest'
import {
  bodyMapOf,
  createPredictor,
  createRequestHandler,
  handleRequest,
} from './predictClient'
import type { PredictRequest, PredictResponse, PredictorMessage } from './predictClient'
import { predict } from '../physics/predict'
import type { PredictOpts } from '../physics/predict'
import * as V from '../physics/vec2'
import type { Body, ShipState } from '../physics/types'
import type { LevelDef } from '../levels/schema'

const HOME: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0x8899aa,
  start: true,
  fixed: { x: 0, y: 0 },
}

const LEVEL: LevelDef = {
  id: 'l1',
  chapter: 1,
  name: 'First Light',
  hint: 'Drag from the surface to aim.',
  bodies: [HOME],
  startAngle: 0,
  maxLaunchSpeed: 2500,
  escapeRadius: 5e8,
  maxFlightSeconds: 7200,
  timeScaleDefault: 1,
  objective: { kind: 'land', bodyId: 'home', padCenter: Math.PI, padHalfWidth: 0.25, landSpeedLimit: 300 },
  parAttempts: 3,
  parDv: 2000,
  solution: null,
}

const OPTS: PredictOpts = { escapeRadius: LEVEL.escapeRadius, maxSteps: 2000 }

const shot = (speed: number, dir: number): ShipState => ({
  pos: { x: HOME.radius + 5, y: 0 },
  vel: V.fromAngle(dir, speed),
  t: 0,
})

type PredictMessage = Extract<PredictorMessage, { kind: 'predict' }>

const predictMessages = (posted: readonly PredictorMessage[]): PredictMessage[] =>
  posted.filter((m): m is PredictMessage => m.kind === 'predict')

/**
 * A stand-in for a real `Worker`: it records what the client posts, lets a test
 * hand-deliver responses, and counts terminations. No worker is ever spawned in
 * jsdom, so these tests stay fast and deterministic.
 */
type FakeWorker = {
  posted: PredictorMessage[]
  terminated: number
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  /** Wired by the integration test to route posted messages into a real worker-side handler. */
  onPost: ((message: PredictorMessage) => void) | null
  postMessage(message: unknown): void
  terminate(): void
  deliver(response: PredictResponse): void
}

function fakeWorker(): FakeWorker {
  const w: FakeWorker = {
    posted: [],
    terminated: 0,
    onmessage: null,
    onPost: null,
    postMessage(message: unknown): void {
      const m = message as PredictorMessage
      w.posted.push(m)
      w.onPost?.(m)
    },
    terminate(): void {
      w.terminated += 1
    },
    deliver(response: PredictResponse): void {
      w.onmessage?.(new MessageEvent<PredictResponse>('message', { data: response }))
    },
  }
  return w
}

const asWorker = (w: FakeWorker): Worker => w as unknown as Worker

const emptyResponse = (seq: number): PredictResponse => ({
  seq,
  points: [{ x: seq, y: seq }],
  end: { kind: 'budget', t: seq },
})

describe('bodyMapOf', () => {
  it('keys every body by its id', () => {
    const map = bodyMapOf(LEVEL.bodies)
    expect(map.size).toBe(1)
    expect(map.get('home')).toBe(HOME)
  })
})

describe('handleRequest', () => {
  it('returns exactly what predict returns for the same ship and options', () => {
    const ship = shot(500, Math.PI / 2)
    const req: PredictRequest = { seq: 7, ship, opts: OPTS }
    const res = handleRequest(req, bodyMapOf(LEVEL.bodies))
    const direct = predict(ship, bodyMapOf(LEVEL.bodies), OPTS)

    expect(res.points).toEqual(direct.points)
    expect(res.end).toEqual(direct.end)
  })

  it('carries the request sequence number through to the response', () => {
    const res = handleRequest({ seq: 42, ship: shot(500, Math.PI / 2), opts: OPTS }, bodyMapOf(LEVEL.bodies))
    expect(res.seq).toBe(42)
  })

  it('sends only the drawable polyline, not the sampled states', () => {
    const res = handleRequest({ seq: 1, ship: shot(500, Math.PI / 2), opts: OPTS }, bodyMapOf(LEVEL.bodies))
    expect(Object.keys(res).sort()).toEqual(['end', 'points', 'seq'])
  })
})

describe('createRequestHandler (the worker side)', () => {
  it('answers a prediction request once a level has been received', () => {
    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))

    handle({ kind: 'level', level: LEVEL })
    handle({ kind: 'predict', req: { seq: 3, ship: shot(500, Math.PI / 2), opts: OPTS } })

    expect(out).toHaveLength(1)
    expect(out[0].seq).toBe(3)
    expect(out[0].end.kind).toBe('contact')
  })

  it('ignores a request that arrives before any level', () => {
    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))

    handle({ kind: 'predict', req: { seq: 1, ship: shot(500, Math.PI / 2), opts: OPTS } })

    expect(out).toEqual([])
  })

  it('predicts against the most recently received level', () => {
    // 2400 m/s beats escape speed off the little moon (2376 m/s) and so never
    // comes back; off a body forty times the mass it is a lob that falls
    // straight back down. The two levels therefore cannot give the same answer.
    const heavy: LevelDef = { ...LEVEL, bodies: [{ ...HOME, mass: HOME.mass * 40 }] }
    const climb = { seq: 1, ship: shot(2400, Math.PI / 2), opts: OPTS } as const

    const light: PredictResponse[] = []
    const lightHandle = createRequestHandler((r) => light.push(r))
    lightHandle({ kind: 'level', level: LEVEL })
    lightHandle({ kind: 'predict', req: climb })
    expect(light[0].end.kind).not.toBe('contact')

    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))
    handle({ kind: 'level', level: LEVEL })
    handle({ kind: 'level', level: heavy })
    handle({ kind: 'predict', req: climb })

    expect(out[0].end.kind).toBe('contact')
  })
})

describe('createPredictor', () => {
  it('has no result before the worker answers', () => {
    const w = fakeWorker()
    expect(createPredictor(() => asWorker(w)).latest()).toBeNull()
  })

  it('refuses to predict before a level is set', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    expect(() => p.request(shot(500, Math.PI / 2), OPTS)).toThrow(/setLevel/)
    expect(w.posted).toEqual([])
  })

  it('sends the level once and stamps each request with a rising sequence number', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))

    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)
    p.request(shot(600, Math.PI / 2), OPTS)

    expect(w.posted[0]).toEqual({ kind: 'level', level: LEVEL })
    const reqs = predictMessages(w.posted)
    expect(reqs.map((m) => m.req.seq)).toEqual([1, 2])
    expect(reqs[1].req.ship.vel.y).toBeCloseTo(600, 6)
    expect(reqs[0].req.opts).toEqual(OPTS)
  })

  it('keeps the newest result and drops one that arrives out of order', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    const seen: number[] = []
    p.onResult((r) => seen.push(r.seq))

    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)
    p.request(shot(600, Math.PI / 2), OPTS)

    w.deliver(emptyResponse(2))
    w.deliver(emptyResponse(1))

    expect(p.latest()?.seq).toBe(2)
    expect(seen).toEqual([2])
  })

  it('notifies every listener, in order, for each fresh result', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    const a: number[] = []
    const b: number[] = []
    p.onResult((r) => a.push(r.seq))
    p.onResult((r) => b.push(r.seq))

    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)
    p.request(shot(600, Math.PI / 2), OPTS)
    w.deliver(emptyResponse(1))
    w.deliver(emptyResponse(2))

    expect(a).toEqual([1, 2])
    expect(b).toEqual([1, 2])
  })

  it('discards a result computed against a level that has since been replaced', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))

    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)
    p.setLevel({ ...LEVEL, id: 'l2' })

    w.deliver(emptyResponse(1))
    expect(p.latest()).toBeNull()

    p.request(shot(500, Math.PI / 2), OPTS)
    w.deliver(emptyResponse(2))
    expect(p.latest()?.seq).toBe(2)
  })

  it('terminates the worker on dispose, once, and refuses further requests', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    p.setLevel(LEVEL)

    p.dispose()
    p.dispose()

    expect(w.terminated).toBe(1)
    expect(() => p.request(shot(500, Math.PI / 2), OPTS)).toThrow(/disposed/)
  })

  it('stops notifying listeners after dispose', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    const seen: number[] = []
    p.onResult((r) => seen.push(r.seq))
    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)

    p.dispose()
    w.deliver(emptyResponse(1))

    expect(seen).toEqual([])
    expect(p.latest()).toBeNull()
  })

  it('ignores a message whose payload is not a prediction response', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)

    w.onmessage?.(new MessageEvent<unknown>('message', { data: { nonsense: true } }))

    expect(p.latest()).toBeNull()
  })

  it('round-trips through the real worker-side handler', () => {
    const w = fakeWorker()
    w.onPost = createRequestHandler((r) => w.deliver(r))
    const p = createPredictor(() => asWorker(w))

    const ship = shot(500, Math.PI / 2)
    p.setLevel(LEVEL)
    p.request(ship, OPTS)

    const direct = predict(ship, bodyMapOf(LEVEL.bodies), OPTS)
    const got = p.latest()
    expect(got).not.toBeNull()
    expect(got!.seq).toBe(1)
    expect(got!.points).toEqual(direct.points)
    expect(got!.end).toEqual(direct.end)
  })
})
