import { describe, it, expect } from 'vitest'
import { advanceProgress, evaluate, initialProgress } from './objectives'
import type { ObjectiveProgress } from './objectives'
import type { Contact } from '../physics/collide'
import type { BodySnapshot, ShipState } from '../physics/types'
import type { Vec2 } from '../physics/vec2'
import * as V from '../physics/vec2'
import type { Objective } from '../levels/schema'

const TAU = Math.PI * 2

const HOME_RADIUS = 1.737e6
const ESCAPE_RADIUS = 5e8
/** A flight budget no test shot will ever reach, so timeout stays out of the way. */
const FOREVER = 1e9

const bodyAt = (id: string, pos: Vec2, radius = HOME_RADIUS, vel: Vec2 = V.ZERO): BodySnapshot => ({
  id,
  pos,
  vel,
  body: { id, name: id.toUpperCase(), mass: 7.35e22, radius, color: 0x8899aa },
})

const HOME = bodyAt('home', V.ZERO)
const OTHER = bodyAt('other', V.vec(4e7, 0))
const SNAP: readonly BodySnapshot[] = [HOME, OTHER]

const ship = (pos: Vec2, t = 0): ShipState => ({ pos, vel: V.ZERO, t })
/** A ship sitting `alt` metres above the home surface, bearing `angleRad`. */
const above = (alt: number, angleRad = 0, t = 0): ShipState =>
  ship(V.fromAngle(angleRad, HOME_RADIUS + alt), t)

const contactWith = (bodyId: string, surfaceAngle: number, relSpeed: number): Contact => ({
  bodyId,
  point: V.fromAngle(surfaceAngle, HOME_RADIUS),
  surfaceAngle,
  relSpeed,
})

const LAND: Objective = {
  kind: 'land',
  bodyId: 'home',
  padCenter: 0,
  padHalfWidth: 0.2,
  landSpeedLimit: 300,
}
const ORBIT: Objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 1e5 }
const GATE: Objective = { kind: 'gate', x: 2e7, y: 0, radius: 1e6 }

const progress = (over: Partial<ObjectiveProgress>): ObjectiveProgress => ({
  ...initialProgress(),
  ...over,
})

/** Walks `steps` of a 64-step circular lap about `bodyPos`, accumulating swept angle. */
const sweep = (steps: number, radius: number, bodyPos: Vec2 = V.ZERO): ObjectiveProgress => {
  const snap = [bodyAt('home', bodyPos)]
  const at = (i: number) => V.add(bodyPos, V.fromAngle((TAU * i) / 64, radius))
  let p = initialProgress()
  for (let i = 0; i < steps; i++) p = advanceProgress(p, ORBIT, at(i), at(i + 1), snap)
  return p
}

describe('initialProgress', () => {
  it('starts with nothing swept, no gate, and no recorded bearing', () => {
    expect(initialProgress()).toEqual({ sweptAngle: 0, gatePassed: false, lastAngle: null })
  })
  it('returns a fresh object every call', () => {
    expect(initialProgress()).not.toBe(initialProgress())
  })
})

