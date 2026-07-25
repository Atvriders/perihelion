import { describe, it, expect } from 'vitest'
import {
  Explorer,
  HARD_LANDING_SPEED,
  LIFTOFF_ALTITUDE,
  MAX_SUBSTEPS_PER_STEP,
  TRAIL_MAX,
} from './explorer'
import type { ExplorerSnapshot } from './explorer'
import type { WorldSnapshot } from './world'
import type { SimEvent } from './events'
import { DT_MAX } from '../physics/coast'
import { railStateAt } from '../physics/rails'
import type { Body } from '../physics/types'
import { thrustAcceleration } from '../physics/thrust'
import type { ThrustCommand } from '../physics/thrust'
import * as V from '../physics/vec2'
import { CLUSTER } from '../universe/index'
import type { UniverseDef } from '../universe/schema'

/** A fixed world at the origin: 1.63 m/s^2 at the surface, 2377 m/s to escape. */
const HOME: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0x8899aa,
  fixed: { x: 0, y: 0 },
}

/** A railed world moving at ~495 m/s, for the velocity-inheritance checks. */
const MOONLET: Body = {
  id: 'moonlet',
  name: 'Moonlet',
  mass: 1e20,
  radius: 2e5,
  color: 0xcccccc,
  rail: { parent: 'home', a: 2e7, e: 0, phase: 0 },
}

/** A gravitationally irrelevant rock parked 30 000 km straight above Home. */
const ROCK: Body = {
  id: 'rock',
  name: 'Rock',
  mass: 1e12,
  radius: 1e4,
  color: 0x777777,
  fixed: { x: 0, y: 3e7 },
}

/** The same rock nudged sideways: a ship rising along x = 0 passes it, never hits it. */
const ROCK_OFFSET: Body = { ...ROCK, fixed: { x: 2.4e4, y: 3e7 } }

const SUN: Body = {
  id: 'sun',
  name: 'Sun',
  mass: 1.99e30,
  radius: 6.96e8,
  color: 0xffd27f,
  fixed: { x: 0, y: 0 },
}

/** Home, moved out to 10 000 000 000 km — far past any campaign escape radius. */
const FAR_HOME: Body = { ...HOME, fixed: { x: 1e13, y: 0 } }

const universe = (over: Partial<UniverseDef> = {}): UniverseDef => ({
  id: 'test',
  name: 'Test Space',
  bodies: [HOME, MOONLET, ROCK],
  startBodyId: 'home',
  startAngle: 0,
  maxLaunchSpeed: 5000,
  ...over,
})

const cmd = (o: Partial<ThrustCommand> = {}): ThrustCommand => ({
  direction: V.ZERO,
  along: 0,
  level: 'gentle',
  ...o,
})

const kinds = (events: readonly SimEvent[]): string[] => events.map((e) => e.type)

type LandedEvent = Extract<SimEvent, { type: 'landed' }>
const isLanded = (e: SimEvent): e is LandedEvent => e.type === 'landed'

type DiscoveredEvent = Extract<SimEvent, { type: 'discovered' }>
const isDiscovered = (e: SimEvent): e is DiscoveredEvent => e.type === 'discovered'

/** Fly a sim-time budget in chunks, collecting events, stopping the moment we land. */
function fly(e: Explorer, seconds: number, chunk = 1000): SimEvent[] {
  const out: SimEvent[] = []
  let left = seconds
  while (left > 0 && e.phase === 'flying') {
    const dt = Math.min(chunk, left)
    out.push(...e.step(dt))
    left -= dt
  }
  return out
}

/** Distance from the ship to a body's centre in the given snapshot. */
function centreDist(s: ExplorerSnapshot, bodyId: string): number {
  const b = s.bodies.find((x) => x.id === bodyId)
  if (b === undefined || s.ship === null) return NaN
  return V.dist(s.ship.pos, b.pos)
}

