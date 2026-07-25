import { adaptiveDt } from '../physics/coast'
import { findContact } from '../physics/collide'
import { dominantBody } from '../physics/forces'
import { stepShipThrust } from '../physics/integrator'
import { altitudeAbove, elementsOf, relativeSpeed } from '../physics/orbit'
import { railStateAt, snapshotAt, surfacePoint } from '../physics/rails'
import type { BodyMap } from '../physics/rails'
import { thrustAcceleration } from '../physics/thrust'
import type { ThrustCommand, ThrustLevel } from '../physics/thrust'
import type { Body, BodySnapshot, ShipState } from '../physics/types'
import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'
import type { UniverseDef } from '../universe/schema'
import type { SimEvent } from './events'
import { targetInfo } from './navigation'
import type { WorldSnapshot } from './world'

/**
 * Touchdown speed, in m/s, above which a landing is flagged `hard`.
 *
 * Cosmetic and nothing else: a flag for the HUD and a redder particle burst.
 * Explore mode cannot be failed, so this number decides how a landing *looks*,
 * never whether the ship survives it. It always does.
 */
export const HARD_LANDING_SPEED = 400

/** Metres above the surface a departure begins, so a flight never starts inside the ground. */
export const LIFTOFF_ALTITUDE = 5

/** How many flown positions the trail keeps. Oldest first out. */
export const TRAIL_MAX = 2000

/**
 * Hard ceiling on the substeps a single `step` call may take.
 *
 * A safety valve, not a design parameter. The top warp tier asks for 10 000 / 60
 * = 167 sim-seconds a frame, which at the `DT_MIN` floor is 667 substeps, so
 * this never binds in play; it exists so an absurd budget from a stalled tab or
 * a typo slows the sim down instead of locking the browser up.
 */
export const MAX_SUBSTEPS_PER_STEP = 20000

/**
 * A world counts as visited from three of its radii out.
 *
 * The same rule `state/discovery.visitRadius` applies, deliberately restated
 * rather than imported: `sim/` depends only on `physics/`, `levels/` and
 * `universe/`, and pulling a browser-storage module in here to read one integer
 * would trade that layering for nothing.
 */
const VISIT_RADII = 3

/** Where the ship is in explore mode. There is no third state — nothing here ends. */
export type ExplorePhase = 'landed' | 'flying'

/**
 * A `WorldSnapshot` with the explore-only readouts hung off it.
 *
 * Being a superset of the campaign's snapshot is the whole trick that keeps
 * `render/` untouched by this mode: `Stage.draw` takes a `WorldSnapshot`, an
 * `ExplorerSnapshot` *is* one, and the level it would otherwise draw pads and
 * gates from is simply passed as null.
 *
 * The inherited fields it cannot honestly fill are pinned rather than faked:
 * `attempts` and `dv` are always zero because explore scores nothing, and
 * `outcome` is permanently `{ kind: 'running' }` because there is no other
 * outcome to reach.
 */
export type ExplorerSnapshot = WorldSnapshot & {
  explorePhase: ExplorePhase
  thrustLevel: ThrustLevel
  /** True only when the engine is actually producing acceleration this instant. */
  thrusting: boolean
  /** The world the ship is parked on, or null while flying. */
  landedOn: string | null
  /** Whether the last touchdown was above `HARD_LANDING_SPEED`. Cosmetic. */
  hardLanding: boolean
  targetId: string | null
  /** Distance to the target's surface, m. `NaN` with no target. */
  targetRange: number
  /** Closing speed on the target, m/s, positive when approaching. `NaN` with no target. */
  targetClosing: number
  /** Seconds to the target at the present rate. `Infinity` when not closing or untargeted. */
  targetEta: number
  /** Every world reached so far, oldest first. */
  visited: readonly string[]
}

/** Explore mode never reaches another outcome, so one shared value serves every snapshot. */
const RUNNING: WorldSnapshot['outcome'] = { kind: 'running' }

const IDLE_COMMAND: ThrustCommand = { direction: V.ZERO, along: 0, level: 'gentle' }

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

