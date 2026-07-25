import { findContact } from '../physics/collide'
import { dominantBody } from '../physics/forces'
import { stepShip } from '../physics/integrator'
import { altitudeAbove, elementsOf, relativeSpeed } from '../physics/orbit'
import type { Elements } from '../physics/orbit'
import { railStateAt, snapshotAt } from '../physics/rails'
import type { BodyMap } from '../physics/rails'
import type { Body, BodySnapshot, ShipState } from '../physics/types'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'
import type { LevelDef, Objective } from '../levels/schema'
import { advanceProgress, evaluate, initialProgress } from './objectives'
import type { ObjectiveProgress, Outcome } from './objectives'
import type { SimEvent } from './events'

/** Metres above the surface the ship spawns at, so a shot never begins inside the ground. */
export const LAUNCH_ALTITUDE = 5

/** How many flown positions the trail keeps. Oldest first out. */
export const TRAIL_MAX = 2000

/**
 * Where a shot stands.
 *
 * `aiming` is the paused state at `t = 0` — bodies sit at their rail phase-0
 * positions and nothing moves until a launch commits. That pause is what lets a
 * level's recorded solution be a bare (angle, velocity) pair with no timestamp.
 */
export type Phase = 'aiming' | 'flying' | 'won' | 'lost'

/**
 * Everything a frame needs to draw and read out, resolved at one instant.
 *
 * Handed to the renderer and the HUD once per frame. It is a *value*: the arrays
 * are fresh copies and the vectors are immutable, so nothing above `sim/` can
 * reach into the world by holding on to one.
 *
 * The three scalar readouts are `NaN` before a shot commits, which is the HUD's
 * signal to print "--" rather than a lie about a ship that does not exist yet.
 */
export type WorldSnapshot = {
  /** Seconds since launch. Zero while aiming. */
  t: number
  phase: Phase
  /** Null while aiming. */
  ship: ShipState | null
  bodies: BodySnapshot[]
  /** The flown path, oldest first, capped at `TRAIL_MAX` points. */
  trail: Vec2[]
  attempts: number
  /** Launch speed of the current attempt, m/s. */
  dv: number
  outcome: Outcome
  /** Osculating elements about the dominant attractor. Null while aiming. */
  elements: Elements | null
  dominantId: string | null
  /** Height above the *nearest* surface, m. Negative below it, NaN while aiming. */
  altitude: number
  /** Speed relative to the objective's target body (nearest body if it names none), m/s. */
  relSpeed: number
  /** Distance to the objective's target surface, or to a gate's rim, m. */
  rangeToTarget: number
}

const RUNNING: Outcome = { kind: 'running' }

function findBody(snap: readonly BodySnapshot[], id: string): BodySnapshot | null {
  for (const b of snap) if (b.id === id) return b
  return null
}

/** The body whose *surface* is closest — the one "ALT" is measured from. */
function nearestBody(pos: Vec2, snap: readonly BodySnapshot[]): BodySnapshot | null {
  let best: BodySnapshot | null = null
  let bestAlt = Infinity
  for (const b of snap) {
    const alt = altitudeAbove(pos, b)
    if (alt < bestAlt) {
      bestAlt = alt
      best = b
    }
  }
  return best
}

/** The body an objective points at, if it points at one. A gate names a place, not a body. */
function targetBody(obj: Objective, snap: readonly BodySnapshot[]): BodySnapshot | null {
  return obj.kind === 'gate' ? null : findBody(snap, obj.bodyId)
}

/** How much further there is to go: to the target's surface, or to a gate's rim. */
function rangeToTarget(obj: Objective, pos: Vec2, snap: readonly BodySnapshot[]): number {
  if (obj.kind === 'gate') return V.dist(pos, V.vec(obj.x, obj.y)) - obj.radius
  const target = findBody(snap, obj.bodyId)
  return target === null ? NaN : altitudeAbove(pos, target)
}

