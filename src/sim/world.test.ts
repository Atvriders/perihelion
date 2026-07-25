import { describe, it, expect } from 'vitest'
import { World, LAUNCH_ALTITUDE, TRAIL_MAX } from './world'
import type { WorldSnapshot } from './world'
import type { SimEvent } from './events'
import { G, SIM_DT } from '../physics/constants'
import { dominantBody } from '../physics/forces'
import { stepShipN } from '../physics/integrator'
import { altitudeAbove, elementsOf, relativeSpeed } from '../physics/orbit'
import type { Body } from '../physics/types'
import * as V from '../physics/vec2'
import type { LevelDef } from '../levels/schema'

const HOME: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0x8899aa,
  start: true,
  fixed: { x: 0, y: 0 },
}

/** A tiny, gravitationally irrelevant rock parked 100 km above Home's north pole. */
const ROCK: Body = {
  id: 'rock',
  name: 'Rock',
  mass: 1e15,
  radius: 2e4,
  color: 0x777777,
  fixed: { x: 0, y: HOME.radius + 1e5 },
}

/** A railed target moving at ~495 m/s, for the relative-velocity readouts. */
const MOONLET: Body = {
  id: 'moonlet',
  name: 'Moonlet',
  mass: 1e20,
  radius: 2e5,
  color: 0xcccccc,
  rail: { parent: 'home', a: 2e7, e: 0, phase: 0 },
}

const R = HOME.radius
const SPAWN_R = R + LAUNCH_ALTITUDE
const MU = G * HOME.mass
/** Speed of a circular orbit skimming the launch altitude: ~1680 m/s. */
const CIRCULAR = Math.sqrt(MU / SPAWN_R)
/** A tangential launch that rises: periapsis sits at the launch point. */
const RISING = 1800

const level = (over: Partial<LevelDef> = {}): LevelDef => ({
  id: 'test',
  chapter: 1,
  name: 'Test Level',
  hint: 'drag to aim',
  bodies: [HOME],
  startAngle: 0,
  maxLaunchSpeed: 4000,
  escapeRadius: 5e8,
  maxFlightSeconds: 100000,
  timeScaleDefault: 1,
  objective: { kind: 'land', bodyId: 'home', padCenter: Math.PI, padHalfWidth: 0.4, landSpeedLimit: 500 },
  parAttempts: 3,
  parDv: 2000,
  solution: null,
  ...over,
})

/** Fly until the shot resolves, collecting every event on the way. */
function flyToEnd(w: World, maxSteps = 60000): SimEvent[] {
  const events: SimEvent[] = []
  for (let i = 0; i < maxSteps && w.phase === 'flying'; i += 100) events.push(...w.step(100))
  return events
}

const kinds = (events: readonly SimEvent[]): string[] => events.map((e) => e.type)

type ContactEvent = Extract<SimEvent, { type: 'contact' }>
const isContact = (e: SimEvent): e is ContactEvent => e.type === 'contact'