/**
 * One cluster, one ship, one clock, and no way to lose.
 *
 * `Explorer` is a *sibling* of `World`, not a flag on it. It shares the whole of
 * `physics/` — the same rails, the same gravity, the same collision code — and
 * none of `World`'s logic, because almost everything `World` does is about
 * judging a shot: objectives, attempts, par, escape radius, flight-time limit.
 * Explore judges nothing. Keeping the two apart is what lets the campaign's
 * tests stand untouched while this class breaks the campaign's central rule and
 * carries an engine.
 *
 * The two differences that matter, beyond thrust:
 *
 * - **Time is a budget, not a step count.** `step(simSeconds)` subdivides its
 *   budget by `adaptiveDt`, so a crossing of 3e11 m does not cost 1e9 fixed
 *   steps while a landing approach is still walked in quarter-seconds.
 * - **Contact is an arrival.** Any touchdown at any speed parks the ship and
 *   records the world. There is no escape radius, no timeout, and no `lost`
 *   event this class is able to raise.
 *
 * Like `World` it is completely headless — no DOM, no Pixi, no clock of its own,
 * no randomness — and it only moves when someone calls `step`.
 */
export class Explorer {
  readonly universe: UniverseDef

  private readonly bodies: BodyMap

  private ship: ShipState
  private explorePhase: ExplorePhase
  /** The world the ship is parked on. Non-null exactly while landed. */
  private landedOnId: string | null
  /** Bearing of the parked ship from that world's centre, radians. */
  private landedAngle: number
  private hardLandingFlag = false

  private command: ThrustCommand = IDLE_COMMAND
  private targetId: string | null = null

  private readonly visited: string[] = []
  private readonly visitedSet = new Set<string>()

  /** Events raised outside `step` (launch, lift-off, the first world), drained by the next `step`. */
  private pending: SimEvent[] = []

  /** Ring buffer of flown positions: O(1) per substep however long the flight runs. */
  private trail: Vec2[] = []
  private trailHead = 0

  /**
   * Builds an explorer parked on the universe's start world.
   *
   * `visited` is a previously saved discovery log. Ids it carries that this
   * universe does not contain are dropped, so an old save cannot inflate the
   * "worlds seen" count, and the start world is folded in on top — you have, by
   * definition, been where you are standing.
   */
  constructor(universe: UniverseDef, visited: readonly string[] = []) {
    this.universe = universe

    const map = new Map<string, Body>()
    for (const b of universe.bodies) map.set(b.id, b)
    this.bodies = map

    const start = map.get(universe.startBodyId)
    if (start === undefined) {
      throw new Error(`universe ${universe.id}: startBodyId "${universe.startBodyId}" names no body`)
    }

    for (const id of visited) {
      if (map.has(id) && !this.visitedSet.has(id)) {
        this.visitedSet.add(id)
        this.visited.push(id)
      }
    }

    this.explorePhase = 'landed'
    this.landedOnId = start.id
    this.landedAngle = universe.startAngle
    this.ship = { pos: surfacePoint(this.stateOf(start, 0), universe.startAngle), vel: V.ZERO, t: 0 }

    // Announced rather than assumed, so the first `step` gives the caller
    // something to persist even if the player never leaves the launch site.
    this.markVisited(start.id, this.pending)
  }

  get phase(): ExplorePhase {
    return this.explorePhase
  }

  /**
   * Sets what the engine is being asked for. Held until it is set again.
   *
   * Copied rather than stored by reference: `main.ts` builds one of these from
   * the live key state every frame, and a snapshot must not change under the
   * simulation because a key went up between two reads.
   */
  setCommand(cmd: ThrustCommand): void {
    this.command = { direction: cmd.direction, along: cmd.along, level: cmd.level }
  }

  /**
   * Points the navigation readouts at a world, or clears them with `null`.
   *
   * An id this universe does not contain clears the target instead of keeping a
   * name nothing can be resolved from, so `snapshot().targetId` always names a
   * real body.
   */
  setTarget(id: string | null): void {
    this.targetId = id !== null && this.bodies.has(id) ? id : null
  }

