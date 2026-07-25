import { describe, it, expect } from 'vitest'
import { worldToScreen, screenToWorld, zoomAt, panBy, follow, fitBounds } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import type { Vec2 } from '../physics/vec2'

const cam = (center: Vec2, scale: number, viewW = 1280, viewH = 720): Camera => ({
  center,
  scale,
  viewW,
  viewH,
})

/**
 * Relative-tolerance comparison. World coordinates run to 1e11 m, so a flat
 * absolute tolerance is below double precision: the round-trip error is set by
 * the largest magnitude passing through the arithmetic (`mag`), not by the
 * size of the answer.
 */
const near = (got: number, want: number, mag = Math.abs(want)): void => {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(Math.max(1e-6, Math.abs(mag) * 1e-9))
}

describe('worldToScreen / screenToWorld', () => {
  it('maps the camera centre to the middle of the viewport', () => {
    const c = cam({ x: 3e8, y: -1e8 }, 1e-6, 800, 600)
    expect(worldToScreen(c, c.center)).toEqual({ x: 400, y: 300 })
    expect(screenToWorld(c, { x: 400, y: 300 })).toEqual(c.center)
  })

  it('flips the Y axis so positive world-Y is up the screen', () => {
    const c = cam({ x: 0, y: 0 }, 1e-6, 800, 600)
    const up = worldToScreen(c, { x: 0, y: 1e8 })
    const down = worldToScreen(c, { x: 0, y: -1e8 })
    expect(up.y).toBeLessThan(300)
    expect(down.y).toBeGreaterThan(300)
    expect(up.y).toBeCloseTo(300 - 100, 9)
    expect(down.y).toBeCloseTo(300 + 100, 9)
  })

  it('converts metres to pixels with scale', () => {
    const c = cam({ x: 0, y: 0 }, 1e-4, 800, 600)
    expect(worldToScreen(c, { x: 1e6, y: 0 }).x).toBeCloseTo(400 + 100, 9)
  })

  it('round-trips world -> screen -> world', () => {
    const cams: Camera[] = [
      cam({ x: 0, y: 0 }, 1e-6, 800, 600),
      cam({ x: -4.2e8, y: 9.1e7 }, 3.7e-8, 1920, 1080),
      cam({ x: 1.496e11, y: -6e10 }, 2.5e-10, 375, 812),
    ]
    const pts: Vec2[] = [
      { x: 0, y: 0 },
      { x: 1.737e6, y: -1.737e6 },
      { x: -8.4e9, y: 3.3e9 },
      { x: 1.496e11, y: 1.496e11 },
    ]
    for (const c of cams) {
      for (const p of pts) {
        const back = screenToWorld(c, worldToScreen(c, p))
        near(back.x, p.x, Math.max(Math.abs(p.x), Math.abs(c.center.x)))
        near(back.y, p.y, Math.max(Math.abs(p.y), Math.abs(c.center.y)))
      }
    }
  })

  it('round-trips screen -> world -> screen', () => {
    const c = cam({ x: 5e7, y: -2e7 }, 4e-7, 1024, 768)
    for (const s of [
      { x: 0, y: 0 },
      { x: 1024, y: 768 },
      { x: 613, y: 41 },
    ]) {
      const back = worldToScreen(c, screenToWorld(c, s))
      near(back.x, s.x)
      near(back.y, s.y)
    }
  })

  it('never mutates the camera or the point', () => {
    const center = { x: 1, y: 2 }
    const c = cam(center, 1e-6, 800, 600)
    const p = { x: 3, y: 4 }
    worldToScreen(c, p)
    screenToWorld(c, p)
    expect(c).toEqual({ center: { x: 1, y: 2 }, scale: 1e-6, viewW: 800, viewH: 600 })
    expect(center).toEqual({ x: 1, y: 2 })
    expect(p).toEqual({ x: 3, y: 4 })
  })
})

describe('zoomAt', () => {
  const c = cam({ x: 2e8, y: -5e7 }, 1e-6, 800, 600)

  it('multiplies the scale by the factor', () => {
    expect(zoomAt(c, { x: 100, y: 100 }, 2, 1e-12, 1).scale).toBeCloseTo(2e-6, 15)
    expect(zoomAt(c, { x: 100, y: 100 }, 0.5, 1e-12, 1).scale).toBeCloseTo(5e-7, 15)
  })

  it('keeps the world point under the cursor fixed', () => {
    for (const cursor of [
      { x: 0, y: 0 },
      { x: 133, y: 517 },
      { x: 800, y: 600 },
    ]) {
      for (const factor of [1.1, 0.5, 4]) {
        const before = screenToWorld(c, cursor)
        const z = zoomAt(c, cursor, factor, 1e-12, 1)
        const after = screenToWorld(z, cursor)
        near(after.x, before.x)
        near(after.y, before.y)
      }
    }
  })

  it('clamps the scale to the maximum', () => {
    expect(zoomAt(c, { x: 400, y: 300 }, 1000, 1e-9, 5e-6).scale).toBe(5e-6)
  })

  it('clamps the scale to the minimum', () => {
    expect(zoomAt(c, { x: 400, y: 300 }, 1e-6, 2e-7, 1e-3).scale).toBe(2e-7)
  })

  it('still pins the cursor when the zoom is clamped', () => {
    const cursor = { x: 210, y: 90 }
    const before = screenToWorld(c, cursor)
    const z = zoomAt(c, cursor, 1000, 1e-9, 5e-6)
    const after = screenToWorld(z, cursor)
    near(after.x, before.x)
    near(after.y, before.y)
  })

  it('does not mutate the input camera', () => {
    zoomAt(c, { x: 10, y: 10 }, 3, 1e-12, 1)
    expect(c).toEqual({ center: { x: 2e8, y: -5e7 }, scale: 1e-6, viewW: 800, viewH: 600 })
  })
})

