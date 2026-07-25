import { validateBodyList } from '../levels/schema'
import type { Body } from '../physics/types'

/**
 * One continuous explorable space: many stars, their planets and their moons,
 * all in a single coordinate frame.
 *
 * A universe is deliberately *not* a `LevelDef`. It has no objective, no par
 * and no recorded solution, and it can never be failed — there is no escape
 * radius and no flight time limit here. What it shares with a level is the body
 * list, so that half of the validation is shared code rather than a copy.
 */
export type UniverseDef = {
  id: string
  name: string
  bodies: Body[]
  /** The body the ship starts landed on. Must name a body in `bodies`. */
  startBodyId: string
  /** Surface angle of that starting position, radians. */
  startAngle: number
  /** m/s — the cap on a drag-launch from a surface. */
  maxLaunchSpeed: number
}

export type UniverseValidation =
  | { ok: true; universe: UniverseDef }
  | { ok: false; errors: string[] }

type Errors = string[]
type Rec = Record<string, unknown>

/** A universe with one body is a level; the point here is somewhere to go. */
const MIN_BODIES = 2

function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Renders an arbitrary value for an error message without dumping a whole tree. */
function show(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(v)
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'an array'
  if (typeof v === 'object') return 'an object'
  return String(v)
}

function readName(rec: Rec, key: string, path: string, errors: Errors): string {
  const v = rec[key]
  if (typeof v !== 'string') {
    errors.push(`${path}: expected a string, got ${show(v)}`)
    return ''
  }
  if (v.length === 0) {
    errors.push(`${path}: must not be empty`)
    return ''
  }
  return v
}

function readNumber(rec: Rec, key: string, path: string, errors: Errors): number {
  const v = rec[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    errors.push(`${path}: expected a finite number, got ${show(v)}`)
    return 0
  }
  return v
}

function readPositive(rec: Rec, key: string, path: string, errors: Errors): number {
  const v = rec[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    errors.push(`${path}: expected a finite number, got ${show(v)}`)
    return 1
  }
  if (v <= 0) {
    errors.push(`${path}: must be greater than 0, got ${v}`)
    return 1
  }
  return v
}

/**
 * Validates raw (JSON-parsed) universe data.
 *
 * Like `validateLevel`, it collects every problem it finds instead of throwing
 * on the first, so authoring a 37-body cluster is one round trip rather than
 * thirty-seven. On success the returned `universe` is a fresh, fully typed
 * object — never the input by reference.
 */
export function validateUniverse(raw: unknown): UniverseValidation {
  if (!isRecord(raw)) {
    return { ok: false, errors: [`universe: expected an object, got ${show(raw)}`] }
  }

  const errors: Errors = []

  const id = readName(raw, 'id', 'id', errors)
  const name = readName(raw, 'name', 'name', errors)

  // Shared with the campaign: body shapes, unique ids, one body at the origin,
  // and rail parents that resolve. `null` means the array itself was unusable
  // and has already been reported, so the checks that need it are skipped.
  const list = validateBodyList(raw.bodies, errors)
  const bodies = list ?? []
  if (list !== null && list.length < MIN_BODIES) {
    errors.push(`bodies: a universe needs at least ${MIN_BODIES} bodies, got ${list.length}`)
  }

  const startBodyId = readName(raw, 'startBodyId', 'startBodyId', errors)
  if (list !== null && startBodyId !== '' && !bodies.some((b) => b.id === startBodyId)) {
    errors.push(`startBodyId: no body with id ${show(startBodyId)}`)
  }

  const startAngle = readNumber(raw, 'startAngle', 'startAngle', errors)
  const maxLaunchSpeed = readPositive(raw, 'maxLaunchSpeed', 'maxLaunchSpeed', errors)

  if (errors.length > 0) return { ok: false, errors }

  return {
    ok: true,
    universe: { id, name, bodies, startBodyId, startAngle, maxLaunchSpeed },
  }
}
