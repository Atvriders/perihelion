import { describe, it, expect } from 'vitest'
import { adaptiveDt, coastForecast, DT_MIN, DT_MAX, DT_SAFETY } from './coast'
import { G } from './constants'
import * as V from './vec2'
import type { Body, BodySnapshot, ShipState } from './types'

const P: Body = { id: 'p', name: 'P', mass: 5.97e24, radius: 6.37e6, color: 0, fixed: { x: 0, y: 0 } }
const bodies = new Map([[P.id, P]])
const snap: BodySnapshot[] = [{ id: 'p', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, body: P }]

describe('adaptiveDt', () => {
  it('clamps to DT_MIN just above a surface at speed', () => {
    expect(adaptiveDt({ x: P.radius + 1e3, y: 0 }, { x: 0, y: 8e3 }, snap)).toBe(DT_MIN)
  })
  it('clamps to DT_MAX far from everything', () => {
    expect(adaptiveDt({ x: 1e12, y: 0 }, { x: 1e3, y: 0 }, snap)).toBe(DT_MAX)
  })
  it('never lets one step cover more than DT_SAFETY of the gap to the surface', () => {
    for (const alt of [1e5, 1e6, 1e8, 1e10]) {
      const pos = { x: P.radius + alt, y: 0 }
      const vel = { x: 0, y: 5e3 }
      const dt = adaptiveDt(pos, vel, snap)
      if (dt > DT_MIN && dt < DT_MAX) {
        expect(dt * V.len(vel)).toBeLessThanOrEqual(DT_SAFETY * alt * 1.0000001)
      }
    }
  })
  it('is deterministic', () => {
    const p = { x: 1e8, y: 2e8 }
    const v = { x: 1e3, y: -2e3 }
    expect(adaptiveDt(p, v, snap)).toBe(adaptiveDt(p, v, snap))
  })
  it('returns DT_MAX with no bodies', () => {
    expect(adaptiveDt({ x: 0, y: 0 }, { x: 1, y: 0 }, [])).toBe(DT_MAX)
  })

  it('measures the gap to the nearest surface, not the nearest centre', () => {
    // A pebble at 1.4e7 and the big planet at the origin. From x = 1e7 the
    // pebble's CENTRE is much the closer of the two (4e6 vs 1e7) while the
    // planet's SURFACE is closer (3.63e6 vs 3.9e6) — so the two rules disagree.
    const near: Body = { id: 'n', name: 'N', mass: 1e21, radius: 1e5, color: 0, fixed: { x: 0, y: 0 } }
    const two: BodySnapshot[] = [
      ...snap,
      { id: 'n', pos: { x: 1.4e7, y: 0 }, vel: { x: 0, y: 0 }, body: near },
    ]
    const vel = { x: 0, y: 5e3 }
    const gapP = 1e7 - P.radius
    expect(adaptiveDt({ x: 1e7, y: 0 }, vel, two)).toBeCloseTo((DT_SAFETY * gapP) / V.len(vel), 9)
    // Slide out to 1.2e7 and the pebble's surface is now the nearest thing;
    // the step size follows it, not the far bigger planet behind.
    const gapN = 1.4e7 - 1.2e7 - near.radius
    expect(adaptiveDt({ x: 1.2e7, y: 0 }, vel, two)).toBeCloseTo((DT_SAFETY * gapN) / V.len(vel), 9)
  })

  it('floors the gap so a ship on or under the surface still gets DT_MIN', () => {
    expect(adaptiveDt({ x: P.radius, y: 0 }, { x: 0, y: 1e3 }, snap)).toBe(DT_MIN)
    expect(adaptiveDt({ x: P.radius * 0.5, y: 0 }, { x: 0, y: 1e3 }, snap)).toBe(DT_MIN)
  })

  it('floors the speed, so a drifting ship in deep space is finite and capped', () => {
    const dt = adaptiveDt({ x: 1e11, y: 0 }, { x: 0, y: 0 }, snap)
    expect(Number.isFinite(dt)).toBe(true)
    expect(dt).toBe(DT_MAX)
  })

  it('stays inside [DT_MIN, DT_MAX] across a sweep of altitudes and speeds', () => {
    for (const alt of [1, 1e2, 1e4, 1e6, 1e8, 1e11]) {
      for (const speed of [0, 1, 1e2, 1e4, 3e4]) {
        const dt = adaptiveDt({ x: P.radius + alt, y: 0 }, { x: 0, y: speed }, snap)
        expect(dt).toBeGreaterThanOrEqual(DT_MIN)
        expect(dt).toBeLessThanOrEqual(DT_MAX)
      }
    }
  })
})

