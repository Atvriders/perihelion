import { describe, it, expect } from 'vitest'
import { findContact, withinPad, segmentHitsCircle, angleDelta } from './collide'
import type { Contact } from './collide'
import type { BodySnapshot, Body } from './types'

const body = (id: string, x: number, r: number, vx = 0): BodySnapshot => ({
  id, pos: { x, y: 0 }, vel: { x: vx, y: 0 },
  body: { id, name: id, mass: 1e22, radius: r, color: 0 } as Body,
})

describe('segmentHitsCircle', () => {
  it('detects a segment that passes through the circle', () => {
    expect(segmentHitsCircle({ x: -10, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, 1)).toBe(true)
  })
  it('rejects a segment that misses', () => {
    expect(segmentHitsCircle({ x: -10, y: 5 }, { x: 10, y: 5 }, { x: 0, y: 0 }, 1)).toBe(false)
  })
  it('rejects a segment that stops short even if the ray would hit', () => {
    expect(segmentHitsCircle({ x: -10, y: 0 }, { x: -5, y: 0 }, { x: 0, y: 0 }, 1)).toBe(false)
  })
  it('rejects a segment that starts past the circle and travels away', () => {
    expect(segmentHitsCircle({ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, 1)).toBe(false)
  })
  it('counts a segment lying entirely inside the circle', () => {
    expect(segmentHitsCircle({ x: -0.1, y: 0 }, { x: 0.1, y: 0 }, { x: 0, y: 0 }, 1)).toBe(true)
  })
  it('counts a tangent grazing as a hit', () => {
    expect(segmentHitsCircle({ x: -10, y: 1 }, { x: 10, y: 1 }, { x: 0, y: 0 }, 1)).toBe(true)
  })
  it('handles a zero-length segment by point containment', () => {
    expect(segmentHitsCircle({ x: 0.5, y: 0 }, { x: 0.5, y: 0 }, { x: 0, y: 0 }, 1)).toBe(true)
    expect(segmentHitsCircle({ x: 5, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 0 }, 1)).toBe(false)
  })
  it('never reports a hit against a zero-radius body', () => {
    expect(segmentHitsCircle({ x: -10, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, 0)).toBe(false)
  })
})

describe('findContact', () => {
  it('returns null when the path stays clear', () => {
    expect(findContact({ x: 0, y: 1e8 }, { x: 1e6, y: 1e8 }, [body('a', 0, 1e6)], { x: 1e3, y: 0 })).toBeNull()
  })
  it('catches a hit even when a single step tunnels clean through the body', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 1e6)], { x: 8e5, y: 0 })
    expect(c).not.toBeNull()
    expect(c!.bodyId).toBe('a')
  })
  it('reports the entry point on the surface, not the centre', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 1e6)], { x: 8e5, y: 0 })!
    expect(c.point.x).toBeCloseTo(-1e6, 0)
    expect(c.surfaceAngle).toBeCloseTo(Math.PI, 6)
  })
  it('reports speed relative to a moving body', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 1e6, 500)], { x: 800, y: 0 })!
    expect(c.relSpeed).toBeCloseTo(300, 6)
  })
  it('returns the earliest contact when the path crosses two bodies', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 },
      [body('far', 5e7, 1e6), body('near', -5e7, 1e6)], { x: 8e5, y: 0 })!
    expect(c.bodyId).toBe('near')
  })
  it('measures the surface angle in the body frame, not the world frame', () => {
    const c = findContact({ x: 3e7, y: -1e8 }, { x: 3e7, y: 1e8 }, [body('a', 3e7, 1e6)], { x: 0, y: 8e5 })!
    expect(c.point.x).toBeCloseTo(3e7, 0)
    expect(c.point.y).toBeCloseTo(-1e6, 0)
    expect(c.surfaceAngle).toBeCloseTo(-Math.PI / 2, 6)
  })
  it('reports contact immediately when the step starts inside a body', () => {
    const c = findContact({ x: 5e5, y: 0 }, { x: 6e5, y: 0 }, [body('a', 0, 1e6)], { x: 100, y: 0 })!
    expect(c.bodyId).toBe('a')
    expect(c.point.x).toBe(5e5)
    expect(c.surfaceAngle).toBeCloseTo(0, 12)
  })
  it('returns null for a body with no radius', () => {
    expect(findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 0)], { x: 8e5, y: 0 })).toBeNull()
  })
  it('is deterministic and leaves its arguments untouched', () => {
    const prev = { x: -1e8, y: 0 }
    const next = { x: 1e8, y: 0 }
    const vel = { x: 8e5, y: 0 }
    const snap = [body('a', 0, 1e6)]
    const first: Contact | null = findContact(prev, next, snap, vel)
    const second: Contact | null = findContact(prev, next, snap, vel)
    expect(first).toEqual(second)
    expect(prev).toEqual({ x: -1e8, y: 0 })
    expect(next).toEqual({ x: 1e8, y: 0 })
    expect(vel).toEqual({ x: 8e5, y: 0 })
    expect(snap[0].pos).toEqual({ x: 0, y: 0 })
  })
})