describe('advanceProgress — orbit', () => {
  it('accumulates a quarter turn as pi/2', () => {
    const p = advanceProgress(initialProgress(), ORBIT, V.vec(3e6, 0), V.vec(0, 3e6), SNAP)
    expect(p.sweptAngle).toBeCloseTo(Math.PI / 2, 9)
    expect(p.lastAngle).toBeCloseTo(Math.PI / 2, 9)
  })
  it('crosses the +/-pi seam without a discontinuity', () => {
    const r = 3e6
    const p = advanceProgress(
      progress({ lastAngle: 3.0 }),
      ORBIT,
      V.fromAngle(3.0, r),
      V.fromAngle(-3.0, r),
      SNAP,
    )
    expect(p.sweptAngle).toBeCloseTo(TAU - 6.0, 9)
  })
  it('nets to zero when a wobble goes backwards then forwards again', () => {
    const r = 3e6
    const a = V.fromAngle(0.4, r)
    const b = V.fromAngle(0.1, r)
    let p = advanceProgress(initialProgress(), ORBIT, a, b, SNAP)
    expect(p.sweptAngle).toBeLessThan(0)
    p = advanceProgress(p, ORBIT, b, a, SNAP)
    expect(p.sweptAngle).toBeCloseTo(0, 12)
  })
  it('reaches exactly 2*pi over one full lap', () => {
    expect(sweep(64, 3e6).sweptAngle).toBeCloseTo(TAU, 9)
  })
  it('signs a retrograde lap negative', () => {
    const snap = [HOME]
    const at = (i: number) => V.fromAngle((-TAU * i) / 64, 3e6)
    let p = initialProgress()
    for (let i = 0; i < 64; i++) p = advanceProgress(p, ORBIT, at(i), at(i + 1), snap)
    expect(p.sweptAngle).toBeCloseTo(-TAU, 9)
  })
  it('banks no progress when the ship merely rides along with a moving body', () => {
    const d = 1e4
    const offset = V.vec(3e6, 0)
    let p = initialProgress()
    for (let i = 1; i <= 5; i++) {
      const bodyPrev = V.vec(d * (i - 1), 0)
      const bodyNext = V.vec(d * i, 0)
      p = advanceProgress(p, ORBIT, V.add(bodyPrev, offset), V.add(bodyNext, offset), [
        bodyAt('home', bodyNext),
      ])
    }
    expect(p.sweptAngle).toBeCloseTo(0, 12)
  })
  it('leaves progress alone when the target body is not in the snapshot', () => {
    const p = advanceProgress(initialProgress(), ORBIT, V.vec(3e6, 0), V.vec(0, 3e6), [OTHER])
    expect(p).toEqual(initialProgress())
  })
  it('never mutates the progress it was given', () => {
    const p = initialProgress()
    advanceProgress(p, ORBIT, V.vec(3e6, 0), V.vec(0, 3e6), SNAP)
    expect(p).toEqual({ sweptAngle: 0, gatePassed: false, lastAngle: null })
  })
})

describe('advanceProgress — gate', () => {
  it('registers a crossing', () => {
    const p = advanceProgress(initialProgress(), GATE, V.vec(1.9e7, 0), V.vec(2.1e7, 0), SNAP)
    expect(p.gatePassed).toBe(true)
  })
  it('registers a crossing even when one step tunnels clean past it', () => {
    const p = advanceProgress(initialProgress(), GATE, V.vec(-1e8, 0), V.vec(1e8, 0), SNAP)
    expect(p.gatePassed).toBe(true)
  })
  it('leaves the flag down for a step that misses', () => {
    const p = advanceProgress(initialProgress(), GATE, V.vec(1.9e7, 5e6), V.vec(2.1e7, 5e6), SNAP)
    expect(p.gatePassed).toBe(false)
  })
  it('latches: a later miss cannot un-pass the gate', () => {
    let p = advanceProgress(initialProgress(), GATE, V.vec(1.9e7, 0), V.vec(2.1e7, 0), SNAP)
    p = advanceProgress(p, GATE, V.vec(3e7, 9e6), V.vec(4e7, 9e6), SNAP)
    expect(p.gatePassed).toBe(true)
  })
  it('never mutates the progress it was given', () => {
    const p = initialProgress()
    advanceProgress(p, GATE, V.vec(1.9e7, 0), V.vec(2.1e7, 0), SNAP)
    expect(p.gatePassed).toBe(false)
  })
})

describe('advanceProgress — land', () => {
  it('has nothing to accumulate', () => {
    const p = advanceProgress(progress({ sweptAngle: 1.2 }), LAND, V.vec(0, 0), V.vec(1e7, 0), SNAP)
    expect(p).toEqual(progress({ sweptAngle: 1.2 }))
  })
})

