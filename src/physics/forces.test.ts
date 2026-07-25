import { describe, it, expect } from 'vitest'
import { gravityAt, dominantBody } from './forces'
import { G } from './constants'
import * as V from './vec2'
import type { BodySnapshot, Body } from './types'

const b = (id: string, mass: number, x: number): BodySnapshot => ({
  id,
  pos: { x, y: 0 },
  vel: { x: 0, y: 0 },
  body: { id, name: id, mass, radius: 1e6, color: 0 } as Body,
})

describe('gravityAt', () => {
  it('pulls toward a single body with magnitude GM/r^2', () => {
    const snap = [b('a', 1e24, 1e8)]
    const a = gravityAt({ x: 0, y: 0 }, snap)
    expect(a.x).toBeGreaterThan(0)
    expect(V.len(a)).toBeCloseTo((G * 1e24) / 1e16, 12)
  })
  it('cancels exactly between two equal masses', () => {
    const snap = [b('a', 1e24, -1e8), b('b', 1e24, 1e8)]
    expect(V.len(gravityAt({ x: 0, y: 0 }, snap))).toBeCloseTo(0, 12)
  })
  it('is finite at zero separation', () => {
    expect(Number.isFinite(V.len(gravityAt({ x: 0, y: 0 }, [b('a', 1e24, 0)])))).toBe(true)
  })
  it('is the zero vector with no bodies at all', () => {
    expect(gravityAt({ x: 1e7, y: -3e7 }, [])).toEqual({ x: 0, y: 0 })
  })
  it('sums contributions from every body', () => {
    const one = gravityAt({ x: 0, y: 0 }, [b('a', 1e24, 1e8)])
    const two = gravityAt({ x: 0, y: 0 }, [b('a', 1e24, 1e8), b('b', 1e24, 1e8)])
    expect(two.x).toBeCloseTo(2 * one.x, 12)
  })
})

describe('dominantBody', () => {
  it('picks the strongest attractor, not the nearest', () => {
    const snap = [b('tiny', 1e15, 1e6), b('huge', 1e30, 1e9)]
    expect(dominantBody({ x: 0, y: 0 }, snap)!.id).toBe('huge')
  })
  it('returns null with no bodies', () => {
    expect(dominantBody({ x: 0, y: 0 }, [])).toBeNull()
  })
  it('stays finite when the sample sits on a body centre', () => {
    const picked = dominantBody({ x: 0, y: 0 }, [b('here', 1e20, 0), b('far', 1e30, 1e12)])
    expect(picked!.id).toBe('here')
  })
})
