import { describe, it, expect } from 'vitest'
import { validateLevel } from './schema'

/**
 * Deliberately loose mirrors of the real shapes: the validator's whole job is to
 * be handed junk, so the fixtures have to be able to hold junk.
 */
type RawBody = {
  id?: unknown
  name?: unknown
  mass?: unknown
  radius?: unknown
  color?: unknown
  atmosphere?: unknown
  start?: unknown
  fixed?: unknown
  rail?: unknown
}

type RawObjective = {
  kind?: unknown
  bodyId?: unknown
  padCenter?: unknown
  padHalfWidth?: unknown
  landSpeedLimit?: unknown
  revolutions?: unknown
  minAltitude?: unknown
  x?: unknown
  y?: unknown
  radius?: unknown
}

type RawLevel = {
  id: unknown
  chapter: unknown
  name: unknown
  hint: unknown
  bodies: RawBody[]
  startAngle: unknown
  maxLaunchSpeed: unknown
  escapeRadius: unknown
  maxFlightSeconds: unknown
  timeScaleDefault: unknown
  objective: RawObjective
  parAttempts: unknown
  parDv: unknown
  solution: unknown
}

const good = (): RawLevel => ({
  id: 'l1',
  chapter: 1,
  name: 'First Light',
  hint: 'Drag to aim.',
  bodies: [
    {
      id: 'home',
      name: 'Home',
      mass: 7.35e22,
      radius: 1.737e6,
      color: 0x8899aa,
      start: true,
      fixed: { x: 0, y: 0 },
    },
  ],
  startAngle: 0,
  maxLaunchSpeed: 2500,
  escapeRadius: 5e8,
  maxFlightSeconds: 86400,
  timeScaleDefault: 1,
  objective: { kind: 'land', bodyId: 'home', padCenter: Math.PI, padHalfWidth: 0.25, landSpeedLimit: 300 },
  parAttempts: 3,
  parDv: 2000,
  solution: null,
})

const moon = (rail: Record<string, unknown>, id = 'moon'): RawBody => ({
  id,
  name: 'Moon',
  mass: 1e20,
  radius: 1e5,
  color: 0xffffff,
  rail,
})

/** Asserts the level is rejected and returns the joined error text for matching. */
function failuresOf(raw: unknown): string {
  const r = validateLevel(raw)
  expect(r.ok).toBe(false)
  return r.ok ? '' : r.errors.join(' | ')
}

function omit(level: RawLevel, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...level }
  delete copy[key]
  return copy
}

describe('validateLevel — acceptance', () => {
  it('accepts a well-formed level', () => {
    const r = validateLevel(good())
    expect(r.ok).toBe(true)
  })

  it('returns the level typed, with its fields carried through', () => {
    const r = validateLevel(good())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.level.id).toBe('l1')
    expect(r.level.chapter).toBe(1)
    expect(r.level.maxFlightSeconds).toBe(86400)
    expect(r.level.bodies).toHaveLength(1)
    expect(r.level.bodies[0].fixed).toEqual({ x: 0, y: 0 })
    expect(r.level.bodies[0].start).toBe(true)
    expect(r.level.objective.kind).toBe('land')
    if (r.level.objective.kind === 'land') {
      expect(r.level.objective.landSpeedLimit).toBe(300)
    }
    expect(r.level.solution).toBeNull()
  })

  it('accepts an orbit objective', () => {
    const l = good()
    l.objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 1e5 }
    const r = validateLevel(l)
    expect(r.ok).toBe(true)
    if (r.ok && r.level.objective.kind === 'orbit') {
      expect(r.level.objective.minAltitude).toBe(1e5)
    }
  })

  it('accepts a gate objective, which needs no bodyId', () => {
    const l = good()
    l.objective = { kind: 'gate', x: 1.2e8, y: -3e7, radius: 2e6 }
    const r = validateLevel(l)
    expect(r.ok).toBe(true)
    if (r.ok && r.level.objective.kind === 'gate') {
      expect(r.level.objective.radius).toBe(2e6)
    }
  })

  it('accepts a body on a rail around an existing parent', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'home', a: 3.84e8, e: 0.05, phase: 1.1, retrograde: true }))
    const r = validateLevel(l)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.level.bodies[1].rail?.parent).toBe('home')
  })

  it('accepts the optional atmosphere at the ends of its range', () => {
    for (const a of [0, 0.5, 1]) {
      const l = good()
      l.bodies[0].atmosphere = a
      expect(validateLevel(l).ok).toBe(true)
    }
  })

  it('accepts a recorded solution', () => {
    const l = good()
    l.solution = { surfaceAngle: 0.75, velocity: { x: 1200, y: -340.5 } }
    const r = validateLevel(l)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.level.solution).toEqual({ surfaceAngle: 0.75, velocity: { x: 1200, y: -340.5 } })
  })

  it('accepts every legal time-scale default', () => {
    for (const ts of [1, 5, 25, 100]) {
      const l = good()
      l.timeScaleDefault = ts
      expect(validateLevel(l).ok).toBe(true)
    }
  })

  it('accepts every legal chapter', () => {
    for (const c of [1, 2, 3, 4, 5]) {
      const l = good()
      l.chapter = c
      expect(validateLevel(l).ok).toBe(true)
    }
  })

  it('returns a fresh object rather than the input by reference', () => {
    const l = good()
    const r = validateLevel(l)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.level).not.toBe(l)
    expect(r.level.bodies).not.toBe(l.bodies)
    expect(r.level.bodies[0]).not.toBe(l.bodies[0])
    expect(r.level.objective).not.toBe(l.objective)
  })

  it('survives a JSON round trip, which is how levels are actually loaded', () => {
    const r = validateLevel(JSON.parse(JSON.stringify(good())))
    expect(r.ok).toBe(true)
  })
})

