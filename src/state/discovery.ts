import type { Body } from '../physics/types'

/**
 * Which worlds of the Lantern Cluster the player has seen.
 *
 * Explore mode scores nothing, so this is the whole of its persistent state: an
 * ordered list of body ids, oldest first. It lives under its own key, entirely
 * separate from campaign progress, so exploring can never disturb a star.
 */
export type Discovery = {
  version: 1
  /** Body ids in the order they were first visited. No duplicates. */
  visited: string[]
}

export const DISCOVERY_KEY = 'perihelion.discovery.v1'

const SCHEMA_VERSION = 1

/** A body counts as visited from three of its radii out — see spec §10. */
const VISIT_RADII = 3

export function emptyDiscovery(): Discovery {
  return { version: SCHEMA_VERSION, visited: [] }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Defaults to `globalThis.localStorage`, but stays injectable so tests (and any
 * non-browser runner) need no storage mocking. Returns null when there is no
 * storage at all, which is a perfectly ordinary state, not an error.
 */
function resolveStore(store?: Storage): Storage | null {
  if (store !== undefined) return store
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage
    return ls ?? null
  } catch {
    return null
  }
}

/**
 * Keeps the readable ids and drops the rest, preserving first-seen order and
 * collapsing duplicates an older build might have written.
 */
function readVisited(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  const visited: string[] = []
  for (const entry of v) {
    if (typeof entry !== 'string' || entry === '') continue
    if (seen.has(entry)) continue
    seen.add(entry)
    visited.push(entry)
  }
  return visited
}

/**
 * Reads the persisted discovery log.
 *
 * Never throws. A missing, unreadable, unparseable, non-object or
 * version-mismatched blob yields a fresh empty log; a sound blob carrying a few
 * junk entries keeps the ids it can read and drops the rest. Forgetting a world
 * you can simply fly back to is a small loss; a save file that crashes the game
 * on boot is not.
 */
export function loadDiscovery(store?: Storage): Discovery {
  const target = resolveStore(store)
  if (target === null) return emptyDiscovery()

  let raw: string | null
  try {
    raw = target.getItem(DISCOVERY_KEY)
  } catch {
    return emptyDiscovery()
  }
  if (raw === null) return emptyDiscovery()

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return emptyDiscovery()
  }

  if (!isRecord(parsed)) return emptyDiscovery()
  if (parsed.version !== SCHEMA_VERSION) return emptyDiscovery()

  const rawVisited = parsed.visited
  if (rawVisited !== undefined && !Array.isArray(rawVisited)) return emptyDiscovery()

  return { version: SCHEMA_VERSION, visited: readVisited(rawVisited) }
}

/**
 * Writes the discovery log.
 *
 * Only this key is touched, so campaign progress in the same storage is left
 * exactly as it was. A storage that refuses the write (private browsing, quota
 * exhausted) is not allowed to take the game down mid-flight, so failures are
 * swallowed.
 */
export function saveDiscovery(d: Discovery, store?: Storage): void {
  const target = resolveStore(store)
  if (target === null) return
  try {
    target.setItem(DISCOVERY_KEY, JSON.stringify(d))
  } catch {
    // Nothing useful to do: the flight continues, it just will not be remembered.
  }
}

/**
 * Folds a visit into the log. Pure — it returns a new log and leaves the input
 * alone — idempotent, and order-preserving: a world already in the list stays
 * where it was, so the log always reads oldest-first. An empty id is ignored.
 */
export function markVisited(d: Discovery, bodyId: string): Discovery {
  if (bodyId === '' || d.visited.includes(bodyId)) {
    return { version: SCHEMA_VERSION, visited: [...d.visited] }
  }
  return { version: SCHEMA_VERSION, visited: [...d.visited, bodyId] }
}

/**
 * How close counts as having been there: three radii from the centre, so a
 * close pass discovers a world without demanding a landing.
 */
export function visitRadius(body: Body): number {
  return VISIT_RADII * body.radius
}
