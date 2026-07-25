/**
 * The headless launch-space solver.
 *
 * A level is only "complete" if somebody can beat it, and the only honest way to
 * know that is to fly it. This script searches a level's launch space, finds the
 * cheapest shot that wins, replays that shot end to end to prove it, and writes
 * it back into the level's JSON as `solution`. `src/levels/levels.test.ts` then
 * replays every recorded solution in CI, so solvability is a fact the test suite
 * checks rather than a claim the author makes.
 *
 * Usage:
 *
 *   npx tsx scripts/solve.ts                        every campaign level
 *   npx tsx scripts/solve.ts l01-first-light        one level (id or file stem)
 *   npx tsx scripts/solve.ts l05-... l06-...        several
 *   npx tsx scripts/solve.ts --help
 *
 * Options:
 *
 *   --arc <radians>   Restrict launch points to `startAngle ± radians` instead of
 *                     the whole surface. Levels that land on the body you took off
 *                     from are otherwise won trivially by hopping straight up from
 *                     inside the pad — that shot is legal, it is just not the shot
 *                     the level is about. Use this to record a real arc.
 *   --cap <steps>     Per-candidate integration budget. Defaults to the level's
 *                     own `maxFlightSeconds / SIM_DT`, so a shot the game would
 *                     accept is a shot the solver can find. Lower it for a fast
 *                     shallow sweep — but a cap below a level's real flight time
 *                     cuts winners off mid-flight and reports them as losses.
 *   --full            Disable the dv-domination prune and evaluate the entire
 *                     coarse grid. Slower; gives an honest census of how many
 *                     shots in the grid win.
 *   --force           In all-levels mode, re-solve levels that already have a
 *                     recorded solution instead of leaving them alone.
 *   --dry-run         Search and report, but leave the JSON alone.
 *
 * Naming a level always solves it. Solving *all* levels skips the ones that are
 * already recorded, so running this after adding one level does not quietly
 * replace nineteen shots that were tuned with different options.
 *
 * The search is a progressive grid — a dense sweep of launch space is billions of
 * integration steps and would never finish:
 *
 *   1. Coarse: 24 surface angles x 48 launch directions x 12 speeds = 13 824
 *      candidate shots. Each is flown with `World`, the same class the game and
 *      the proof test use, so a win here is a win there. A candidate is abandoned
 *      the instant it registers a loss, which is what makes this tractable: most
 *      shots are dead within a few hundred steps.
 *   2. Refine: take the best 8 winners and re-sample a +/-1-cell neighbourhood at
 *      3x resolution around each; repeat for 3 rounds, the cell shrinking by 3x
 *      each time.
 *
 * "Best" is the fewest metres per second of dv, tie-broken by the shortest flight.
 * Because dv *is* the launch speed, any candidate faster than the best winner so
 * far is already beaten and is skipped without being flown — and the shots that
 * cost the most to simulate are exactly the fast ones that never come down inside
 * the budget. Speeds are therefore walked in ascending order.
 *
 * Deterministic from end to end: a fixed grid, no RNG, no clock. The same level
 * file always yields the same solution.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

import { SIM_DT } from '../src/physics/constants'
import * as V from '../src/physics/vec2'
import type { Vec2 } from '../src/physics/vec2'
import { validateLevel } from '../src/levels/schema'
import type { LevelDef } from '../src/levels/schema'
import { MAX_OFF_NORMAL } from '../src/sim/launch'
import { World } from '../src/sim/world'

const TAU = Math.PI * 2

/** The nominal coarse grid, as specified by the plan. */
const COARSE_ANGLES = 24
const COARSE_DIRECTIONS = 48
const COARSE_SPEEDS = 12
const COARSE_GRID = COARSE_ANGLES * COARSE_DIRECTIONS * COARSE_SPEEDS

const REFINE_ROUNDS = 3
const REFINE_KEEP = 8
const REFINE_SUBDIVISION = 3

/**
 * Runaway guard on integration steps per candidate.
 *
 * By default a candidate gets the level's own `maxFlightSeconds` budget, so the
 * solver can find a shot on any level the game itself would accept. This ceiling
 * only exists so a level authored with an absurd flight limit cannot wedge the
 * search. `--cap` overrides it downward when you want a fast, shallow sweep.
 *
 * The earlier fixed 20 000 (5 000 s of flight) silently made long-transfer
 * levels look unsolvable: l11-two-bites wins take 48k-148k steps, so every
 * winning candidate was cut off mid-flight and reported as a loss.
 */
