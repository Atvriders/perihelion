import { describe, it, expect } from 'vitest'
import { launchVectorFromDrag, surfaceAngleFromPoint, MAX_OFF_NORMAL, SPEED_PER_METRE } from './launch'
import { surfacePoint } from '../physics/rails'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'
import type { Body, BodySnapshot } from '../physics/types'

const UP: Vec2 = V.vec(0, 1)
const RIGHT: Vec2 = V.vec(1, 0)

describe('launchVectorFromDrag', () => {
  it('launches opposite the drag, flipping the screen Y axis into world Y', () => {
    // Drag down-left on screen; the shot goes up-right in the world.
    const { velocity } = launchVectorFromDrag(V.ZERO, V.vec(-100, 100), 1e3, 3000, RIGHT)
    expect(velocity.x).toBeCloseTo(100, 9)
    expect(velocity.y).toBeCloseTo(100, 9)
  })

  it('scales speed by worldPerPixel, so the same drag is stronger when zoomed out', () => {
    const near = launchVectorFromDrag(V.ZERO, V.vec(-100, 0), 1e3, 1e9, RIGHT)
    const far = launchVectorFromDrag(V.ZERO, V.vec(-100, 0), 4e3, 1e9, RIGHT)
    expect(V.len(near.velocity)).toBeCloseTo(100 * 1e3 * SPEED_PER_METRE, 9)
    expect(V.len(far.velocity)).toBeCloseTo(4 * V.len(near.velocity), 6)
  })

  it('reports power as the fraction of the maximum launch speed', () => {
    const { power } = launchVectorFromDrag(V.ZERO, V.vec(-100, 0), 1e3, 500, RIGHT)
    expect(power).toBeCloseTo(100 / 500, 9)
  })

  it('clamps the magnitude to maxSpeed and saturates power at 1', () => {
    const { velocity, power } = launchVectorFromDrag(V.ZERO, V.vec(-1e6, 0), 1e3, 2500, RIGHT)
    expect(V.len(velocity)).toBeCloseTo(2500, 6)
    expect(power).toBe(1)
  })

  it('returns nothing at all for a zero drag', () => {
    const { velocity, power } = launchVectorFromDrag(V.vec(40, 40), V.vec(40, 40), 1e3, 2500, RIGHT)
    expect(velocity).toEqual({ x: 0, y: 0 })
    expect(power).toBe(0)
  })

  it('leaves a shot that clears the horizon untouched', () => {
    const { velocity } = launchVectorFromDrag(V.ZERO, V.vec(-100, 100), 1e3, 3000, RIGHT)
    expect(V.angle(velocity)).toBeCloseTo(Math.PI / 4, 9)
  })

  it('clamps a shot aimed straight into the body to 88 degrees off the normal', () => {
    // raw drag points at -x, exactly opposite the surface normal.
    const { velocity } = launchVectorFromDrag(V.ZERO, V.vec(100, 0), 1e3, 3000, RIGHT)
    expect(V.angle(velocity)).toBeCloseTo(MAX_OFF_NORMAL, 9)
    expect(V.len(velocity)).toBeCloseTo(100, 6)
  })

  it('clamps to the nearer side of the normal', () => {
    // Both drags aim into the body; each comes back up on the side it leant to.
    // Screen Y is down, so a drag with +y ends up leaning to world +y.
    const leaningUp = launchVectorFromDrag(V.ZERO, V.vec(100, 10), 1e3, 3000, RIGHT)
    const leaningDown = launchVectorFromDrag(V.ZERO, V.vec(100, -10), 1e3, 3000, RIGHT)
    expect(V.angle(leaningUp.velocity)).toBeCloseTo(MAX_OFF_NORMAL, 9)
    expect(V.angle(leaningDown.velocity)).toBeCloseTo(-MAX_OFF_NORMAL, 9)
  })

  it('never produces a vector pointing into the body, from any drag direction', () => {
    const normal = V.fromAngle(0.9)
    for (let i = 0; i < 64; i++) {
      const { velocity } = launchVectorFromDrag(
        V.ZERO,
        V.fromAngle((i / 64) * Math.PI * 2, 250),
        1e3,
        3000,
        normal,
      )
      expect(V.dot(V.norm(velocity), normal)).toBeGreaterThan(0)
    }
  })

  it('clamps the direction without changing the speed', () => {
    const { velocity } = launchVectorFromDrag(V.ZERO, V.vec(0, -300), 1e3, 3000, UP)
    // raw points at -y, straight into the body; speed must survive the rotation.
    expect(V.len(velocity)).toBeCloseTo(300, 6)
    expect(V.dot(V.norm(velocity), UP)).toBeCloseTo(Math.cos(MAX_OFF_NORMAL), 9)
  })

  it('tolerates a degenerate surface normal instead of producing NaN', () => {
    const { velocity } = launchVectorFromDrag(V.ZERO, V.vec(-100, 0), 1e3, 3000, V.ZERO)
    expect(Number.isFinite(velocity.x)).toBe(true)
    expect(Number.isFinite(velocity.y)).toBe(true)
    expect(V.len(velocity)).toBeCloseTo(100, 6)
  })

  it('never mutates its inputs', () => {
    const start = V.vec(10, 20)
    const now = V.vec(-30, 40)
    const normal = V.vec(1, 0)
    launchVectorFromDrag(start, now, 1e3, 3000, normal)
    expect(start).toEqual({ x: 10, y: 20 })
    expect(now).toEqual({ x: -30, y: 40 })
    expect(normal).toEqual({ x: 1, y: 0 })
  })
})

describe('surfaceAngleFromPoint', () => {
  const body: BodySnapshot = {
    id: 'home',
    pos: V.vec(3e7, -1.2e7),
    vel: V.ZERO,
    body: { id: 'home', name: 'Home', mass: 7.35e22, radius: 1.737e6, color: 0 } as Body,
  }

  it('round-trips with rails.surfacePoint', () => {
    for (const a of [0, 0.7, Math.PI / 2, 3.0, -2.4, -Math.PI + 1e-6]) {
      expect(surfaceAngleFromPoint(surfacePoint(body, a), body.pos)).toBeCloseTo(a, 9)
    }
  })

  it('measures the bearing in the body frame, not from the world origin', () => {
    const above = V.add(body.pos, V.vec(0, 5e5))
    expect(surfaceAngleFromPoint(above, body.pos)).toBeCloseTo(Math.PI / 2, 9)
  })

  it('is unaffected by how far from the surface the point is', () => {
    const near = V.add(body.pos, V.fromAngle(1.1, 1.737e6))
    const far = V.add(body.pos, V.fromAngle(1.1, 9e9))
    expect(surfaceAngleFromPoint(near, body.pos)).toBeCloseTo(surfaceAngleFromPoint(far, body.pos), 12)
  })
})
