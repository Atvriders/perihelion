import type { Body, Rail } from '../physics/types'
import type { Vec2 } from '../physics/vec2'

/**
 * What a level asks of the player.
 *
 * `land` — touch down inside the pad arc, slowly enough.
 * `orbit` — complete one full revolution about a body without dipping below
 *           `minAltitude`.
 * `gate`  — fly through a disc parked in empty space.
 */
export type Objective =
  | { kind: 'land'; bodyId: string; padCenter: number; padHalfWidth: number; landSpeedLimit: number }
  | { kind: 'orbit'; bodyId: string; revolutions: 1; minAltitude: number }
  | { kind: 'gate'; x: number; y: number; radius: number }

/** A recorded winning launch. The world is always at t = 0 when a shot commits. */
export type LevelSolution = {
  surfaceAngle: number
  velocity: { x: number; y: number }
}

export type LevelDef = {
  id: string
  chapter: 1 | 2 | 3 | 4 | 5
  name: string
  hint: string
  /** At least one; exactly one flagged `start: true`. */
  bodies: Body[]
  /** Suggested surface angle for the camera, radians. */
  startAngle: number
  /** m/s */
  maxLaunchSpeed: number
  /** m from the origin. */
  escapeRadius: number
  /** A shot that neither resolves nor escapes fails as 'timeout'. */
  maxFlightSeconds: number
  timeScaleDefault: 1 | 5 | 25 | 100
  objective: Objective
  parAttempts: number
  /** m/s */
  parDv: number
  solution: LevelSolution | null
}

export type ValidationResult =
  | { ok: true; level: LevelDef }
  | { ok: false; errors: string[] }

type Errors = string[]
type Rec = Record<string, unknown>

const TIME_SCALES = [1, 5, 25, 100] as const
const MAX_COLOR = 0xffffff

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

/**
 * Every reader below returns a usable fallback when the value is bad, having
 * already pushed an error. That keeps the walk going so a single call reports
 * *all* the problems with a level rather than only the first one.
 */

function readText(rec: Rec, key: string, path: string, errors: Errors): string {
  const v = rec[key]
  if (typeof v !== 'string') {
    errors.push(`${path}: expected a string, got ${show(v)}`)
    return ''
  }
  return v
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

function readNonNegative(rec: Rec, key: string, path: string, errors: Errors): number {
  const v = rec[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    errors.push(`${path}: expected a finite number, got ${show(v)}`)
    return 0
  }
  if (v < 0) {
    errors.push(`${path}: must be 0 or greater, got ${v}`)
    return 0
  }
  return v
}

function readVec2(v: unknown, path: string, errors: Errors): Vec2 {
  if (!isRecord(v)) {
    errors.push(`${path}: expected an object with numeric x and y, got ${show(v)}`)
    return { x: 0, y: 0 }
  }
  const x = readNumber(v, 'x', `${path}.x`, errors)
  const y = readNumber(v, 'y', `${path}.y`, errors)
  return { x, y }
}

function readChapter(rec: Rec, errors: Errors): 1 | 2 | 3 | 4 | 5 {
  const v = rec.chapter
  if (v === 1 || v === 2 || v === 3 || v === 4 || v === 5) return v
  errors.push(`chapter: must be an integer from 1 to 5, got ${show(v)}`)
  return 1
}

function readTimeScale(rec: Rec, errors: Errors): 1 | 5 | 25 | 100 {
  const v = rec.timeScaleDefault
  if (v === 1 || v === 5 || v === 25 || v === 100) return v
  errors.push(`timeScaleDefault: must be one of ${TIME_SCALES.join(', ')}, got ${show(v)}`)
  return 1
}

function readColor(rec: Rec, path: string, errors: Errors): number {
  const v = rec.color
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_COLOR) {
    errors.push(`${path}: expected a 0xRRGGBB integer from 0 to ${MAX_COLOR}, got ${show(v)}`)
    return 0
  }
  return v
}

function readAtmosphere(rec: Rec, path: string, errors: Errors): number | undefined {
  const v = rec.atmosphere
  if (v === undefined) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
    errors.push(`${path}: atmosphere must be a number from 0 to 1, got ${show(v)}`)
    return undefined
  }
  return v
}

function readStartFlag(rec: Rec, path: string, errors: Errors): boolean | undefined {
  const v = rec.start
  if (v === undefined) return undefined
  if (typeof v !== 'boolean') {
    errors.push(`${path}: start must be a boolean, got ${show(v)}`)
    return undefined
  }
  return v
}

