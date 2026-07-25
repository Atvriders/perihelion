import { G, MIN_SEPARATION } from './constants'
import type { Vec2 } from './vec2'
import type { BodySnapshot } from './types'

/**
 * Summed gravitational acceleration felt by a massless test particle at `pos`.
 *
 *     a(p) = Σ_i  G · m_i · (r_i − p) / |r_i − p|³
 *
 * The ship exerts no gravity of its own, so this is the whole of the dynamics.
 *
 * Separations shorter than `MIN_SEPARATION` are softened to that distance: a
 * sample that close is inside the body, and `collide.ts` resolves it long
 * before the force matters. The softening exists only so a pathological sample
 * can never produce `Infinity` or `NaN` and poison the rest of the run.
 */
export function gravityAt(pos: Vec2, snap: readonly BodySnapshot[]): Vec2 {
  let ax = 0
  let ay = 0
  for (const s of snap) {
    const dx = s.pos.x - pos.x
    const dy = s.pos.y - pos.y
    const r = Math.sqrt(dx * dx + dy * dy)
    const soft = r < MIN_SEPARATION ? MIN_SEPARATION : r
    // G·m / r³, so that multiplying by the (unnormalised) offset gives G·m/r².
    const k = (G * s.body.mass) / (soft * soft * soft)
    ax += dx * k
    ay += dy * k
  }
  return { x: ax, y: ay }
}

/**
 * The body contributing the strongest acceleration at `pos` — the one the HUD
 * should quote osculating elements against.
 *
 * This is "strongest pull", not "nearest": a pebble a hundred metres away loses
 * to the star a hundred million kilometres away, which is the answer a pilot
 * actually wants. Returns `null` only for an empty system.
 */
export function dominantBody(pos: Vec2, snap: readonly BodySnapshot[]): BodySnapshot | null {
  let best: BodySnapshot | null = null
  let bestMag = -Infinity
  for (const s of snap) {
    const dx = s.pos.x - pos.x
    const dy = s.pos.y - pos.y
    const r2 = dx * dx + dy * dy
    const soft = r2 < MIN_SEPARATION * MIN_SEPARATION ? MIN_SEPARATION * MIN_SEPARATION : r2
    const mag = (G * s.body.mass) / soft
    if (mag > bestMag) {
      bestMag = mag
      best = s
    }
  }
  return best
}