describe('a fresh Explorer', () => {
  it('starts landed on the start body, parked at the start angle', () => {
    const e = new Explorer(universe({ startAngle: Math.PI / 2 }))
    expect(e.phase).toBe('landed')

    const s = e.snapshot()
    expect(s.explorePhase).toBe('landed')
    expect(s.landedOn).toBe('home')
    expect(s.ship).not.toBeNull()
    expect(V.len(s.ship!.pos)).toBeCloseTo(HOME.radius, 3)
    expect(s.ship!.pos.y).toBeCloseTo(HOME.radius, 3)
    expect(s.ship!.vel).toEqual({ x: 0, y: 0 })
    expect(s.t).toBe(0)
  })

  it('maps the landed state onto the aiming phase the renderer already knows', () => {
    expect(new Explorer(universe()).snapshot().phase).toBe('aiming')
  })

  it('counts the world it starts on as already visited', () => {
    expect(new Explorer(universe()).snapshot().visited).toEqual(['home'])
  })

  it('holds the outcome at running, with no attempts and no dv', () => {
    const s = new Explorer(universe()).snapshot()
    expect(s.outcome).toEqual({ kind: 'running' })
    expect(s.attempts).toBe(0)
    expect(s.dv).toBe(0)
  })

  it('keeps the universe it was built from', () => {
    const u = universe()
    expect(new Explorer(u).universe).toBe(u)
  })

  it('seeds its log from a saved session without duplicating the start world', () => {
    const e = new Explorer(universe(), ['rock', 'home'])
    expect(e.snapshot().visited).toEqual(['rock', 'home'])
  })

  it('drops saved ids that are not in this universe', () => {
    const e = new Explorer(universe(), ['ghost', 'rock'])
    expect(e.snapshot().visited).toEqual(['rock', 'home'])
  })

  it('announces the start world as discovered when it is new, and only then', () => {
    const fresh = new Explorer(universe())
    expect(fresh.step(10).filter(isDiscovered).map((d) => d.bodyId)).toEqual(['home'])
    expect(fresh.step(10)).toEqual([])

    const returning = new Explorer(universe(), ['home'])
    expect(returning.step(10)).toEqual([])
  })

  it('refuses a universe whose startBodyId names no body', () => {
    expect(() => new Explorer(universe({ startBodyId: 'nowhere' }))).toThrow(/startBodyId/)
  })

  it('starts with no target and no thrust', () => {
    const s = new Explorer(universe()).snapshot()
    expect(s.targetId).toBeNull()
    expect(s.thrusting).toBe(false)
    expect(s.thrustLevel).toBe('gentle')
    expect(s.hardLanding).toBe(false)
    expect(s.trail).toEqual([])
  })
})

describe('while landed', () => {
  it('does not move when stepped', () => {
    const e = new Explorer(universe())
    const before = e.snapshot()
    e.step(1000)
    e.step(1000)
    const after = e.snapshot()
    expect(after.t).toBe(0)
    expect(after.ship!.pos).toEqual(before.ship!.pos)
    expect(after.explorePhase).toBe('landed')
  })

  it('ignores the engine until it leaves the ground', () => {
    const e = new Explorer(universe())
    e.setCommand(cmd({ direction: V.vec(1, 0), level: 'powerful' }))
    const before = e.snapshot()
    e.step(500)
    const after = e.snapshot()
    expect(after.ship!.pos).toEqual(before.ship!.pos)
    expect(after.thrusting).toBe(false)
    expect(after.thrustLevel).toBe('powerful')
  })

  it('lifts off just above the surface with the world its own velocity', () => {
    const e = new Explorer(universe({ startBodyId: 'moonlet', startAngle: 0 }))
    const moon = railStateAt(MOONLET, new Map([[HOME.id, HOME], [MOONLET.id, MOONLET]]), 0)

    const events = e.step(0)
    expect(kinds(events)).toContain('discovered')

    e.liftOff()
    expect(e.phase).toBe('flying')

    const s = e.snapshot()
    expect(centreDist(s, 'moonlet')).toBeCloseTo(MOONLET.radius + LIFTOFF_ALTITUDE, 3)
    expect(V.dist(s.ship!.vel, moon.vel)).toBeLessThan(1e-9)
    expect(V.len(moon.vel)).toBeGreaterThan(400)
    expect(s.landedOn).toBeNull()
    expect(kinds(e.step(0))).toContain('launched')
  })

  it('drag-launches like the campaign: above the surface, plus the world velocity', () => {
    const e = new Explorer(universe({ startBodyId: 'moonlet', startAngle: 0 }))
    const moon = railStateAt(MOONLET, new Map([[HOME.id, HOME], [MOONLET.id, MOONLET]]), 0)

    e.launch(0, V.vec(0, 100))
    const s = e.snapshot()

    expect(s.explorePhase).toBe('flying')
    expect(s.phase).toBe('flying')
    expect(centreDist(s, 'moonlet')).toBeCloseTo(MOONLET.radius + LIFTOFF_ALTITUDE, 3)
    expect(V.dist(s.ship!.vel, V.add(moon.vel, V.vec(0, 100)))).toBeLessThan(1e-9)

    const launched = e.step(0)
    expect(kinds(launched)).toContain('launched')
  })

  it('ignores a launch or a lift-off while already flying', () => {
    const e = new Explorer(universe())
    e.launch(0, V.vec(0, 500))
    const flying = e.snapshot()

    e.launch(Math.PI, V.vec(0, -500))
    e.liftOff()

    const after = e.snapshot()
    expect(after.ship!.pos).toEqual(flying.ship!.pos)
    expect(after.ship!.vel).toEqual(flying.ship!.vel)
  })
})