/**
 * One level, one ship, one clock.
 *
 * The world owns all mutable simulation state and is the only thing in the game
 * that has any. Everything it leans on — rails, gravity, the integrator, the
 * objective evaluators — is a pure function, so a `World` is fully described by
 * its level, its attempt count and the shot currently in the air.
 *
 * It is also completely headless: no DOM, no Pixi, no clock of its own. It only
 * moves when someone calls `step`, and `step` only ever advances in whole
 * `SIM_DT` increments. Time warp raises the number of steps per frame and
 * nothing else, so every warp setting flies the identical path — the same path
 * the forecast drew, and the same path a recorded solution replays.
 */
export class World {
  readonly level: LevelDef

  private readonly bodies: BodyMap
  private readonly startBody: Body

  private ship: ShipState | null = null
  private currentPhase: Phase = 'aiming'
  private outcome: Outcome = RUNNING
  private progress: ObjectiveProgress = initialProgress()
  private attempts = 0
  private dv = 0

  /** Events raised outside `step` (launch, retry), drained by the next `step`. */
  private pending: SimEvent[] = []

  /** Ring buffer of flown positions: O(1) per step however long the flight runs. */
  private trail: Vec2[] = []
  private trailHead = 0

  constructor(level: LevelDef) {
    this.level = level

    const map = new Map<string, Body>()
    for (const b of level.bodies) map.set(b.id, b)
    this.bodies = map

    const start = level.bodies.find((b) => b.start === true)
    if (start === undefined) throw new Error(`level ${level.id}: no body is flagged start: true`)
    this.startBody = start
  }

  get phase(): Phase {
    return this.currentPhase
  }

  /**
   * The exact ship state a launch at this aim would produce, without committing.
   *
   * This is the single definition of where a shot begins, shared by the live
   * flight, the drag-time forecast and the headless level solver. Because all
   * three start from the same state and run the same integrator, the arc drawn
   * during the drag is not a model of the flight — it is the flight.
   *
   * The ship spawns `LAUNCH_ALTITUDE` metres above the surface and inherits the
   * start body's own velocity, so `velocity` reads as the launch impulse in the
   * frame of the world you are standing on. Every level fixes its primary at the
   * origin, so in practice that inherited velocity is zero.
   */
  aimPreviewState(surfaceAngle: number, velocity: Vec2): ShipState {
    const home = railStateAt(this.startBody, this.bodies, 0)
    return {
      pos: V.add(home.pos, V.fromAngle(surfaceAngle, this.startBody.radius + LAUNCH_ALTITUDE)),
      vel: V.add(home.vel, velocity),
      t: 0,
    }
  }

  /**
   * Commits a shot: the clock starts, the attempt counts, the coast begins.
   *
   * `velocity` is taken as given — clamping to the level's `maxLaunchSpeed` and
   * to the horizon belongs to `launchVectorFromDrag`, upstream of here, so that
   * a recorded solution replays as exactly the shot that was recorded.
   *
   * Ignored unless the world is aiming. A stray second launch mid-flight is a UI
   * accident, and silently discarding it is kinder than throwing inside a frame
   * loop or, worse, charging the player another attempt for it.
   */
  launch(surfaceAngle: number, velocity: Vec2): void {
    if (this.currentPhase !== 'aiming') return

    const state = this.aimPreviewState(surfaceAngle, velocity)
    this.attempts += 1
    this.dv = V.len(velocity)
    this.ship = state
    this.currentPhase = 'flying'
    this.outcome = RUNNING
    this.progress = initialProgress()
    this.resetTrail()
    this.pushTrail(state.pos)
    this.pending.push({ type: 'launched', dv: this.dv })
  }

