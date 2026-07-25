import { describe, it, expect } from 'vitest'
import { CLUSTER, bodyById, starOf, systemsOf } from './index'
import { validateUniverse } from './schema'
import { snapshotAt } from '../physics/rails'
import { THRUST_GENTLE, THRUST_POWERFUL } from '../physics/thrust'
import { G } from '../physics/constants'
import * as V from '../physics/vec2'
import type { Body } from '../physics/types'

/** Surface gravity, m/s^2 — what the engine has to beat to lift off. */
const surfaceGravity = (b: Body): number => (G * b.mass) / (b.radius * b.radius)

/** Surface escape speed, m/s. */
const escapeSpeed = (b: Body): number => Math.sqrt((2 * G * b.mass) / b.radius)

const stars = () => CLUSTER.bodies.filter((b) => b.rail === undefined)
const planets = () =>
  CLUSTER.bodies.filter((b) => b.rail !== undefined && stars().some((s) => s.id === b.rail!.parent))
const moons = () =>
  CLUSTER.bodies.filter((b) => b.rail !== undefined && !stars().some((s) => s.id === b.rail!.parent))

/**
 * The nine world classes of spec §7.1, keyed by the colour that names them.
 * Colour *is* the class in this data, so the authoring rules that talk about
 * "gas giants" or "airless rock" are checked through this table.
 */
const CLASS_OF: ReadonlyMap<number, string> = new Map([
  [0xff6b3d, 'molten'],
  [0x8a7a6b, 'rock'],
  [0xc9a227, 'desert'],
  [0x2f7fd4, 'ocean'],
  [0xbfe6ff, 'ice'],
  [0xd9a05b, 'gas-amber'],
  [0x4fb3a8, 'gas-teal'],
  [0x9fd98a, 'methane'],
  [0x4a4a55, 'basalt'],
])

/** Allowed atmosphere band per class; `null` means the class carries none at all. */
const ATMOSPHERE_OF: ReadonlyMap<string, readonly [number, number] | null> = new Map<
  string,
  readonly [number, number] | null
>([
  ['molten', null],
  ['rock', null],
  ['ice', null],
  ['basalt', null],
  ['desert', [0.15, 0.45]],
  ['methane', [0.15, 0.45]],
  ['ocean', [0.5, 0.9]],
  ['gas-amber', [0.5, 0.9]],
  ['gas-teal', [0.5, 0.9]],
])

/** The five stars exactly as the spec's table fixes them. */
const STAR_TABLE: readonly {
  id: string
  name: string
  color: number
  mass: number
  radius: number
  fixed: { x: number; y: number }
  planets: number
  moons: number
}[] = [
  {
    id: 'lantern',
    name: 'Lantern',
    color: 0xffd27f,
    mass: 1.99e30,
    radius: 6.96e8,
    fixed: { x: 0, y: 0 },
    planets: 5,
    moons: 4,
  },
  {
    id: 'ember',
    name: 'Ember',
    color: 0xff7a5c,
    mass: 4.0e29,
    radius: 2.5e8,
    fixed: { x: 1.9e11, y: 0.4e11 },
    planets: 3,
    moons: 2,
  },
  {
    id: 'corvus',
    name: 'Corvus',
    color: 0xbcd8ff,
    mass: 5.5e30,
    radius: 1.6e9,
    fixed: { x: -2.2e11, y: 1.1e11 },
    planets: 4,
    moons: 3,
  },
  {
    id: 'thule',
    name: 'Thule',
    color: 0xffb066,
    mass: 1.3e30,
    radius: 5.2e8,
    fixed: { x: 0.6e11, y: -2.6e11 },
    planets: 4,
    moons: 2,
  },
  {
    id: 'pale',
    name: 'Pale',
    color: 0xf2f5ff,
    mass: 9.0e29,
    radius: 3.4e8,
    fixed: { x: -1.4e11, y: -2.1e11 },
    planets: 3,
    moons: 2,
  },
]

