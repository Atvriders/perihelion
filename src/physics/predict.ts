import { findContact } from './collide'
import type { Contact } from './collide'
import { stepShip } from './integrator'
import { snapshotAt } from './rails'
import type { BodyMap } from './rails'
import type { ShipState } from './types'
import * as V from './vec2'
import type { Vec2 } from './vec2'

/** Why a forecast stopped. Every variant carries the sim time at which it stopped. */
export type PredictEnd =
  /** The path reached a body's surface. */
  | { kind: 'contact'; contact: Contact; t: number }
  /** The path crossed the level's escape radius, measured from the origin. */
  | { kind: 'escape'; t: number }
  /** The step budget ran out with the shot still in flight — the forecast simply ends. */
  | { kind: 'budget'; t: number }

export type Prediction = {
  /** Decimated polyline for drawing, first point = launch point, last = where it ends. */
  points: Vec2[]
  end: PredictEnd
  /** The sampled states, undecimated, in flight order. Always includes the launch state and the terminal state. */
  states: ShipState[]
}

export type PredictOpts = {
  /** Hard cap on integration steps. Default 40000 (= 10000 s of sim time at SIM_DT). */
  maxSteps?: number
  /** Distance from the origin past which the shot is lost to deep space, metres. */
  escapeRadius: number
  /** Keep every Nth state. Default 4. */
  sampleEvery?: number
  /** Cap on the drawn polyline after decimation. Default 900. */
  maxPoints?: number
}

const DEFAULT_MAX_STEPS = 40000
const DEFAULT_SAMPLE_EVERY = 4
const DEFAULT_MAX_POINTS = 900

/**
 * Fly the shot forward and report where it goes.
 *
 * This is not a model of the flight — it *is* the flight. The loop calls the
 * same `stepShip` the live world calls, at the same fixed `SIM_DT`, against the
 * same analytic body rails, and tests contact with the same `findContact` over
 * the same `prev -> next` segment. Given the same launch state, the predicted
 * path and the flown path agree to the last bit; a test pins that.
 *
 * Contact is tested against the whole step segment rather than its endpoint, so
 * a shot that crosses a planet inside one step is caught rather than tunnelling
 * through it — the forecast cannot promise a pass the flight would not honour.
 *
 * Termination is checked in the order contact -> escape -> budget: a step that
 * both grazes a surface and leaves the arena hit the surface first, in space and
 * in time.
 */
export function predict(ship: ShipState, bodies: BodyMap, opts: PredictOpts): Prediction {
  const maxSteps = Math.max(0, Math.floor(opts.maxSteps ?? DEFAULT_MAX_STEPS))
  const sampleEvery = Math.max(1, Math.floor(opts.sampleEvery ?? DEFAULT_SAMPLE_EVERY))
  const maxPoints = Math.floor(opts.maxPoints ?? DEFAULT_MAX_POINTS)
  const escapeRadius = opts.escapeRadius

  const states: ShipState[] = [ship]
  const pts: Vec2[] = [ship.pos]

  let s = ship
  /** Is the current state the one most recently pushed? Starts true: the launch state is sample zero. */
  let sampled = true
  let end: PredictEnd | null = null

  for (let i = 0; i < maxSteps; i++) {
    const prev = s
    const next = stepShip(prev, bodies)
    s = next
    sampled = false

    const contact = findContact(prev.pos, next.pos, snapshotAt(bodies, next.t), next.vel)
    if (contact !== null) {
      end = { kind: 'contact', contact, t: next.t }
      break
    }

    if (V.len(next.pos) > escapeRadius) {
      end = { kind: 'escape', t: next.t }
      break
    }

    if ((i + 1) % sampleEvery === 0) {
      states.push(next)
      pts.push(next.pos)
      sampled = true
    }
  }

  if (end === null) end = { kind: 'budget', t: s.t }

  // The state that ended the flight always makes it into the record, whether or
  // not it happened to land on the sampling cadence.
  if (!sampled) states.push(s)

  if (end.kind === 'contact') {
    // Draw to the point on the surface, not to the post-step position, which by
    // then is inside the body (or, after a tunnelling step, out the far side).
    pts.push(end.contact.point)
  } else if (!sampled) {
    pts.push(s.pos)
  }

  return { points: decimate(pts, maxPoints), end, states }
}

