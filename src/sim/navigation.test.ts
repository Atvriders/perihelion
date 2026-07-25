import { describe, it, expect } from 'vitest'
import { targetInfo } from './navigation'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'
import type { Body, BodySnapshot } from '../physics/types'

const PLANET: Body = {
  id: 'p',
  name: 'P',
  mass: 5.97e24,
  radius: 6.37e6,
  color: 0x8a7a6b,
  fixed: { x: 0, y: 0 },
}

/** A body snapshot at `pos`, drifting at `vel`. */
const at = (pos: Vec2, vel: Vec2 = V.ZERO, body: Body = PLANET): BodySnapshot => ({
  id: body.id,
  pos,
  vel,
  body,
})

describe('targetInfo', () => {
  it('measures range to the surface, not to the centre', () => {
    const info = targetInfo(V.ZERO, V.ZERO, at(V.vec(1e8, 0)))
    expect(info.range).toBeCloseTo(1e8 - PLANET.radius, 3)
  })

  it('measures range along the true separation, not one axis', () => {
    const info = targetInfo(V.vec(-3e7, -4e7), V.ZERO, at(V.ZERO))
    expect(info.range).toBeCloseTo(5e7 - PLANET.radius, 3)
  })

  it('reports a negative range inside the body', () => {
    const info = targetInfo(V.vec(PLANET.radius / 2, 0), V.ZERO, at(V.ZERO))
    expect(info.range).toBeCloseTo(-PLANET.radius / 2, 6)
  })

  it('is positive-closing when flying straight at the target', () => {
    const info = targetInfo(V.ZERO, V.vec(400, 0), at(V.vec(1e8, 0)))
    expect(info.closing).toBeCloseTo(400, 9)
  })

  it('is negative-closing when flying straight away from the target', () => {
    const info = targetInfo(V.ZERO, V.vec(-400, 0), at(V.vec(1e8, 0)))
    expect(info.closing).toBeCloseTo(-400, 9)
    expect(info.eta).toBe(Infinity)
  })

  it('takes only the component of velocity pointing at the target', () => {
    // Flying at 45 degrees to a target on +x: exactly 1/sqrt(2) of the speed closes.
    const info = targetInfo(V.ZERO, V.vec(1000, 1000), at(V.vec(1e8, 0)))
    expect(info.closing).toBeCloseTo(1000, 6)
  })

  it('reports zero closing on a purely tangential pass', () => {
    const info = targetInfo(V.ZERO, V.vec(0, 7.8e3), at(V.vec(1e8, 0)))
    expect(info.closing).toBeCloseTo(0, 9)
    expect(info.eta).toBe(Infinity)
  })

  it('subtracts the target own velocity: matching it is not closing', () => {
    const info = targetInfo(V.ZERO, V.vec(1.2e4, -300), at(V.vec(1e8, 0), V.vec(1.2e4, -300)))
    expect(info.closing).toBeCloseTo(0, 9)
    expect(info.eta).toBe(Infinity)
  })

  it('gives zero closing and an infinite ETA when the target runs away at the ship speed', () => {
    // Ship chases at +500; the target, ahead on +x, also moves at +500.
    const info = targetInfo(V.ZERO, V.vec(500, 0), at(V.vec(1e8, 0), V.vec(500, 0)))
    expect(info.closing).toBe(0)
    expect(info.eta).toBe(Infinity)
  })

  it('closes on a stationary ship when the target flies towards it', () => {
    const info = targetInfo(V.ZERO, V.ZERO, at(V.vec(1e8, 0), V.vec(-250, 0)))
    expect(info.closing).toBeCloseTo(250, 9)
  })

  it('reports ETA as range over closing for a head-on approach', () => {
    const info = targetInfo(V.ZERO, V.vec(2000, 0), at(V.vec(1e8, 0)))
    expect(info.eta).toBeCloseTo((1e8 - PLANET.radius) / 2000, 6)
    expect(info.eta).toBeCloseTo(info.range / info.closing, 9)
  })

  it('accounts for the target motion in the ETA, not just the ship', () => {
    // Ship at +2000, target receding at +1500: 500 m/s of real closure.
    const info = targetInfo(V.ZERO, V.vec(2000, 0), at(V.vec(1e8, 0), V.vec(1500, 0)))
    expect(info.closing).toBeCloseTo(500, 6)
    expect(info.eta).toBeCloseTo((1e8 - PLANET.radius) / 500, 3)
  })

  it('never divides by zero when ship and target coincide', () => {
    const info = targetInfo(V.ZERO, V.vec(3000, 4000), at(V.ZERO, V.vec(-1000, 0)))
    expect(Number.isNaN(info.range)).toBe(false)
    expect(Number.isNaN(info.closing)).toBe(false)
    expect(Number.isNaN(info.eta)).toBe(false)
    expect(info.range).toBeCloseTo(-PLANET.radius, 6)
    expect(info.closing).toBe(0)
    expect(info.eta).toBe(Infinity)
  })

  it('is pure and deterministic', () => {
    const pos = V.vec(-2.4e9, 7.1e8)
    const vel = V.vec(913, -4471)
    const target = at(V.vec(1.1e10, -3e9), V.vec(-12, 340))
    expect(targetInfo(pos, vel, target)).toEqual(targetInfo(pos, vel, target))
    expect(pos).toEqual({ x: -2.4e9, y: 7.1e8 })
    expect(target.pos).toEqual({ x: 1.1e10, y: -3e9 })
  })
})