function readRail(v: unknown, path: string, errors: Errors): Rail {
  if (!isRecord(v)) {
    errors.push(`${path}: rail must be an object, got ${show(v)}`)
    return { parent: '', a: 1, e: 0, phase: 0 }
  }
  const parent = readName(v, 'parent', `${path}.rail.parent`, errors)
  const a = readPositive(v, 'a', `${path}.rail.a`, errors)
  const phase = readNumber(v, 'phase', `${path}.rail.phase`, errors)

  const rawE = v.e
  let e = 0
  if (typeof rawE !== 'number' || !Number.isFinite(rawE)) {
    errors.push(`${path}.rail.e: eccentricity must be a finite number, got ${show(rawE)}`)
  } else if (rawE < 0 || rawE >= 1) {
    errors.push(`${path}.rail.e: eccentricity must satisfy 0 <= e < 1, got ${rawE}`)
  } else {
    e = rawE
  }

  const rawRetro = v.retrograde
  let retrograde: boolean | undefined
  if (rawRetro !== undefined) {
    if (typeof rawRetro !== 'boolean') {
      errors.push(`${path}.rail.retrograde: expected a boolean, got ${show(rawRetro)}`)
    } else {
      retrograde = rawRetro
    }
  }

  return {
    parent,
    a,
    e,
    phase,
    ...(retrograde === undefined ? {} : { retrograde }),
  }
}

function readBody(v: unknown, index: number, errors: Errors): Body | null {
  const path = `bodies[${index}]`
  if (!isRecord(v)) {
    errors.push(`${path}: expected an object, got ${show(v)}`)
    return null
  }

  const id = readName(v, 'id', `${path}.id`, errors)
  const name = readName(v, 'name', `${path}.name`, errors)
  const mass = readPositive(v, 'mass', `${path}.mass`, errors)
  const radius = readPositive(v, 'radius', `${path}.radius`, errors)
  const color = readColor(v, `${path}.color`, errors)
  const atmosphere = readAtmosphere(v, path, errors)
  const start = readStartFlag(v, path, errors)

  const hasFixed = v.fixed !== undefined
  const hasRail = v.rail !== undefined
  if (hasFixed && hasRail) {
    errors.push(`${path}: must have exactly one of fixed or rail, not both`)
  } else if (!hasFixed && !hasRail) {
    errors.push(`${path}: must have exactly one of fixed or rail`)
  }

  const fixed = hasFixed ? readVec2(v.fixed, `${path}.fixed`, errors) : undefined
  const rail = hasRail && !hasFixed ? readRail(v.rail, path, errors) : undefined

  return {
    id,
    name,
    mass,
    radius,
    color,
    ...(atmosphere === undefined ? {} : { atmosphere }),
    ...(start === undefined ? {} : { start }),
    ...(fixed === undefined ? {} : { fixed }),
    ...(rail === undefined ? {} : { rail }),
  }
}

/**
 * Validates a raw body array against the rules every world shares, whatever
 * kind of world it is: each body's own shape, unique ids, exactly one body
 * `fixed` at the origin, and rail parents that actually resolve. Bodies fixed
 * somewhere other than the origin are legal — the explore-mode cluster has four.
 *
 * Campaign-only rules do **not** live here. `validateLevel` still owns
 * "exactly one body with `start: true`", because a `UniverseDef` names its
 * starting world with `startBodyId` instead of a per-body flag.
 *
 * Errors are appended to `errors` rather than thrown, so a caller collects
 * every problem in one pass. Returns `null` when the value is not a usable
 * array at all — an error has already been recorded in that case.
 */
export function validateBodyList(raw: unknown, errors: Errors): Body[] | null {
  if (!Array.isArray(raw)) {
    errors.push(`bodies: expected an array of bodies, got ${show(raw)}`)
    return null
  }
  if (raw.length === 0) {
    errors.push('bodies: must contain at least one body')
    return null
  }

  const bodies: Body[] = []
  for (let i = 0; i < raw.length; i++) {
    const body = readBody(raw[i], i, errors)
    if (body !== null) bodies.push(body)
  }

  const ids = new Set<string>()
  const duplicates = new Set<string>()
  for (const b of bodies) {
    if (b.id === '') continue
    if (ids.has(b.id)) duplicates.add(b.id)
    ids.add(b.id)
  }
  for (const dup of duplicates) {
    errors.push(`bodies: duplicate body id ${show(dup)}`)
  }

  const atOrigin = bodies.filter((b) => b.fixed !== undefined && b.fixed.x === 0 && b.fixed.y === 0)
  if (atOrigin.length !== 1) {
    errors.push(
      `bodies: expected exactly one primary body fixed at the origin (0, 0), found ${atOrigin.length}`,
    )
  }

  for (let i = 0; i < bodies.length; i++) {
    const rail = bodies[i].rail
    if (rail === undefined || rail.parent === '') continue
    if (rail.parent === bodies[i].id) {
      errors.push(`bodies[${i}].rail.parent: a body cannot orbit itself`)
    } else if (!ids.has(rail.parent)) {
      errors.push(`bodies[${i}].rail.parent: no body with id ${show(rail.parent)}`)
    }
  }

  return bodies
}

function readTargetId(v: Rec, bodyIds: ReadonlySet<string>, errors: Errors): string {
  const bodyId = readName(v, 'bodyId', 'objective.bodyId', errors)
  if (bodyId !== '' && !bodyIds.has(bodyId)) {
    errors.push(`objective.bodyId: no body with id ${show(bodyId)}`)
  }
  return bodyId
}

