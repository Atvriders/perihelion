import { G, KEPLER_MAX_ITER, KEPLER_TOLERANCE } from './constants'
import * as V from './vec2'
import type { Vec2 } from './vec2'
import type { Body, BodySnapshot } from './types'

/**
 * Every body in a level, keyed by id.
 *
 * Rails name their parent by id, so resolving a body's state needs the whole
 * cast, not just the body itself.
 */
export type BodyMap = ReadonlyMap<string, Body>

/** How deep a chain of rails may nest (star -> planet -> moon -> ...) before we call it a cycle. */
const MAX_RAIL_DEPTH = 8

const TAU = Math.PI * 2

/**
 * Solve Kepler's equation `E - e sin E = M` for the eccentric anomaly `E`.
 *
 * Newton iteration seeded at `E = M`, stopping once the correction falls under
 * `KEPLER_TOLERANCE` or after `KEPLER_MAX_ITER` passes. For `e = 0` the very
 * first correction is exactly zero, so a circular orbit returns `M` untouched.
 *
 * The returned `E` satisfies the equation for the `M` given, unwrapped: pass a
 * mean anomaly of `M + 2πk` and you get an eccentric anomaly `E + 2πk` back.
 * Callers that iterate over long time spans should wrap `M` first — see
 * `railStateAt` — both for conditioning and for float precision.
 */
export function solveKepler(M: number, e: number): number {
  let E = M
  for (let i = 0; i < KEPLER_MAX_ITER; i++) {
    const f = E - e * Math.sin(E) - M
    const fp = 1 - e * Math.cos(E)
    const delta = f / fp
    E -= delta
    if (Math.abs(delta) < KEPLER_TOLERANCE) break
  }
  return E
}

/** Orbital period, in seconds, of a rail of semi-major axis `a` about a parent of `parentMass` kg. */
export function orbitalPeriod(a: number, parentMass: number): number {
  return TAU * Math.sqrt((a * a * a) / (G * parentMass))
}

/** Wrap a mean anomaly into (-pi, pi] so the Newton solve stays well conditioned. */
function wrapAngle(x: number): number {
  return x - TAU * Math.round(x / TAU)
}

function stateAt(body: Body, bodies: BodyMap, t: number, depth: number): { pos: Vec2; vel: Vec2 } {
  if (depth > MAX_RAIL_DEPTH) throw new Error(`rail cycle: ${body.id}`)

  const rail = body.rail
  if (!rail) {
    // A body with no rail is static. `fixed` is the authored position; a body
    // with neither sits at the origin (the level validator rejects that case).
    return { pos: body.fixed ?? V.ZERO, vel: V.ZERO }
  }

  const parent = bodies.get(rail.parent)
  if (!parent) throw new Error(`unknown rail parent: ${rail.parent} (of ${body.id})`)

  const mu = G * parent.mass
  const { a, e } = rail
  const n = Math.sqrt(mu / (a * a * a)) * (rail.retrograde === true ? -1 : 1)

  const E = solveKepler(wrapAngle(rail.phase + n * t), e)
  const cosE = Math.cos(E)
  const sinE = Math.sin(E)

  const r = a * (1 - e * cosE)
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2))

  // Position and velocity in the perifocal frame, periapsis along +x.
  const relPos = V.fromAngle(nu, r)
  const speedScale = (Math.sqrt(mu * a) / r) * (rail.retrograde === true ? -1 : 1)
  const relVel = V.vec(-sinE * speedScale, Math.sqrt(1 - e * e) * cosE * speedScale)

  const parentState = stateAt(parent, bodies, t, depth + 1)
  return { pos: V.add(parentState.pos, relPos), vel: V.add(parentState.vel, relVel) }
}

/**
 * Resolve a body's position and velocity at sim time `t`, in world coordinates.
 *
 * Closed form: no integration, no accumulated drift, exactly reproducible at
 * any `t` in any order. A railed body's state is its own Keplerian offset plus
 * its parent's state, recursively.
 */
export function railStateAt(body: Body, bodies: BodyMap, t: number): { pos: Vec2; vel: Vec2 } {
  return stateAt(body, bodies, t, 0)
}

/** Resolve every body in the map at time `t`. */
export function snapshotAt(bodies: BodyMap, t: number): BodySnapshot[] {
  const out: BodySnapshot[] = []
  for (const body of bodies.values()) {
    const { pos, vel } = stateAt(body, bodies, t, 0)
    out.push({ id: body.id, pos, vel, body })
  }
  return out
}

/** The point on a body's surface at `angleRad` in that body's frame. */
export function surfacePoint(b: BodySnapshot, angleRad: number): Vec2 {
  return V.add(b.pos, V.fromAngle(angleRad, b.body.radius))
}