/** Twice the area of the triangle abc — the comparison is all that matters, so the halving is skipped. */
function doubleArea(a: Vec2, b: Vec2, c: Vec2): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y))
}

type HeapEntry = {
  /** Index into the original point array. */
  idx: number
  area: number
  /** The value of `stamp[idx]` when this entry was queued; a mismatch means it has been superseded. */
  stamp: number
}

/**
 * Order for the removal queue: smallest area first, then lowest index.
 *
 * The index tiebreak is not cosmetic. A long straight run of points all score
 * zero area, and without a total order the removal sequence would depend on
 * heap layout. Determinism is the product, here as everywhere else.
 */
function lessThan(a: HeapEntry, b: HeapEntry): boolean {
  return a.area !== b.area ? a.area < b.area : a.idx < b.idx
}

function heapPush(h: HeapEntry[], e: HeapEntry): void {
  h.push(e)
  let i = h.length - 1
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (!lessThan(h[i], h[parent])) break
    const swap = h[parent]
    h[parent] = h[i]
    h[i] = swap
    i = parent
  }
}

function heapPop(h: HeapEntry[]): HeapEntry | undefined {
  const last = h.pop()
  if (last === undefined) return undefined
  if (h.length === 0) return last

  const top = h[0]
  h[0] = last
  let i = 0
  for (;;) {
    const l = 2 * i + 1
    const r = l + 1
    let m = i
    if (l < h.length && lessThan(h[l], h[m])) m = l
    if (r < h.length && lessThan(h[r], h[m])) m = r
    if (m === i) break
    const swap = h[m]
    h[m] = h[i]
    h[i] = swap
    i = m
  }
  return top
}

/**
 * Thin a polyline down to at most `maxPoints`, keeping the shape that matters.
 *
 * Visvalingam–Whyatt: repeatedly drop the point whose triangle with its two
 * surviving neighbours is smallest, recomputing those neighbours each time.
 * Straight coasting stretches collapse to a couple of points while the tight
 * curvature around a periapsis or a slingshot — the part of a trajectory a
 * player is actually reading — keeps its samples.
 *
 * The first and last points are never dropped, so a forecast still visibly
 * starts at the launch site and ends on the surface it hits. The result is a
 * fresh array; the input is never touched.
 *
 * Runs in O(n log n) via a lazily-invalidated heap, because this is called on
 * every drag update with thousands of points behind it.
 */
export function decimate(points: readonly Vec2[], maxPoints: number): Vec2[] {
  const n = points.length
  // Two points are the floor: an endpoint is never a candidate for removal.
  const target = Math.max(2, Math.floor(maxPoints))
  if (n <= 2 || n <= target) return points.slice()

  const prev = new Int32Array(n)
  const next = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    prev[i] = i - 1
    next[i] = i + 1
  }
  next[n - 1] = -1

  const alive = new Uint8Array(n).fill(1)
  const stamp = new Int32Array(n)
  const heap: HeapEntry[] = []

  const enqueue = (i: number): void => {
    const p = prev[i]
    const q = next[i]
    if (p < 0 || q < 0) return // an endpoint: never removable
    heapPush(heap, { idx: i, area: doubleArea(points[p], points[i], points[q]), stamp: stamp[i] })
  }

  for (let i = 1; i < n - 1; i++) enqueue(i)

  let remaining = n
  while (remaining > target) {
    const e = heapPop(heap)
    if (e === undefined) break
    if (alive[e.idx] === 0 || e.stamp !== stamp[e.idx]) continue // superseded by a neighbour's removal

    const p = prev[e.idx]
    const q = next[e.idx]
    alive[e.idx] = 0
    next[p] = q
    prev[q] = p
    remaining--

    // Both neighbours now span a wider triangle; their old queue entries are stale.
    stamp[p]++
    enqueue(p)
    stamp[q]++
    enqueue(q)
  }

  const out: Vec2[] = []
  for (let i = 0; i !== -1; i = next[i]) out.push(points[i])
  return out
}
