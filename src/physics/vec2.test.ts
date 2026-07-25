import { describe, it, expect } from 'vitest'
import * as V from './vec2'

describe('vec2', () => {
  it('adds and subtracts componentwise', () => {
    expect(V.add(V.vec(1, 2), V.vec(3, 4))).toEqual({ x: 4, y: 6 })
    expect(V.sub(V.vec(1, 2), V.vec(3, 4))).toEqual({ x: -2, y: -2 })
  })

  it('computes length and normalizes', () => {
    expect(V.len(V.vec(3, 4))).toBe(5)
    expect(V.len2(V.vec(3, 4))).toBe(25)
    expect(V.norm(V.vec(3, 4))).toEqual({ x: 0.6, y: 0.8 })
  })

  it('leaves the zero vector alone when normalizing', () => {
    expect(V.norm(V.ZERO)).toEqual({ x: 0, y: 0 })
  })

  it('rotates by pi/2 without drift', () => {
    const r = V.rot(V.vec(1, 0), Math.PI / 2)
    expect(r.x).toBeCloseTo(0, 12)
    expect(r.y).toBeCloseTo(1, 12)
  })

  it('round-trips angle and fromAngle', () => {
    const a = 1.234
    expect(V.angle(V.fromAngle(a, 7))).toBeCloseTo(a, 12)
    expect(V.len(V.fromAngle(a, 7))).toBeCloseTo(7, 9)
  })

  it('returns the scalar z-component from cross', () => {
    expect(V.cross(V.vec(1, 0), V.vec(0, 1))).toBe(1)
    expect(V.cross(V.vec(0, 1), V.vec(1, 0))).toBe(-1)
  })

  it('computes dot products and distances', () => {
    expect(V.dot(V.vec(1, 2), V.vec(3, 4))).toBe(11)
    expect(V.dist(V.vec(0, 0), V.vec(3, 4))).toBe(5)
  })

  it('never mutates its inputs', () => {
    const a = V.vec(1, 2)
    V.add(a, V.vec(5, 5))
    V.scale(a, 3)
    V.rot(a, 1)
    expect(a).toEqual({ x: 1, y: 2 })
  })
})