describe('while flying', () => {
  it('moves the ship once it is off the ground', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 500))
    const before = e.snapshot()
    e.step(60)
    const after = e.snapshot()

    expect(after.t).toBeGreaterThan(before.t)
    expect(after.ship!.pos.y).toBeGreaterThan(before.ship!.pos.y + 1e4)
    expect(after.explorePhase).toBe('flying')
  })

  it('bends the path under thrust that gravity alone would not', () => {
    const coasting = new Explorer(universe())
    const burning = new Explorer(universe())
    coasting.launch(Math.PI / 2, V.vec(0, 500))
    burning.launch(Math.PI / 2, V.vec(0, 500))
    burning.setCommand(cmd({ direction: V.vec(1, 0), level: 'powerful' }))

    coasting.step(120)
    burning.step(120)

    expect(Math.abs(coasting.snapshot().ship!.pos.x)).toBeLessThan(1e3)
    expect(burning.snapshot().ship!.pos.x).toBeGreaterThan(1e5)
    expect(burning.phase).toBe('flying')
    expect(coasting.phase).toBe('flying')
  })

  it('reports that it is thrusting only while an engine command is live', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 500))
    expect(e.snapshot().thrusting).toBe(false)

    e.setCommand(cmd({ direction: V.vec(0, 1), level: 'powerful' }))
    e.step(10)
    expect(e.snapshot().thrusting).toBe(true)
    expect(e.snapshot().thrustLevel).toBe('powerful')

    e.setCommand(cmd())
    expect(e.snapshot().thrusting).toBe(false)
  })

  it('burns prograde along the velocity it actually has', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 500))
    e.setCommand(cmd({ along: 1, level: 'powerful' }))
    const a = thrustAcceleration(cmd({ along: 1, level: 'powerful' }), e.snapshot().ship!.vel)
    expect(a.y).toBeGreaterThan(0)

    const before = e.snapshot().ship!.vel.y
    e.step(30)
    expect(e.snapshot().ship!.vel.y).toBeGreaterThan(before)
  })

  it('consumes exactly the budget it is given and never overshoots it', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 3000))

    e.step(137.5)
    expect(e.snapshot().t).toBeGreaterThan(137.5 - 1e-6)
    expect(e.snapshot().t).toBeLessThanOrEqual(137.5 + 1e-6)

    e.step(100)
    expect(e.snapshot().t).toBeGreaterThan(237.5 - 1e-6)
    expect(e.snapshot().t).toBeLessThanOrEqual(237.5 + 1e-6)
  })

  it('does nothing with a zero, negative or unusable budget', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 3000))
    e.step(0)
    const before = e.snapshot()
    e.step(-50)
    e.step(NaN)
    expect(e.snapshot().ship!.pos).toEqual(before.ship!.pos)
    expect(e.snapshot().t).toBe(before.t)
  })

  it('returns from an absurd budget instead of running forever', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 3000))
    e.step(1e9)
    const t = e.snapshot().t
    expect(Number.isFinite(t)).toBe(true)
    expect(t).toBeLessThanOrEqual(MAX_SUBSTEPS_PER_STEP * DT_MAX)
    expect(t).toBeGreaterThan(0)
  })

  it('quotes osculating elements against the body that pulls hardest', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 500))
    e.step(30)
    const s = e.snapshot()
    expect(s.dominantId).toBe('home')
    expect(s.elements).not.toBeNull()
    expect(Number.isFinite(s.altitude)).toBe(true)
    expect(s.altitude).toBeGreaterThan(0)
  })

  it('grows a trail while it flies, caps it, and starts a fresh one each departure', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 3000))
    e.step(2000)

    const flown = e.snapshot().trail
    expect(flown.length).toBeGreaterThan(1)
    expect(flown.length).toBeLessThanOrEqual(TRAIL_MAX)

    fly(e, 4e5, 2e4)
    expect(e.snapshot().trail.length).toBeLessThanOrEqual(TRAIL_MAX)
  })

  it('flies the same path twice from the same commands', () => {
    const run = (): ExplorerSnapshot => {
      const e = new Explorer(universe())
      e.launch(Math.PI / 2, V.vec(0, 800))
      e.setCommand(cmd({ direction: V.vec(1, 0), level: 'gentle' }))
      e.step(200)
      e.setCommand(cmd({ along: -1, level: 'powerful' }))
      e.step(200)
      return e.snapshot()
    }
    const a = run()
    const b = run()
    expect(b.ship!.pos).toEqual(a.ship!.pos)
    expect(b.ship!.vel).toEqual(a.ship!.vel)
    expect(b.t).toBe(a.t)
  })
})