describe('coastForecast', () => {
  const surface = (speed: number, dir: number): ShipState =>
    ({ pos: { x: P.radius + 5, y: 0 }, vel: V.fromAngle(dir, speed), t: 0 })

  it('ends on contact for a lob straight up', () => {
    const f = coastForecast(surface(2e3, Math.PI / 2), bodies)
    expect(f.contactBodyId).toBe('p')
    expect(f.seconds).toBeGreaterThan(0)
  })
  it('does NOT end on escape — it runs to its budget instead', () => {
    const vesc = Math.sqrt((2 * G * P.mass) / P.radius)
    const f = coastForecast(surface(vesc * 2, Math.PI / 4), bodies, { maxSubsteps: 300 })
    expect(f.contactBodyId).toBeNull()
  })
  it('honours the substep cap', () => {
    const r = P.radius + 5e5
    const f = coastForecast(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * P.mass) / r) }, t: 0 },
      bodies, { maxSubsteps: 100 })
    expect(f.seconds).toBeLessThan(100 * DT_MAX + 1)
  })
  it('never returns more points than maxPoints, keeping the endpoints', () => {
    const r = P.radius + 5e5
    const f = coastForecast(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * P.mass) / r) }, t: 0 },
      bodies, { maxSubsteps: 4000, maxPoints: 120 })
    expect(f.points.length).toBeLessThanOrEqual(120)
    expect(f.points.length).toBeGreaterThan(1)
  })
  it('honours maxSeconds', () => {
    const f = coastForecast(surface(1e3, Math.PI / 2), bodies, { maxSeconds: 30 })
    expect(f.seconds).toBeLessThanOrEqual(30 + DT_MAX)
  })

  it('starts the polyline at the ship and ends it on the struck surface', () => {
    const f = coastForecast(surface(2e3, Math.PI / 2), bodies)
    expect(f.points[0]).toEqual({ x: P.radius + 5, y: 0 })
    const last = f.points[f.points.length - 1]
    expect(Math.abs(V.len(last) - P.radius)).toBeLessThan(1)
  })

  it('reports no contact and a null id when it simply runs out of substeps', () => {
    const r = P.radius + 5e5
    const f = coastForecast(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * P.mass) / r) }, t: 0 },
      bodies, { maxSubsteps: 200 })
    expect(f.contactBodyId).toBeNull()
    expect(f.seconds).toBeGreaterThan(0)
  })

  it('runs with no bodies at all, coasting in a straight line', () => {
    const empty = new Map<string, Body>()
    const f = coastForecast({ pos: { x: 0, y: 0 }, vel: { x: 1e3, y: 0 }, t: 0 }, empty, {
      maxSubsteps: 10,
    })
    expect(f.contactBodyId).toBeNull()
    // No bodies means DT_MAX every substep.
    expect(f.seconds).toBeCloseTo(10 * DT_MAX, 6)
    const last = f.points[f.points.length - 1]
    expect(last.x).toBeCloseTo(1e3 * 10 * DT_MAX, 3)
    expect(last.y).toBeCloseTo(0, 9)
  })

  it('is deterministic — the same state forecasts the same path twice', () => {
    const s = surface(6e3, Math.PI / 3)
    expect(coastForecast(s, bodies, { maxSubsteps: 500 })).toEqual(
      coastForecast(s, bodies, { maxSubsteps: 500 }),
    )
  })

  it('never overshoots maxSeconds', () => {
    const r = P.radius + 5e5
    const ship: ShipState = { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * P.mass) / r) }, t: 0 }
    for (const budget of [0.1, 7, 120, 5000]) {
      const f = coastForecast(ship, bodies, { maxSeconds: budget, maxSubsteps: 100000 })
      expect(f.seconds).toBeLessThanOrEqual(budget)
    }
  })

  it('carries the ship time forward rather than assuming t starts at zero', () => {
    const r = P.radius + 5e5
    const v = Math.sqrt((G * P.mass) / r)
    const a = coastForecast({ pos: { x: r, y: 0 }, vel: { x: 0, y: v }, t: 0 }, bodies, {
      maxSubsteps: 50,
    })
    const b = coastForecast({ pos: { x: r, y: 0 }, vel: { x: 0, y: v }, t: 1e6 }, bodies, {
      maxSubsteps: 50,
    })
    // The bodies here are static, so the elapsed forecast is identical either way.
    expect(b.seconds).toBeCloseTo(a.seconds, 9)
    expect(b.points.length).toBe(a.points.length)
  })

  it('returns just the launch point when given no substeps', () => {
    const f = coastForecast(surface(1e3, Math.PI / 2), bodies, { maxSubsteps: 0 })
    expect(f.points).toEqual([{ x: P.radius + 5, y: 0 }])
    expect(f.contactBodyId).toBeNull()
    expect(f.seconds).toBe(0)
  })

  it('walks a fast head-on approach from deep space all the way down to the surface', () => {
    // Starts 60 planet radii out at 20 km/s: the first steps span 1.3e6 m each,
    // and the step size has to tighten on the way in or the arrival tunnels.
    const f = coastForecast({ pos: { x: 4e8, y: 0 }, vel: { x: -2e4, y: 0 }, t: 0 }, bodies, {
      maxSubsteps: 20000,
    })
    expect(f.contactBodyId).toBe('p')
    const last = f.points[f.points.length - 1]
    expect(Math.abs(V.len(last) - P.radius)).toBeLessThan(1)
  })
})