describe('the Lantern Cluster', () => {
  it('validates', () => {
    const r = validateUniverse(JSON.parse(JSON.stringify(CLUSTER)))
    expect(r.ok, r.ok ? '' : r.errors.join(', ')).toBe(true)
  })

  it('has 5 stars, 19 planets and 13 moons', () => {
    expect(stars()).toHaveLength(5)
    expect(planets()).toHaveLength(19)
    expect(moons()).toHaveLength(13)
    expect(CLUSTER.bodies).toHaveLength(37)
  })

  it('uses unique ids and unique names', () => {
    expect(new Set(CLUSTER.bodies.map((b) => b.id)).size).toBe(37)
    expect(new Set(CLUSTER.bodies.map((b) => b.name)).size).toBe(37)
  })

  it('resolves every rail parent, with every body placed at t=0 and t=1e7', () => {
    for (const t of [0, 1e7]) {
      const snap = snapshotAt(new Map(CLUSTER.bodies.map((b) => [b.id, b])), t)
      expect(snap).toHaveLength(37)
      for (const s of snap) expect(Number.isFinite(V.len(s.pos))).toBe(true)
    }
  })

  it('keeps every moon inside 0.4 of its planet Hill radius', () => {
    for (const m of moons()) {
      const p = bodyById(m.rail!.parent)!
      const s = starOf(p.id)!
      const rHill = p.rail!.a * Math.cbrt(p.mass / (3 * s.mass))
      expect(m.rail!.a, `${m.name} around ${p.name}`).toBeLessThanOrEqual(0.4 * rHill)
    }
  })

  it('keeps each star within 1.9e11..2.7e11 m of its nearest neighbour', () => {
    for (const a of stars()) {
      const d = Math.min(
        ...stars()
          .filter((b) => b.id !== a.id)
          .map((b) => V.dist(a.fixed!, b.fixed!)),
      )
      expect(d, a.name).toBeGreaterThanOrEqual(1.9e11)
      expect(d, a.name).toBeLessThanOrEqual(2.7e11)
    }
  })

  it('shows at least six colour classes, and three per system', () => {
    const colours = new Set(planets().concat(moons()).map((b) => b.color))
    expect(colours.size).toBeGreaterThanOrEqual(6)
    for (const sys of systemsOf(CLUSTER)) {
      expect(new Set(sys.members.map((m) => m.color)).size, sys.star.name).toBeGreaterThanOrEqual(3)
    }
  })

  it('keeps planet and moon orbits in their authored bands', () => {
    for (const p of planets()) {
      expect(p.rail!.a).toBeGreaterThanOrEqual(4e9)
      expect(p.rail!.a).toBeLessThanOrEqual(3e10)
      expect(p.rail!.e).toBeLessThanOrEqual(0.25)
    }
    for (const m of moons()) {
      expect(m.rail!.a).toBeGreaterThanOrEqual(1e8)
      expect(m.rail!.a).toBeLessThanOrEqual(8e8)
      expect(m.rail!.e).toBeLessThanOrEqual(0.1)
    }
  })

  it('starts on a real body', () => {
    expect(bodyById(CLUSTER.startBodyId)).toBeDefined()
  })

  it('walks rail parents up to the star', () => {
    for (const m of moons()) expect(starOf(m.id)!.rail).toBeUndefined()
  })
})

