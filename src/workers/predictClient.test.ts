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
import { coastForecast } from '../physics/coast'
import type { CoastOpts } from '../physics/coast'
import { railStateAt } from '../physics/rails'
import * as V from '../physics/vec2'
import type { Body, ShipState } from '../physics/types'
import type { LevelDef } from '../levels/schema'
import type { UniverseDef } from '../universe/schema'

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

// --- Explore mode: a two-body universe and the coast forecasts flown in it ---

const STAR: Body = {
  id: 'star',
  name: 'Star',
  mass: 1.99e30,
  radius: 6.96e8,
  color: 0xffd27f,
  fixed: { x: 0, y: 0 },
}

const ROCK: Body = {
  id: 'rock',
  name: 'Rock',
  mass: 5.97e24,
  radius: 6.37e6,
  color: 0x2f7fd4,
  rail: { parent: 'star', a: 1.2e10, e: 0.02, phase: 0 },
}

const UNIVERSE: UniverseDef = {
  id: 'test-cluster',
  name: 'Test Cluster',
  bodies: [STAR, ROCK],
  startBodyId: 'rock',
  startAngle: Math.PI / 2,
  maxLaunchSpeed: 12000,
}

const UNIVERSE_BODIES = bodyMapOf(UNIVERSE.bodies)

const COAST: CoastOpts = { maxSubsteps: 4000 }

/**
 * A ship five metres off Rock's surface, climbing straight up at `speed`
 * *relative to Rock* — so it carries the world's own orbital velocity, exactly
 * as a lift-off does.
 */
const lob = (speed: number): ShipState => {
  const rock = railStateAt(ROCK, UNIVERSE_BODIES, 0)
  return {
    pos: V.add(rock.pos, V.fromAngle(0, ROCK.radius + 5)),
    vel: V.add(rock.vel, V.fromAngle(0, speed)),
    t: 0,
  }
}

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

describe('handleRequest (coast)', () => {
  it('treats a request that names no kind as a mission', () => {
    // Back-compat: the request type gained a discriminant, and a message posted
    // without one — by an older build, or by a caller written before the split —
    // must still be answered as the campaign forecast it has always been.
    const ship = shot(500, Math.PI / 2)
    const bodies = bodyMapOf(LEVEL.bodies)

    const bare = handleRequest({ seq: 9, ship, opts: OPTS }, bodies)
    const named = handleRequest({ kind: 'mission', seq: 9, ship, opts: OPTS }, bodies)
    const direct = predict(ship, bodies, OPTS)

    expect(bare).toEqual(named)
    expect(bare.points).toEqual(direct.points)
    expect(bare.end).toEqual(direct.end)
  })

  it('returns exactly the points coastForecast returns for the same ship and options', () => {
    const ship = lob(2000)
    const res = handleRequest({ kind: 'coast', seq: 4, ship, opts: COAST }, UNIVERSE_BODIES)
    const direct = coastForecast(ship, UNIVERSE_BODIES, COAST)

    expect(res.seq).toBe(4)
    expect(res.points).toEqual(direct.points)
  })

  it('sends only the drawable polyline for a coast, not the whole forecast', () => {
    const res = handleRequest({ kind: 'coast', seq: 1, ship: lob(2000), opts: COAST }, UNIVERSE_BODIES)
    expect(Object.keys(res).sort()).toEqual(['end', 'points', 'seq'])
  })

  it('ends a coast on the body it touches, at the point the path stops', () => {
    const ship = lob(2000)
    const direct = coastForecast(ship, UNIVERSE_BODIES, COAST)
    expect(direct.contactBodyId).toBe('rock')

    const res = handleRequest({ kind: 'coast', seq: 1, ship, opts: COAST }, UNIVERSE_BODIES)
    expect(res.end.kind).toBe('contact')
    if (res.end.kind !== 'contact') throw new Error('unreachable')

    const last = res.points[res.points.length - 1]
    expect(res.end.contact.bodyId).toBe('rock')
    expect(res.end.contact.point).toEqual(last)
    expect(res.end.t).toBe(direct.seconds)

    // The reported bearing is measured against where Rock actually is at the
    // moment of contact, not where it was when the forecast started.
    const rock = railStateAt(ROCK, UNIVERSE_BODIES, direct.seconds)
    expect(V.dist(last, rock.pos)).toBeCloseTo(ROCK.radius, 0)
    expect(res.end.contact.surfaceAngle).toBeCloseTo(V.angle(V.sub(last, rock.pos)), 12)

    // A coast forecast draws where the path ends, not how fast it arrives:
    // explore mode has no landing limit, and the live sim measures the real
    // impact speed at the real contact.
    expect(res.end.contact.relSpeed).toBe(0)
  })

  it('ends a coast on its budget when the path is still flying, and never on escape', () => {
    const ship = lob(20000) // far above escape speed from Rock
    const opts: CoastOpts = { maxSubsteps: 120 }
    const direct = coastForecast(ship, UNIVERSE_BODIES, opts)
    expect(direct.contactBodyId).toBeNull()

    const res = handleRequest({ kind: 'coast', seq: 2, ship, opts }, UNIVERSE_BODIES)
    expect(res.end).toEqual({ kind: 'budget', t: direct.seconds })
  })
})

