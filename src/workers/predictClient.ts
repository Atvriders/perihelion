import { predict } from '../physics/predict'
import type { PredictEnd, PredictOpts } from '../physics/predict'
import type { BodyMap } from '../physics/rails'
import type { Body, ShipState } from '../physics/types'
import type { Vec2 } from '../physics/vec2'
import type { LevelDef } from '../levels/schema'

/** One forecast job: fly `ship` forward under `opts` and report back under `seq`. */
export type PredictRequest = {
  /** Monotonic per-client counter. The client uses it to spot stale answers. */
  seq: number
  ship: ShipState
  opts: PredictOpts
}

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
  /** Forecast one shot against the loaded level. */
  | { kind: 'predict'; req: PredictRequest }

/** Index a level's bodies by id, which is the form every physics entry point wants. */
export function bodyMapOf(bodies: readonly Body[]): BodyMap {
  const map = new Map<string, Body>()
  for (const b of bodies) map.set(b.id, b)
  return map
}

/**
 * Run one forecast job.
 *
 * This is the whole of the worker's work, kept as a plain function so it can be
 * tested in-process without spawning anything. It calls the same `predict` the
 * main thread would call, so moving prediction off-thread changes when the
 * answer arrives and nothing about what the answer is.
 */
export function handleRequest(req: PredictRequest, bodies: BodyMap): PredictResponse {
  const p = predict(req.ship, bodies, req.opts)
  return { seq: req.seq, points: p.points, end: p.end }
}

/**
 * Build the worker's message pump: feed it inbound messages, it calls `post`
 * with each response.
 *
 * A request that arrives before any level is dropped rather than answered with a
 * guess — the client posts the level before it will post a request, so this can
 * only happen to a message that has outlived its sender.
 */
export function createRequestHandler(post: (response: PredictResponse) => void): (message: PredictorMessage) => void {
  let bodies: BodyMap | null = null

  return (message: PredictorMessage): void => {
    if (message.kind === 'level') {
      bodies = bodyMapOf(message.level.bodies)
      return
    }
    if (bodies === null) return
    post(handleRequest(message.req, bodies))
  }
}

export type PredictorHandle = {
  /** Load (or replace) the level the worker predicts against. Invalidates results still in flight. */
  setLevel(level: LevelDef): void
  /** Queue a forecast. Throws if no level has been set, or if the handle has been disposed. */
  request(ship: ShipState, opts: PredictOpts): void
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
 * `setLevel` raises the same barrier to the current counter: an answer computed
 * against the previous level is not merely stale, it is about the wrong world.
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
  let hasLevel = false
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
      hasLevel = true
      barrier = seq
      latestResponse = null
      worker.postMessage({ kind: 'level', level } satisfies PredictorMessage)
    },

    request(ship: ShipState, opts: PredictOpts): void {
      if (disposed) throw new Error('predictor: handle has been disposed')
      if (!hasLevel) throw new Error('predictor: setLevel() must be called before request()')
      seq += 1
      worker.postMessage({ kind: 'predict', req: { seq, ship, opts } } satisfies PredictorMessage)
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
      hasLevel = false
      latestResponse = null
      listeners.length = 0
      worker.onmessage = null
      worker.terminate()
    },
  }
}
