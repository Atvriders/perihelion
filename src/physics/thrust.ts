import * as V from './vec2'
import type { Vec2 } from './vec2'

/**
 * The two engine settings available in explore mode.
 *
 * Explore is the only mode with an engine at all; the campaign is one shot and
 * pure ballistics. Fuel is unlimited at both settings — there is no fuel in this
 * game — so the level is purely a choice of how much the star still gets to say
 * about your trajectory.
 */
export type ThrustLevel = 'gentle' | 'powerful'

/** m/s^2. Low enough that a star's pull still shapes every path. */
export const THRUST_GENTLE = 2

/** m/s^2. For when you just want to get somewhere. */
export const THRUST_POWERFUL = 50

/** What the pilot is asking the engine for this instant. */
export type ThrustCommand = {
  /** World-space direction from WASD. `ZERO` when no directional key is held. */
  direction: Vec2
  /** +1 prograde, -1 retrograde, 0 none — from Q / E. */
  along: -1 | 0 | 1
  level: ThrustLevel
}

/** The acceleration magnitude, in m/s^2, that a level commands. */
export function thrustMagnitude(level: ThrustLevel): number {
  return level === 'powerful' ? THRUST_POWERFUL : THRUST_GENTLE
}

/**
 * The commanded acceleration for `cmd`, given the ship's current velocity.
 *
 * The two inputs — a world-space direction and a prograde/retrograde burn — are
 * summed as unit vectors and the *sum* is normalised before scaling. That is
 * what stops holding `D` and `E` at once from producing sqrt(2) times the thrust
 * of holding either alone, and it also lets opposed inputs cancel exactly.
 *
 * With `vel` at zero there is no prograde to speak of, so `along` contributes
 * nothing: `norm(ZERO)` is `ZERO`. A fully cancelled or fully empty command
 * returns `ZERO` rather than dividing by a zero length.
 *
 * Pure: neither argument is mutated and no state is read.
 */
export function thrustAcceleration(cmd: ThrustCommand, vel: Vec2): Vec2 {
  const sum = V.add(V.norm(cmd.direction), V.scale(V.norm(vel), cmd.along))
  if (V.len(sum) === 0) return V.ZERO
  return V.scale(V.norm(sum), thrustMagnitude(cmd.level))
}