describe('World lifecycle', () => {
  it('starts paused at t = 0, aiming, with no ship and no attempts', () => {
    const s = new World(level()).snapshot()
    expect(s.phase).toBe('aiming')
    expect(s.ship).toBeNull()
    expect(s.t).toBe(0)
    expect(s.attempts).toBe(0)
    expect(s.dv).toBe(0)
    expect(s.trail).toEqual([])
    expect(s.outcome).toEqual({ kind: 'running' })
  })

  it('resolves the bodies even before the shot commits', () => {
    const s = new World(level({ bodies: [HOME, MOONLET] })).snapshot()
    expect(s.bodies.map((b) => b.id).sort()).toEqual(['home', 'moonlet'])
    expect(s.bodies.find((b) => b.id === 'home')!.pos).toEqual({ x: 0, y: 0 })
  })

  it('keeps the level it was built from', () => {
    const lvl = level()
    expect(new World(lvl).level).toBe(lvl)
  })

  it('refuses a level with no start body rather than launching from nowhere', () => {
    const orphan: Body = { id: 'home', name: 'Home', mass: 7.35e22, radius: R, color: 0, fixed: { x: 0, y: 0 } }
    expect(() => new World(level({ bodies: [orphan] }))).toThrow(/start/)
  })

  it('does nothing when stepped while still aiming', () => {
    const w = new World(level())
    expect(w.step(10)).toEqual([])
    expect(w.phase).toBe('aiming')
    expect(w.snapshot().t).toBe(0)
    expect(w.snapshot().ship).toBeNull()
  })

  it('spawns the ship just above the launch point and starts flying', () => {
    const w = new World(level())
    w.launch(Math.PI / 2, V.vec(0, 300))
    expect(w.phase).toBe('flying')
    const s = w.snapshot()
    expect(s.ship).not.toBeNull()
    expect(V.len(s.ship!.pos)).toBeCloseTo(SPAWN_R, 6)
    expect(s.ship!.pos.y).toBeCloseTo(SPAWN_R, 6)
    expect(s.ship!.t).toBe(0)
    expect(s.attempts).toBe(1)
    expect(s.dv).toBeCloseTo(300, 9)
  })

  it('reports the launch on the next step, carrying the launch dv', () => {
    const w = new World(level())
    w.launch(0, V.vec(120, 160))
    const first = w.step(1)[0]
    expect(first.type).toBe('launched')
    if (first.type === 'launched') expect(first.dv).toBeCloseTo(200, 9)
  })

  it('ignores a second launch while a shot is already in flight', () => {
    const w = new World(level())
    w.launch(0, V.vec(300, 0))
    w.step(4)
    const before = w.snapshot()
    w.launch(Math.PI, V.vec(-900, 0))
    const after = w.snapshot()
    expect(after.attempts).toBe(1)
    expect(after.dv).toBe(before.dv)
    expect(after.ship!.t).toBe(before.ship!.t)
  })

  it('previews the exact state a launch would produce', () => {
    const w = new World(level())
    const preview = w.aimPreviewState(1.1, V.vec(-50, 700))
    w.launch(1.1, V.vec(-50, 700))
    expect(w.snapshot().ship).toEqual(preview)
  })

  it('inherits the start body velocity, which is zero for a body fixed at the origin', () => {
    const preview = new World(level()).aimPreviewState(0.4, V.vec(-50, 700))
    expect(preview.vel).toEqual({ x: -50, y: 700 })
    expect(preview.t).toBe(0)
  })
})