describe('nothing is fatal', () => {
  it('turns a 2 km/s impact into a hard landing, never a loss', () => {
    const e = new Explorer(universe())
    e.launch(0, V.vec(-2000, 0))
    const events = e.step(60)

    expect(kinds(events)).not.toContain('lost')
    expect(kinds(events)).not.toContain('won')
    expect(kinds(events)).toContain('landed')

    const landed = events.filter(isLanded)
    expect(landed).toHaveLength(1)
    expect(landed[0].bodyId).toBe('home')
    expect(landed[0].hard).toBe(true)

    const s = e.snapshot()
    expect(s.outcome).toEqual({ kind: 'running' })
    expect(s.explorePhase).toBe('landed')
    expect(s.phase).toBe('aiming')
    expect(s.hardLanding).toBe(true)
    expect(s.landedOn).toBe('home')
    expect(Math.abs(V.len(s.ship!.pos) - HOME.radius)).toBeLessThan(1)
    expect(s.ship!.vel).toEqual({ x: 0, y: 0 })
  })

  it('stays running after a hard impact, and lets the ship leave again', () => {
    const e = new Explorer(universe())
    e.launch(0, V.vec(-2000, 0))
    e.step(60)
    expect(e.phase).toBe('landed')

    e.liftOff()
    expect(e.phase).toBe('flying')
    expect(e.snapshot().hardLanding).toBe(false)
    expect(e.snapshot().outcome).toEqual({ kind: 'running' })

    e.launch(0, V.vec(-1500, 0))
    expect(e.snapshot().outcome).toEqual({ kind: 'running' })
  })

  it('calls a gentle touchdown a soft landing', () => {
    const e = new Explorer(universe())
    e.liftOff()
    const events = e.step(60)

    const landed = events.filter(isLanded)
    expect(landed).toHaveLength(1)
    expect(landed[0].hard).toBe(false)
    expect(e.snapshot().hardLanding).toBe(false)
    expect(HARD_LANDING_SPEED).toBe(400)
  })

  it('never times out, however long the flight runs', () => {
    const e = new Explorer(universe())
    e.launch(0, V.vec(0, 3000))
    const events = fly(e, 4e5, 2e4)

    expect(kinds(events)).not.toContain('lost')
    expect(e.phase).toBe('flying')
    expect(e.snapshot().t).toBeGreaterThan(3e5)
    expect(e.snapshot().outcome).toEqual({ kind: 'running' })
  })

  it('never loses a ship for going far away', () => {
    const e = new Explorer(universe({ bodies: [SUN, FAR_HOME], startBodyId: 'home' }))
    e.launch(0, V.vec(3000, 0))
    const events = fly(e, 1e5, 2e4)

    expect(kinds(events)).not.toContain('lost')
    expect(e.phase).toBe('flying')
    expect(V.len(e.snapshot().ship!.pos)).toBeGreaterThan(1e13)
    expect(e.snapshot().outcome).toEqual({ kind: 'running' })
  })
})

describe('the discovery log', () => {
  it('records a world the ship merely passes close to, once and only once', () => {
    const e = new Explorer(universe({ bodies: [HOME, MOONLET, ROCK_OFFSET] }))
    e.launch(Math.PI / 2, V.vec(0, 3000))
    const events = fly(e, 6e4, 5e3)

    const rock = events.filter(isDiscovered).filter((d) => d.bodyId === 'rock')
    expect(rock).toHaveLength(1)
    expect(e.snapshot().visited).toContain('rock')
    expect(e.snapshot().visited.filter((id) => id === 'rock')).toHaveLength(1)
    expect(kinds(events)).not.toContain('landed')
  })

  it('records the world it lands on', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 3000))
    const events = fly(e, 6e4, 5e3)

    const landed = events.filter(isLanded)
    expect(landed).toHaveLength(1)
    expect(landed[0].bodyId).toBe('rock')
    expect(landed[0].hard).toBe(true)
    expect(e.snapshot().visited).toContain('rock')
    expect(events.filter(isDiscovered).map((d) => d.bodyId)).toContain('rock')
  })

  it('hands out the visited list as a fresh value each snapshot', () => {
    const e = new Explorer(universe())
    expect(e.snapshot().visited).not.toBe(e.snapshot().visited)
    expect(e.snapshot().visited).toEqual(e.snapshot().visited)
  })
})

