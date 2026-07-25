import { SIM_DT } from './constants'
import { gravityAt } from './forces'
import { snapshotAt } from './rails'
import type { BodyMap } from './rails'
import type { BodySnapshot, ShipState } from './types'
import * as V from './vec2'

/**
 * One velocity-Verlet step against two already-resolved snapshots.
 *
 * The arithmetic order here is part of the contract: every path into the
 * integrator funnels through this one function so that a step is bit-identical
 * no matter how it was reached — single step, batched step, live flight, or
 * worker prediction.
 */
function stepWithSnapshots(
  ship: ShipState,
  snapNow: readonly BodySnapshot[],
  snapNext: readonly BodySnapshot[],
  dt: number,
): ShipState {
  const a0 = gravityAt(ship.pos, snapNow)
  const pos = V.add(V.add(ship.pos, V.scale(ship.vel, dt)), V.scale(a0, 0.5 * dt * dt))
  const a1 = gravityAt(pos, snapNext)
  const vel = V.add(ship.vel, V.scale(V.add(a0, a1), 0.5 * dt))
  return { pos, vel, t: ship.t + dt }
}

/**
 * Advance the ship one fixed step of `dt` seconds (default `SIM_DT`).
 *
 * Velocity-Verlet against *analytic* body positions: the bodies are read from
 * their rails at `t` and again at `t + dt`, never integrated themselves, so
 * there is no drift in the field the ship is falling through.
 *
 * The input state is never mutated; a fresh `ShipState` comes back.
 */
export function stepShip(ship: ShipState, bodies: BodyMap, dt: number = SIM_DT): ShipState {
  return stepWithSnapshots(ship, snapshotAt(bodies, ship.t), snapshotAt(bodies, ship.t + dt), dt)
}

/**
 * Advance the ship `n` fixed steps.
 *
 * Identical, to the last bit, to calling `stepShip` `n` times — the end-of-step
 * snapshot is carried over as the next step's start-of-step snapshot, which is
 * exactly the value `stepShip` would have recomputed for the same `t`. That is
 * a pure saving of work, not an approximation, and a test pins it.
 *
 * Time warp uses this: it raises `n` per frame and never touches `dt`, so every
 * warp setting flies the same path.
 */
export function stepShipN(ship: ShipState, bodies: BodyMap, n: number, dt: number = SIM_DT): ShipState {
  if (n <= 0) return ship
  let s = ship
  let snap = snapshotAt(bodies, s.t)
  for (let i = 0; i < n; i++) {
    const next = snapshotAt(bodies, s.t + dt)
    s = stepWithSnapshots(s, snap, next, dt)
    snap = next
  }
  return s
}
