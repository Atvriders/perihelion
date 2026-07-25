import { describe, it, expect } from 'vitest'
import { LEVELS, SANDBOX, levelById, nextLevel } from './index'
import { validateLevel } from './schema'
import { World } from '../sim/world'
import { SIM_DT } from '../physics/constants'

/**
 * How many integration steps to run between phase checks while replaying a
 * solution. Stepping in batches keeps the replay honest — every one of the
 * `maxSteps` steps still runs — while cutting the per-step bookkeeping the test
 * itself adds. `World.step` stops the instant the shot resolves, so a batch
 * never simulates past the ending.
 */
const REPLAY_BATCH = 500

describe('level data', () => {
  it('ships exactly 20 campaign levels plus a sandbox', () => {
    expect(LEVELS).toHaveLength(20)
    expect(SANDBOX.id).toBe('sandbox')
  })

  it('validates every level', () => {
    for (const l of [...LEVELS, SANDBOX]) {
      const r = validateLevel(JSON.parse(JSON.stringify(l)))
      expect(r.ok, `${l.id}: ${r.ok ? '' : r.errors.join(', ')}`).toBe(true)
    }
  })

  it('uses unique ids and covers all five chapters four times', () => {
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(20)
    for (const c of [1, 2, 3, 4, 5]) {
      expect(LEVELS.filter((l) => l.chapter === c), `chapter ${c}`).toHaveLength(4)
    }
  })

  it('orders levels by chapter, and nextLevel walks the whole campaign', () => {
    for (let i = 1; i < LEVELS.length; i++) {
      expect(
        LEVELS[i].chapter,
        `${LEVELS[i].id} (chapter ${LEVELS[i].chapter}) follows ${LEVELS[i - 1].id} (chapter ${LEVELS[i - 1].chapter})`,
      ).toBeGreaterThanOrEqual(LEVELS[i - 1].chapter)
    }

    let id = LEVELS[0].id
    let n = 1
    for (;;) {
      const next = nextLevel(id)
      if (next === undefined) break
      id = next.id
      n++
    }
    expect(n).toBe(20)
    expect(id).toBe(LEVELS[19].id)
  })

  it('finds every level by id and stops the campaign at the sandbox', () => {
    for (const l of [...LEVELS, SANDBOX]) expect(levelById(l.id)).toBe(l)
    expect(levelById('no-such-level')).toBeUndefined()
    expect(nextLevel('sandbox')).toBeUndefined()
    expect(LEVELS.map((l) => l.id)).not.toContain('sandbox')
  })

  it('leaves the sandbox goal-less and free of a recorded shot', () => {
    // Free play: no par worth chasing, no solution to replay, and an objective
    // parked far enough away that no shot stumbles into a win.
    expect(SANDBOX.solution).toBeNull()
    expect(SANDBOX.bodies.length).toBeGreaterThanOrEqual(3)
    expect(SANDBOX.objective.kind).toBe('gate')
    if (SANDBOX.objective.kind === 'gate') {
      const gateRange = Math.hypot(SANDBOX.objective.x, SANDBOX.objective.y)
      const home = SANDBOX.bodies.find((b) => b.start === true)
      expect(home).toBeDefined()
      expect(gateRange).toBeGreaterThan(100 * (home?.radius ?? 0))
    }
  })

  // The core guarantee: every level is beatable, proven by replaying its recorded shot.
  for (const level of LEVELS) {
    it(`level ${level.id} (${level.name}) is solvable by its recorded solution`, () => {
      const solution = level.solution
      expect(solution, `${level.id} has no recorded solution`).not.toBeNull()
      if (solution === null) return

      const w = new World(level)
      w.launch(solution.surfaceAngle, solution.velocity)
      const maxSteps = Math.ceil(level.maxFlightSeconds / SIM_DT)
      for (let i = 0; i < maxSteps && w.phase === 'flying'; i += REPLAY_BATCH) {
        w.step(Math.min(REPLAY_BATCH, maxSteps - i))
      }

      const outcome = w.snapshot().outcome
      expect(
        w.phase,
        `${level.id} ended as ${outcome.kind}${outcome.kind === 'lost' ? `: ${outcome.reason}` : ''}`,
      ).toBe('won')
    })

    it(`level ${level.id} solution is within its own parDv`, () => {
      const solution = level.solution
      expect(solution, `${level.id} has no recorded solution`).not.toBeNull()
      if (solution === null) return

      const dv = Math.hypot(solution.velocity.x, solution.velocity.y)
      expect(dv, `${level.id} dv=${dv.toFixed(1)} parDv=${level.parDv}`).toBeLessThanOrEqual(
        level.parDv,
      )
      expect(
        dv,
        `${level.id} dv=${dv.toFixed(1)} maxLaunchSpeed=${level.maxLaunchSpeed}`,
      ).toBeLessThanOrEqual(level.maxLaunchSpeed)
    })
  }
})
