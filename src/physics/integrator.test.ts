import { describe, it, expect } from 'vitest'
import { stepShip, stepShipN } from './integrator'
import { gravityAt } from './forces'
import { snapshotAt } from './rails'
import { G, SIM_DT } from './constants'
import * as V from './vec2'
import type { Body, ShipState } from './types'

const EARTH: Body = { id: 'e', name: 'E', mass: 5.972e24, radius: 6.371e6, color: 0, fixed: { x: 0, y: 0 } }
const bodies = new Map([[EARTH.id, EARTH]])
const R = 7.0e6
const circular = (): ShipState => ({
  pos: { x: R, y: 0 },
  vel: { x: 0, y: Math.sqrt((G * EARTH.mass) / R) },
  t: 0,
})
const energy = (s: ShipState) => 0.5 * V.len2(s.vel) - (G * EARTH.mass) / V.len(s.pos)

describe('velocity-Verlet integration', () => {
  it('keeps a circular orbit circular', () => {
    let s = circular()
    const period = 2 * Math.PI * Math.sqrt(R ** 3 / (G * EARTH.mass))
    s = stepShipN(s, bodies, Math.round(period / SIM_DT))
    expect(V.len(s.pos) / R).toBeCloseTo(1, 4)
  })
  it('conserves energy to better than 0.1% over ten revolutions', () => {
    const s0 = circular()
    const period = 2 * Math.PI * Math.sqrt(R ** 3 / (G * EARTH.mass))
    const s = stepShipN(s0, bodies, Math.round((10 * period) / SIM_DT))
    expect(Math.abs((energy(s) - energy(s0)) / energy(s0))).toBeLessThan(1e-3)
  })
  it('is time-reversible back to the start', () => {
    const s0 = circular()
    const fwd = stepShipN(s0, bodies, 400)
    const back = stepShipN({ ...fwd, vel: V.scale(fwd.vel, -1) }, bodies, 400)
    expect(V.dist(back.pos, s0.pos) / R).toBeLessThan(1e-6)
  })
  it('is bit-identical for stepShipN(n) and n calls to stepShip', () => {
    let a = circular()
    for (let i = 0; i < 250; i++) a = stepShip(a, bodies)
    const b = stepShipN(circular(), bodies, 250)
    expect(b.pos.x).toBe(a.pos.x)
    expect(b.pos.y).toBe(a.pos.y)
    expect(b.vel.x).toBe(a.vel.x)
    expect(b.vel.y).toBe(a.vel.y)
  })
  it('is deterministic across repeated runs', () => {
    const a = stepShipN(circular(), bodies, 1000)
    const b = stepShipN(circular(), bodies, 1000)
    expect(a).toEqual(b)
  })
  it('advances t by exactly n * SIM_DT', () => {
    expect(stepShipN(circular(), bodies, 40).t).toBeCloseTo(40 * SIM_DT, 9)
  })
  it('never mutates the state it is handed', () => {
    const s0 = circular()
    stepShip(s0, bodies)
    stepShipN(s0, bodies, 10)
    expect(s0).toEqual(circular())
  })
  it('honours an explicit dt', () => {
    expect(stepShip(circular(), bodies, 1).t).toBe(1)
    expect(stepShipN(circular(), bodies, 3, 2).t).toBe(6)
  })
  it('returns the state untouched for zero steps', () => {
    const s0 = circular()
    expect(stepShipN(s0, bodies, 0)).toEqual(s0)
  })
  it('falls straight down when released from rest', () => {
    const s0: ShipState = { pos: { x: R, y: 0 }, vel: { x: 0, y: 0 }, t: 0 }
    const s = stepShipN(s0, bodies, 100)
    expect(s.pos.y).toBe(0)
    expect(s.pos.x).toBeLessThan(R)
    expect(s.vel.x).toBeLessThan(0)
  })
  it('samples railed bodies analytically at t and at t + dt', () => {
    const primary: Body = { id: 'p', name: 'P', mass: 5.972e24, radius: 6.371e6, color: 0, fixed: { x: 0, y: 0 } }
    const moon: Body = {
      id: 'm', name: 'M', mass: 7.35e22, radius: 1.737e6, color: 0,
      rail: { parent: 'p', a: 3.844e8, e: 0, phase: 0.4 },
    }
    const map = new Map([
      [primary.id, primary],
      [moon.id, moon],
    ])
    const s0: ShipState = { pos: { x: 2e8, y: 5e7 }, vel: { x: 120, y: -900 }, t: 900 }

    // The velocity-Verlet contract, spelled out against the analytic rails.
    const dt = SIM_DT
    const a0 = gravityAt(s0.pos, snapshotAt(map, s0.t))
    const pos1 = V.add(V.add(s0.pos, V.scale(s0.vel, dt)), V.scale(a0, 0.5 * dt * dt))
    const a1 = gravityAt(pos1, snapshotAt(map, s0.t + dt))
    const vel1 = V.add(s0.vel, V.scale(V.add(a0, a1), 0.5 * dt))

    const s = stepShip(s0, map)
    expect(s.pos).toEqual(pos1)
    expect(s.vel).toEqual(vel1)
    expect(s.t).toBe(s0.t + dt)
  })
})