describe('panBy', () => {
  const c = cam({ x: 1e8, y: 4e7 }, 2e-6, 900, 700)

  it('moves the world with the drag', () => {
    const p = { x: 1.2e8, y: 3e7 }
    const delta = { x: 37, y: -84 }
    const before = worldToScreen(c, p)
    const after = worldToScreen(panBy(c, delta), p)
    near(after.x, before.x + delta.x)
    near(after.y, before.y + delta.y)
  })

  it('is reversible', () => {
    const back = panBy(panBy(c, { x: 120, y: -45 }), { x: -120, y: 45 })
    near(back.center.x, c.center.x)
    near(back.center.y, c.center.y)
    expect(back.scale).toBe(c.scale)
  })

  it('leaves scale and viewport untouched and does not mutate', () => {
    const out = panBy(c, { x: 5, y: 5 })
    expect(out.scale).toBe(2e-6)
    expect(out.viewW).toBe(900)
    expect(out.viewH).toBe(700)
    expect(c.center).toEqual({ x: 1e8, y: 4e7 })
  })
})

describe('follow', () => {
  const c = cam({ x: 0, y: 0 }, 1e-6, 800, 600)

  it('lerps the centre toward the target', () => {
    const out = follow(c, { x: 1e8, y: -4e8 }, 0.25)
    expect(out.center.x).toBeCloseTo(2.5e7, 3)
    expect(out.center.y).toBeCloseTo(-1e8, 3)
  })

  it('snaps at lerp 1 and holds still at lerp 0', () => {
    expect(follow(c, { x: 7, y: 9 }, 1).center).toEqual({ x: 7, y: 9 })
    expect(follow(c, { x: 7, y: 9 }, 0).center).toEqual({ x: 0, y: 0 })
  })

  it('clamps a lerp outside 0..1', () => {
    expect(follow(c, { x: 7, y: 9 }, 4).center).toEqual({ x: 7, y: 9 })
    expect(follow(c, { x: 7, y: 9 }, -2).center).toEqual({ x: 0, y: 0 })
  })

  it('leaves scale and viewport untouched and does not mutate', () => {
    const out = follow(c, { x: 1e9, y: 1e9 }, 0.5)
    expect(out.scale).toBe(1e-6)
    expect(out.viewW).toBe(800)
    expect(out.viewH).toBe(600)
    expect(c.center).toEqual({ x: 0, y: 0 })
  })
})

describe('fitBounds', () => {
  const pts: Vec2[] = [
    { x: -2e8, y: -1e8 },
    { x: 6e8, y: 1e8 },
    { x: 0, y: 4e7 },
  ]

  it('places every point inside the padded viewport', () => {
    const c = fitBounds(pts, 1000, 1000, 50)
    for (const p of pts) {
      const s = worldToScreen(c, p)
      expect(s.x).toBeGreaterThanOrEqual(50 - 1e-6)
      expect(s.x).toBeLessThanOrEqual(950 + 1e-6)
      expect(s.y).toBeGreaterThanOrEqual(50 - 1e-6)
      expect(s.y).toBeLessThanOrEqual(950 + 1e-6)
    }
  })

  it('centres on the bounding box', () => {
    const c = fitBounds(pts, 1000, 1000, 50)
    expect(c.center.x).toBeCloseTo(2e8, 3)
    expect(c.center.y).toBeCloseTo(0, 3)
  })

  it('fits the tighter axis', () => {
    const c = fitBounds(pts, 1000, 1000, 50)
    expect(c.scale).toBeCloseTo(900 / 8e8, 15)
  })

  it('reports the viewport it was fitted to', () => {
    const c = fitBounds(pts, 1024, 768, 40)
    expect(c.viewW).toBe(1024)
    expect(c.viewH).toBe(768)
  })

  it('returns a usable camera for a single point', () => {
    const c = fitBounds([{ x: 5e7, y: -5e7 }], 800, 600, 20)
    expect(c.center).toEqual({ x: 5e7, y: -5e7 })
    expect(Number.isFinite(c.scale)).toBe(true)
    expect(c.scale).toBeGreaterThan(0)
  })

  it('returns a usable camera for an empty list', () => {
    const c = fitBounds([], 800, 600, 20)
    expect(Number.isFinite(c.center.x)).toBe(true)
    expect(Number.isFinite(c.center.y)).toBe(true)
    expect(Number.isFinite(c.scale)).toBe(true)
    expect(c.scale).toBeGreaterThan(0)
  })

  it('survives padding larger than the viewport', () => {
    const c = fitBounds(pts, 100, 100, 200)
    expect(Number.isFinite(c.scale)).toBe(true)
    expect(c.scale).toBeGreaterThan(0)
  })
})

describe('PALETTE', () => {
  it('is made of 24-bit colour tokens', () => {
    for (const [name, value] of Object.entries(PALETTE)) {
      expect(Number.isInteger(value), name).toBe(true)
      expect(value, name).toBeGreaterThanOrEqual(0)
      expect(value, name).toBeLessThanOrEqual(0xffffff)
    }
  })

  it('keeps the observatory tokens the render layers depend on', () => {
    expect(PALETTE.space).toBe(0x05070f)
    expect(PALETTE.trace).toBe(0x4de3ff)
    expect(PALETTE.trail).toBe(0xffb454)
    expect(PALETTE.pad).toBe(0x5cff9d)
    expect(PALETTE.gate).toBe(0xc38bff)
    expect(PALETTE.danger).toBe(0xff5c6e)
  })
})
