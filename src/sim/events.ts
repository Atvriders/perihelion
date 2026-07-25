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
 *   is judged on.
 * - `contact`  — the flight path met a surface. Always immediately followed by a
 *   `won` or `lost` event, because touching down always ends the shot.
 * - `won`      — the objective is satisfied. Carries the attempt count and the
 *   launch dv of *this* attempt, which is exactly what `starsFor` wants.
 * - `lost`     — the shot failed, with the reason to print in the result modal.
 * - `reset`    — the world went back to `t = 0` and is aiming again.
 */
export type SimEvent =
  | { type: 'launched'; dv: number }
  | { type: 'won'; attempts: number; dv: number }
  | { type: 'lost'; reason: LossReason }
  | { type: 'contact'; contact: Contact }
  | { type: 'reset' }
