import type { LevelDef } from '../levels/schema'

/** How many stars a win is worth. A win is never worth zero. */
export type Stars = 1 | 2 | 3

/**
 * Rates a winning shot.
 *
 * - 1 star: solved at all.
 * - 2 stars: solved within `parAttempts` attempts.
 * - 3 stars: solved within `parAttempts` *and* with a launch no faster than `parDv`.
 *
 * `dv` is the launch speed of the winning attempt alone — it is not summed across
 * retries, so a player who flails ten times and then flies a perfect shot still
 * gets credit for the shot they flew.
 *
 * Both pars are inclusive: landing in exactly `parAttempts` at exactly `parDv`
 * is a three-star run.
 */
export function starsFor(level: LevelDef, attempts: number, dv: number): Stars {
  if (attempts > level.parAttempts) return 1
  return dv <= level.parDv ? 3 : 2
}