describe('World flight', () => {
  const bodyMap = new Map<string, Body>([[HOME.id, HOME]])

  it('flies exactly the path the integrator produces', () => {
    const w = new World(level())
    const launchVel = V.fromAngle(1.0, 1200)
    const start = w.aimPreviewState(0.3, launchVel)
    w.launch(0.3, launchVel)
    w.step(100)
    const live = stepShipN(start, bodyMap, 100)
    const flown = w.snapshot().ship!
    expect(flown.pos.x).toBe(live.pos.x)
    expect(flown.pos.y).toBe(live.pos.y)
    expect(flown.vel.x).toBe(live.vel.x)
    expect(flown.vel.y).toBe(live.vel.y)
  })

  it('advances sim time by exactly n * SIM_DT', () => {
    const w = new World(level())
    w.launch(0, V.vec(400, 0))
    w.step(40)
    expect(w.snapshot().t).toBeCloseTo(40 * SIM_DT, 9)
  })

  it('is deterministic: the same launch flies the same path twice', () => {
    const run = (): WorldSnapshot => {
      const w = new World(level())
      w.launch(0.8, V.fromAngle(1.4, 900))
      w.step(500)
      return w.snapshot()
    }
    expect(run().ship).toEqual(run().ship)
    expect(run().trail).toEqual(run().trail)
  })

  it('records the flown trail, starting at the launch point', () => {
    const w = new World(level())
    w.launch(0, V.vec(300, 0))
    w.step(7)
    const s = w.snapshot()
    expect(s.trail).toHaveLength(8)
    expect(s.trail[0]).toEqual(w.aimPreviewState(0, V.vec(300, 0)).pos)
    expect(s.trail[s.trail.length - 1]).toEqual(s.ship!.pos)
  })

  it('caps the trail at 2000 points, dropping the oldest', () => {
    const w = new World(
      level({ objective: { kind: 'land', bodyId: 'home', padCenter: 0, padHalfWidth: 0.4, landSpeedLimit: 500 } }),
    )
    w.launch(Math.PI, V.fromAngle(Math.PI, 800))
    w.step(3000)
    expect(w.phase).toBe('flying')
    const s = w.snapshot()
    expect(TRAIL_MAX).toBe(2000)
    expect(s.trail).toHaveLength(TRAIL_MAX)
    expect(s.trail[s.trail.length - 1]).toEqual(s.ship!.pos)
    // The launch point is long gone; the oldest surviving sample is well airborne.
    expect(V.len(s.trail[0])).toBeGreaterThan(SPAWN_R + 1e3)
  })

  it('ends the trail on the surface contact point, not inside the body', () => {
    const w = new World(level())
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    const events = flyToEnd(w)
    const contact = events.find(isContact)
    expect(contact).toBeDefined()
    const s = w.snapshot()
    expect(s.trail[s.trail.length - 1]).toEqual(contact!.contact.point)
    expect(V.len(s.trail[s.trail.length - 1])).toBeCloseTo(R, 3)
  })
})

describe('World outcomes', () => {
  it('wins a landing inside the pad arc and under the speed limit', () => {
    const w = new World(level())
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    const events = flyToEnd(w)
    expect(w.phase).toBe('won')
    expect(w.snapshot().outcome).toEqual({ kind: 'won' })
    expect(kinds(events)).toEqual(['launched', 'contact', 'won'])
    const won = events[events.length - 1]
    if (won.type === 'won') {
      expect(won.attempts).toBe(1)
      expect(won.dv).toBeCloseTo(300, 6)
    }
  })

  it('loses with hard-impact when the touchdown is too fast', () => {
    const w = new World(
      level({ objective: { kind: 'land', bodyId: 'home', padCenter: Math.PI, padHalfWidth: 0.4, landSpeedLimit: 200 } }),
    )
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    const events = flyToEnd(w)
    expect(w.phase).toBe('lost')
    expect(w.snapshot().outcome).toEqual({ kind: 'lost', reason: 'hard-impact' })
    expect(events[events.length - 1]).toEqual({ type: 'lost', reason: 'hard-impact' })
  })

  it('loses with hard-impact when the touchdown misses the pad arc', () => {
    const w = new World(
      level({ objective: { kind: 'land', bodyId: 'home', padCenter: 0, padHalfWidth: 0.4, landSpeedLimit: 500 } }),
    )
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    flyToEnd(w)
    expect(w.snapshot().outcome).toEqual({ kind: 'lost', reason: 'hard-impact' })
  })

  it('loses with wrong-body when it hits something that is not the target', () => {
    const w = new World(level({ bodies: [HOME, ROCK] }))
    w.launch(Math.PI / 2, V.fromAngle(Math.PI / 2, 600))
    const events = flyToEnd(w)
    expect(w.snapshot().outcome).toEqual({ kind: 'lost', reason: 'wrong-body' })
    expect(events.find(isContact)!.contact.bodyId).toBe('rock')
  })

  it('loses with escaped once the shot crosses the escape radius', () => {
    const w = new World(level({ escapeRadius: 5e6 }))
    w.launch(0, V.vec(3000, 0))
    flyToEnd(w)
    expect(w.phase).toBe('lost')
    expect(w.snapshot().outcome).toEqual({ kind: 'lost', reason: 'escaped' })
    expect(V.len(w.snapshot().ship!.pos)).toBeGreaterThan(5e6)
  })

  it('loses with timeout once ship time passes maxFlightSeconds', () => {
    const w = new World(level({ maxFlightSeconds: 20 }))
    w.launch(0, V.vec(0, 2000))
    const events = flyToEnd(w)
    expect(w.phase).toBe('lost')
    expect(w.snapshot().outcome).toEqual({ kind: 'lost', reason: 'timeout' })
    expect(w.snapshot().t).toBeCloseTo(20.25, 9)
    expect(kinds(events)).toEqual(['launched', 'lost'])
  })

  it('does not time out a shot that resolves inside the budget', () => {
    const w = new World(level({ maxFlightSeconds: 100000 }))
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    flyToEnd(w)
    expect(w.phase).toBe('won')
  })

  it('wins a gate objective by flying through the disc', () => {
    const w = new World(level({ objective: { kind: 'gate', x: 0, y: R + 2e4, radius: 5e3 } }))
    w.launch(Math.PI / 2, V.fromAngle(Math.PI / 2, 400))
    const events = flyToEnd(w)
    expect(w.phase).toBe('won')
    expect(kinds(events)).toEqual(['launched', 'won'])
  })

  it('wins an orbit objective after one full revolution', () => {
    const w = new World(level({ objective: { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 0 } }))
    w.launch(0, V.vec(0, CIRCULAR))
    flyToEnd(w, 40000)
    expect(w.phase).toBe('won')
    // One revolution of a surface-skimming orbit of this moon is ~6500 s.
    expect(w.snapshot().t).toBeGreaterThan(6000)
    expect(w.snapshot().t).toBeLessThan(7000)
  })

  it('loses with too-low when an orbit never clears the altitude floor', () => {
    const w = new World(level({ objective: { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 1e5 } }))
    w.launch(0, V.vec(0, CIRCULAR))
    const events = flyToEnd(w)
    expect(w.snapshot().outcome).toEqual({ kind: 'lost', reason: 'too-low' })
    expect(events[events.length - 1]).toEqual({ type: 'lost', reason: 'too-low' })
  })

  it('stops simulating once the shot has resolved', () => {
    const w = new World(level())
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    flyToEnd(w)
    const settled = w.snapshot()
    expect(w.step(500)).toEqual([])
    expect(w.snapshot().t).toBe(settled.t)
    expect(w.snapshot().ship).toEqual(settled.ship)
  })
})

