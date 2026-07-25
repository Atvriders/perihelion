import { findContact } from './collide'
import { stepShip } from './integrator'
import { decimate } from './predict'
import { snapshotAt } from './rails'
import type { BodyMap } from './rails'
import type { BodySnapshot, ShipState } from './types'
import * as V from './vec2'
import type { Vec2 } from './vec2'

/** Shortest step the adaptive scheme will take — the campaign's fixed step, one metre from a surface. */
export const DT_MIN = 0.25

/** Longest step the adaptive scheme will take, seconds. Deep space runs at this ceiling. */
export const DT_MAX = 64

/** The fraction of the gap to the nearest surface a single step is allowed to cover. */
export const DT_SAFETY = 0.05

/** Below this separation the gap is treated as one metre, so a parked ship still gets DT_MIN. */
const MIN_GAP = 1

/** Below this speed the ship is treated as drifting at 1 m/s, so a stationary ship never divides by zero. */
const MIN_SPEED = 1

const DEFAULT_MAX_SUBSTEPS = 6000
const DEFAULT_MAX_POINTS = 700

/**
 * The step size to use from this state, in seconds.
 *
 *     dt = clamp(DT_SAFETY * gap / max(|vel|, 1), DT_MIN, DT_MAX)
 *
 * where `gap` is the distance from `pos` to the *nearest surface* — centre
 * distance minus that body's radius, minimised over the whole snapshot — floored
 * at one metre.
 *
 * The campaign's fixed 0.25 s step cannot serve explore mode: 3e11 m of cluster
 * at 0.25 s a step is a billion steps. But a coarse step near a surface tunnels.
 * Deriving the step from the state buys both — a single step can never cover
 * more than 5 % of the room the ship has, so a close approach is walked in fine
 * increments while an interstellar crossing runs at the 64 s ceiling.
 *
 * A pure function of the arguments: no clock, no randomness, no accumulated
 * state. The same state always chooses the same step, so an explore flight is
 * reproducible even though explore mode, unlike the campaign, never needs to be.
 *
 * With no bodies at all there is nothing to hit, and the answer is DT_MAX.
 */
export function adaptiveDt(pos: Vec2, vel: Vec2, snap: readonly BodySnapshot[]): number {
  let gap = Infinity
  for (const b of snap) {
    const d = V.dist(pos, b.pos) - b.body.radius
    if (d < gap) gap = d
  }
  if (gap === Infinity) return DT_MAX
  if (gap < MIN_GAP) gap = MIN_GAP

  const speed = Math.max(V.len(vel), MIN_SPEED)
  const dt = (DT_SAFETY * gap) / speed

  if (dt < DT_MIN) return DT_MIN
  if (dt > DT_MAX) return DT_MAX
  return dt
}

/** The ballistic path from a state, and what ended it. */
export type CoastForecast = {
  /** Decimated polyline for drawing. First point is where the ship is now; last is where it stops. */
  points: Vec2[]
  /** The body the path touches, or null if it was still flying when the budget ran out. */
  contactBodyId: string | null
  /** Sim seconds spanned by the forecast, measured from the state passed in. */
  seconds: number
}

export type CoastOpts = {
  /** Hard cap on adaptive substeps. Default 6000. */
  maxSubsteps?: number
  /** Cap on forecast sim time, seconds. Default Infinity — the substep cap is the usual limit. */
  maxSeconds?: number
  /** Cap on the drawn polyline after decimation. Default 700. */
  maxPoints?: number
}

/**
 * The path the ship would fly if it cut thrust right now.
 *
 * The same `stepShip` the live sim calls, against the same analytic rails, with
 * `adaptiveDt` choosing each step, and `findContact` tested over every
 * `prev -> next` segment rather than its endpoint so a fast arrival cannot
 * tunnel through the world it is aimed at.
 *
 * It ends on contact, on the substep cap, or on the time budget — and on
 * nothing else. In particular **it never ends on escape**: explore mode has no
 * escape radius and no way to lose a ship, so a hyperbolic departure simply
 * draws until the budget runs out. That absence is the whole difference between
 * this and `predict`, which the campaign still owns unchanged.
 *
 * Each substep's end-of-step snapshot is carried into the next substep as its
 * start-of-step snapshot: the same value it would have recomputed for the same
 * `t`, saved rather than recalculated.
 */
export function coastForecast(ship: ShipState, bodies: BodyMap, opts: CoastOpts = {}): CoastForecast {
  const maxSubsteps = Math.max(0, Math.floor(opts.maxSubsteps ?? DEFAULT_MAX_SUBSTEPS))
  const maxSeconds = opts.maxSeconds ?? Infinity
  const maxPoints = Math.floor(opts.maxPoints ?? DEFAULT_MAX_POINTS)

  const pts: Vec2[] = [ship.pos]

  let s = ship
  let snapNow = snapshotAt(bodies, s.t)
  let contactBodyId: string | null = null

  for (let i = 0; i < maxSubsteps; i++) {
    const remaining = maxSeconds - (s.t - ship.t)
    if (!(remaining > 0)) break

    // Never overshoot the time budget: the last step is trimmed to what is left.
    const dt = Math.min(adaptiveDt(s.pos, s.vel, snapNow), remaining)
    if (!(dt > 0)) break

    const prev = s
    const next = stepShip(prev, bodies, dt)
    const snapNext = snapshotAt(bodies, next.t)

    const contact = findContact(prev.pos, next.pos, snapNext, next.vel)
    if (contact !== null) {
      // Draw to the point on the surface, not to the post-step position, which
      // by then is inside the body.
      pts.push(contact.point)
      contactBodyId = contact.bodyId
      s = next
      break
    }

    pts.push(next.pos)
    s = next
    snapNow = snapNext
  }

  return { points: decimate(pts, maxPoints), contactBodyId, seconds: s.t - ship.t }
}