describe('validateLevel — top-level shape', () => {
  it('rejects anything that is not an object', () => {
    for (const junk of [null, undefined, 42, 'level', [], true]) {
      const r = validateLevel(junk)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors.length).toBeGreaterThan(0)
    }
  })

  it('collects every error rather than stopping at the first', () => {
    const r = validateLevel({ id: 'x' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(3)
  })

  it('rejects a missing or empty id', () => {
    expect(failuresOf(omit(good(), 'id'))).toMatch(/id/)
    const l = good()
    l.id = ''
    expect(failuresOf(l)).toMatch(/id/)
  })

  it('rejects a non-string name', () => {
    const l = good()
    l.name = 7
    expect(failuresOf(l)).toMatch(/name/)
  })

  it('rejects a missing hint', () => {
    expect(failuresOf(omit(good(), 'hint'))).toMatch(/hint/)
  })

  it('rejects a chapter outside 1..5', () => {
    for (const c of [0, 6, 2.5, '3', null]) {
      const l = good()
      l.chapter = c
      expect(failuresOf(l)).toMatch(/chapter/)
    }
  })

  it('rejects a non-finite startAngle', () => {
    const l = good()
    l.startAngle = Number.NaN
    expect(failuresOf(l)).toMatch(/startAngle/)
  })

  it('rejects maxLaunchSpeed <= 0', () => {
    for (const v of [0, -100]) {
      const l = good()
      l.maxLaunchSpeed = v
      expect(failuresOf(l)).toMatch(/maxLaunchSpeed/)
    }
  })

  it('rejects escapeRadius <= 0', () => {
    const l = good()
    l.escapeRadius = 0
    expect(failuresOf(l)).toMatch(/escapeRadius/)
  })

  it('requires maxFlightSeconds to be present', () => {
    expect(failuresOf(omit(good(), 'maxFlightSeconds'))).toMatch(/maxFlightSeconds/)
  })

  it('rejects maxFlightSeconds <= 0', () => {
    for (const v of [0, -1]) {
      const l = good()
      l.maxFlightSeconds = v
      expect(failuresOf(l)).toMatch(/maxFlightSeconds/)
    }
  })

  it('rejects a timeScaleDefault outside the preset set', () => {
    for (const ts of [2, 50, 0, '1']) {
      const l = good()
      l.timeScaleDefault = ts
      expect(failuresOf(l)).toMatch(/timeScaleDefault/)
    }
  })

  it('rejects parAttempts below 1 or non-integer', () => {
    for (const v of [0, -2, 1.5]) {
      const l = good()
      l.parAttempts = v
      expect(failuresOf(l)).toMatch(/parAttempts/)
    }
  })

  it('rejects parDv <= 0', () => {
    const l = good()
    l.parDv = 0
    expect(failuresOf(l)).toMatch(/parDv/)
  })
})

describe('validateLevel — bodies', () => {
  it('rejects a non-array bodies field', () => {
    const l = good()
    const broken: Record<string, unknown> = { ...l, bodies: 'home' }
    expect(failuresOf(broken)).toMatch(/bodies/)
  })

  it('rejects an empty bodies array', () => {
    const l = good()
    l.bodies = []
    expect(failuresOf(l)).toMatch(/bodies/)
  })

  it('rejects a body that is not an object', () => {
    const l = good()
    const broken: Record<string, unknown> = { ...l, bodies: [42] }
    expect(failuresOf(broken)).toMatch(/bodies\[0\]/)
  })

  it('rejects a level with no start body', () => {
    const l = good()
    delete l.bodies[0].start
    expect(failuresOf(l)).toMatch(/start/)
  })

  it('rejects a level with two start bodies', () => {
    const l = good()
    const second = moon({ parent: 'home', a: 3.84e8, e: 0, phase: 0 })
    second.start = true
    l.bodies.push(second)
    expect(failuresOf(l)).toMatch(/start/)
  })

  it('rejects a non-boolean start flag', () => {
    const l = good()
    l.bodies[0].start = 'yes'
    expect(failuresOf(l)).toMatch(/start/)
  })

  it('rejects duplicate body ids', () => {
    const l = good()
    l.bodies.push({
      id: 'home',
      name: 'Twin',
      mass: 1e22,
      radius: 1e6,
      color: 0,
      fixed: { x: 1e8, y: 0 },
    })
    expect(failuresOf(l)).toMatch(/duplicate/i)
  })

  it('rejects a body with a missing id or name', () => {
    const l = good()
    delete l.bodies[0].id
    expect(failuresOf(l)).toMatch(/bodies\[0\]\.id/)
    const m = good()
    delete m.bodies[0].name
    expect(failuresOf(m)).toMatch(/bodies\[0\]\.name/)
  })

  it('rejects mass <= 0', () => {
    for (const v of [0, -1e22]) {
      const l = good()
      l.bodies[0].mass = v
      expect(failuresOf(l)).toMatch(/mass/)
    }
  })

  it('rejects radius <= 0', () => {
    const l = good()
    l.bodies[0].radius = 0
    expect(failuresOf(l)).toMatch(/radius/)
  })

  it('rejects a color that is not a 24-bit integer', () => {
    for (const c of [-1, 0x1000000, 1.5, 'red']) {
      const l = good()
      l.bodies[0].color = c
      expect(failuresOf(l)).toMatch(/color/)
    }
  })

  it('rejects an atmosphere outside 0..1', () => {
    for (const a of [-0.1, 1.4, 'thick']) {
      const l = good()
      l.bodies[0].atmosphere = a
      expect(failuresOf(l)).toMatch(/atmosphere/)
    }
  })

  it('rejects a body with both fixed and rail', () => {
    const l = good()
    l.bodies[0].rail = { parent: 'home', a: 1e8, e: 0, phase: 0 }
    expect(failuresOf(l)).toMatch(/exactly one of fixed or rail, not both/)
  })

  it('rejects a body with neither fixed nor rail', () => {
    const l = good()
    delete l.bodies[0].fixed
    expect(failuresOf(l)).toMatch(/bodies\[0\]: must have exactly one of fixed or rail/)
  })

  it('rejects a fixed position that is not a numeric pair', () => {
    const l = good()
    l.bodies[0].fixed = { x: 0 }
    expect(failuresOf(l)).toMatch(/fixed/)
  })

  it('rejects a rail pointing at a missing parent', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'nope', a: 1e8, e: 0, phase: 0 }))
    expect(failuresOf(l)).toMatch(/parent/)
  })

  it('rejects a body that orbits itself', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'moon', a: 1e8, e: 0, phase: 0 }))
    expect(failuresOf(l)).toMatch(/parent|itself/)
  })

  it('rejects e >= 1', () => {
    for (const e of [1, 1.4]) {
      const l = good()
      l.bodies.push(moon({ parent: 'home', a: 1e8, e, phase: 0 }))
      expect(failuresOf(l)).toMatch(/rail\.e: eccentricity/)
    }
  })

  it('rejects a non-numeric eccentricity', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'home', a: 1e8, e: 'round', phase: 0 }))
    expect(failuresOf(l)).toMatch(/rail\.e: eccentricity/)
  })

  it('rejects a negative eccentricity', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'home', a: 1e8, e: -0.2, phase: 0 }))
    expect(failuresOf(l)).toMatch(/rail\.e: eccentricity/)
  })

  it('rejects a semi-major axis <= 0', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'home', a: 0, e: 0, phase: 0 }))
    expect(failuresOf(l)).toMatch(/rail\.a/)
  })

  it('rejects a non-finite rail phase', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'home', a: 1e8, e: 0, phase: Number.POSITIVE_INFINITY }))
    expect(failuresOf(l)).toMatch(/phase/)
  })

  it('rejects a non-boolean retrograde flag', () => {
    const l = good()
    l.bodies.push(moon({ parent: 'home', a: 1e8, e: 0, phase: 0, retrograde: 'yes' }))
    expect(failuresOf(l)).toMatch(/retrograde/)
  })

  it('rejects a rail that is not an object', () => {
    const l = good()
    const body: RawBody = { id: 'm', name: 'M', mass: 1e20, radius: 1e5, color: 0, rail: 5 }
    l.bodies.push(body)
    expect(failuresOf(l)).toMatch(/rail/)
  })

  it('rejects a level with no body fixed at the origin', () => {
    const l = good()
    l.bodies[0].fixed = { x: 1e8, y: 0 }
    expect(failuresOf(l)).toMatch(/origin/)
  })

  it('rejects a level with two bodies fixed at the origin', () => {
    const l = good()
    l.bodies.push({
      id: 'ghost',
      name: 'Ghost',
      mass: 1e22,
      radius: 1e6,
      color: 0,
      fixed: { x: 0, y: 0 },
    })
    expect(failuresOf(l)).toMatch(/origin/)
  })
})