describe('withinPad', () => {
  it('accepts an angle inside the arc', () => {
    expect(withinPad(0.1, 0, 0.2)).toBe(true)
  })
  it('rejects an angle outside the arc', () => {
    expect(withinPad(0.5, 0, 0.2)).toBe(false)
  })
  it('handles the +/-pi seam', () => {
    expect(withinPad(-3.1, 3.1, 0.2)).toBe(true)
  })
  it('accepts exactly at the edge', () => {
    expect(withinPad(0.2, 0, 0.2)).toBe(true)
  })
  it('accepts the antipode of a pad centred on the seam', () => {
    expect(withinPad(-Math.PI, Math.PI, 0.01)).toBe(true)
  })
  it('accepts every angle when the pad wraps the whole body', () => {
    for (const a of [-3.14, -1, 0, 1, 3.14]) expect(withinPad(a, 0, Math.PI)).toBe(true)
  })
  it('rejects the far side of the body from the pad', () => {
    expect(withinPad(Math.PI, 0, 0.25)).toBe(false)
  })
})

describe('angleDelta', () => {
  it('wraps to the short way round', () => {
    expect(angleDelta(3.0, -3.0)).toBeCloseTo(2 * Math.PI - 6.0, 9)
    expect(angleDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9)
  })
  it('is zero for identical angles', () => {
    expect(angleDelta(1.234, 1.234)).toBe(0)
  })
  it('is signed', () => {
    expect(angleDelta(1, 0.5)).toBeCloseTo(-0.5, 12)
    expect(angleDelta(0.5, 1)).toBeCloseTo(0.5, 12)
  })
  it('ignores whole revolutions', () => {
    expect(angleDelta(0, 4 * Math.PI + 0.25)).toBeCloseTo(0.25, 9)
    expect(angleDelta(0, -4 * Math.PI - 0.25)).toBeCloseTo(-0.25, 9)
  })
  it('stays within (-pi, pi]', () => {
    for (const from of [-3, -1, 0, 2, 3]) {
      for (const to of [-6, -3, 0, 3, 6]) {
        const d = angleDelta(from, to)
        expect(d).toBeGreaterThan(-Math.PI - 1e-12)
        expect(d).toBeLessThanOrEqual(Math.PI)
      }
    }
  })
  it('resolves the half-turn to +pi', () => {
    expect(angleDelta(0, Math.PI)).toBeCloseTo(Math.PI, 12)
    expect(angleDelta(0, -Math.PI)).toBeCloseTo(Math.PI, 12)
  })
  it('sums to the total swept angle across a full revolution', () => {
    let swept = 0
    let last = 0
    for (let i = 1; i <= 16; i++) {
      const a = Math.atan2(Math.sin((i * 2 * Math.PI) / 16), Math.cos((i * 2 * Math.PI) / 16))
      swept += angleDelta(last, a)
      last = a
    }
    expect(swept).toBeCloseTo(2 * Math.PI, 9)
  })
})