function readObjective(v: unknown, bodyIds: ReadonlySet<string>, errors: Errors): Objective {
  const fallback: Objective = { kind: 'gate', x: 0, y: 0, radius: 1 }
  if (!isRecord(v)) {
    errors.push(`objective: expected an object, got ${show(v)}`)
    return fallback
  }

  switch (v.kind) {
    case 'land': {
      const bodyId = readTargetId(v, bodyIds, errors)
      const padCenter = readNumber(v, 'padCenter', 'objective.padCenter', errors)
      const landSpeedLimit = readPositive(v, 'landSpeedLimit', 'objective.landSpeedLimit', errors)

      const rawWidth = v.padHalfWidth
      let padHalfWidth = 0.1
      if (typeof rawWidth !== 'number' || !Number.isFinite(rawWidth)) {
        errors.push(`objective.padHalfWidth: expected a finite number, got ${show(rawWidth)}`)
      } else if (rawWidth <= 0 || rawWidth > Math.PI) {
        errors.push(`objective.padHalfWidth: must be greater than 0 and at most PI, got ${rawWidth}`)
      } else {
        padHalfWidth = rawWidth
      }

      return { kind: 'land', bodyId, padCenter, padHalfWidth, landSpeedLimit }
    }
    case 'orbit': {
      const bodyId = readTargetId(v, bodyIds, errors)
      const minAltitude = readNonNegative(v, 'minAltitude', 'objective.minAltitude', errors)
      if (v.revolutions !== 1) {
        errors.push(`objective.revolutions: must be exactly 1, got ${show(v.revolutions)}`)
      }
      return { kind: 'orbit', bodyId, revolutions: 1, minAltitude }
    }
    case 'gate': {
      const x = readNumber(v, 'x', 'objective.x', errors)
      const y = readNumber(v, 'y', 'objective.y', errors)
      const radius = readPositive(v, 'radius', 'objective.radius', errors)
      return { kind: 'gate', x, y, radius }
    }
    default:
      errors.push(`objective.kind: must be one of land, orbit, gate; got ${show(v.kind)}`)
      return fallback
  }
}

function readSolution(v: unknown, errors: Errors): LevelSolution | null {
  if (v === null) return null
  if (!isRecord(v)) {
    errors.push(`solution: expected an object or null, got ${show(v)}`)
    return null
  }
  const surfaceAngle = readNumber(v, 'surfaceAngle', 'solution.surfaceAngle', errors)
  const velocity = readVec2(v.velocity, 'solution.velocity', errors)
  return { surfaceAngle, velocity: { x: velocity.x, y: velocity.y } }
}

/**
 * Validates raw (JSON-parsed) level data.
 *
 * Collects every problem it finds instead of throwing on the first, so authoring
 * a level is one round trip rather than twenty. On success the returned `level`
 * is a fresh, fully typed object — never the input by reference.
 */
export function validateLevel(raw: unknown): ValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, errors: [`level: expected an object, got ${show(raw)}`] }
  }

  const errors: Errors = []

  const id = readName(raw, 'id', 'id', errors)
  const chapter = readChapter(raw, errors)
  const name = readName(raw, 'name', 'name', errors)
  const hint = readText(raw, 'hint', 'hint', errors)
  const bodies = validateBodyList(raw.bodies, errors) ?? []

  // Campaign-only: a level launches from a flagged body, a universe does not.
  const starts = bodies.filter((b) => b.start === true)
  if (starts.length !== 1) {
    errors.push(`bodies: expected exactly one body with start: true, found ${starts.length}`)
  }

  const startAngle = readNumber(raw, 'startAngle', 'startAngle', errors)
  const maxLaunchSpeed = readPositive(raw, 'maxLaunchSpeed', 'maxLaunchSpeed', errors)
  const escapeRadius = readPositive(raw, 'escapeRadius', 'escapeRadius', errors)
  const maxFlightSeconds = readPositive(raw, 'maxFlightSeconds', 'maxFlightSeconds', errors)
  const timeScaleDefault = readTimeScale(raw, errors)

  const bodyIds = new Set(bodies.map((b) => b.id).filter((bid) => bid !== ''))
  const objective = readObjective(raw.objective, bodyIds, errors)

  const rawAttempts = raw.parAttempts
  let parAttempts = 1
  if (typeof rawAttempts !== 'number' || !Number.isInteger(rawAttempts) || rawAttempts < 1) {
    errors.push(`parAttempts: must be an integer of 1 or more, got ${show(rawAttempts)}`)
  } else {
    parAttempts = rawAttempts
  }

  const parDv = readPositive(raw, 'parDv', 'parDv', errors)

  const rawSolution = raw.solution
  let solution: LevelSolution | null = null
  if (rawSolution === undefined) {
    errors.push('solution: required — use null for a level whose shot has not been recorded yet')
  } else {
    solution = readSolution(rawSolution, errors)
  }

  if (errors.length > 0) return { ok: false, errors }

  return {
    ok: true,
    level: {
      id,
      chapter,
      name,
      hint,
      bodies,
      startAngle,
      maxLaunchSpeed,
      escapeRadius,
      maxFlightSeconds,
      timeScaleDefault,
      objective,
      parAttempts,
      parDv,
      solution,
    },
  }
}
