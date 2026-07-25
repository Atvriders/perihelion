import { describe, it, expect } from 'vitest'
import { solveKepler, railStateAt, snapshotAt, orbitalPeriod, surfacePoint } from './rails'
import { G } from './constants'
import * as V from './vec2'
import type { Body, BodySnapshot } from './types'

const SUN: Body = { id: 'sun', name: 'Sun', mass: 1.989e30, radius: 6.96e8, color: 0xffd27f, fixed: { x: 0, y: 0 } }
const planet = (e: number): Body =>
  ({ id: 'p', name: 'P', mass: 5.97e24, radius: 6.37e6, color: 0x4488ff, rail: { parent: 'sun', a: 1.496e11, e, phase: 0 } })
const mapOf = (...bs: Body[]) => new Map(bs.map(b => [b.id, b]))

describe('solveKepler', () => {
  it('is the identity for a circular orbit', () => {
    expect(solveKepler(1.2, 0)).toBeCloseTo(1.2, 12)
  })
  it('satisfies E - e sin E = M for eccentric orbits', () => {
    for (const e of [0.1, 0.5, 0.9]) {
      for (const M of [0.01, 1, 3, 5.9]) {
        const E = solveKepler(M, e)
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 10)
      }
    }
  })
  it('handles negative mean anomalies', () => {
    for (const e of [0, 0.3, 0.7]) {
      for (const M of [-0.01, -1.4, -3.2]) {
        const E = solveKepler(M, e)
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 10)
      }
    }
  })
})

describe('orbitalPeriod', () => {
  it('reproduces Kepler third law for the Earth', () => {
    const T = orbitalPeriod(1.496e11, 1.989e30)
    expect(T / 86400).toBeCloseTo(365.2, 0)
  })
  it('scales as a^(3/2)', () => {
    const t1 = orbitalPeriod(1e9, 1e24)
    const t2 = orbitalPeriod(4e9, 1e24)
    expect(t2 / t1).toBeCloseTo(8, 9)
  })
})