describe('the cluster stars', () => {
  it('matches the spec table exactly', () => {
    for (const want of STAR_TABLE) {
      const star = bodyById(want.id)
      expect(star, want.id).toBeDefined()
      if (star === undefined) continue
      expect(star.name, want.id).toBe(want.name)
      expect(star.color, want.id).toBe(want.color)
      expect(star.mass, want.id).toBe(want.mass)
      expect(star.radius, want.id).toBe(want.radius)
      expect(star.rail, want.id).toBeUndefined()
      expect(star.fixed, want.id).toEqual(want.fixed)
    }
    expect(stars().map((s) => s.id)).toEqual(STAR_TABLE.map((s) => s.id))
  })

  it('gives every system the planet and moon count the spec promises', () => {
    for (const want of STAR_TABLE) {
      const sys = systemsOf(CLUSTER).find((s) => s.star.id === want.id)
      expect(sys, want.id).toBeDefined()
      if (sys === undefined) continue
      const sysPlanets = sys.members.filter((m) => m.rail!.parent === want.id)
      expect(sysPlanets.length, `${want.name} planets`).toBe(want.planets)
      expect(sys.members.length - sysPlanets.length, `${want.name} moons`).toBe(want.moons)
    }
  })

  it('puts exactly one star at the origin and the rest out in the field', () => {
    const atOrigin = stars().filter((s) => s.fixed!.x === 0 && s.fixed!.y === 0)
    expect(atOrigin).toHaveLength(1)
    expect(atOrigin[0].id).toBe('lantern')
    for (const s of stars()) expect(V.len(s.fixed!), s.name).toBeLessThanOrEqual(5e11)
  })
})

describe('cluster world classes', () => {
  it('paints every planet and moon from the nine-class table', () => {
    for (const b of planets().concat(moons())) {
      expect(CLASS_OF.get(b.color), `${b.name} (0x${b.color.toString(16)})`).toBeDefined()
    }
  })

  it('gives gas giants and ocean worlds an atmosphere, and airless worlds none', () => {
    for (const b of planets().concat(moons())) {
      const klass = CLASS_OF.get(b.color)!
      const band = ATMOSPHERE_OF.get(klass)!
      if (band === null) {
        expect(b.atmosphere, `${b.name} (${klass})`).toBeUndefined()
      } else {
        expect(b.atmosphere, `${b.name} (${klass})`).toBeDefined()
        expect(b.atmosphere!, `${b.name} (${klass})`).toBeGreaterThanOrEqual(band[0])
        expect(b.atmosphere!, `${b.name} (${klass})`).toBeLessThanOrEqual(band[1])
      }
    }
  })

  it('uses all nine classes at least once', () => {
    const used = new Set(planets().concat(moons()).map((b) => CLASS_OF.get(b.color)))
    expect(used.size).toBe(9)
  })

  it('keeps planet and moon masses and radii in their authored bands', () => {
    for (const p of planets()) {
      expect(p.mass, p.name).toBeGreaterThanOrEqual(1e23)
      expect(p.mass, p.name).toBeLessThanOrEqual(2e27)
      expect(p.radius, p.name).toBeGreaterThanOrEqual(1.5e6)
      expect(p.radius, p.name).toBeLessThanOrEqual(7.5e7)
    }
    for (const m of moons()) {
      expect(m.mass, m.name).toBeGreaterThanOrEqual(1e21)
      expect(m.mass, m.name).toBeLessThanOrEqual(2e23)
      expect(m.radius, m.name).toBeGreaterThanOrEqual(3e5)
      expect(m.radius, m.name).toBeLessThanOrEqual(2.6e6)
    }
  })
})

