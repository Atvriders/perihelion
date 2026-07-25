import { validateUniverse } from './schema'
import type { UniverseDef } from './schema'
import type { Body } from '../physics/types'

/*
 * ─── THE LANTERN CLUSTER ─────────────────────────────────────────────────────
 *
 * One hand-authored data file, imported statically so Vite inlines it into the
 * bundle exactly as the campaign's levels are. Five stars, nineteen planets and
 * thirteen moons in a single coordinate frame:
 *
 *   Lantern  — a steady yellow sun. Cinder burns, Verity is ochre dust, Harbor
 *              is the blue world you start on, and beyond them Cormorant (amber
 *              giant, moons Tallow and Wick) and icy Thimble, whose captured
 *              moon Sable runs the wrong way round.
 *   Ember    — a red dwarf and its cinder-yard: Forge, black Bellows, and the
 *              teal giant Cinnabar with Ashling and Smelt.
 *   Corvus   — blue-white and merciless. Scoured Rook, dusty Quill, and two
 *              giants: Pinion (moon Talon) and Jackdaw (Magpie, retrograde Augur).
 *   Thule    — an orange dwarf keeping a cold archive: Cairn, green-hazed Brume,
 *              ice-giant Hoarfrost (moon Flint) and Longwinter (moon Vigil).
 *   Pale     — a white star over bone-coloured worlds: Ossuary, the ocean world
 *              Saltmarch, and the giant Reliquary with Chalk and Vellum.
 *
 * The compression is deliberate and documented: each star's nearest neighbour is
 * 1.9–2.7e11 m away — planet spacing, not star spacing — so a crossing is a
 * flight rather than a lifetime. Everything *inside* a system is physical,
 * including the rule that a small close-in world simply cannot hold a moon.
 */
import cluster from './cluster.json'

/** How deep a chain of rails may nest before we treat it as a cycle. Mirrors `rails.ts`. */
const MAX_RAIL_DEPTH = 8

/**
 * Validates the imported cluster, or refuses to let the module load.
 *
 * The cluster is written by hand, so it can be wrong in ways the type system
 * cannot see: a rail pointing at a renamed body, two worlds sharing an id, an
 * eccentricity of 1. Checking at load turns each of those from a baffling
 * runtime symptom into one loud error naming the field.
 */
function loadUniverse(raw: unknown, where: string): UniverseDef {
  const result = validateUniverse(raw)
  if (!result.ok) {
    throw new Error(`invalid universe (${where}):\n  ${result.errors.join('\n  ')}`)
  }
  return result.universe
}

/** The explorable cluster. Validated when this module loads. */
export const CLUSTER: UniverseDef = loadUniverse(cluster, 'cluster.json')

const BY_ID: ReadonlyMap<string, Body> = new Map(CLUSTER.bodies.map((b) => [b.id, b]))

/** Looks up a cluster body by id. Undefined for an id that is not in the cluster. */
export function bodyById(id: string): Body | undefined {
  return BY_ID.get(id)
}

/** Walks a body's rail parents up to whatever it ultimately orbits. */
function rootOf(body: Body, byId: ReadonlyMap<string, Body>): Body | undefined {
  let current: Body | undefined = body
  for (let depth = 0; current !== undefined && current.rail !== undefined; depth++) {
    if (depth >= MAX_RAIL_DEPTH) return undefined
    current = byId.get(current.rail.parent)
  }
  return current
}

/**
 * The star at the root of a body's rail chain: a moon resolves through its
 * planet, a planet through itself, and a star is its own answer.
 *
 * Undefined for an unknown id, and for the pathological case of a rail chain
 * that never terminates — the schema rejects both, so neither can reach here
 * from `CLUSTER`, but callers pass arbitrary ids from the UI.
 */
export function starOf(id: string): Body | undefined {
  const body = BY_ID.get(id)
  return body === undefined ? undefined : rootOf(body, BY_ID)
}

/**
 * Groups a universe into star systems, in body order: every railed body is filed
 * under the star its rail chain ends at, moons alongside the planets they orbit.
 *
 * Takes the universe as an argument rather than reading `CLUSTER` so the target
 * list and the tests can group any universe, not only the shipped one.
 */
export function systemsOf(u: UniverseDef): { star: Body; members: Body[] }[] {
  const byId: ReadonlyMap<string, Body> = new Map(u.bodies.map((b) => [b.id, b]))
  const systems = u.bodies
    .filter((b) => b.rail === undefined)
    .map((star) => ({ star, members: [] as Body[] }))
  const index = new Map(systems.map((s) => [s.star.id, s]))

  for (const body of u.bodies) {
    if (body.rail === undefined) continue
    const root = rootOf(body, byId)
    if (root === undefined) continue
    index.get(root.id)?.members.push(body)
  }

  return systems
}