  /**
   * Commits a drag-launch from the surface, exactly as the campaign does.
   *
   * The ship spawns `LIFTOFF_ALTITUDE` above the surface at `surfaceAngle` and
   * inherits the world's own velocity, so `velocity` reads as the impulse in the
   * frame of the ground you are standing on — which, on a moon doing 500 m/s
   * around its planet, is the only frame the number means anything in.
   *
   * Ignored unless the ship is landed; a stray launch mid-flight is a UI
   * accident, and discarding it is kinder than throwing inside a frame loop.
   */
  launch(surfaceAngle: number, velocity: Vec2): void {
    if (this.explorePhase !== 'landed') return

    const under = this.parkedOn()
    this.depart(surfaceAngle, V.add(under.vel, velocity))
    this.pending.push({ type: 'launched', dv: V.len(velocity) })
  }

  /**
   * Releases the ship at rest just above the surface, so it can thrust away.
   *
   * "At rest" means *relative to the world you are leaving*: the ship takes that
   * world's own velocity with it. Lifting off a moving moon into a standing
   * start would otherwise fling you into a wall of relative motion you never
   * asked for.
   *
   * Ignored unless the ship is landed.
   */
  liftOff(): void {
    if (this.explorePhase !== 'landed') return

    const under = this.parkedOn()
    this.depart(this.landedAngle, under.vel)
    this.pending.push({ type: 'launched', dv: 0 })
  }

  /**
   * Advances the flight by up to `simSeconds` of simulated time.
   *
   * A *time budget*, not a step count: the loop subdivides it by `adaptiveDt`
   * and trims the last substep so the budget is consumed exactly and never
   * overshot. The caller passes `warp / 60`, which is why warp reads as
   * "sim-seconds per real second" at every tier however the budget is cut up.
   *
   * Each substep: integrate with the commanded thrust, resolve the bodies at the
   * new time, test the whole `prev -> next` segment for contact (never just the
   * endpoint, or a 10 000x step would tunnel clean through a planet), then note
   * any world that has come within reach.
   *
   * The loop ends on contact or on the budget, and on nothing else. There is no
   * escape check and no clock limit here, and no path through this method raises
   * a `lost` event.
   *
   * Always safe to call: while landed it simply drains pending events, so the
   * frame loop can call it unconditionally.
   */
  step(simSeconds: number): SimEvent[] {
    const events = this.pending
    this.pending = []
    if (this.explorePhase !== 'flying') return events
    if (!(simSeconds > 0)) return events

    const startT = this.ship.t
    let snapNow = snapshotAt(this.bodies, startT)

    for (let i = 0; i < MAX_SUBSTEPS_PER_STEP; i++) {
      const remaining = simSeconds - (this.ship.t - startT)
      if (!(remaining > 0)) break

      const dt = Math.min(adaptiveDt(this.ship.pos, this.ship.vel, snapNow), remaining)
      if (!(dt > 0)) break

      const prev = this.ship
      const thrust = thrustAcceleration(this.command, prev.vel)
      const next = stepShipThrust(prev, this.bodies, thrust, dt)
      const snapNext = snapshotAt(this.bodies, next.t)
      const contact = findContact(prev.pos, next.pos, snapNext, next.vel)

      if (contact !== null) {
        // Park on the surface rather than at the post-step position, which by
        // now is under the ground (or out the far side).
        this.ship = { pos: contact.point, vel: V.ZERO, t: next.t }
        this.explorePhase = 'landed'
        this.landedOnId = contact.bodyId
        this.landedAngle = contact.surfaceAngle
        this.hardLandingFlag = contact.relSpeed > HARD_LANDING_SPEED
        this.pushTrail(contact.point)
        this.noteVisits(contact.point, snapNext, events)
        events.push({ type: 'landed', bodyId: contact.bodyId, hard: this.hardLandingFlag })
        break
      }

      this.ship = next
      this.pushTrail(next.pos)
      this.noteVisits(next.pos, snapNext, events)
      // The end-of-step snapshot is exactly what the next substep would
      // recompute for the same t, so carry it rather than solving it twice.
      snapNow = snapNext
    }

    return events
  }

