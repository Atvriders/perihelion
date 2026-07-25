import { coastForecast } from '../physics/coast'
import type { CoastForecast, CoastOpts } from '../physics/coast'
import { predict } from '../physics/predict'
import type { PredictEnd, PredictOpts } from '../physics/predict'
import { snapshotAt } from '../physics/rails'
import type { BodyMap } from '../physics/rails'
import type { Body, ShipState } from '../physics/types'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'
import type { LevelDef } from '../levels/schema'
import type { UniverseDef } from '../universe/schema'

/**
 * A campaign forecast: the one ballistic shot, judged against the level's escape
 * radius exactly as the flight will be.
 *
 * `kind` is optional purely for back-compat. Requests carried no discriminant
 * before explore mode existed, and a message can outlive the build that posted
 * it — a request that names no kind is a mission, which is what it always was.
 * Every request this client posts names its kind explicitly.
 */
export type MissionRequest = {
  kind?: 'mission'
  /** Monotonic per-client counter. The client uses it to spot stale answers. */
  seq: number
  ship: ShipState
  opts: PredictOpts
}

/**
 * An explore forecast: the path the ship would fly if it cut thrust now.
 *
 * Adaptive-stepped rather than fixed-step, because a coast can span a star
 * crossing, and terminating on nothing but contact or budget, because explore
 * mode has no escape radius and no way to lose a ship.
 */
export type CoastRequest = {
  kind: 'coast'
  seq: number
  ship: ShipState
  opts: CoastOpts
}

/** One forecast job: fly `ship` forward under `opts` and report back under `seq`. */
export type PredictRequest = MissionRequest | CoastRequest

/**
 * The answer to one job.
 *
 * Deliberately *not* the whole `Prediction`: the sampled `states` array can hold
 * tens of thousands of entries, and every one of them would have to be
 * structured-cloned across the worker boundary each time the player twitches the
 * pointer. The renderer only ever draws `points`, and the HUD only ever reads
 * `end`, so that is all that crosses.
 */
export type PredictResponse = {
  seq: number
  points: Vec2[]
  end: PredictEnd
}

/** Everything the main thread sends into the worker. */
export type PredictorMessage =
  /** Load a level's cast of bodies; replaces whatever was loaded before. */
  | { kind: 'level'; level: LevelDef }
  /** Load a universe's cast of bodies; replaces whatever was loaded before. */
  | { kind: 'universe'; universe: UniverseDef }
  /** Forecast one shot against the loaded cast. */
  | { kind: 'predict'; req: PredictRequest }

/** Index a level's bodies by id, which is the form every physics entry point wants. */
export function bodyMapOf(bodies: readonly Body[]): BodyMap {
  const map = new Map<string, Body>()
  for (const b of bodies) map.set(b.id, b)
  return map
}

/**
 * Fold a coast forecast into the response shape the renderer and HUD already read.
 *
 * Two deliberate differences from a mission end, both forced by what a coast
 * actually knows:
 *
 * - `t` is the *span* of the forecast in seconds, not an absolute sim time. A
 *   coast is always measured from where the ship is right now, so "impact in
 *   40 s" is the useful number; absolute time is `ship.t + t` if it is ever
 *   wanted.
 * - `relSpeed` is 0. `coastForecast` reports where a path ends, not how fast it
 *   arrives, and explore mode has no landing limit to judge a speed against —
 *   the live `Explorer` measures the real impact speed at the real contact.
 *   Reporting an invented number here would be worse than reporting none.
 *
 * The bearing, though, is real: it is measured against where that body actually
 * is at the moment of contact, which is not where it was when the forecast began.
 */
function coastEnd(f: CoastForecast, ship: ShipState, bodies: BodyMap): PredictEnd {
  if (f.contactBodyId === null) return { kind: 'budget', t: f.seconds }

  // `coastForecast` always emits at least the starting point and decimation
  // never drops an endpoint, so the last point is the point of contact.
  const point = f.points[f.points.length - 1]
  const hit = snapshotAt(bodies, ship.t + f.seconds).find((b) => b.id === f.contactBodyId)

  return {
    kind: 'contact',
    contact: {
      bodyId: f.contactBodyId,
      point,
      surfaceAngle: hit === undefined ? 0 : V.angle(V.sub(point, hit.pos)),
      relSpeed: 0,
    },
    t: f.seconds,
  }
}

/**
 * Run one forecast job.
 *
 * This is the whole of the worker's work, kept as a plain function so it can be
 * tested in-process without spawning anything. It calls the same `predict` — or,
 * for explore mode, the same `coastForecast` — the main thread would call, so
 * moving prediction off-thread changes when the answer arrives and nothing about
 * what the answer is.
 *
 * A request with no `kind` is a mission, so the campaign's traffic is answered
 * bit for bit as it was before explore mode existed.
 */
export function handleRequest(req: PredictRequest, bodies: BodyMap): PredictResponse {
  if (req.kind === 'coast') {
    const f = coastForecast(req.ship, bodies, req.opts)
    return { seq: req.seq, points: f.points, end: coastEnd(f, req.ship, bodies) }
  }

  const p = predict(req.ship, bodies, req.opts)
  return { seq: req.seq, points: p.points, end: p.end }
}

