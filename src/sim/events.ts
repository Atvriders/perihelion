import type { Contact } from '../physics/collide'
import type { LossReason } from './objectives'

/**
 * Everything the world can announce about a shot.
 *
 * `World.step` returns these in the order they happened; `main.ts` fans them out
 * to sound, particle bursts and the UI. They are values, not callbacks: nothing
 * downstream of `sim/` can reach back in and change the run, and a frame's worth
 * of history can be replayed or logged without side effects.
 *
 * - `launched` — a shot committed. `dv` is its launch speed, the number scoring
 *   is judged on. Explore mode raises it for a drag-launch and for a lift-off,
 *   which is simply a launch with `dv` of zero.
 * - `contact`  — the flight path met a surface. Always immediately followed by a
 *   `won` or `lost` event, because touching down always ends the shot. Campaign
 *   only: explore mode reports a touchdown as `landed`, since there nothing ends.
 * - `won`      — the objective is satisfied. Carries the attempt count and the
 *   launch dv of *this* attempt, which is exactly what `starsFor` wants.
 * - `lost`     — the shot failed, with the reason to print in the result modal.
 *   The campaign raises this; **explore mode never can**.
 * - `reset`    — the world went back to `t = 0` and is aiming again.
 * - `landed`   — explore only: the ship touched down and is parked. `hard` marks
 *   a fast arrival, and is cosmetic — a particle burst and a HUD flag, never a
 *   failure, because explore mode has no failures at any speed.
 * - `discovered` — explore only: a world was reached for the first time, by
 *   landing on it or by passing within three of its radii. Raised exactly once
 *   per world per save, which is what makes it safe to persist the log on.
 */
export type SimEvent =
  | { type: 'launched'; dv: number }
  | { type: 'won'; attempts: number; dv: number }
  | { type: 'lost'; reason: LossReason }
  | { type: 'contact'; contact: Contact }
  | { type: 'reset' }
  | { type: 'landed'; bodyId: string; hard: boolean }
  | { type: 'discovered'; bodyId: string }