describe('evaluate — land', () => {
  const check = (c: Contact | null, t = 0) =>
    evaluate(LAND, initialProgress(), c, above(0, 0, t), SNAP, ESCAPE_RADIUS, FOREVER)

  it('is still running while the ship is in flight', () => {
    expect(check(null)).toEqual({ kind: 'running' })
  })
  it('wins on a gentle touchdown inside the pad arc', () => {
    expect(check(contactWith('home', 0.1, 250))).toEqual({ kind: 'won' })
  })
  it('wins at exactly the speed limit', () => {
    expect(check(contactWith('home', 0, 300))).toEqual({ kind: 'won' })
  })
  it('wins at exactly the pad edge', () => {
    expect(check(contactWith('home', 0.2, 100))).toEqual({ kind: 'won' })
  })
  it('loses to a hard impact one metre per second over the limit', () => {
    expect(check(contactWith('home', 0, 301))).toEqual({ kind: 'lost', reason: 'hard-impact' })
  })
  it('loses when the touchdown falls just outside the pad arc', () => {
    expect(check(contactWith('home', 0.21, 10))).toEqual({ kind: 'lost', reason: 'hard-impact' })
  })
  it('judges the pad across the +/-pi seam', () => {
    const seam: Objective = { ...LAND, kind: 'land', padCenter: Math.PI }
    const out = evaluate(
      seam,
      initialProgress(),
      contactWith('home', -3.1, 10),
      above(0),
      SNAP,
      ESCAPE_RADIUS,
      FOREVER,
    )
    expect(out).toEqual({ kind: 'won' })
  })
  it('loses to the wrong body even on a perfect gentle touchdown', () => {
    expect(check(contactWith('other', 0, 1))).toEqual({ kind: 'lost', reason: 'wrong-body' })
  })
  it('still wins on the step that runs past the flight budget', () => {
    expect(
      evaluate(
        LAND,
        initialProgress(),
        contactWith('home', 0, 100),
        above(0, 0, 5000),
        SNAP,
        ESCAPE_RADIUS,
        4000,
      ),
    ).toEqual({ kind: 'won' })
  })
})

describe('evaluate — orbit', () => {
  const check = (p: ObjectiveProgress, s: ShipState = above(5e5)) =>
    evaluate(ORBIT, p, null, s, SNAP, ESCAPE_RADIUS, FOREVER)

  it('wins on a full revolution', () => {
    expect(check(progress({ sweptAngle: TAU }))).toEqual({ kind: 'won' })
  })
  it('wins on a full revolution flown the other way round', () => {
    expect(check(progress({ sweptAngle: -TAU }))).toEqual({ kind: 'won' })
  })
  it('does not win on 1.9 pi of sweep', () => {
    expect(check(progress({ sweptAngle: 1.9 * Math.PI }))).toEqual({ kind: 'running' })
  })
  it('wins once a lap accumulated step by step comes round', () => {
    expect(check(sweep(64, 3e6))).toEqual({ kind: 'won' })
    expect(check(sweep(60, 3e6))).toEqual({ kind: 'running' })
  })
  it('loses when the ship drops below the altitude floor', () => {
    expect(check(initialProgress(), above(9e4))).toEqual({ kind: 'lost', reason: 'too-low' })
  })
  it('accepts an altitude exactly on the floor', () => {
    expect(check(initialProgress(), above(1e5))).toEqual({ kind: 'running' })
  })
  it('lets the altitude floor beat a completed lap', () => {
    expect(check(progress({ sweptAngle: TAU }), above(9e4))).toEqual({
      kind: 'lost',
      reason: 'too-low',
    })
  })
  it('loses to a hard impact when it hits the body it was meant to orbit', () => {
    expect(
      evaluate(
        ORBIT,
        initialProgress(),
        contactWith('home', 0, 5),
        above(0),
        SNAP,
        ESCAPE_RADIUS,
        FOREVER,
      ),
    ).toEqual({ kind: 'lost', reason: 'hard-impact' })
  })
  it('loses to the wrong body when it hits something else', () => {
    expect(
      evaluate(
        ORBIT,
        initialProgress(),
        contactWith('other', 0, 5),
        above(5e5),
        SNAP,
        ESCAPE_RADIUS,
        FOREVER,
      ),
    ).toEqual({ kind: 'lost', reason: 'wrong-body' })
  })
})

