import type { LevelDef } from '../levels/schema'

/** What the player has achieved on one level. `stars: 0` means seen but not solved. */
export type LevelRecord = {
  stars: 0 | 1 | 2 | 3
  /** Fewest attempts in a winning run, or null before the first win. */
  bestAttempts: number | null
  /** Smallest winning launch speed, m/s, or null before the first win. */
  bestDv: number | null
}

export type Progress = {
  version: 1
  levels: Record<string, LevelRecord>
  settings: { muted: boolean; reducedMotion: boolean }
}

export const PROGRESS_KEY = 'perihelion.progress.v1'

const SCHEMA_VERSION = 1

/** How many levels of chapter N-1 must be solved before chapter N opens. */
const UNLOCK_THRESHOLD = 3

/**
 * `JSON.parse` turns a literal "__proto__" key into an own property; copying it
 * onto a plain object would hit the Object.prototype setter instead. Skipping it
 * is simpler and safer than fighting it.
 */
const FORBIDDEN_KEY = '__proto__'

export function emptyProgress(): Progress {
  return {
    version: SCHEMA_VERSION,
    levels: {},
    settings: { muted: false, reducedMotion: false },
  }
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

function readStars(v: unknown): 0 | 1 | 2 | 3 | null {
  return v === 0 || v === 1 || v === 2 || v === 3 ? v : null
}

/** A best-attempt count: null (never won), or a whole number of attempts. */
function readBestAttempts(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null }
  if (typeof v === 'number' && Number.isInteger(v) && v >= 1) return { ok: true, value: v }
  return { ok: false }
}

/** A best launch speed in m/s: null (never won), or a finite non-negative number. */
function readBestDv(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null }
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return { ok: true, value: v }
  return { ok: false }
}

function readLevelRecord(v: unknown): LevelRecord | null {
  if (!isRecord(v)) return null
  const stars = readStars(v.stars)
  if (stars === null) return null
  const attempts = readBestAttempts(v.bestAttempts)
  if (!attempts.ok) return null
  const dv = readBestDv(v.bestDv)
  if (!dv.ok) return null
  return { stars, bestAttempts: attempts.value, bestDv: dv.value }
}

function readSettings(v: unknown): Progress['settings'] {
  const settings = { muted: false, reducedMotion: false }
  if (!isRecord(v)) return settings
  if (typeof v.muted === 'boolean') settings.muted = v.muted
  if (typeof v.reducedMotion === 'boolean') settings.reducedMotion = v.reducedMotion
  return settings
}

/**
 * Reads persisted progress.
 *
 * Never throws. A missing, unreadable, unparseable, non-object, or
 * version-mismatched blob yields fresh empty progress; a blob that is structurally
 * sound but carries a few malformed level records keeps the records it can read
 * and drops the rest. Losing a star is annoying; a save file that crashes the game
 * on boot is unplayable.
 */
export function loadProgress(store?: Storage): Progress {
  const target = resolveStore(store)
  if (target === null) return emptyProgress()

  let raw: string | null
  try {
    raw = target.getItem(PROGRESS_KEY)
  } catch {
    return emptyProgress()
  }
  if (raw === null) return emptyProgress()

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return emptyProgress()
  }

  if (!isRecord(parsed)) return emptyProgress()
  if (parsed.version !== SCHEMA_VERSION) return emptyProgress()

  const rawLevels = parsed.levels
  if (rawLevels !== undefined && !isRecord(rawLevels)) return emptyProgress()

  const levels: Record<string, LevelRecord> = {}
  if (isRecord(rawLevels)) {
    for (const [id, value] of Object.entries(rawLevels)) {
      if (id === FORBIDDEN_KEY || id === '') continue
      const record = readLevelRecord(value)
      if (record !== null) levels[id] = record
    }
  }

  return { version: SCHEMA_VERSION, levels, settings: readSettings(parsed.settings) }
}

/**
 * Writes progress.
 *
 * A storage that refuses the write (private browsing, quota exhausted) is not
 * allowed to take the game down mid-flight, so failures are swallowed.
 */
export function saveProgress(p: Progress, store?: Storage): void {
  const target = resolveStore(store)
  if (target === null) return
  try {
    target.setItem(PROGRESS_KEY, JSON.stringify(p))
  } catch {
    // Nothing useful to do: the run continues, it just will not be remembered.
  }
}

function recordFor(p: Progress, levelId: string): LevelRecord | undefined {
  return Object.prototype.hasOwnProperty.call(p.levels, levelId) ? p.levels[levelId] : undefined
}

const minOf = (previous: number | null, next: number): number =>
  previous === null ? next : Math.min(previous, next)

/**
 * Folds a win into progress, keeping the best of each axis independently: most
 * stars, fewest attempts, smallest launch dv. Pure — it returns new progress and
 * leaves the input alone.
 */
export function recordWin(
  p: Progress,
  levelId: string,
  stars: 1 | 2 | 3,
  attempts: number,
  dv: number,
): Progress {
  const previous = recordFor(p, levelId)
  const merged: LevelRecord =
    previous === undefined
      ? { stars, bestAttempts: attempts, bestDv: dv }
      : {
          stars: previous.stars > stars ? previous.stars : stars,
          bestAttempts: minOf(previous.bestAttempts, attempts),
          bestDv: minOf(previous.bestDv, dv),
        }

  return {
    version: SCHEMA_VERSION,
    levels: { ...p.levels, [levelId]: merged },
    settings: { ...p.settings },
  }
}

/**
 * Chapter 1 is always open. Chapter N opens once at least three levels of
 * chapter N-1 have been solved (one star or more). Counting is driven by the
 * campaign list, so a stale id in storage can never unlock anything.
 */
export function isChapterUnlocked(
  p: Progress,
  chapter: number,
  levels: readonly LevelDef[],
): boolean {
  if (chapter <= 1) return true
  let solved = 0
  for (const level of levels) {
    if (level.chapter !== chapter - 1) continue
    const record = recordFor(p, level.id)
    if (record !== undefined && record.stars >= 1) solved++
    if (solved >= UNLOCK_THRESHOLD) return true
  }
  return false
}