describe('World telemetry snapshot', () => {
  it('has no elements and no readings before the shot commits', () => {
    const s = new World(level()).snapshot()
    expect(s.elements).toBeNull()
    expect(s.dominantId).toBeNull()
    expect(s.altitude).toBeNaN()
    expect(s.relSpeed).toBeNaN()
    expect(s.rangeToTarget).toBeNaN()
  })

  it('quotes osculating elements against the dominant attractor', () => {
    const w = new World(level({ bodies: [HOME, MOONLET] }))
    w.launch(0, V.vec(0, RISING))
    w.step(200)
    const s = w.snapshot()
    const dominant = dominantBody(s.ship!.pos, s.bodies)!
    expect(s.dominantId).toBe('home')
    expect(s.elements).toEqual(elementsOf(s.ship!.pos, s.ship!.vel, dominant))
    expect(s.elements!.bound).toBe(true)
  })

  it('measures altitude above the nearest surface', () => {
    const w = new World(level({ bodies: [HOME, MOONLET] }))
    w.launch(0, V.vec(0, RISING))
    w.step(200)
    const s = w.snapshot()
    const home = s.bodies.find((b) => b.id === 'home')!
    expect(s.altitude).toBeCloseTo(altitudeAbove(s.ship!.pos, home), 6)
    expect(s.altitude).toBeGreaterThan(0)
  })

  it('measures relative speed against a moving objective target, not against the origin', () => {
    const w = new World(
      level({
        bodies: [HOME, MOONLET],
        objective: { kind: 'land', bodyId: 'moonlet', padCenter: 0, padHalfWidth: 0.4, landSpeedLimit: 300 },
      }),
    )
    w.launch(0, V.vec(0, RISING))
    w.step(200)
    const s = w.snapshot()
    const moonlet = s.bodies.find((b) => b.id === 'moonlet')!
    expect(V.len(moonlet.vel)).toBeGreaterThan(400)
    expect(s.relSpeed).toBeCloseTo(relativeSpeed(s.ship!.vel, moonlet), 6)
    expect(Math.abs(s.relSpeed - V.len(s.ship!.vel))).toBeGreaterThan(1)
  })

  it('reports range to a body target as the distance to its surface', () => {
    const w = new World(
      level({
        bodies: [HOME, MOONLET],
        objective: { kind: 'land', bodyId: 'moonlet', padCenter: 0, padHalfWidth: 0.4, landSpeedLimit: 300 },
      }),
    )
    w.launch(0, V.vec(0, RISING))
    w.step(200)
    const s = w.snapshot()
    const moonlet = s.bodies.find((b) => b.id === 'moonlet')!
    expect(s.rangeToTarget).toBeCloseTo(V.dist(s.ship!.pos, moonlet.pos) - moonlet.body.radius, 6)
  })

  it('reports range to a gate target as the distance to its rim', () => {
    const w = new World(level({ objective: { kind: 'gate', x: 0, y: 4e6, radius: 5e3 } }))
    w.launch(0, V.vec(0, RISING))
    w.step(10)
    const s = w.snapshot()
    expect(s.rangeToTarget).toBeCloseTo(V.dist(s.ship!.pos, V.vec(0, 4e6)) - 5e3, 6)
  })

  it('advances railed bodies with the flight', () => {
    const w = new World(level({ bodies: [HOME, MOONLET] }))
    const before = w.snapshot().bodies.find((b) => b.id === 'moonlet')!.pos
    w.launch(0, V.vec(0, RISING))
    w.step(400)
    const after = w.snapshot().bodies.find((b) => b.id === 'moonlet')!.pos
    expect(V.dist(before, after)).toBeGreaterThan(1e4)
  })

  it('hands out a trail the caller cannot use to mutate the world', () => {
    const w = new World(level())
    w.launch(0, V.vec(300, 0))
    w.step(5)
    const s = w.snapshot()
    s.trail.length = 0
    expect(w.snapshot().trail).toHaveLength(6)
  })
})

