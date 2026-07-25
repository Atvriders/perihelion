import { validateLevel } from './schema'
import type { LevelDef } from './schema'

/*
 * ─── LEVEL IMPORTS ───────────────────────────────────────────────────────────
 *
 * Static imports, one line per level, deliberately: Vite resolves these at build
 * time and inlines the JSON into the bundle. A directory glob or an `fs` read
 * would work in Node and break in the browser.
 *
 * To add a level: uncomment its import here AND its entry in `CAMPAIGN` below.
 * The two must be uncommented together — `noUnusedLocals` fails the build if an
 * import is left dangling, which is exactly the reminder we want.
 */
import l01 from './l01-first-light.json'
import l02 from './l02-ballistic.json'
import l03 from './l03-the-neighbor.json'
import l04 from './l04-soft-touch.json'
import l05 from './l05-falling-sideways.json'
import l06 from './l06-low-pass.json'
import l07 from './l07-moving-target.json'
import l08 from './l08-threading.json'
import l09 from './l09-the-assist.json'
import l10 from './l10-retrograde.json'
import l11 from './l11-two-bites.json'
import l12 from './l12-escape-velocity.json'
import l13 from './l13-binary.json'
import l14 from './l14-trojan.json'
import l15 from './l15-deep-well.json'
import l16 from './l16-metronome.json'
import l17 from './l17-needle.json'
import l18 from './l18-corridor.json'
import l19 from './l19-cold-approach.json'
import l20 from './l20-perihelion.json'
import sandbox from './sandbox.json'
/* ─── END LEVEL IMPORTS ───────────────────────────────────────────────────── */

/*
 * ─── CAMPAIGN ORDER ──────────────────────────────────────────────────────────
 *
 * This array *is* the campaign: play order, `nextLevel` order, and the order the
 * level-select screen lays out. Chapters must not go backwards.
 */
const CAMPAIGN: readonly unknown[] = [
  l01,
  l02,
  l03,
  l04,
  l05,
  l06,
  l07,
  l08,
  l09,
  l10,
  l11,
  l12,
  l13,
  l14,
  l15,
  l16,
  l17,
  l18,
  l19,
  l20,
]
/* ─── END CAMPAIGN ORDER ──────────────────────────────────────────────────── */

/**
 * Validates one imported level file, or refuses to let the module load.
 *
 * Level data is the one part of this game that is written by hand, so it is the
 * one part that can be wrong in ways the type system cannot see: a rail pointing
 * at a body that was renamed, two levels sharing an id, an eccentricity of 1.
 * Checking at module load turns all of those from a mystifying runtime symptom
 * into one loud error naming the file and the field.
 */
function loadLevel(raw: unknown, where: string): LevelDef {
  const result = validateLevel(raw)
  if (!result.ok) {
    throw new Error(`invalid level (${where}):\n  ${result.errors.join('\n  ')}`)
  }
  return result.level
}

function loadCampaign(raws: readonly unknown[]): LevelDef[] {
  const levels = raws.map((raw, i) => loadLevel(raw, `campaign[${i}]`))

  const seen = new Set<string>()
  let chapter = 0
  for (const level of levels) {
    if (seen.has(level.id)) throw new Error(`duplicate level id: ${level.id}`)
    seen.add(level.id)
    if (level.chapter < chapter) {
      throw new Error(
        `level ${level.id} is chapter ${level.chapter} but follows chapter ${chapter}: ` +
          'the campaign array must be in chapter order',
      )
    }
    chapter = level.chapter
  }

  return levels
}

/** Every campaign level, in play order. Validated when this module loads. */
export const LEVELS: readonly LevelDef[] = loadCampaign(CAMPAIGN)

/**
 * The free-play system: no progression, no lock, no par worth chasing.
 *
 * Deliberately *not* a member of `LEVELS` — it is not part of the campaign, it
 * does not count towards a chapter unlock, and `nextLevel` never walks into it.
 */
export const SANDBOX: LevelDef = loadLevel(sandbox, 'sandbox.json')

const BY_ID: ReadonlyMap<string, LevelDef> = new Map(
  [...LEVELS, SANDBOX].map((level) => [level.id, level]),
)

/** Looks up any playable level by id, the sandbox included. Undefined for a stale id. */
export function levelById(id: string): LevelDef | undefined {
  return BY_ID.get(id)
}

/**
 * The level that follows `id` in the campaign.
 *
 * Undefined at the end of the campaign, for the sandbox, and for an id that is
 * not a level at all — all three mean the same thing to the caller ("no next
 * level"), and the result modal simply drops its `next` button.
 */
export function nextLevel(id: string): LevelDef | undefined {
  const i = LEVELS.findIndex((level) => level.id === id)
  return i < 0 ? undefined : LEVELS[i + 1]
}