  /** Everything a frame needs, resolved at the current instant. See `ExplorerSnapshot`. */
  snapshot(): ExplorerSnapshot {
    const ship = this.ship
    const bodies = snapshotAt(this.bodies, ship.t)

    const dominant = dominantBody(ship.pos, bodies)
    const nearest = nearestBody(ship.pos, bodies)
    const target = this.targetId === null ? null : findBody(bodies, this.targetId)
    const info = target === null ? null : targetInfo(ship.pos, ship.vel, target)
    // Relative speed is quoted against whatever you are trying to reach; with no
    // target the nearest world is the thing you might arrive at.
    const reference = target ?? nearest

    return {
      t: ship.t,
      phase: this.explorePhase === 'landed' ? 'aiming' : 'flying',
      ship,
      bodies,
      trail: this.readTrail(),
      attempts: 0,
      dv: 0,
      outcome: RUNNING,
      elements: dominant === null ? null : elementsOf(ship.pos, ship.vel, dominant),
      dominantId: dominant === null ? null : dominant.id,
      altitude: nearest === null ? NaN : altitudeAbove(ship.pos, nearest),
      relSpeed: reference === null ? V.len(ship.vel) : relativeSpeed(ship.vel, reference),
      rangeToTarget: info === null ? NaN : info.range,

      explorePhase: this.explorePhase,
      thrustLevel: this.command.level,
      thrusting:
        this.explorePhase === 'flying' && V.len(thrustAcceleration(this.command, ship.vel)) > 0,
      landedOn: this.landedOnId,
      hardLanding: this.hardLandingFlag,
      targetId: this.targetId,
      targetRange: info === null ? NaN : info.range,
      targetClosing: info === null ? NaN : info.closing,
      targetEta: info === null ? Infinity : info.eta,
      visited: this.visited.slice(),
    }
  }

  /** The world the ship is parked on, resolved at the current time. */
  private parkedOn(): BodySnapshot {
    const id = this.landedOnId
    const body = id === null ? undefined : this.bodies.get(id)
    if (body === undefined) throw new Error(`explorer: landed on unknown body "${String(id)}"`)
    return this.stateOf(body, this.ship.t)
  }

  private stateOf(body: Body, t: number): BodySnapshot {
    const { pos, vel } = railStateAt(body, this.bodies, t)
    return { id: body.id, pos, vel, body }
  }

  /**
   * The one way out of the landed state, shared by `launch` and `liftOff`.
   *
   * The clock is *not* reset: explore is one continuous flight through one
   * continuous space, and rewinding to `t = 0` on every departure would teleport
   * every planet in the cluster back to its phase-0 position.
   */
  private depart(surfaceAngle: number, velocity: Vec2): void {
    const under = this.parkedOn()
    const pos = V.add(
      surfacePoint(under, surfaceAngle),
      V.fromAngle(surfaceAngle, LIFTOFF_ALTITUDE),
    )

    this.ship = { pos, vel: velocity, t: this.ship.t }
    this.explorePhase = 'flying'
    this.landedOnId = null
    this.hardLandingFlag = false
    this.resetTrail()
    this.pushTrail(pos)
  }

  /** Records every world within reach of `pos` that has not been seen before. */
  private noteVisits(pos: Vec2, snap: readonly BodySnapshot[], sink: SimEvent[]): void {
    for (const b of snap) {
      if (this.visitedSet.has(b.id)) continue
      if (V.dist(pos, b.pos) <= VISIT_RADII * b.body.radius) this.markVisited(b.id, sink)
    }
  }

  private markVisited(id: string, sink: SimEvent[]): void {
    if (this.visitedSet.has(id)) return
    this.visitedSet.add(id)
    this.visited.push(id)
    sink.push({ type: 'discovered', bodyId: id })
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
