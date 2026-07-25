import { describe, it, expect } from 'vitest'
import { validateUniverse } from './schema'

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

type RawUniverse = {
  id: unknown
  name: unknown
  bodies: RawBody[]
  startBodyId: unknown
  startAngle: unknown
  maxLaunchSpeed: unknown
}

const star = (id: string, name: string, x: number, y: number): RawBody => ({
  id,
  name,
  mass: 1.99e30,
  radius: 6.96e8,
  color: 0xffd27f,
  fixed: { x, y },
})

const planet = (id: string, name: string, parent: string, a = 1.5e10): RawBody => ({
  id,
  name,
  mass: 5.97e24,
  radius: 6.37e6,
  color: 0x2f7fd4,
  atmosphere: 0.6,
  rail: { parent, a, e: 0.02, phase: 0.3 },
})

const moon = (id: string, name: string, parent: string): RawBody => ({
  id,
  name,
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0xbfe6ff,
  rail: { parent, a: 3.84e8, e: 0.05, phase: 1.1 },
})

const good = (): RawUniverse => ({
  id: 'lantern-cluster',
  name: 'The Lantern Cluster',
  bodies: [
    star('lantern', 'Lantern', 0, 0),
    star('ember', 'Ember', 1.9e11, 0.4e11),
    planet('haven', 'Haven', 'lantern'),
    moon('tide', 'Tide', 'haven'),
  ],
  startBodyId: 'haven',
  startAngle: Math.PI / 2,
  maxLaunchSpeed: 12000,
})

/** Asserts the universe is rejected and returns the joined error text for matching. */
function failuresOf(raw: unknown): string {
  const r = validateUniverse(raw)
  expect(r.ok).toBe(false)
  return r.ok ? '' : r.errors.join(' | ')
}

function omit(u: RawUniverse, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...u }
  delete copy[key]
  return copy
}

describe('validateUniverse — acceptance', () => {
  it('accepts a well-formed universe', () => {
    const r = validateUniverse(good())
    expect(r.ok, r.ok ? '' : r.errors.join(' | ')).toBe(true)
  })

  it('carries its fields through, typed', () => {
    const r = validateUniverse(good())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.universe.id).toBe('lantern-cluster')
    expect(r.universe.name).toBe('The Lantern Cluster')
    expect(r.universe.startBodyId).toBe('haven')
    expect(r.universe.startAngle).toBeCloseTo(Math.PI / 2, 12)
    expect(r.universe.maxLaunchSpeed).toBe(12000)
    expect(r.universe.bodies).toHaveLength(4)
    expect(r.universe.bodies[0].fixed).toEqual({ x: 0, y: 0 })
    expect(r.universe.bodies[2].rail?.parent).toBe('lantern')
    expect(r.universe.bodies[2].atmosphere).toBe(0.6)
  })

  it('returns a fresh object rather than the input by reference', () => {
    const u = good()
    const r = validateUniverse(u)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.universe).not.toBe(u)
    expect(r.universe.bodies).not.toBe(u.bodies)
    expect(r.universe.bodies[0]).not.toBe(u.bodies[0])
  })

  it('survives a JSON round trip, which is how the cluster is actually loaded', () => {
    const r = validateUniverse(JSON.parse(JSON.stringify(good())))
    expect(r.ok).toBe(true)
  })

  it('needs no body flagged start: true — a universe starts from startBodyId', () => {
    const u = good()
    expect(u.bodies.some((b) => b.start === true)).toBe(false)
    expect(validateUniverse(u).ok).toBe(true)
  })

  it('accepts several bodies fixed away from the origin — the cluster has four', () => {
    const u = good()
    u.bodies.push(star('corvus', 'Corvus', -2.2e11, 1.1e11))
    u.bodies.push(star('thule', 'Thule', 0.6e11, -2.6e11))
    u.bodies.push(star('pale', 'Pale', -1.4e11, -2.1e11))
    const r = validateUniverse(u)
    expect(r.ok, r.ok ? '' : r.errors.join(' | ')).toBe(true)
  })
})