describe('evaluate — gate', () => {
  const check = (p: ObjectiveProgress, s: ShipState = ship(V.vec(2e7, 0))) =>
    evaluate(GATE, p, null, s, SNAP, ESCAPE_RADIUS, FOREVER)

  it('is running until the gate is flown', () => {
    expect(check(initialProgress())).toEqual({ kind: 'running' })
  })
  it('wins once the gate has been flown', () => {
    expect(check(progress({ gatePassed: true }))).toEqual({ kind: 'won' })
  })
  it('wins on a pass registered at a speed that would tunnel a point test', () => {
    const p = advanceProgress(initialProgress(), GATE, V.vec(-1e8, 0), V.vec(1e8, 0), SNAP)
    expect(check(p, ship(V.vec(1e8, 0)))).toEqual({ kind: 'won' })
  })
  it('loses to any surface it hits on the way', () => {
    expect(
      evaluate(
        GATE,
        initialProgress(),
        contactWith('other', 0, 900),
        ship(V.vec(4e7, 0)),
        SNAP,
        ESCAPE_RADIUS,
        FOREVER,
      ),
    ).toEqual({ kind: 'lost', reason: 'hard-impact' })
  })
})

describe('evaluate — escape', () => {
  const won = progress({ sweptAngle: TAU, gatePassed: true })

  it('loses regardless of objective, even with the win condition already met', () => {
    for (const obj of [LAND, ORBIT, GATE]) {
      const out = evaluate(
        obj,
        won,
        null,
        ship(V.vec(ESCAPE_RADIUS + 1, 0)),
        SNAP,
        ESCAPE_RADIUS,
        FOREVER,
      )
      expect(out).toEqual({ kind: 'lost', reason: 'escaped' })
    }
  })
  it('measures the escape radius from the origin in any direction', () => {
    const p = V.fromAngle(2.2, ESCAPE_RADIUS * 1.01)
    expect(evaluate(GATE, initialProgress(), null, ship(p), SNAP, ESCAPE_RADIUS, FOREVER)).toEqual({
      kind: 'lost',
      reason: 'escaped',
    })
  })
  it('does not fire exactly on the escape radius', () => {
    expect(
      evaluate(
        GATE,
        initialProgress(),
        null,
        ship(V.vec(0, ESCAPE_RADIUS)),
        SNAP,
        ESCAPE_RADIUS,
        FOREVER,
      ),
    ).toEqual({ kind: 'running' })
  })
})

describe('evaluate — timeout', () => {
  it('ends a shot that has resolved nothing before the budget runs out', () => {
    expect(
      evaluate(LAND, initialProgress(), null, above(5e5, 0, 4001), SNAP, ESCAPE_RADIUS, 4000),
    ).toEqual({ kind: 'lost', reason: 'timeout' })
  })
  it('is still running at exactly the budget', () => {
    expect(
      evaluate(LAND, initialProgress(), null, above(5e5, 0, 4000), SNAP, ESCAPE_RADIUS, 4000),
    ).toEqual({ kind: 'running' })
  })
  it('applies to every objective kind', () => {
    for (const obj of [LAND, ORBIT, GATE]) {
      expect(
        evaluate(obj, initialProgress(), null, above(5e5, 0, 9999), SNAP, ESCAPE_RADIUS, 4000),
      ).toEqual({ kind: 'lost', reason: 'timeout' })
    }
  })
  it('lets a lap completed on the final step still win', () => {
    expect(
      evaluate(
        ORBIT,
        progress({ sweptAngle: TAU }),
        null,
        above(5e5, 0, 9999),
        SNAP,
        ESCAPE_RADIUS,
        4000,
      ),
    ).toEqual({ kind: 'won' })
  })
  it('reports escape rather than timeout when both are true', () => {
    expect(
      evaluate(
        LAND,
        initialProgress(),
        null,
        ship(V.vec(ESCAPE_RADIUS * 2, 0), 9999),
        SNAP,
        ESCAPE_RADIUS,
        4000,
      ),
    ).toEqual({ kind: 'lost', reason: 'escaped' })
  })
})