describe('targeting', () => {
  it('reports range, closing speed and ETA for the selected world', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 1000))
    e.setTarget('rock')

    const s = e.snapshot()
    const expected = 3e7 - (HOME.radius + LIFTOFF_ALTITUDE) - ROCK.radius
    expect(s.targetId).toBe('rock')
    expect(s.targetRange).toBeCloseTo(expected, 0)
    expect(s.targetClosing).toBeCloseTo(1000, 3)
    expect(s.targetEta).toBeCloseTo(expected / 1000, 0)
    expect(s.rangeToTarget).toBe(s.targetRange)
  })

  it('reports an infinite ETA while the range is not shrinking', () => {
    const e = new Explorer(universe())
    e.setTarget('rock')
    const s = e.snapshot()
    expect(s.targetClosing).toBe(0)
    expect(s.targetEta).toBe(Infinity)
  })

  it('clears the readouts when the target is cleared', () => {
    const e = new Explorer(universe())
    e.setTarget('rock')
    e.setTarget(null)

    const s = e.snapshot()
    expect(s.targetId).toBeNull()
    expect(Number.isNaN(s.targetRange)).toBe(true)
    expect(Number.isNaN(s.targetClosing)).toBe(true)
    expect(s.targetEta).toBe(Infinity)
    expect(Number.isNaN(s.rangeToTarget)).toBe(true)
  })

  it('refuses a target that is not in this universe', () => {
    const e = new Explorer(universe())
    e.setTarget('ghost')
    expect(e.snapshot().targetId).toBeNull()
    expect(Number.isNaN(e.snapshot().targetRange)).toBe(true)
  })

  it('quotes relative speed against the target rather than the nearest world', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 1000))
    e.setTarget('rock')
    expect(e.snapshot().relSpeed).toBeCloseTo(1000, 3)
  })
})

describe('the renderer contract', () => {
  it('produces a snapshot that is structurally a WorldSnapshot', () => {
    const e = new Explorer(universe())
    e.launch(Math.PI / 2, V.vec(0, 500))
    e.step(30)

    const snap: WorldSnapshot = e.snapshot()
    expect(snap.phase).toBe('flying')
    expect(snap.attempts).toBe(0)
    expect(snap.dv).toBe(0)
    expect(snap.outcome).toEqual({ kind: 'running' })
    expect(snap.bodies).toHaveLength(3)
    expect(snap.ship).not.toBeNull()
    expect(Array.isArray(snap.trail)).toBe(true)
    expect(Number.isFinite(snap.t)).toBe(true)
  })

  it('never reports a won or lost phase', () => {
    const e = new Explorer(universe())
    e.launch(0, V.vec(-2000, 0))
    e.step(60)
    e.liftOff()
    e.step(60)
    expect(['aiming', 'flying']).toContain(e.snapshot().phase)
  })
})

describe('the Lantern Cluster', () => {
  it('starts landed on the cluster start world with every body resolved', () => {
    const e = new Explorer(CLUSTER)
    const s = e.snapshot()
    expect(s.landedOn).toBe(CLUSTER.startBodyId)
    expect(s.bodies).toHaveLength(37)
    expect(s.visited).toEqual([CLUSTER.startBodyId])
    expect(s.bodies.every((b) => Number.isFinite(V.len(b.pos)))).toBe(true)
  })

  it('carries a saved log back into a new session', () => {
    const e = new Explorer(CLUSTER, ['cinder', 'verity'])
    expect(e.snapshot().visited).toEqual(['cinder', 'verity', CLUSTER.startBodyId])
  })

  it('climbs away from its start world under power with no way to fail', () => {
    const e = new Explorer(CLUSTER)
    const home = CLUSTER.startBodyId
    e.liftOff()

    const events: SimEvent[] = []
    for (let i = 0; i < 4; i++) {
      const s = e.snapshot()
      const under = s.bodies.find((b) => b.id === home)!
      e.setCommand(cmd({ direction: V.norm(V.sub(s.ship!.pos, under.pos)), level: 'powerful' }))
      events.push(...e.step(60))
    }

    const s = e.snapshot()
    expect(kinds(events)).not.toContain('lost')
    expect(kinds(events)).not.toContain('landed')
    expect(e.phase).toBe('flying')
    expect(s.outcome).toEqual({ kind: 'running' })
    expect(s.visited).toContain(home)
    expect(centreDist(s, home)).toBeGreaterThan(1e5)
    expect(Number.isFinite(s.altitude)).toBe(true)
  })
})