describe('World retry', () => {
  it('returns to t = 0 and clears the flight, keeping the attempt count', () => {
    const w = new World(level())
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    flyToEnd(w)
    expect(w.phase).toBe('won')

    w.retry()
    const s = w.snapshot()
    expect(w.phase).toBe('aiming')
    expect(s.t).toBe(0)
    expect(s.ship).toBeNull()
    expect(s.trail).toEqual([])
    expect(s.outcome).toEqual({ kind: 'running' })
    expect(s.attempts).toBe(1)
  })

  it('reports the reset on the next step', () => {
    const w = new World(level())
    w.launch(0, V.vec(300, 0))
    w.step(4)
    w.retry()
    expect(w.step(10)).toEqual([{ type: 'reset' }])
    expect(w.step(10)).toEqual([])
  })

  it('counts the next shot as a further attempt', () => {
    const w = new World(level())
    w.launch(0, V.vec(300, 0))
    w.step(4)
    w.retry()
    w.launch(Math.PI, V.fromAngle(Math.PI, 300))
    const events = flyToEnd(w)
    const won = events[events.length - 1]
    expect(won.type).toBe('won')
    if (won.type === 'won') expect(won.attempts).toBe(2)
  })

  it('clears objective progress so a half-swept orbit does not carry over', () => {
    const w = new World(level({ objective: { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 0 } }))
    w.launch(0, V.vec(0, CIRCULAR))
    w.step(20000)
    expect(w.phase).toBe('flying')
    w.retry()
    w.launch(0, V.vec(0, CIRCULAR))
    w.step(20000)
    expect(w.phase).toBe('flying')
  })
})
