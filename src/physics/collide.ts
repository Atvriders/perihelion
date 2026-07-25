import * as V from './vec2'
import type { Vec2 } from './vec2'
import type { BodySnapshot } from './types'
import { relativeSpeed } from './orbit'

/** The moment a step's path first touches a body's surface. */
export type Contact = {
  /** id of the body that was hit. */
  bodyId: string
  /** World-space point of first contact. */
  point: Vec2
  /** Bearing of the contact point from the body's centre, radians in (-pi, pi]. */
  surfaceAngle: number
  /** Impact speed in the body's frame, m/s — the number a landing limit is judged against. */
  relSpeed: number
}

const TAU = Math.PI * 2

/**
 * Signed angular difference `to - from`, wrapped to (-pi, pi].
 *
 * Summing this over consecutive samples is how swept angle is accumulated for
 * the orbit objective: it crosses the +/-pi seam without a discontinuity, and
 * being signed it refuses to bank progress for a ship that merely wobbles.
 */
export function angleDelta(from: number, to: number): number {
  let d = (to - from) % TAU
  if (d > Math.PI) d -= TAU
  else if (d <= -Math.PI) d += TAU
  return d
}

/**
 * Does `surfaceAngle` lie within `padHalfWidth` radians of `padCenter`?
 *
 * Compared through `angleDelta`, so a pad straddling the +/-pi seam behaves
 * exactly like one anywhere else. The comparison is inclusive: a touchdown
 * precisely on the pad edge counts as on the pad.
 */
export function withinPad(surfaceAngle: number, padCenter: number, padHalfWidth: number): boolean {
  return Math.abs(angleDelta(padCenter, surfaceAngle)) <= padHalfWidth
}

/**
 * Parameter s in [0, 1] where the segment p0 -> p1 first enters the circle,
 * or null if it never does.
 *
 * Solves |p0 + s*(p1 - p0) - c|^2 = r^2 with the numerically stable quadratic
 * form (the naive -b +/- sqrt(disc) formula loses most of its significant
 * digits on a near-tangent grazing pass, which is precisely the case a landing
 * hinges on). A segment starting inside the circle enters at s = 0; a tangent
 * touch counts as a hit.
 */
function entryParam(p0: Vec2, p1: Vec2, c: Vec2, r: number): number | null {
  if (!(r > 0)) return null

  const fx = p0.x - c.x
  const fy = p0.y - c.y
  const cc = fx * fx + fy * fy - r * r
  // Already inside or exactly on the surface when the step began.
  if (cc <= 0) return 0

  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const a = dx * dx + dy * dy
  // Zero-length segment, and the point sits outside.
  if (a === 0) return null

  const b = 2 * (fx * dx + fy * dy)
  const disc = b * b - 4 * a * cc
  if (disc < 0) return null

  // cc > 0 here, so both roots share a sign and b cannot be zero (disc >= 0
  // would force cc <= 0). q is therefore always non-zero.
  const sq = Math.sqrt(disc)
  const q = -0.5 * (b + (b >= 0 ? sq : -sq))
  const s = Math.min(q / a, cc / q)

  return s >= 0 && s <= 1 ? s : null
}

/** Does the segment p0 -> p1 touch the disc of radius r centred at c? */
export function segmentHitsCircle(p0: Vec2, p1: Vec2, c: Vec2, r: number): boolean {
  return entryParam(p0, p1, c, r) !== null
}

/**
 * First surface contact along the step `prev -> next`, or null for a clear path.
 *
 * Testing the whole segment rather than just the endpoint is what stops a ship
 * at 100x warp — where one step can span thousands of kilometres — from
 * tunnelling straight through a planet and out the far side. Every body in the
 * snapshot is checked and the *earliest* entry wins, so a step that clips two
 * bodies reports the one it would actually have reached first.
 *
 * `vel` is the ship's world velocity for this step; the reported `relSpeed` is
 * measured in the struck body's frame, because landing on a moving world is
 * about closing speed, not speed through space.
 */
export function findContact(
  prev: Vec2,
  next: Vec2,
  snap: readonly BodySnapshot[],
  vel: Vec2,
): Contact | null {
  let hit: BodySnapshot | null = null
  let hitAt = Infinity

  for (const b of snap) {
    const s = entryParam(prev, next, b.pos, b.body.radius)
    if (s === null || s >= hitAt) continue
    hit = b
    hitAt = s
  }

  if (hit === null) return null

  const point = V.add(prev, V.scale(V.sub(next, prev), hitAt))
  return {
    bodyId: hit.id,
    point,
    surfaceAngle: V.angle(V.sub(point, hit.pos)),
    relSpeed: relativeSpeed(vel, hit),
  }
}
