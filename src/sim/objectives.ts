import { angleDelta, segmentHitsCircle, withinPad } from '../physics/collide'
import type { Contact } from '../physics/collide'
import { altitudeAbove } from '../physics/orbit'
import type { BodySnapshot, ShipState } from '../physics/types'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'
import type { Objective } from '../levels/schema'

const TAU = Math.PI * 2

/**
 * What a shot has achieved so far, carried from step to step.
 *
 * It is deliberately tiny and plain: the world holds one of these per attempt,
 * `advanceProgress` returns a new one each step, and `retry()` throws it away.
 *
 * - `sweptAngle` — signed radians swept about the orbit objective's body.
 * - `gatePassed` — latched the instant a step's segment crosses the gate disc.
 * - `lastAngle`  — the previous step's bearing from that body, or null before
 *   the first step has been taken.
 */
export type ObjectiveProgress = {
  sweptAngle: number
  gatePassed: boolean
  lastAngle: number | null
}

export const initialProgress = (): ObjectiveProgress => ({
  sweptAngle: 0,
  gatePassed: false,
  lastAngle: null,
})

/** Why a shot ended badly. Each maps to one line of result-modal copy. */
export type LossReason = 'hard-impact' | 'wrong-body' | 'escaped' | 'too-low' | 'timeout'

export type Outcome =
  | { kind: 'running' }
  | { kind: 'won' }
  | { kind: 'lost'; reason: LossReason }

// Shared for the two outcomes that recur every single step of every flight;
// treat them, like everything else crossing this boundary, as immutable.
const RUNNING: Outcome = { kind: 'running' }
const WON: Outcome = { kind: 'won' }

const lost = (reason: LossReason): Outcome => ({ kind: 'lost', reason })

function findBody(snap: readonly BodySnapshot[], id: string): BodySnapshot | null {
  for (const b of snap) if (b.id === id) return b
  return null
}

/**
 * Folds one integration step into the objective's running progress.
 *
 * Call it once per step with the ship's position before and after that step,
 * and the body snapshot at the *end* of the step. It is pure: the input
 * progress is never mutated.
 *
 * **orbit** — accumulates `angleDelta(lastAngle, currentAngle)`, the ship's
 * bearing from the target body's current position. Accumulating the *signed*
 * delta is what makes one true revolution detectable while refusing to bank
 * progress for a ship that merely wobbles back and forth, and going through
 * `angleDelta` is what carries it across the +/-pi seam. On the very first step
 * there is no previous bearing, so the step's own start point seeds it.
 *
 * **gate** — a segment test rather than a point test, so a pass at 100x warp,
 * where a single step can span more than the gate's diameter, cannot tunnel
 * through undetected. Once passed, it stays passed.
 *
 * **land** — nothing to accumulate; the objective is decided entirely by the
 * contact `evaluate` is handed.
 */
export function advanceProgress(
  p: ObjectiveProgress,
  obj: Objective,
  prev: Vec2,
  next: Vec2,
  snap: readonly BodySnapshot[],
): ObjectiveProgress {
  switch (obj.kind) {
    case 'land':
      return p

    case 'gate': {
      if (p.gatePassed) return p
      if (!segmentHitsCircle(prev, next, V.vec(obj.x, obj.y), obj.radius)) return p
      return { ...p, gatePassed: true }
    }

    case 'orbit': {
      const target = findBody(snap, obj.bodyId)
      if (target === null) return p
      const to = V.angle(V.sub(next, target.pos))
      const from = p.lastAngle ?? V.angle(V.sub(prev, target.pos))
      return {
        sweptAngle: p.sweptAngle + angleDelta(from, to),
        gatePassed: p.gatePassed,
        lastAngle: to,
      }
    }
  }
}

/** Classifies a surface contact for each objective kind. Contact always ends the shot. */
function classifyContact(obj: Objective, contact: Contact): Outcome {
  switch (obj.kind) {
    case 'land': {
      if (contact.bodyId !== obj.bodyId) return lost('wrong-body')
      const onPad = withinPad(contact.surfaceAngle, obj.padCenter, obj.padHalfWidth)
      const gentle = contact.relSpeed <= obj.landSpeedLimit
      return onPad && gentle ? WON : lost('hard-impact')
    }
    // Orbiting means never touching down: hitting the body you were told to
    // orbit is a crash, hitting anything else is the wrong world entirely.
    case 'orbit':
      return contact.bodyId === obj.bodyId ? lost('hard-impact') : lost('wrong-body')
    // A gate objective names no body, so every surface it meets is just a crash.
    case 'gate':
      return lost('hard-impact')
  }
}

/**
 * Decides where a shot stands after one step.
 *
 * `contact` is whatever `findContact` reported for that step (null for a clear
 * path), `ship` is the state after it, and `snap` the bodies at that instant.
 *
 * Order of judgement, which is the whole behaviour of the game's endings:
 *
 * 1. **Escape** — past `escapeRadius` is lost to deep space, whatever else was
 *    achieved. Checked first so a ship that clears a gate on its way out of the
 *    system does not get to keep the win.
 * 2. **Contact** — a touchdown either satisfies a `land` objective or ends the
 *    shot; see `classifyContact`.
 * 3. **The objective's own win test** — a passed gate, or a full revolution
 *    (either direction) that never dropped below `minAltitude`. The altitude
 *    floor is checked before the lap, so grazing under it invalidates the
 *    revolution rather than sneaking a win out of the same step.
 * 4. **Timeout** — `maxFlightSeconds` elapsed with nothing resolved. Checked
 *    last, so a shot that lands or completes its lap on the very step the
 *    budget runs out still wins. Without this rule a shot parked in a stable
 *    but useless orbit would run forever, in the game and in the test suite
 *    alike.
 */
export function evaluate(
  obj: Objective,
  p: ObjectiveProgress,
  contact: Contact | null,
  ship: ShipState,
  snap: readonly BodySnapshot[],
  escapeRadius: number,
  maxFlightSeconds: number,
): Outcome {
  if (V.len(ship.pos) > escapeRadius) return lost('escaped')

  if (contact !== null) return classifyContact(obj, contact)

  switch (obj.kind) {
    case 'land':
      break

    case 'gate':
      if (p.gatePassed) return WON
      break

    case 'orbit': {
      const target = findBody(snap, obj.bodyId)
      if (target !== null && altitudeAbove(ship.pos, target) < obj.minAltitude) {
        return lost('too-low')
      }
      if (Math.abs(p.sweptAngle) >= TAU * obj.revolutions) return WON
      break
    }
  }

  if (ship.t > maxFlightSeconds) return lost('timeout')

  return RUNNING
}