describe('validateUniverse — top-level shape', () => {
  it('rejects anything that is not an object', () => {
    for (const junk of [null, undefined, 42, 'cluster', [], true]) {
      const r = validateUniverse(junk)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors.length).toBeGreaterThan(0)
    }
  })

  it('collects every error rather than stopping at the first', () => {
    const r = validateUniverse({ id: 'u' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(3)
  })

  it('rejects a missing or empty id', () => {
    expect(failuresOf(omit(good(), 'id'))).toMatch(/id/)
    const u = good()
    u.id = ''
    expect(failuresOf(u)).toMatch(/id/)
  })

  it('rejects a missing or non-string name', () => {
    expect(failuresOf(omit(good(), 'name'))).toMatch(/name/)
    const u = good()
    u.name = 7
    expect(failuresOf(u)).toMatch(/name/)
  })

  it('rejects a non-finite startAngle', () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, 'up', undefined]) {
      const u = good()
      u.startAngle = v
      expect(failuresOf(u)).toMatch(/startAngle/)
    }
  })

  it('rejects maxLaunchSpeed <= 0', () => {
    for (const v of [0, -100]) {
      const u = good()
      u.maxLaunchSpeed = v
      expect(failuresOf(u)).toMatch(/maxLaunchSpeed/)
    }
  })

  it('rejects a non-numeric maxLaunchSpeed', () => {
    const u = good()
    u.maxLaunchSpeed = '12000'
    expect(failuresOf(u)).toMatch(/maxLaunchSpeed/)
  })
})

describe('validateUniverse — startBodyId', () => {
  it('rejects a missing startBodyId, naming the field', () => {
    expect(failuresOf(omit(good(), 'startBodyId'))).toMatch(/startBodyId/)
  })

  it('rejects an empty startBodyId', () => {
    const u = good()
    u.startBodyId = ''
    expect(failuresOf(u)).toMatch(/startBodyId/)
  })

  it('rejects a startBodyId that names no body', () => {
    const u = good()
    u.startBodyId = 'nowhere'
    const errors = failuresOf(u)
    expect(errors).toMatch(/startBodyId/)
    expect(errors).toMatch(/nowhere/)
  })
})

describe('validateUniverse — bodies', () => {
  it('rejects a non-array bodies field', () => {
    const broken: Record<string, unknown> = { ...good(), bodies: 'lantern' }
    expect(failuresOf(broken)).toMatch(/bodies/)
  })

  it('rejects an empty bodies array', () => {
    const u = good()
    u.bodies = []
    expect(failuresOf(u)).toMatch(/bodies/)
  })

  it('rejects a universe with fewer than two bodies', () => {
    const u = good()
    u.bodies = [star('lantern', 'Lantern', 0, 0)]
    u.startBodyId = 'lantern'
    expect(failuresOf(u)).toMatch(/at least/)
  })

  it('rejects a rail pointing at a missing parent — shared body validation is wired in', () => {
    const u = good()
    u.bodies.push(planet('drift', 'Drift', 'nope'))
    expect(failuresOf(u)).toMatch(/parent/)
  })

  it('rejects a body that orbits itself', () => {
    const u = good()
    u.bodies.push(planet('drift', 'Drift', 'drift'))
    expect(failuresOf(u)).toMatch(/parent|itself/)
  })

  it('rejects duplicate body ids', () => {
    const u = good()
    u.bodies.push(planet('haven', 'Haven II', 'lantern', 2e10))
    expect(failuresOf(u)).toMatch(/duplicate/i)
  })

  it('rejects two bodies fixed at the origin', () => {
    const u = good()
    u.bodies.push(star('ghost', 'Ghost', 0, 0))
    expect(failuresOf(u)).toMatch(/origin/)
  })

  it('rejects a universe with no body fixed at the origin', () => {
    const u = good()
    u.bodies[0].fixed = { x: 1e8, y: 0 }
    expect(failuresOf(u)).toMatch(/origin/)
  })

  it('rejects a body with neither fixed nor rail', () => {
    const u = good()
    delete u.bodies[1].fixed
    expect(failuresOf(u)).toMatch(/exactly one of fixed or rail/)
  })

  it('rejects a body with both fixed and rail', () => {
    const u = good()
    u.bodies[1].rail = { parent: 'lantern', a: 1e10, e: 0, phase: 0 }
    expect(failuresOf(u)).toMatch(/exactly one of fixed or rail, not both/)
  })

  it('rejects bad body scalars, reporting the body index', () => {
    const u = good()
    u.bodies[2].mass = 0
    u.bodies[3].color = 'blue'
    const errors = failuresOf(u)
    expect(errors).toMatch(/bodies\[2\]\.mass/)
    expect(errors).toMatch(/bodies\[3\]\.color/)
  })

  it('rejects an eccentricity outside 0 <= e < 1', () => {
    const u = good()
    u.bodies[2].rail = { parent: 'lantern', a: 1.5e10, e: 1.2, phase: 0 }
    expect(failuresOf(u)).toMatch(/rail\.e: eccentricity/)
  })
})