const DEFAULT_STEP_CAP = 200_000

/** Two launch speeds closer than this are the same shot as far as dv is concerned. */
const DV_TIE = 1e-9

/** Replaying in chunks, exactly as `levels.test.ts` does. */
const REPLAY_CHUNK = 200

const LEVELS_DIR = decodeURIComponent(new URL('../src/levels/', import.meta.url).pathname)

/** A level that is scenery rather than a challenge; skipped unless named outright. */
const SANDBOX_ID = 'sandbox'

// ---------------------------------------------------------------------------
// Launch space
// ---------------------------------------------------------------------------

/**
 * One shot, in the coordinates a level's `solution` is recorded in.
 *
 * `offset` is the launch direction measured from the outward surface normal, so
 * zero is straight up and `±MAX_OFF_NORMAL` is as flat as the game's own drag
 * clamp allows. Keeping the search in this frame means every candidate it tries
 * is a shot a player could actually have dragged out.
 */
type Candidate = { surfaceAngle: number; offset: number; speed: number }

/** A candidate that won, with the flight time it took to do it. */
type Shot = Candidate & { flightSeconds: number }

function velocityOf(c: Candidate): Vec2 {
  return V.fromAngle(c.surfaceAngle + c.offset, c.speed)
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

/** Wrap to (-pi, pi], so the same launch point always has the same key. */
function wrapAngle(x: number): number {
  return x - TAU * Math.floor((x + Math.PI) / TAU)
}

/** Fewest dv wins; a tie goes to the shorter flight. */
function better(a: Shot, b: Shot | null): boolean {
  if (b === null) return true
  if (a.speed < b.speed - DV_TIE) return true
  if (b.speed < a.speed - DV_TIE) return false
  return a.flightSeconds < b.flightSeconds
}

function rank(a: Shot, b: Shot): number {
  if (Math.abs(a.speed - b.speed) > DV_TIE) return a.speed - b.speed
  return a.flightSeconds - b.flightSeconds
}

/** Quantised identity, so overlapping refinement neighbourhoods are only flown once. */
function keyOf(c: Candidate): string {
  return `${Math.round(c.surfaceAngle * 1e9)}|${Math.round(c.offset * 1e9)}|${Math.round(c.speed * 1e6)}`
}

/**
 * Flies one candidate and reports it only if it wins.
 *
 * `World.step` stops the moment the shot resolves, so a losing candidate costs
 * only the steps it survived — the bail-out that keeps a 13 824-shot sweep to
 * minutes rather than hours.
 */
function fly(level: LevelDef, c: Candidate, maxSteps: number): Shot | null {
  const world = new World(level)
  world.launch(c.surfaceAngle, velocityOf(c))
  world.step(maxSteps)
  if (world.phase !== 'won') return null
  return { ...c, flightSeconds: world.snapshot().t }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

type SolveOptions = {
  /** Half-width of the permitted launch arc about `startAngle`, or null for all of it. */
  arc: number | null
  full: boolean
  stepCap: number
}

type SearchState = {
  best: Shot | null
  winners: Shot[]
  evaluated: number
  seen: Set<string>
}

type SearchReport = {
  best: Shot | null
  winners: number
  evaluated: number
  grid: number
  maxSteps: number
}

function consider(level: LevelDef, state: SearchState, c: Candidate, opts: SolveOptions, maxSteps: number): void {
  if (!(c.speed > 0) || c.speed > level.maxLaunchSpeed) return
  // dv is the launch speed, so anything faster than the best winner is already
  // beaten. Skipping it unflown is the single biggest saving in the search.
  if (!opts.full && state.best !== null && c.speed > state.best.speed + DV_TIE) return

  const k = keyOf(c)
  if (state.seen.has(k)) return
  state.seen.add(k)
  state.evaluated += 1

  const shot = fly(level, c, maxSteps)
  if (shot === null) return

  state.winners.push(shot)
  if (better(shot, state.best)) state.best = shot
}

function search(level: LevelDef, opts: SolveOptions): SearchReport {
  const maxSteps = Math.max(1, Math.min(Math.floor(level.maxFlightSeconds / SIM_DT), opts.stepCap))

  // An arc of pi or more is the whole surface; treat it as unrestricted so the
  // grid has no duplicated endpoint.
  const arc = opts.arc !== null && opts.arc < Math.PI ? opts.arc : null

  const angles: number[] = []
  let cellAngle: number
  if (arc === null) {
    for (let i = 0; i < COARSE_ANGLES; i++) angles.push(wrapAngle((TAU * i) / COARSE_ANGLES))
    cellAngle = TAU / COARSE_ANGLES
  } else {
    for (let i = 0; i < COARSE_ANGLES; i++) {
      angles.push(level.startAngle - arc + (2 * arc * i) / (COARSE_ANGLES - 1))
    }
    cellAngle = (2 * arc) / (COARSE_ANGLES - 1)
  }

  const offsets: number[] = []
  for (let j = 0; j < COARSE_DIRECTIONS; j++) {
    offsets.push(-MAX_OFF_NORMAL + (2 * MAX_OFF_NORMAL * j) / (COARSE_DIRECTIONS - 1))
  }
  const cellOffset = (2 * MAX_OFF_NORMAL) / (COARSE_DIRECTIONS - 1)

  const speeds: number[] = []
  for (let k = 0; k < COARSE_SPEEDS; k++) {
    speeds.push((level.maxLaunchSpeed * (k + 1)) / COARSE_SPEEDS)
  }
  const cellSpeed = level.maxLaunchSpeed / COARSE_SPEEDS

  const state: SearchState = { best: null, winners: [], evaluated: 0, seen: new Set<string>() }

  // Coarse sweep, cheapest shots first.
  for (const speed of speeds) {
    if (!opts.full && state.best !== null && speed > state.best.speed + DV_TIE) break
    for (const surfaceAngle of angles) {
      for (const offset of offsets) {
        consider(level, state, { surfaceAngle, offset, speed }, opts, maxSteps)
      }
    }
  }

  // Refinement: three rounds, each tightening around the best winners so far.
  let stepAngle = cellAngle
  let stepOffset = cellOffset
  let stepSpeed = cellSpeed
  const lo = arc === null ? 0 : level.startAngle - arc
  const hi = arc === null ? 0 : level.startAngle + arc

  for (let round = 0; round < REFINE_ROUNDS && state.winners.length > 0; round++) {
    const seeds = state.winners.slice().sort(rank).slice(0, REFINE_KEEP)
    const sa = stepAngle / REFINE_SUBDIVISION
    const so = stepOffset / REFINE_SUBDIVISION
    const ss = stepSpeed / REFINE_SUBDIVISION

    for (const seed of seeds) {
      for (let ia = -REFINE_SUBDIVISION; ia <= REFINE_SUBDIVISION; ia++) {
        for (let io = -REFINE_SUBDIVISION; io <= REFINE_SUBDIVISION; io++) {
          for (let is = -REFINE_SUBDIVISION; is <= REFINE_SUBDIVISION; is++) {
            const raw = seed.surfaceAngle + ia * sa
            consider(
              level,
              state,
              {
                surfaceAngle: arc === null ? wrapAngle(raw) : clamp(raw, lo, hi),
                offset: clamp(seed.offset + io * so, -MAX_OFF_NORMAL, MAX_OFF_NORMAL),
                speed: seed.speed + is * ss,
              },
              opts,
              maxSteps,
            )
          }
        }
      }
    }

    stepAngle = sa
    stepOffset = so
    stepSpeed = ss
  }

  return {
    best: state.best,
    winners: state.winners.length,
    evaluated: state.evaluated,
    grid: COARSE_GRID,
    maxSteps,
  }
}

// ---------------------------------------------------------------------------
// Proof
// ---------------------------------------------------------------------------

/**
 * Replays a recorded shot exactly the way `levels.test.ts` will, using the whole
 * `maxFlightSeconds` budget rather than the solver's cap.
 *
 * The solver is allowed to be clever about which shots it flies; it is not
 * allowed to be clever about what counts as a win. Nothing is written to disk
 * until this passes.
 */
function replayWins(level: LevelDef): boolean {
  if (level.solution === null) return false
  const world = new World(level)
  world.launch(level.solution.surfaceAngle, level.solution.velocity)
  const maxSteps = Math.ceil(level.maxFlightSeconds / SIM_DT)
  for (let i = 0; i < maxSteps && world.phase === 'flying'; i += REPLAY_CHUNK) {
    world.step(REPLAY_CHUNK)
  }
  return world.phase === 'won'
}

// ---------------------------------------------------------------------------
// Level files
// ---------------------------------------------------------------------------

type LevelFile = {
  /** Basename, e.g. `l01-first-light.json`. */
  file: string
  path: string
  /** The parsed JSON, kept so the file can be rewritten with its keys in order. */
  raw: Record<string, unknown>
  level: LevelDef
}

/** A file in `src/levels` that is not (yet) a level. */
type LoadFailure = { file: string; errors: string[] }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function loadLevelFile(file: string): LevelFile | LoadFailure {
  const path = LEVELS_DIR + file
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    return { file, errors: [`not parseable as JSON: ${String(err)}`] }
  }
  if (!isRecord(raw)) return { file, errors: ['expected a JSON object at the top level'] }

  const result = validateLevel(raw)
  if (!result.ok) return { file, errors: result.errors }
  return { file, path, raw, level: result.level }
}

function isLevelFile(v: LevelFile | LoadFailure): v is LevelFile {
  return 'level' in v
}

function levelFileNames(): string[] {
  return readdirSync(LEVELS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
}

/** Matches a CLI argument against a file, by basename, file stem or level id. */
function matches(arg: string, file: string, id: string): boolean {
  const stem = file.replace(/\.json$/, '')
  return arg === file || arg === stem || arg === id
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function fmtFlight(seconds: number): string {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`
}

function fmtDegrees(radians: number): string {
  return `${((radians * 180) / Math.PI).toFixed(2)}deg`
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `perihelion level solver

  npx tsx scripts/solve.ts [levelId ...] [options]

  With no level ids, solves every campaign level in src/levels (the sandbox is
  skipped unless you name it). A level id may be given as the level's id, its
  file stem, or the file name.

Options
  --arc <radians>  restrict launch points to startAngle +/- radians
  --cap <steps>    per-candidate step budget (default ${DEFAULT_STEP_CAP})
  --full           evaluate the whole coarse grid instead of pruning by dv
  --force          in all-levels mode, re-solve levels that already have one
  --dry-run        report only; do not rewrite the level JSON
  -h, --help       this text

Naming a level always solves it; solving all levels leaves recorded ones alone.
`

type Args = {
  targets: string[]
  opts: SolveOptions
  dryRun: boolean
  force: boolean
  help: boolean
}

function parseArgs(argv: readonly string[]): Args | { error: string } {
  const targets: string[] = []
  const opts: SolveOptions = { arc: null, full: false, stepCap: DEFAULT_STEP_CAP }
  let dryRun = false
  let force = false
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') {
      help = true
    } else if (a === '--full') {
      opts.full = true
    } else if (a === '--force') {
      force = true
    } else if (a === '--dry-run') {
      dryRun = true
    } else if (a === '--arc') {
      const v = Number(argv[++i])
      if (!Number.isFinite(v) || v <= 0) return { error: `--arc needs a positive number of radians` }
      opts.arc = v
    } else if (a === '--cap') {
      const v = Number(argv[++i])
      if (!Number.isInteger(v) || v < 1) return { error: `--cap needs a positive whole number of steps` }
      opts.stepCap = v
    } else if (a.startsWith('-')) {
      return { error: `unknown option ${a}` }
    } else {
      targets.push(a)
    }
  }

  return { targets, opts, dryRun, force, help }
}

function main(): void {
  const parsed = parseArgs(process.argv.slice(2))
  if ('error' in parsed) {
    console.error(`${parsed.error}\n\n${HELP}`)
    process.exitCode = 1
    return
  }
  if (parsed.help) {
    console.log(HELP)
    return
  }

  const { targets, opts, dryRun, force } = parsed
  const loaded = levelFileNames().map(loadLevelFile)

  const usable = loaded.filter(isLevelFile)
  const broken = loaded.filter((l): l is LoadFailure => !isLevelFile(l))

  // A level file that does not validate is fatal when it is part of what was
  // asked for, and a one-line warning when it is not. Levels are authored in
  // parallel, so somebody else's half-written file must not fail your solve.
  for (const b of broken) {
    const asked = targets.length === 0 || targets.some((t) => t !== '' && matches(t, b.file, ''))
    if (!asked) {
      console.log(`skip ${b.file} — does not validate yet, and was not asked for`)
      continue
    }
    console.error(`${b.file}: invalid level\n  ${b.errors.join('\n  ')}`)
    process.exitCode = 1
  }

  let chosen: LevelFile[]
  if (targets.length === 0) {
    chosen = usable.filter((l) => l.level.id !== SANDBOX_ID)
    if (!force) {
      for (const l of chosen.filter((c) => c.level.solution !== null)) {
        console.log(`skip ${l.level.id} — already solved (name it, or pass --force, to re-solve)`)
      }
      chosen = chosen.filter((l) => l.level.solution === null)
    }
  } else {
    chosen = []
    for (const arg of targets) {
      const hit = usable.find((l) => matches(arg, l.file, l.level.id))
      if (hit === undefined) {
        console.error(`no level matches ${JSON.stringify(arg)} in ${LEVELS_DIR}`)
        process.exitCode = 1
        continue
      }
      chosen.push(hit)
    }
  }

  if (chosen.length === 0) {
    // Nothing left to do is only an error if the caller asked for something
    // specific and did not get it; every level already being solved is a good day.
    if (targets.length === 0) console.log('nothing to solve — every level already has a solution')
    return
  }

  for (const entry of chosen) {
    solveOne(entry, opts, dryRun)
  }
}

function solveOne(entry: LevelFile, opts: SolveOptions, dryRun: boolean): void {
  const { level } = entry
  const arcNote = opts.arc === null ? '' : `  arc=+/-${opts.arc}rad about ${level.startAngle}`
  console.log(`solving ${level.id} (${level.name})  grid=${COARSE_GRID}${arcNote}`)

  const report = search(level, opts)

  if (report.best === null) {
    console.error(
      `${level.id}  NO SOLUTION  attempts-grid=${report.grid}  evaluated=${report.evaluated}  winners=0`,
    )
    console.error('  the level geometry is wrong — retune it and run again')
    process.exitCode = 1
    return
  }

  const best = report.best
  const velocity = velocityOf(best)
  const dv = V.len(velocity)

  // A par above the level's own speed cap is unreachable-to-fail: no shot can
  // exceed maxLaunchSpeed, so every win would score the dv star for free. Clamp
  // it, and say so, rather than suggesting a number that quietly does nothing.
  const rawPar = Math.ceil(dv * 1.15)
  const parDv = Math.min(rawPar, level.maxLaunchSpeed)
  const parClamped = rawPar > level.maxLaunchSpeed

  console.log(
    `${level.id}  dv=${dv.toFixed(1)} m/s  flight=${fmtFlight(best.flightSeconds)}` +
      `  attempts-grid=${report.grid}  winners=${report.winners}`,
  )
  console.log(
    `  evaluated=${report.evaluated}  step-cap=${report.maxSteps}` +
      `  surfaceAngle=${best.surfaceAngle.toFixed(6)}  aim=${fmtDegrees(best.offset)} off normal` +
      `  suggested parDv=${parDv}`,
  )
  if (parClamped) {
    console.log(
      `  note: dv*1.15 = ${rawPar} exceeds maxLaunchSpeed ${level.maxLaunchSpeed}, so it was clamped.` +
        `\n        Every winning shot would earn the dv star for free at that par. Pick a value` +
        `\n        between ${Math.ceil(dv)} and ${level.maxLaunchSpeed} by hand so the third star binds.`,
    )
  }

  if (dryRun) {
    console.log('  --dry-run: level file left untouched')
    return
  }

  entry.raw.solution = {
    surfaceAngle: best.surfaceAngle,
    velocity: { x: velocity.x, y: velocity.y },
  }
  writeFileSync(entry.path, `${JSON.stringify(entry.raw, null, 2)}\n`, 'utf8')

  // Re-read what was actually written and fly it the way the test suite will.
  // A solution that only wins in the solver's own head is worse than none.
  const reloaded = loadLevelFile(entry.file)
  if (!isLevelFile(reloaded)) {
    console.error(`  WROTE AN INVALID LEVEL:\n    ${reloaded.errors.join('\n    ')}`)
    process.exitCode = 1
    return
  }
  if (!replayWins(reloaded.level)) {
    console.error('  RECORDED SOLUTION DOES NOT REPLAY AS A WIN — not trusting it')
    process.exitCode = 1
    return
  }
  console.log(`  wrote solution to ${entry.file} and verified the replay wins`)

  if (dv > level.parDv) {
    console.log(`  note: parDv is ${level.parDv}; set it to ${parDv} or higher for this shot to score`)
  }
}

main()