  /**
   * Advances the flight up to `n` fixed steps and reports what happened.
   *
   * Each step: integrate, resolve the bodies at the new time, test the whole
   * `prev -> next` segment for surface contact (never just the endpoint, or a
   * 100x-warp step would tunnel clean through a planet), fold the step into the
   * objective's progress, then judge it. The loop stops early the moment the
   * shot resolves — nothing is simulated past the ending.
   *
   * Always safe to call: while aiming or after the shot has resolved it simply
   * drains any pending events, so the frame loop can call it unconditionally.
   */
  step(n: number): SimEvent[] {
    const events = this.pending
    this.pending = []
    if (this.currentPhase !== 'flying') return events

    const { objective, escapeRadius, maxFlightSeconds } = this.level

    for (let i = 0; i < n; i++) {
      const prev = this.ship
      if (prev === null) break

      const next = stepShip(prev, this.bodies)
      const snap = snapshotAt(this.bodies, next.t)
      const contact = findContact(prev.pos, next.pos, snap, next.vel)

      this.progress = advanceProgress(this.progress, objective, prev.pos, next.pos, snap)
      this.ship = next
      // On contact the trail ends on the surface rather than at the post-step
      // position, which by then is under the ground (or out the far side).
      this.pushTrail(contact === null ? next.pos : contact.point)

      if (contact !== null) events.push({ type: 'contact', contact })

      const outcome = evaluate(
        objective,
        this.progress,
        contact,
        next,
        snap,
        escapeRadius,
        maxFlightSeconds,
      )
      this.outcome = outcome

      if (outcome.kind === 'won') {
        this.currentPhase = 'won'
        events.push({ type: 'won', attempts: this.attempts, dv: this.dv })
        break
      }
      if (outcome.kind === 'lost') {
        this.currentPhase = 'lost'
        events.push({ type: 'lost', reason: outcome.reason })
        break
      }
    }

    return events
  }

  /**
   * Throws the shot away and goes back to aiming at `t = 0`.
   *
   * The attempt count survives — it is the record of how many shots this level
   * has cost, and scoring depends on it. Everything else about the flight goes:
   * ship, clock, trail, objective progress.
   */
  retry(): void {
    this.ship = null
    this.currentPhase = 'aiming'
    this.outcome = RUNNING
    this.progress = initialProgress()
    this.dv = 0
    this.resetTrail()
    this.pending.push({ type: 'reset' })
  }

  /** Everything a frame needs, resolved at the current instant. See `WorldSnapshot`. */
  snapshot(): WorldSnapshot {
    const ship = this.ship
    const t = ship === null ? 0 : ship.t
    const bodies = snapshotAt(this.bodies, t)
    const trail = this.readTrail()

    const base = {
      t,
      phase: this.currentPhase,
      bodies,
      trail,
      attempts: this.attempts,
      dv: this.dv,
      outcome: this.outcome,
    }

    if (ship === null) {
      return {
        ...base,
        ship: null,
        elements: null,
        dominantId: null,
        altitude: NaN,
        relSpeed: NaN,
        rangeToTarget: NaN,
      }
    }

    const dominant = dominantBody(ship.pos, bodies)
    const nearest = nearestBody(ship.pos, bodies)
    // Relative speed is quoted against whatever you are trying to reach; with no
    // named target (a gate) the nearest world is the thing you might hit.
    const reference = targetBody(this.level.objective, bodies) ?? nearest

    return {
      ...base,
      ship,
      elements: dominant === null ? null : elementsOf(ship.pos, ship.vel, dominant),
      dominantId: dominant === null ? null : dominant.id,
      altitude: nearest === null ? NaN : altitudeAbove(ship.pos, nearest),
      relSpeed: reference === null ? V.len(ship.vel) : relativeSpeed(ship.vel, reference),
      rangeToTarget: rangeToTarget(this.level.objective, ship.pos, bodies),
    }
  }

  private resetTrail(): void {
    this.trail = []
    this.trailHead = 0
  }

  private pushTrail(p: Vec2): void {
    if (this.trail.length < TRAIL_MAX) {
      this.trail.push(p)
      return
    }
    this.trail[this.trailHead] = p
    this.trailHead = (this.trailHead + 1) % TRAIL_MAX
  }

  /** The ring buffer unrolled oldest-first, as a fresh array the caller owns. */
  private readTrail(): Vec2[] {
    if (this.trailHead === 0) return this.trail.slice()
    return [...this.trail.slice(this.trailHead), ...this.trail.slice(0, this.trailHead)]
  }
}
