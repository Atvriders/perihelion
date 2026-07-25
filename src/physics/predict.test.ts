import { describe, it, expect } from 'vitest'
import { predict, decimate } from './predict'
import { stepShipN } from './integrator'
import { G, SIM_DT } from './constants'
import * as V from './vec2'
import type { Body, ShipState } from './types'

const MOON: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0,
  start: true,
  fixed: { x: 0, y: 0 },
}
const bodies = new Map([[MOON.id, MOON]])
const surface = (speed: number, dir: number): ShipState => ({
  pos: { x: MOON.radius + 5, y: 0 },
  vel: V.fromAngle(dir, speed),
  t: 0,
})

/** Escape speed at the surface of MOON, ~2376 m/s. */
const VESC = Math.sqrt((2 * G * MOON.mass) / MOON.radius)

describe('predict', () => {
  it('ends in contact for a straight-up-and-down lob', () => {
    const p = predict(surface(500, Math.PI / 2), bodies, { escapeRadius: 5e8 })
    expect(p.end.kind).toBe('contact')
    if (p.end.kind === 'contact') expect(p.end.contact.bodyId).toBe('home')
  })

  it('ends in escape when launched above escape velocity', () => {
    // The escape radius is deliberately close in (1e7 m, ~6 moon radii). A
    // hyperbolic departure coasts at ~2 km/s, so a 5e8 m boundary would take
    // ~2.5e5 s of sim time — a million steps, far past any sane step budget.
    // Crossing the boundary is what 'escape' means; how far out it sits is the
    // level's business, not the predictor's.
    const p = predict(surface(VESC * 1.3, Math.PI / 4), bodies, { escapeRadius: 1e7 })
    expect(p.end.kind).toBe('escape')
    if (p.end.kind === 'escape') {
      expect(V.len(p.states[p.states.length - 1].pos)).toBeGreaterThan(1e7)
    }
  })

  it('runs out of budget when an escaping shot cannot reach the boundary in time', () => {
    const p = predict(surface(VESC * 1.3, Math.PI / 4), bodies, { escapeRadius: 5e8, maxSteps: 4000 })
    expect(p.end.kind).toBe('budget')
  })

  it('runs out of budget on a stable orbit rather than terminating early', () => {
    const r = MOON.radius + 5
    const p = predict(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * MOON.mass) / r) }, t: 0 },
      bodies,
      { escapeRadius: 5e8, maxSteps: 500 },
    )
    expect(p.end.kind).toBe('budget')
    expect(p.end.t).toBeCloseTo(500 * SIM_DT, 9)
  })

  it('is the flight: predicted states match live integration exactly', () => {
    const s0 = surface(1200, 1.0)
    const p = predict(s0, bodies, { escapeRadius: 5e8, maxSteps: 300, sampleEvery: 1 })
    const live = stepShipN(s0, bodies, 100)
    expect(p.states[100].pos.x).toBe(live.pos.x)
    expect(p.states[100].pos.y).toBe(live.pos.y)
    expect(p.states[100].vel.x).toBe(live.vel.x)
    expect(p.states[100].vel.y).toBe(live.vel.y)
  })

  it('is the flight through a moving system too, with nested rails', () => {
    // The claim only means something when the bodies are going somewhere: here
    // the ship falls through a planet on an eccentric rail carrying a moon on a
    // rail of its own, so every step reads a different field.
    const SUN: Body = { id: 'sun', name: 'Sun', mass: 1.989e30, radius: 6.96e8, color: 0, fixed: { x: 0, y: 0 } }
    const PLANET: Body = {
      id: 'p', name: 'P', mass: 5.97e24, radius: 6.37e6, color: 0, start: true,
      rail: { parent: 'sun', a: 1.496e11, e: 0.1, phase: 0.3 },
    }
    const SATELLITE: Body = {
      id: 'm', name: 'M', mass: 7.35e22, radius: 1.737e6, color: 0,
      rail: { parent: 'p', a: 3.84e8, e: 0.05, phase: 1.1 },
    }
    const system = new Map([[SUN.id, SUN], [PLANET.id, PLANET], [SATELLITE.id, SATELLITE]])
    const s0: ShipState = { pos: { x: 1.3464e11 + 6.37e6 + 5, y: 0 }, vel: { x: 100, y: 30000 }, t: 0 }

    const p = predict(s0, system, { escapeRadius: 5e11, maxSteps: 400, sampleEvery: 1 })
    const live = stepShipN(s0, system, 200)
    expect(p.states[200].pos.x).toBe(live.pos.x)
    expect(p.states[200].pos.y).toBe(live.pos.y)
    expect(p.states[200].vel.x).toBe(live.vel.x)
    expect(p.states[200].vel.y).toBe(live.vel.y)
  })

  it('never returns more points than maxPoints', () => {
    const r = MOON.radius + 5
    const p = predict(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * MOON.mass) / r) }, t: 0 },
      bodies,
      { escapeRadius: 5e8, maxSteps: 20000, maxPoints: 200 },
    )
    expect(p.points.length).toBeLessThanOrEqual(200)
  })

  it('keeps the launch point as the first sample and the first forecast point', () => {
    const s0 = surface(1200, 1.0)
    const p = predict(s0, bodies, { escapeRadius: 5e8, maxSteps: 40 })
    expect(p.states[0]).toEqual(s0)
    expect(p.points[0]).toEqual(s0.pos)
  })

  it('samples every Nth state, bit-identical to live integration at that cadence', () => {
    const s0 = surface(1200, 1.0)
    const p = predict(s0, bodies, { escapeRadius: 5e8, maxSteps: 40, sampleEvery: 4 })
    expect(p.states).toHaveLength(11)
    const live = stepShipN(s0, bodies, 4)
    expect(p.states[1].pos.x).toBe(live.pos.x)
    expect(p.states[1].pos.y).toBe(live.pos.y)
    expect(p.states[10].t).toBeCloseTo(40 * SIM_DT, 9)
  })

  it('ends the forecast polyline on the surface, at the contact point', () => {
    const p = predict(surface(500, Math.PI / 2), bodies, { escapeRadius: 5e8 })
    expect(p.end.kind).toBe('contact')
    if (p.end.kind === 'contact') {
      expect(p.points[p.points.length - 1]).toEqual(p.end.contact.point)
      expect(V.len(p.end.contact.point)).toBeCloseTo(MOON.radius, 3)
    }
  })

  it('is deterministic: the same shot predicts the same path twice', () => {
    const opts = { escapeRadius: 5e8, maxSteps: 2000 }
    const a = predict(surface(1200, 1.0), bodies, opts)
    const b = predict(surface(1200, 1.0), bodies, opts)
    expect(a.points).toEqual(b.points)
    expect(a.states).toEqual(b.states)
    expect(a.end).toEqual(b.end)
  })

  it('records a terminal state past the last sample when the flight ends mid-cadence', () => {
    const p = predict(surface(500, Math.PI / 2), bodies, { escapeRadius: 5e8, sampleEvery: 100 })
    expect(p.end.kind).toBe('contact')
    const last = p.states[p.states.length - 1]
    expect(last.t).toBeCloseTo(p.end.t, 12)
  })

  it('returns just the launch point when the step budget is zero', () => {
    const s0 = surface(1200, 1.0)
    const p = predict(s0, bodies, { escapeRadius: 5e8, maxSteps: 0 })
    expect(p.states).toEqual([s0])
    expect(p.points).toEqual([s0.pos])
    expect(p.end).toEqual({ kind: 'budget', t: 0 })
  })

  it('does not mutate the ship state it was handed', () => {
    const s0 = surface(1200, 1.0)
    predict(s0, bodies, { escapeRadius: 5e8, maxSteps: 200 })
    expect(s0).toEqual({ pos: { x: MOON.radius + 5, y: 0 }, vel: V.fromAngle(1.0, 1200), t: 0 })
  })
})

