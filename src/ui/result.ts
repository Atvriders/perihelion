import type { LossReason } from '../sim/objectives'
import type { Stars } from '../sim/scoring'

/**
 * How a shot ended, in the terms the result modal needs to talk about it.
 *
 * The world reports outcomes in simulation terms (`won`, `lost` + reason); this
 * is the same story with the two extra facts a player wants: how well they did,
 * and *what* they hit. `main.ts` builds one of these from the `won` / `lost`
 * event plus the `contact` that preceded it, and hands it to `App`.
 */
export type WinResult = {
  kind: 'won'
  stars: Stars
  /** Attempts used, including the winning one. */
  attempts: number
  /** Launch speed of the winning shot, m/s. */
  dv: number
}

export type LossResult = {
  kind: 'lost'
  reason: LossReason
  /**
   * Speed relative to the body at the moment of contact, m/s — the number that
   * decides a landing. Null for a loss that never touched anything (escape,
   * timeout, altitude floor).
   */
  impactSpeed: number | null
  /** Id of the body that was struck, or null when nothing was struck. */
  bodyId: string | null
}

export type Result = WinResult | LossResult