describe('railStateAt', () => {
  it('parks a fixed body at its position with zero velocity', () => {
    const bodies = mapOf(SUN)
    const s = railStateAt(SUN, bodies, 1e7)
    expect(s.pos).toEqual({ x: 0, y: 0 })
    expect(s.vel).toEqual({ x: 0, y: 0 })
  })
  it('holds radius constant on a circular rail', () => {
    const bodies = mapOf(SUN, planet(0))
    const r0 = V.len(railStateAt(bodies.get('p')!, bodies, 0).pos)
    const r1 = V.len(railStateAt(bodies.get('p')!, bodies, 5e6).pos)
    expect(r1).toBeCloseTo(r0, 0)          // within a metre over ~58 days
  })
  it('returns to the start after exactly one period', () => {
    const bodies = mapOf(SUN, planet(0.2))
    const T = orbitalPeriod(1.496e11, SUN.mass)
    const a = railStateAt(bodies.get('p')!, bodies, 0).pos
    const b = railStateAt(bodies.get('p')!, bodies, T).pos
    expect(V.dist(a, b) / 1.496e11).toBeLessThan(1e-9)
  })
  it('starts at periapsis when phase is zero', () => {
    const bodies = mapOf(SUN, planet(0.3))
    const s = railStateAt(bodies.get('p')!, bodies, 0)
    expect(V.len(s.pos)).toBeCloseTo(1.496e11 * (1 - 0.3), 0)
    expect(s.pos.y).toBeCloseTo(0, 6)
  })
  it('honours the phase offset', () => {
    const shifted: Body = { ...planet(0), rail: { parent: 'sun', a: 1.496e11, e: 0, phase: Math.PI / 2 } }
    const bodies = mapOf(SUN, shifted)
    const s = railStateAt(shifted, bodies, 0)
    expect(s.pos.x).toBeCloseTo(0, 3)
    expect(s.pos.y).toBeCloseTo(1.496e11, 0)
  })
  it('matches the vis-viva speed at any point of an eccentric rail', () => {
    const bodies = mapOf(SUN, planet(0.4))
    const a = 1.496e11
    for (const t of [0, 3e6, 9e6]) {
      const s = railStateAt(bodies.get('p')!, bodies, t)
      const r = V.len(s.pos)
      expect(V.len(s.vel)).toBeCloseTo(Math.sqrt(G * SUN.mass * (2 / r - 1 / a)), 2)
    }
  })
  it('has velocity perpendicular to radius on a circular rail', () => {
    const bodies = mapOf(SUN, planet(0))
    const s = railStateAt(bodies.get('p')!, bodies, 4e6)
    const cosine = V.dot(V.norm(s.pos), V.norm(s.vel))
    expect(cosine).toBeCloseTo(0, 9)
  })
  it('adds the parent state for a moon of a planet', () => {
    const moon: Body = { id: 'm', name: 'M', mass: 7.3e22, radius: 1.7e6, color: 0xcccccc,
      rail: { parent: 'p', a: 3.84e8, e: 0, phase: 0 } }
    const bodies = mapOf(SUN, planet(0), moon)
    const p = railStateAt(bodies.get('p')!, bodies, 1e5)
    const m = railStateAt(moon, bodies, 1e5)
    expect(V.dist(p.pos, m.pos)).toBeCloseTo(3.84e8, 0)
  })
  it('adds the parent velocity for a moon of a planet', () => {
    const moon: Body = { id: 'm', name: 'M', mass: 7.3e22, radius: 1.7e6, color: 0xcccccc,
      rail: { parent: 'p', a: 3.84e8, e: 0, phase: 0 } }
    const bodies = mapOf(SUN, planet(0), moon)
    const p = railStateAt(bodies.get('p')!, bodies, 1e5)
    const m = railStateAt(moon, bodies, 1e5)
    const relSpeed = V.len(V.sub(m.vel, p.vel))
    expect(relSpeed).toBeCloseTo(Math.sqrt((G * 5.97e24) / 3.84e8), 3)
  })
  it('runs a retrograde rail the other way', () => {
    const retro: Body = { id: 'r', name: 'R', mass: 1e22, radius: 1e6, color: 0xffffff,
      rail: { parent: 'sun', a: 1e10, e: 0, phase: 0, retrograde: true } }
    const bodies = mapOf(SUN, retro)
    expect(railStateAt(retro, bodies, 1000).pos.y).toBeLessThan(0)
  })
  it('mirrors the prograde velocity on a retrograde rail', () => {
    const pro: Body = { id: 'q', name: 'Q', mass: 1e22, radius: 1e6, color: 0xffffff,
      rail: { parent: 'sun', a: 1e10, e: 0, phase: 0 } }
    const retro: Body = { ...pro, id: 'r', rail: { parent: 'sun', a: 1e10, e: 0, phase: 0, retrograde: true } }
    const bodies = mapOf(SUN, pro, retro)
    const a = railStateAt(pro, bodies, 0)
    const b = railStateAt(retro, bodies, 0)
    expect(V.dist(a.pos, b.pos)).toBeCloseTo(0, 3)
    expect(V.len(a.vel)).toBeCloseTo(V.len(b.vel), 6)
    expect(b.vel.y).toBeCloseTo(-a.vel.y, 6)
  })
  it('is deterministic: the same t always gives the same state', () => {
    const bodies = mapOf(SUN, planet(0.35))
    expect(railStateAt(bodies.get('p')!, bodies, 1.234e6)).toEqual(railStateAt(bodies.get('p')!, bodies, 1.234e6))
  })
  it('throws on a rail cycle instead of blowing the stack', () => {
    const a: Body = { id: 'a', name: 'A', mass: 1, radius: 1, color: 0, rail: { parent: 'b', a: 1e9, e: 0, phase: 0 } }
    const b: Body = { id: 'b', name: 'B', mass: 1, radius: 1, color: 0, rail: { parent: 'a', a: 1e9, e: 0, phase: 0 } }
    expect(() => railStateAt(a, mapOf(a, b), 0)).toThrow(/cycle/)
  })
  it('throws when a rail names a parent that is not in the map', () => {
    const orphan: Body = { id: 'o', name: 'O', mass: 1e20, radius: 1e5, color: 0,
      rail: { parent: 'nope', a: 1e9, e: 0, phase: 0 } }
    expect(() => railStateAt(orphan, mapOf(orphan), 0)).toThrow(/parent/)
  })
})

describe('snapshotAt', () => {
  it('returns one snapshot per body, carrying the body through', () => {
    const bodies = mapOf(SUN, planet(0))
    const snap = snapshotAt(bodies, 0)
    expect(snap).toHaveLength(2)
    expect(snap.map(s => s.id).sort()).toEqual(['p', 'sun'])
    expect(snap.find(s => s.id === 'p')!.body.radius).toBe(6.37e6)
  })
  it('agrees with railStateAt for every body', () => {
    const bodies = mapOf(SUN, planet(0.15))
    const snap = snapshotAt(bodies, 7.5e6)
    for (const s of snap) {
      const direct = railStateAt(bodies.get(s.id)!, bodies, 7.5e6)
      expect(s.pos).toEqual(direct.pos)
      expect(s.vel).toEqual(direct.vel)
    }
  })
})

describe('surfacePoint', () => {
  it('lands exactly one radius from the body centre', () => {
    const snap: BodySnapshot = { id: 'p', pos: { x: 1e8, y: -2e8 }, vel: V.ZERO, body: planet(0) }
    const p = surfacePoint(snap, 0.7)
    expect(V.dist(p, snap.pos)).toBeCloseTo(6.37e6, 3)
  })
  it('points along the requested surface angle', () => {
    const snap: BodySnapshot = { id: 'p', pos: { x: 1e8, y: -2e8 }, vel: V.ZERO, body: planet(0) }
    expect(V.angle(V.sub(surfacePoint(snap, -1.2), snap.pos))).toBeCloseTo(-1.2, 9)
  })
})
