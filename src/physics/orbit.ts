import { G, MIN_SEPARATION } from './constants'
import * as V from './vec2'
import type { Vec2 } from './vec2'
import type { BodySnapshot } from './types'

/**
 * The osculating (instantaneous two-body) orbit of the ship about one body.
 *
 * These are the elements the ship *would* follow if every other body vanished
 * right now. Under n-body gravity they change continuously, which is exactly
 * what makes them useful telemetry: a periapsis that has just dropped below the
 * surface radius means you are on an impact trajectory this instant.
 */
export type Elements = {
  /** Semi-major axis, m. Infinity when parabolic, negative when hyperbolic. */
  a: number
  /** Eccentricity. 0 = circular, <1 bound, >=1 unbound. */
  e: number
  /** Closest approach to the body centre, m. */
  periapsis: number
  /** Furthest recession from the body centre, m. Infinity when unbound. */
  apoapsis: number
  /** Orbital period, s. Infinity when unbound. */
  period: number
  /** True when the orbit is closed (specific orbital energy < 0). */
  bound: boolean
}

/**
 * Relative eccentricity below which an orbit counts as parabolic, expressed as
 * a fraction of the potential term. Real escape trajectories sit orders of
 * magnitude away from this; it only catches the knife-edge case where floating
 * point cannot tell a marginal escape from a very long ellipse.
 */
const PARABOLIC_ENERGY_FRACTION = 1e-9

const UNBOUND_DEGENERATE: Elements = {
  a: Infinity,
  e: 1,
  periapsis: 0,
  apoapsis: Infinity,
  period: Infinity,
  bound: false,
}

/**
 * Osculating elements of a test particle about `body`, in the body's frame.
 *
 * With mu = G*m, r the separation and v the *relative* speed:
 *   energy = v^2/2 - mu/r,  a = -mu/(2*energy),  h = cross(rVec, vVec),
 *   e = sqrt(1 + 2*energy*h^2/mu^2).
 */
export function elementsOf(shipPos: Vec2, shipVel: Vec2, body: BodySnapshot): Elements {
  const mu = G * body.body.mass
  if (!(mu > 0)) return UNBOUND_DEGENERATE

  const rVec = V.sub(shipPos, body.pos)
  const vVec = V.sub(shipVel, body.vel)

  // Clamp the separation used for the potential so a ship exactly on a body
  // centre yields finite numbers rather than Infinity/NaN. Collision detection
  // fires long before this in play.
  const r = Math.max(V.len(rVec), MIN_SEPARATION)
  const energy = 0.5 * V.len2(vVec) - mu / r
  const h = V.cross(rVec, vVec)

  const parabolicTolerance = PARABOLIC_ENERGY_FRACTION * (mu / r)
  const bound = energy < -parabolicTolerance

  const eSquared = 1 + (2 * energy * h * h) / (mu * mu)
  const e = Math.sqrt(Math.max(0, eSquared))

  if (Math.abs(energy) <= parabolicTolerance) {
    // Parabolic: the semi-major axis is undefined (infinite). The periapsis is
    // still well defined, from the semi-latus rectum p = h^2/mu with e = 1.
    return {
      a: Infinity,
      e: 1,
      periapsis: (h * h) / (2 * mu),
      apoapsis: Infinity,
      period: Infinity,
      bound: false,
    }
  }

  const a = -mu / (2 * energy)
  // For a hyperbola a < 0 and e > 1, so a*(1-e) is positive: still the periapsis.
  const periapsis = a * (1 - e)

  return {
    a,
    e,
    periapsis,
    apoapsis: bound ? a * (1 + e) : Infinity,
    period: bound ? 2 * Math.PI * Math.sqrt(a ** 3 / mu) : Infinity,
    bound,
  }
}

/** Height above the body's surface, in metres. Negative inside the body. */
export function altitudeAbove(shipPos: Vec2, body: BodySnapshot): number {
  return V.dist(shipPos, body.pos) - body.body.radius
}

/** Speed of the ship in the body's frame, in m/s. */
export function relativeSpeed(shipVel: Vec2, body: BodySnapshot): number {
  return V.len(V.sub(shipVel, body.vel))
}