describe('validateLevel — objective', () => {
  it('rejects a missing objective', () => {
    expect(failuresOf(omit(good(), 'objective'))).toMatch(/objective/)
  })

  it('rejects an unknown objective kind', () => {
    const l = good()
    l.objective = { kind: 'rendezvous', bodyId: 'home' }
    expect(failuresOf(l)).toMatch(/kind/)
  })

  it('rejects a land objective naming a body that does not exist', () => {
    const l = good()
    l.objective.bodyId = 'nope'
    expect(failuresOf(l)).toMatch(/bodyId/)
  })

  it('rejects an orbit objective naming a body that does not exist', () => {
    const l = good()
    l.objective = { kind: 'orbit', bodyId: 'nope', revolutions: 1, minAltitude: 0 }
    expect(failuresOf(l)).toMatch(/bodyId/)
  })

  it('rejects padHalfWidth outside (0, pi]', () => {
    for (const w of [0, -0.2, Math.PI + 0.01]) {
      const l = good()
      l.objective.padHalfWidth = w
      expect(failuresOf(l)).toMatch(/padHalfWidth/)
    }
  })

  it('accepts padHalfWidth of exactly pi', () => {
    const l = good()
    l.objective.padHalfWidth = Math.PI
    expect(validateLevel(l).ok).toBe(true)
  })

  it('rejects a non-finite padCenter', () => {
    const l = good()
    l.objective.padCenter = 'north'
    expect(failuresOf(l)).toMatch(/padCenter/)
  })

  it('rejects landSpeedLimit <= 0', () => {
    const l = good()
    l.objective.landSpeedLimit = 0
    expect(failuresOf(l)).toMatch(/landSpeedLimit/)
  })

  it('rejects orbit revolutions other than 1', () => {
    for (const rev of [0, 2, '1']) {
      const l = good()
      l.objective = { kind: 'orbit', bodyId: 'home', revolutions: rev, minAltitude: 0 }
      expect(failuresOf(l)).toMatch(/revolutions/)
    }
  })

  it('rejects a negative minAltitude but accepts zero', () => {
    const bad = good()
    bad.objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: -1 }
    expect(failuresOf(bad)).toMatch(/minAltitude/)
    const ok = good()
    ok.objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 0 }
    expect(validateLevel(ok).ok).toBe(true)
  })

  it('rejects a gate radius <= 0', () => {
    const l = good()
    l.objective = { kind: 'gate', x: 1e8, y: 0, radius: 0 }
    expect(failuresOf(l)).toMatch(/radius/)
  })

  it('rejects a gate with non-finite coordinates', () => {
    const l = good()
    l.objective = { kind: 'gate', x: Number.NaN, y: null, radius: 1e6 }
    const errors = failuresOf(l)
    expect(errors).toMatch(/objective\.x/)
    expect(errors).toMatch(/objective\.y/)
  })
})

describe('validateLevel — solution', () => {
  it('requires the solution key to be present', () => {
    expect(failuresOf(omit(good(), 'solution'))).toMatch(/solution/)
    const l = good()
    l.solution = undefined
    expect(failuresOf(l)).toMatch(/solution/)
  })

  it('rejects a solution that is not an object', () => {
    const l = good()
    l.solution = 1200
    expect(failuresOf(l)).toMatch(/solution/)
  })

  it('rejects a solution missing its velocity', () => {
    const l = good()
    l.solution = { surfaceAngle: 0.5 }
    expect(failuresOf(l)).toMatch(/velocity/)
  })

  it('rejects a solution with a non-finite surfaceAngle', () => {
    const l = good()
    l.solution = { surfaceAngle: 'up', velocity: { x: 1, y: 1 } }
    expect(failuresOf(l)).toMatch(/surfaceAngle/)
  })

  it('rejects a solution velocity with non-numeric components', () => {
    const l = good()
    l.solution = { surfaceAngle: 0.5, velocity: { x: '1200', y: 0 } }
    expect(failuresOf(l)).toMatch(/velocity\.x/)
  })
})
