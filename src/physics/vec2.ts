/** An immutable 2D vector. Every operation here returns a new value. */
export type Vec2 = { readonly x: number; readonly y: number }

export const vec = (x: number, y: number): Vec2 => ({ x, y })

export const ZERO: Vec2 = { x: 0, y: 0 }

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function scale(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s }
}

export function len2(a: Vec2): number {
  return a.x * a.x + a.y * a.y
}

export function len(a: Vec2): number {
  return Math.hypot(a.x, a.y)
}

/** Unit vector in the same direction. The zero vector stays zero. */
export function norm(a: Vec2): Vec2 {
  const l = len(a)
  return l === 0 ? ZERO : { x: a.x / l, y: a.y / l }
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y
}

/** Scalar z-component of the 3D cross product of two planar vectors. */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x
}

export function rot(a: Vec2, radians: number): Vec2 {
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c }
}

export function fromAngle(radians: number, mag = 1): Vec2 {
  return { x: Math.cos(radians) * mag, y: Math.sin(radians) * mag }
}

export function angle(a: Vec2): number {
  return Math.atan2(a.y, a.x)
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}