/**
 * Build the worker's message pump: feed it inbound messages, it calls `post`
 * with each response.
 *
 * One cast of bodies is loaded at a time, from a level or from a universe, and
 * the newer one wins — the worker forecasts against whichever world the player
 * is currently in, and never against a mixture of the two.
 *
 * A request that arrives before any cast is dropped rather than answered with a
 * guess — the client posts the world before it will post a request, so this can
 * only happen to a message that has outlived its sender.
 */
export function createRequestHandler(post: (response: PredictResponse) => void): (message: PredictorMessage) => void {
  let bodies: BodyMap | null = null

  return (message: PredictorMessage): void => {
    if (message.kind === 'level') {
      bodies = bodyMapOf(message.level.bodies)
      return
    }
    if (message.kind === 'universe') {
      bodies = bodyMapOf(message.universe.bodies)
      return
    }
    if (bodies === null) return
    post(handleRequest(message.req, bodies))
  }
}

export type PredictorHandle = {
  /** Load (or replace) the level the worker predicts against. Invalidates results still in flight. */
  setLevel(level: LevelDef): void
  /** Load (or replace) the universe the worker forecasts against. Invalidates results still in flight. */
  setUniverse(universe: UniverseDef): void
  /** Queue a mission forecast. Throws if no world has been loaded, or if the handle has been disposed. */
  request(ship: ShipState, opts: PredictOpts): void
  /** Queue a coast forecast. Throws if no world has been loaded, or if the handle has been disposed. */
  requestCoast(ship: ShipState, opts: CoastOpts): void
  /** Subscribe to fresh results. Listeners are called in registration order. */
  onResult(cb: (r: PredictResponse) => void): void
  /** The newest result received, or null if none has arrived for the current level. */
  latest(): PredictResponse | null
  /** Terminate the worker and drop every listener. Idempotent. */
  dispose(): void
}

function isPredictResponse(v: unknown): v is PredictResponse {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return typeof r.seq === 'number' && Array.isArray(r.points) && typeof r.end === 'object' && r.end !== null
}

/**
 * Drive a prediction worker with latest-wins semantics.
 *
 * During a drag the pointer outruns the forecast: several requests are in flight
 * at once and they can finish out of order, because a shot that escapes early
 * costs a fraction of what a shot that loops for an hour costs. Showing whichever
 * answer landed most recently would make the arc flicker between the shot you are
 * aiming and one you already left behind. So the client tracks the highest
 * sequence number it has accepted and silently drops anything older — the arc
 * only ever moves forward.
 *
 * `setLevel` and `setUniverse` raise the same barrier to the current counter: an
 * answer computed against the previous world is not merely stale, it is about
 * the wrong world. The two share one sequence counter and one barrier, so
 * leaving the campaign for explore mode invalidates everything still in flight.
 *
 * The worker is injected via `makeWorker` so tests can hand in a fake and never
 * spawn a thread. In `main.ts` the real one is
 * `new Worker(new URL('./workers/predictor.worker.ts', import.meta.url), { type: 'module' })`.
 */
export function createPredictor(makeWorker: () => Worker): PredictorHandle {
  const worker = makeWorker()
  const listeners: ((r: PredictResponse) => void)[] = []

  let seq = 0
  /** Nothing at or below this sequence number is accepted any more. */
  let barrier = 0
  let latestResponse: PredictResponse | null = null
  /** True once a level or a universe has been posted: the worker has a cast to fly against. */
  let hasWorld = false
  let disposed = false

  worker.onmessage = (event: MessageEvent<unknown>): void => {
    if (disposed) return
    const r = event.data
    if (!isPredictResponse(r)) return
    if (r.seq <= barrier) return
    barrier = r.seq
    latestResponse = r
    for (const cb of listeners) cb(r)
  }

  return {
    setLevel(level: LevelDef): void {
      if (disposed) throw new Error('predictor: handle has been disposed')
      hasWorld = true
      barrier = seq
      latestResponse = null
      worker.postMessage({ kind: 'level', level } satisfies PredictorMessage)
    },

    setUniverse(universe: UniverseDef): void {
      if (disposed) throw new Error('predictor: handle has been disposed')
      hasWorld = true
      barrier = seq
      latestResponse = null
      worker.postMessage({ kind: 'universe', universe } satisfies PredictorMessage)
    },

    request(ship: ShipState, opts: PredictOpts): void {
      if (disposed) throw new Error('predictor: handle has been disposed')
      if (!hasWorld) throw new Error('predictor: setLevel() must be called before request()')
      seq += 1
      worker.postMessage({ kind: 'predict', req: { kind: 'mission', seq, ship, opts } } satisfies PredictorMessage)
    },

    requestCoast(ship: ShipState, opts: CoastOpts): void {
      if (disposed) throw new Error('predictor: handle has been disposed')
      if (!hasWorld) throw new Error('predictor: setUniverse() must be called before requestCoast()')
      seq += 1
      worker.postMessage({ kind: 'predict', req: { kind: 'coast', seq, ship, opts } } satisfies PredictorMessage)
    },

    onResult(cb: (r: PredictResponse) => void): void {
      listeners.push(cb)
    },

    latest(): PredictResponse | null {
      return latestResponse
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      hasWorld = false
      latestResponse = null
      listeners.length = 0
      worker.onmessage = null
      worker.terminate()
    },
  }
}
