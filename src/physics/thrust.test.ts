import { describe, it, expect } from 'vitest'
import { thrustAcceleration, thrustMagnitude, THRUST_GENTLE, THRUST_POWERFUL } from './thrust'
import * as V from './vec2'
import type { ThrustCommand } from './thrust'

const cmd = (o: Partial<ThrustCommand> = {}): ThrustCommand =>
  ({ direction: V.ZERO, along: 0, level: 'gentle', ...o })

describe('thrustAcceleration', () => {
  it('is zero when nothing is commanded', () => {
    expect(thrustAcceleration(cmd(), V.vec(100, 0))).toEqual({ x: 0, y: 0 })
  })
  it('pushes along the commanded direction at the level magnitude', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(1, 0) }), V.ZERO)
    expect(V.len(a)).toBeCloseTo(THRUST_GENTLE, 9)
    expect(a.x).toBeGreaterThan(0)
  })
  it('uses the powerful magnitude when asked', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(0, 1), level: 'powerful' }), V.ZERO)
    expect(V.len(a)).toBeCloseTo(THRUST_POWERFUL, 9)
  })
  it('burns prograde along velocity and retrograde against it', () => {
    const pro = thrustAcceleration(cmd({ along: 1 }), V.vec(0, 500))
    const retro = thrustAcceleration(cmd({ along: -1 }), V.vec(0, 500))
    expect(pro.y).toBeGreaterThan(0)
    expect(retro.y).toBeLessThan(0)
    expect(V.len(pro)).toBeCloseTo(THRUST_GENTLE, 9)
  })
  it('never exceeds one input worth of thrust when two are held', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(1, 0), along: 1 }), V.vec(0, 500))
    expect(V.len(a)).toBeCloseTo(THRUST_GENTLE, 9)
  })
  it('ignores along when the ship is not moving', () => {
    expect(thrustAcceleration(cmd({ along: 1 }), V.ZERO)).toEqual({ x: 0, y: 0 })
  })
  it('cancels exactly when direction opposes an equal prograde burn', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(0, -1), along: 1 }), V.vec(0, 500))
    expect(V.len(a)).toBeCloseTo(0, 9)
  })
  it('reports its magnitudes', () => {
    expect(thrustMagnitude('gentle')).toBe(THRUST_GENTLE)
    expect(thrustMagnitude('powerful')).toBe(THRUST_POWERFUL)
  })

  // Extra guards beyond the plan's list: the normalise-the-sum rule and purity.
  it('normalises an unnormalised direction rather than scaling with it', () => {
    const small = thrustAcceleration(cmd({ direction: V.vec(0.001, 0) }), V.ZERO)
    const large = thrustAcceleration(cmd({ direction: V.vec(9e9, 0) }), V.ZERO)
    expect(V.len(small)).toBeCloseTo(THRUST_GENTLE, 9)
    expect(V.len(large)).toBeCloseTo(THRUST_GENTLE, 9)
  })
  it('never exceeds the level magnitude for any combination of inputs', () => {
    for (const along of [-1, 0, 1] as const) {
      for (let i = 0; i < 16; i++) {
        const dir = i === 0 ? V.ZERO : V.fromAngle((i / 16) * Math.PI * 2)
        const a = thrustAcceleration(cmd({ direction: dir, along, level: 'powerful' }), V.vec(0, 500))
        expect(V.len(a)).toBeLessThanOrEqual(THRUST_POWERFUL * (1 + 1e-12))
      }
    }
  })
  it('does not mutate the command or the velocity it is given', () => {
    const c = cmd({ direction: V.vec(1, 2), along: -1 })
    const vel = V.vec(3, 4)
    thrustAcceleration(c, vel)
    expect(c).toEqual({ direction: { x: 1, y: 2 }, along: -1, level: 'gentle' })
    expect(vel).toEqual({ x: 3, y: 4 })
  })
})