describe('createRequestHandler (the coast side)', () => {
  it('answers a coast request once a universe has been received', () => {
    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))

    handle({ kind: 'universe', universe: UNIVERSE })
    handle({ kind: 'predict', req: { kind: 'coast', seq: 3, ship: lob(2000), opts: COAST } })

    expect(out).toHaveLength(1)
    expect(out[0].seq).toBe(3)
    expect(out[0].end.kind).toBe('contact')
  })

  it('ignores a coast request that arrives before any cast', () => {
    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))

    handle({ kind: 'predict', req: { kind: 'coast', seq: 1, ship: lob(2000), opts: COAST } })

    expect(out).toEqual([])
  })

  it('forecasts against a universe that replaces a level', () => {
    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))

    handle({ kind: 'level', level: LEVEL })
    handle({ kind: 'universe', universe: UNIVERSE })
    handle({ kind: 'predict', req: { kind: 'coast', seq: 1, ship: lob(2000), opts: COAST } })

    // 'rock' exists only in the universe, so naming it proves the newer cast won.
    expect(out[0].end.kind).toBe('contact')
    if (out[0].end.kind !== 'contact') throw new Error('unreachable')
    expect(out[0].end.contact.bodyId).toBe('rock')
  })

  it('still answers a mission against a level after the split', () => {
    const out: PredictResponse[] = []
    const handle = createRequestHandler((r) => out.push(r))

    handle({ kind: 'level', level: LEVEL })
    handle({ kind: 'predict', req: { kind: 'mission', seq: 5, ship: shot(500, Math.PI / 2), opts: OPTS } })

    expect(out).toHaveLength(1)
    expect(out[0].end.kind).toBe('contact')
  })
})

describe('createPredictor (coast)', () => {
  it('refuses to coast before a universe is set', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    expect(() => p.requestCoast(lob(2000), COAST)).toThrow(/setUniverse/)
    expect(w.posted).toEqual([])
  })

  it('sends the universe once and stamps coast requests with the shared rising sequence', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))

    p.setUniverse(UNIVERSE)
    p.requestCoast(lob(2000), COAST)
    p.requestCoast(lob(1000), COAST)

    expect(w.posted[0]).toEqual({ kind: 'universe', universe: UNIVERSE })
    const reqs = predictMessages(w.posted)
    expect(reqs.map((m) => m.req.seq)).toEqual([1, 2])
    expect(reqs.map((m) => m.req.kind)).toEqual(['coast', 'coast'])
    expect(reqs[0].req.opts).toEqual(COAST)
  })

  it('marks a mission request as one, now that requests carry a kind', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))

    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)

    expect(predictMessages(w.posted)[0].req.kind).toBe('mission')
  })

  it('keeps the newest coast result and drops one that arrives out of order', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    const seen: number[] = []
    p.onResult((r) => seen.push(r.seq))

    p.setUniverse(UNIVERSE)
    p.requestCoast(lob(2000), COAST)
    p.requestCoast(lob(1000), COAST)

    w.deliver(emptyResponse(2))
    w.deliver(emptyResponse(1))

    expect(p.latest()?.seq).toBe(2)
    expect(seen).toEqual([2])
  })

  it('discards a result computed against a cast the universe has since replaced', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))

    p.setLevel(LEVEL)
    p.request(shot(500, Math.PI / 2), OPTS)
    p.setUniverse(UNIVERSE)

    w.deliver(emptyResponse(1))
    expect(p.latest()).toBeNull()

    p.requestCoast(lob(2000), COAST)
    w.deliver(emptyResponse(2))
    expect(p.latest()?.seq).toBe(2)
  })

  it('refuses to coast after dispose, and refuses to load a universe too', () => {
    const w = fakeWorker()
    const p = createPredictor(() => asWorker(w))
    p.setUniverse(UNIVERSE)

    p.dispose()

    expect(() => p.requestCoast(lob(2000), COAST)).toThrow(/disposed/)
    expect(() => p.setUniverse(UNIVERSE)).toThrow(/disposed/)
  })

  it('round-trips a coast request through the real worker-side handler', () => {
    const w = fakeWorker()
    w.onPost = createRequestHandler((r) => w.deliver(r))
    const p = createPredictor(() => asWorker(w))

    const ship = lob(2000)
    p.setUniverse(UNIVERSE)
    p.requestCoast(ship, COAST)

    const direct = coastForecast(ship, UNIVERSE_BODIES, COAST)
    const got = p.latest()
    expect(got).not.toBeNull()
    expect(got!.seq).toBe(1)
    expect(got!.points).toEqual(direct.points)
    expect(got!.end.kind).toBe('contact')
  })
})
