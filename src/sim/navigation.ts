import type { BodySnapshot } from '../physics/types'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'

/**
 * Where a target is, how fast it is coming, and when you get there.
 *
 * The three numbers explore mode's HUD needs to make an empty screen navigable.
 * At cluster scale a target is usually a sub-pixel dot several astronomical
 * units away, so the readout — not the picture — is what you actually fly by.
 */
export type TargetInfo = {
  /** Distance to the target's *surface*, m. Negative inside the body. */
  range: number
  /** Rate of approach, m/s. **Positive means closing**, negative means receding. */
  closing: number
  /** Seconds to contact at the present closing rate. `Infinity` when not closing. */
  eta: number
}

/**
 * Range, closing speed and ETA from the ship to one body.
 *
 * `range` measures to the surface rather than the centre, so it reads zero at
 * touchdown and goes negative inside the body — the same convention as
 * `orbit.altitudeAbove`.
 *
 * `closing` is the component of the *relative* velocity that points at the
 * target: `dot(norm(target.pos - shipPos), shipVel - target.vel)`. Subtracting
 * the target's own velocity is what makes the number honest around a moon that
 * is itself orbiting at kilometres per second — a ship perfectly matching a
 * moving world's velocity is not closing on it, however fast both are travelling
 * through the cluster. The sign is chosen so the HUD's happy case is positive:
 * flying at the target closes, flying away opens.
 *
 * `eta` is a naive `range / closing`, deliberately: it is a "at this rate"
 * readout, not a propagated trajectory, and the coast forecast already answers
 * the harder question. It is `Infinity` whenever the range is not shrinking, so
 * a receding target never shows a nonsensical negative countdown.
 *
 * Degenerate input cannot produce `NaN`. When the ship sits exactly on the
 * target's centre, `V.norm` of the zero separation is zero, so `closing` is 0
 * and `eta` is `Infinity` — no division by zero anywhere.
 */
export function targetInfo(shipPos: Vec2, shipVel: Vec2, target: BodySnapshot): TargetInfo {
  const toTarget = V.sub(target.pos, shipPos)
  const range = V.len(toTarget) - target.body.radius
  const closing = V.dot(V.norm(toTarget), V.sub(shipVel, target.vel))

  return { range, closing, eta: closing > 0 ? range / closing : Infinity }
}
