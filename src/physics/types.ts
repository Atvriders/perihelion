import type { Vec2 } from './vec2'

/**
 * A closed-form Keplerian orbit around a parent body.
 *
 * Bodies ride rails rather than being integrated: their position at any time t
 * is solved analytically, so they never drift and any moment of the simulation
 * is exactly reproducible.
 */
export type Rail = {
  /** id of the body this one orbits. */
  parent: string
  /** Semi-major axis, metres. */
  a: number
  /** Eccentricity, 0 <= e < 1. */
  e: number
  /** Mean anomaly at t = 0, radians. */
  phase: number
  /** Orbit the other way round. */
  retrograde?: boolean
}

export type Body = {
  id: string
  name: string
  /** kg */
  mass: number
  /** metres */
  radius: number
  /** 0xRRGGBB */
  color: number
  /** 0..1 atmosphere glow strength. */
  atmosphere?: number
  /** The body the player launches from. Exactly one per level. */
  start?: boolean
  /** A static position. Mutually exclusive with `rail`. */
  fixed?: Vec2
  /** An analytic orbit. Mutually exclusive with `fixed`. */
  rail?: Rail
}

/** A body's resolved state at one instant. */
export type BodySnapshot = {
  id: string
  pos: Vec2
  vel: Vec2
  body: Body
}

/** The ship is a massless test particle: it feels gravity, it exerts none. */
export type ShipState = {
  pos: Vec2
  vel: Vec2
  /** Seconds since launch. */
  t: number
}
