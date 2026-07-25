import { describe, it, expect } from 'vitest'
import { elementsOf, altitudeAbove, relativeSpeed } from './orbit'
import { G } from './constants'
import type { BodySnapshot, Body } from './types'

const EARTH: BodySnapshot = {
  id: 'e', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 },
  body: { id: 'e', name: 'E', mass: 5.972e24, radius: 6.371e6, color: 0 } as Body,
}
const mu = G * EARTH.body.mass

describe('elementsOf', () => {
  it('reports e=0 and peri=apo=r for a circular orbit', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: Math.sqrt(mu / r) }, EARTH)
    expect(el.e).toBeCloseTo(0, 6)
    expect(el.periapsis).toBeCloseTo(r, 0)
    expect(el.apoapsis).toBeCloseTo(r, 0)
    expect(el.bound).toBe(true)
    expect(el.period).toBeCloseTo(2 * Math.PI * Math.sqrt(r ** 3 / mu), 0)
  })
  it('reports 0 < e < 1 and apo > peri for an elliptical orbit', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: 1.2 * Math.sqrt(mu / r) }, EARTH)
    expect(el.e).toBeGreaterThan(0)
    expect(el.e).toBeLessThan(1)
    expect(el.apoapsis).toBeGreaterThan(el.periapsis)
    expect(el.periapsis).toBeCloseTo(r, 0)   // launched at periapsis
  })
  it('marks an escape trajectory unbound with infinite apoapsis', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: 1.6 * Math.sqrt(mu / r) }, EARTH)
    expect(el.bound).toBe(false)
    expect(el.e).toBeGreaterThanOrEqual(1)
    expect(el.apoapsis).toBe(Infinity)
    expect(el.period).toBe(Infinity)
  })
  it('subtracts the body velocity when the body is moving', () => {
    const moving: BodySnapshot = { ...EARTH, vel: { x: 0, y: 1000 } }
    const r = 7e6
    const co = Math.sqrt(mu / r)
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: co + 1000 }, moving)
    expect(el.e).toBeCloseTo(0, 6)
  })

  it('gives a negative semi-major axis on a hyperbolic trajectory', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: 1.6 * Math.sqrt(mu / r) }, EARTH)
    expect(el.a).toBeLessThan(0)
    expect(el.e).toBeGreaterThan(1)
    expect(el.periapsis).toBeCloseTo(r, 0)   // still launched from periapsis
  })
  it('treats an exactly-parabolic escape as unbound with an infinite semi-major axis', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: Math.sqrt((2 * mu) / r) }, EARTH)
    expect(el.bound).toBe(false)
    expect(el.a).toBe(Infinity)
    expect(el.e).toBeCloseTo(1, 6)
    expect(el.apoapsis).toBe(Infinity)
    expect(el.period).toBe(Infinity)
    expect(el.periapsis).toBeCloseTo(r, 0)
  })
  it('keeps periapsis and apoapsis consistent with a and e', () => {
    const r = 8.2e6
    const el = elementsOf({ x: 0, y: r }, { x: -1.15 * Math.sqrt(mu / r), y: 0 }, EARTH)
    expect(el.periapsis).toBeCloseTo(el.a * (1 - el.e), 3)
    expect(el.apoapsis).toBeCloseTo(el.a * (1 + el.e), 3)
    expect(el.period).toBeCloseTo(2 * Math.PI * Math.sqrt(el.a ** 3 / mu), 6)
  })
  it('is unchanged when the whole system is translated and boosted', () => {
    const r = 7e6
    const co = Math.sqrt(mu / r)
    const moving: BodySnapshot = { ...EARTH, pos: { x: 1e9, y: -2e8 }, vel: { x: 300, y: -400 } }
    const el = elementsOf({ x: 1e9 + r, y: -2e8 }, { x: 300, y: -400 + co }, moving)
    expect(el.e).toBeCloseTo(0, 6)
    expect(el.a / r).toBeCloseTo(1, 9)
    expect(el.bound).toBe(true)
  })
  it('reports e = 1 with a zero periapsis for a purely radial drop', () => {
    const el = elementsOf({ x: 7e6, y: 0 }, { x: -1000, y: 0 }, EARTH)
    expect(el.e).toBeCloseTo(1, 12)
    expect(el.periapsis).toBeCloseTo(0, 6)
    expect(el.bound).toBe(true)
    expect(Number.isFinite(el.period)).toBe(true)
  })
  it('stays finite at zero separation instead of returning NaN', () => {
    const el = elementsOf({ x: 0, y: 0 }, { x: 0, y: 0 }, EARTH)
    expect(Number.isNaN(el.a)).toBe(false)
    expect(Number.isNaN(el.e)).toBe(false)
    expect(Number.isNaN(el.periapsis)).toBe(false)
  })
  it('is a pure function that does not mutate its inputs', () => {
    const pos = { x: 7e6, y: 0 }
    const vel = { x: 0, y: 5000 }
    elementsOf(pos, vel, EARTH)
    expect(pos).toEqual({ x: 7e6, y: 0 })
    expect(vel).toEqual({ x: 0, y: 5000 })
    expect(EARTH.pos).toEqual({ x: 0, y: 0 })
  })
})

describe('altitudeAbove and relativeSpeed', () => {
  it('measures altitude from the surface, negative below it', () => {
    expect(altitudeAbove({ x: 7.371e6, y: 0 }, EARTH)).toBeCloseTo(1e6, 3)
    expect(altitudeAbove({ x: 6e6, y: 0 }, EARTH)).toBeLessThan(0)
  })
  it('measures speed relative to the body, not the origin', () => {
    const moving: BodySnapshot = { ...EARTH, vel: { x: 100, y: 0 } }
    expect(relativeSpeed({ x: 130, y: 0 }, moving)).toBeCloseTo(30, 9)
  })

  it('measures altitude from the body centre wherever the body sits', () => {
    const moved: BodySnapshot = { ...EARTH, pos: { x: -3e9, y: 4e9 } }
    expect(altitudeAbove({ x: -3e9, y: 4e9 + 8.371e6 }, moved)).toBeCloseTo(2e6, 3)
  })
  it('reports zero altitude exactly on the surface', () => {
    expect(altitudeAbove({ x: 0, y: EARTH.body.radius }, EARTH)).toBeCloseTo(0, 6)
  })
  it('combines both components of a diagonal relative velocity', () => {
    const moving: BodySnapshot = { ...EARTH, vel: { x: -40, y: 10 } }
    expect(relativeSpeed({ x: -70, y: 50 }, moving)).toBeCloseTo(50, 9)
  })
})