describe('cluster orbit hygiene', () => {
  it('never lets two planets of one system cross orbits', () => {
    for (const sys of systemsOf(CLUSTER)) {
      const ordered = sys.members
        .filter((m) => m.rail!.parent === sys.star.id)
        .sort((a, b) => a.rail!.a - b.rail!.a)
      for (let i = 1; i < ordered.length; i++) {
        const inner = ordered[i - 1]
        const outer = ordered[i]
        const apo = inner.rail!.a * (1 + inner.rail!.e)
        const peri = outer.rail!.a * (1 - outer.rail!.e)
        expect(apo, `${inner.name} vs ${outer.name}`).toBeLessThan(peri)
      }
    }
  })

  it('keeps every moon well clear of its planet surface', () => {
    for (const m of moons()) {
      const p = bodyById(m.rail!.parent)!
      const peri = m.rail!.a * (1 - m.rail!.e)
      expect(peri, `${m.name} around ${p.name}`).toBeGreaterThan(3 * p.radius)
    }
  })

  it('keeps two moons of the same planet apart', () => {
    const byParent = new Map<string, Body[]>()
    for (const m of moons()) {
      const list = byParent.get(m.rail!.parent) ?? []
      list.push(m)
      byParent.set(m.rail!.parent, list)
    }
    for (const [parent, list] of byParent) {
      const ordered = [...list].sort((a, b) => a.rail!.a - b.rail!.a)
      for (let i = 1; i < ordered.length; i++) {
        const apo = ordered[i - 1].rail!.a * (1 + ordered[i - 1].rail!.e)
        const peri = ordered[i].rail!.a * (1 - ordered[i].rail!.e)
        expect(peri, `${ordered[i].name} vs ${ordered[i - 1].name} at ${parent}`).toBeGreaterThan(
          apo * 1.2,
        )
      }
    }
  })

  it('gives every railed body a distinct phase within its own parent', () => {
    const byParent = new Map<string, number[]>()
    for (const b of CLUSTER.bodies) {
      if (b.rail === undefined) continue
      const list = byParent.get(b.rail.parent) ?? []
      list.push(b.rail.phase)
      byParent.set(b.rail.parent, list)
    }
    for (const [parent, phases] of byParent) {
      expect(new Set(phases).size, parent).toBe(phases.length)
    }
  })
})

describe('cluster launch configuration', () => {
  it('starts on a temperate world of the Lantern system, straight up', () => {
    const start = bodyById(CLUSTER.startBodyId)!
    expect(start.rail, 'the start world orbits something').toBeDefined()
    expect(starOf(start.id)!.id).toBe('lantern')
    expect(CLASS_OF.get(start.color)).toBe('ocean')
    expect(CLUSTER.startAngle).toBe(Math.PI / 2)
    expect(CLUSTER.maxLaunchSpeed).toBe(12000)
  })

  it('names itself', () => {
    expect(CLUSTER.id).toBe('lantern-cluster')
    expect(CLUSTER.name).toBe('The Lantern Cluster')
  })
})

describe('cluster flyability', () => {
  // Explore mode cannot be failed, but it can be made pointless: a world you
  // cannot lift off again is a trap. These are data guarantees, not physics.
  it('lets the powerful engine leave any world in the cluster', () => {
    for (const b of planets().concat(moons())) {
      expect(surfaceGravity(b), `${b.name} surface gravity`).toBeLessThan(THRUST_POWERFUL)
    }
  })

  it('lets even the gentle engine leave any moon', () => {
    for (const m of moons()) {
      expect(surfaceGravity(m), `${m.name} surface gravity`).toBeLessThan(THRUST_GENTLE)
    }
  })

  it('lets a full-power drag launch escape the start world ballistically', () => {
    const start = bodyById(CLUSTER.startBodyId)!
    expect(escapeSpeed(start)).toBeLessThanOrEqual(CLUSTER.maxLaunchSpeed)
    // ...but only just: a lazy launch is an orbit or a suborbital hop, not an exit.
    expect(escapeSpeed(start)).toBeGreaterThan(0.9 * CLUSTER.maxLaunchSpeed)
  })
})

describe('cluster lookups', () => {
  it('finds every body by id and nothing else', () => {
    for (const b of CLUSTER.bodies) expect(bodyById(b.id)).toBe(b)
    expect(bodyById('no-such-body')).toBeUndefined()
  })

  it('resolves a star to itself and an unknown id to undefined', () => {
    for (const s of stars()) expect(starOf(s.id)).toBe(s)
    expect(starOf('no-such-body')).toBeUndefined()
  })

  it('files every planet and moon under exactly one star', () => {
    const systems = systemsOf(CLUSTER)
    expect(systems).toHaveLength(5)
    const filed = systems.flatMap((s) => s.members)
    expect(filed).toHaveLength(32)
    expect(new Set(filed.map((b) => b.id)).size).toBe(32)
    for (const b of filed) expect(b.rail).toBeDefined()
    for (const sys of systems) {
      for (const m of sys.members) expect(starOf(m.id), m.name).toBe(sys.star)
    }
  })
})