describe('decimate', () => {
  it('keeps the endpoints', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: i, y: Math.sin(i / 5) * 10 }))
    const d = decimate(pts, 20)
    expect(d[0]).toEqual(pts[0])
    expect(d[d.length - 1]).toEqual(pts[pts.length - 1])
    expect(d.length).toBeLessThanOrEqual(20)
  })

  it('is a no-op when already short enough', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]
    expect(decimate(pts, 50)).toEqual(pts)
  })

  it('drops the collinear middle first', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 9 },
    ]
    expect(decimate(pts, 3)).toEqual([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 9 },
    ])
  })

  it('keeps the sharpest corners when it has to choose', () => {
    // A long straight run with one spike in it: the spike survives a hard cut.
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 50 },
      { x: 4, y: 0 },
      { x: 5, y: 0 },
      { x: 6, y: 0 },
    ]
    expect(decimate(pts, 3)).toEqual([
      { x: 0, y: 0 },
      { x: 3, y: 50 },
      { x: 6, y: 0 },
    ])
  })

  it('preserves the original order of the points it keeps', () => {
    const pts = Array.from({ length: 60 }, (_, i) => ({ x: i, y: Math.cos(i / 3) * 4 }))
    const d = decimate(pts, 15)
    for (let i = 1; i < d.length; i++) expect(d[i].x).toBeGreaterThan(d[i - 1].x)
  })

  it('never falls below two points, however hard it is squeezed', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 0 },
      { x: 3, y: 1 },
    ]
    expect(decimate(pts, 1)).toEqual([
      { x: 0, y: 0 },
      { x: 3, y: 1 },
    ])
    expect(decimate([{ x: 7, y: 7 }], 1)).toEqual([{ x: 7, y: 7 }])
    expect(decimate([], 5)).toEqual([])
  })

  it('does not mutate the array it was given', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 5 },
      { x: 2, y: 0 },
      { x: 3, y: 7 },
      { x: 4, y: 0 },
    ]
    decimate(pts, 3)
    expect(pts).toHaveLength(5)
    expect(pts[1]).toEqual({ x: 1, y: 5 })
  })

  it('is deterministic when several points are equally droppable', () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ x: i, y: 0 }))
    expect(decimate(pts, 5)).toEqual(decimate(pts, 5))
    expect(decimate(pts, 5)).toHaveLength(5)
  })
})
