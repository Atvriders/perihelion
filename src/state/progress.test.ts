import { describe, it, expect, beforeEach } from 'vitest'
import {
  PROGRESS_KEY,
  emptyProgress,
  loadProgress,
  saveProgress,
  recordWin,
  isChapterUnlocked,
} from './progress'
import type { Progress } from './progress'
import type { LevelDef } from '../levels/schema'

/** A minimal in-memory Storage so these tests never depend on a real browser. */
function memoryStorage(seed?: Record<string, string>): Storage {
  const data = new Map<string, string>(Object.entries(seed ?? {}))
  return {
    get length(): number {
      return data.size
    },
    clear: () => {
      data.clear()
    },
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key)
    },
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

/** Storage that refuses every operation, as Safari private mode does. */
function hostileStorage(): Storage {
  return {
    length: 0,
    clear: () => {},
    getItem: () => {
      throw new Error('access denied')
    },
    key: () => null,
    removeItem: () => {},
    setItem: () => {
      throw new Error('quota exceeded')
    },
  }
}

const storeWith = (blob: string): Storage => memoryStorage({ [PROGRESS_KEY]: blob })

const LEVEL_BASE: LevelDef = {
  id: 'x',
  chapter: 1,
  name: 'X',
  hint: '',
  bodies: [
    {
      id: 'home',
      name: 'Home',
      mass: 7.35e22,
      radius: 1.737e6,
      color: 0x8899aa,
      start: true,
      fixed: { x: 0, y: 0 },
    },
  ],
  startAngle: 0,
  maxLaunchSpeed: 2500,
  escapeRadius: 5e8,
  maxFlightSeconds: 7200,
  timeScaleDefault: 1,
  objective: { kind: 'land', bodyId: 'home', padCenter: 0, padHalfWidth: 0.25, landSpeedLimit: 300 },
  parAttempts: 3,
  parDv: 2000,
  solution: null,
}

const lvl = (id: string, chapter: 1 | 2 | 3 | 4 | 5): LevelDef => ({ ...LEVEL_BASE, id, chapter })

/** Four levels in each of the first three chapters, as the campaign ships them. */
const LEVELS: readonly LevelDef[] = [
  lvl('c1a', 1),
  lvl('c1b', 1),
  lvl('c1c', 1),
  lvl('c1d', 1),
  lvl('c2a', 2),
  lvl('c2b', 2),
  lvl('c2c', 2),
  lvl('c2d', 2),
  lvl('c3a', 3),
  lvl('c3b', 3),
  lvl('c3c', 3),
  lvl('c3d', 3),
]

const solve = (p: Progress, ...ids: string[]): Progress =>
  ids.reduce((acc, id) => recordWin(acc, id, 1, 1, 100), p)

describe('emptyProgress', () => {
  it('is version 1 with no levels and sound on', () => {
    expect(emptyProgress()).toEqual({
      version: 1,
      levels: {},
      settings: { muted: false, reducedMotion: false },
    })
  })

  it('hands out a fresh object every call', () => {
    const a = emptyProgress()
    a.levels.c1a = { stars: 3, bestAttempts: 1, bestDv: 10 }
    a.settings.muted = true
    expect(emptyProgress().levels).toEqual({})
    expect(emptyProgress().settings.muted).toBe(false)
  })
})

describe('loadProgress', () => {
  it('returns empty progress when nothing has been stored', () => {
    expect(loadProgress(memoryStorage())).toEqual(emptyProgress())
  })

  it('recovers from unparseable JSON instead of throwing', () => {
    expect(loadProgress(storeWith('{not json at all'))).toEqual(emptyProgress())
  })

  it('discards a blob from a different schema version', () => {
    const old = JSON.stringify({
      version: 0,
      levels: { c1a: { stars: 3, bestAttempts: 1, bestDv: 900 } },
      settings: { muted: true, reducedMotion: false },
    })
    expect(loadProgress(storeWith(old))).toEqual(emptyProgress())
  })

  it('discards a blob that is not an object', () => {
    expect(loadProgress(storeWith('7'))).toEqual(emptyProgress())
    expect(loadProgress(storeWith('null'))).toEqual(emptyProgress())
    expect(loadProgress(storeWith('[1,2,3]'))).toEqual(emptyProgress())
  })

  it('discards a blob whose levels field is not an object', () => {
    const bad = JSON.stringify({ version: 1, levels: 'nope', settings: { muted: false, reducedMotion: false } })
    expect(loadProgress(storeWith(bad))).toEqual(emptyProgress())
  })

  it('survives a storage that throws on read', () => {
    expect(loadProgress(hostileStorage())).toEqual(emptyProgress())
  })

  it('round-trips a saved progress blob', () => {
    const store = memoryStorage()
    const p = recordWin(emptyProgress(), 'c1a', 3, 2, 1234.5)
    p.settings.muted = true
    saveProgress(p, store)
    expect(loadProgress(store)).toEqual(p)
  })

  it('drops malformed level records but keeps the sound ones', () => {
    const blob = JSON.stringify({
      version: 1,
      levels: {
        good: { stars: 2, bestAttempts: 4, bestDv: 1500 },
        badStars: { stars: 9, bestAttempts: 1, bestDv: 10 },
        badAttempts: { stars: 1, bestAttempts: 0, bestDv: 10 },
        badDv: { stars: 1, bestAttempts: 1, bestDv: 'fast' },
        notAnObject: 3,
      },
      settings: { muted: false, reducedMotion: false },
    })
    const p = loadProgress(storeWith(blob))
    expect(Object.keys(p.levels)).toEqual(['good'])
    expect(p.levels.good).toEqual({ stars: 2, bestAttempts: 4, bestDv: 1500 })
  })

  it('accepts a record whose bests are still null', () => {
    const blob = JSON.stringify({
      version: 1,
      levels: { c1a: { stars: 0, bestAttempts: null, bestDv: null } },
      settings: { muted: false, reducedMotion: false },
    })
    expect(loadProgress(storeWith(blob)).levels.c1a).toEqual({ stars: 0, bestAttempts: null, bestDv: null })
  })

  it('falls back to default settings when they are missing or the wrong type', () => {
    const blob = JSON.stringify({ version: 1, levels: {}, settings: { muted: 'yes' } })
    expect(loadProgress(storeWith(blob)).settings).toEqual({ muted: false, reducedMotion: false })
    const noSettings = JSON.stringify({ version: 1, levels: {} })
    expect(loadProgress(storeWith(noSettings)).settings).toEqual({ muted: false, reducedMotion: false })
  })

  it('keeps the settings it does understand', () => {
    const blob = JSON.stringify({ version: 1, levels: {}, settings: { muted: true, reducedMotion: true } })
    expect(loadProgress(storeWith(blob)).settings).toEqual({ muted: true, reducedMotion: true })
  })

  it('ignores a __proto__ key rather than polluting the prototype', () => {
    const blob = '{"version":1,"levels":{"__proto__":{"stars":3,"bestAttempts":1,"bestDv":1}},"settings":{}}'
    const p = loadProgress(storeWith(blob))
    expect(Object.keys(p.levels)).toEqual([])
    expect(({} as Record<string, unknown>).stars).toBeUndefined()
  })
})

describe('saveProgress', () => {
  it('writes JSON under the versioned key', () => {
    const store = memoryStorage()
    saveProgress(emptyProgress(), store)
    const raw = store.getItem(PROGRESS_KEY)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string)).toEqual(emptyProgress())
  })

  it('uses the key documented in the spec', () => {
    expect(PROGRESS_KEY).toBe('perihelion.progress.v1')
  })

  it('swallows a storage that refuses to write', () => {
    expect(() => saveProgress(emptyProgress(), hostileStorage())).not.toThrow()
  })
})

describe('the default store', () => {
  beforeEach(() => {
    globalThis.localStorage.clear()
  })

  it('reads and writes localStorage when no store is passed', () => {
    const p = recordWin(emptyProgress(), 'c1a', 2, 3, 800)
    saveProgress(p)
    expect(globalThis.localStorage.getItem(PROGRESS_KEY)).not.toBeNull()
    expect(loadProgress()).toEqual(p)
  })

  it('returns empty progress when localStorage holds junk', () => {
    globalThis.localStorage.setItem(PROGRESS_KEY, 'not json')
    expect(loadProgress()).toEqual(emptyProgress())
  })
})

describe('recordWin', () => {
  it('records a first win', () => {
    const p = recordWin(emptyProgress(), 'c1a', 2, 4, 1800)
    expect(p.levels.c1a).toEqual({ stars: 2, bestAttempts: 4, bestDv: 1800 })
  })

  it('is pure — the input progress is untouched', () => {
    const before = emptyProgress()
    const after = recordWin(before, 'c1a', 3, 1, 500)
    expect(before.levels).toEqual({})
    expect(after).not.toBe(before)
    expect(after.levels).not.toBe(before.levels)
  })

  it('keeps the best stars when a later win scores worse', () => {
    let p = recordWin(emptyProgress(), 'c1a', 3, 1, 500)
    p = recordWin(p, 'c1a', 1, 9, 2400)
    expect(p.levels.c1a.stars).toBe(3)
  })

  it('keeps the fewest attempts and the smallest dv, axis by axis', () => {
    let p = recordWin(emptyProgress(), 'c1a', 2, 5, 900)
    p = recordWin(p, 'c1a', 1, 2, 1500) // better attempts, worse dv
    expect(p.levels.c1a).toEqual({ stars: 2, bestAttempts: 2, bestDv: 900 })
    p = recordWin(p, 'c1a', 1, 8, 400) // worse attempts, better dv
    expect(p.levels.c1a).toEqual({ stars: 2, bestAttempts: 2, bestDv: 400 })
  })

  it('upgrades the stars when a later win scores better', () => {
    let p = recordWin(emptyProgress(), 'c1a', 1, 7, 2400)
    p = recordWin(p, 'c1a', 3, 2, 900)
    expect(p.levels.c1a).toEqual({ stars: 3, bestAttempts: 2, bestDv: 900 })
  })

  it('leaves other levels alone', () => {
    let p = recordWin(emptyProgress(), 'c1a', 3, 1, 500)
    p = recordWin(p, 'c1b', 1, 6, 2200)
    expect(p.levels.c1a).toEqual({ stars: 3, bestAttempts: 1, bestDv: 500 })
    expect(p.levels.c1b).toEqual({ stars: 1, bestAttempts: 6, bestDv: 2200 })
  })

  it('fills in the bests of a record loaded with nulls', () => {
    const blob = JSON.stringify({
      version: 1,
      levels: { c1a: { stars: 0, bestAttempts: null, bestDv: null } },
      settings: { muted: false, reducedMotion: false },
    })
    const p = recordWin(loadProgress(storeWith(blob)), 'c1a', 2, 3, 700)
    expect(p.levels.c1a).toEqual({ stars: 2, bestAttempts: 3, bestDv: 700 })
  })

  it('carries the settings through untouched', () => {
    const before = emptyProgress()
    before.settings.muted = true
    before.settings.reducedMotion = true
    const after = recordWin(before, 'c1a', 1, 1, 100)
    expect(after.settings).toEqual({ muted: true, reducedMotion: true })
    expect(after.settings).not.toBe(before.settings)
  })

  it('stays version 1', () => {
    expect(recordWin(emptyProgress(), 'c1a', 1, 1, 100).version).toBe(1)
  })
})

describe('isChapterUnlocked', () => {
  it('always opens chapter 1', () => {
    expect(isChapterUnlocked(emptyProgress(), 1, LEVELS)).toBe(true)
  })

  it('keeps chapter 2 shut at two solved levels of chapter 1', () => {
    const p = solve(emptyProgress(), 'c1a', 'c1b')
    expect(isChapterUnlocked(p, 2, LEVELS)).toBe(false)
  })

  it('opens chapter 2 at three solved levels of chapter 1', () => {
    const p = solve(emptyProgress(), 'c1a', 'c1b', 'c1c')
    expect(isChapterUnlocked(p, 2, LEVELS)).toBe(true)
  })

  it('counts only the immediately preceding chapter', () => {
    const p = solve(emptyProgress(), 'c1a', 'c1b', 'c1c', 'c1d')
    expect(isChapterUnlocked(p, 2, LEVELS)).toBe(true)
    expect(isChapterUnlocked(p, 3, LEVELS)).toBe(false)
  })

  it('opens chapter 3 once three chapter-2 levels are solved', () => {
    const p = solve(emptyProgress(), 'c2a', 'c2b', 'c2c')
    expect(isChapterUnlocked(p, 3, LEVELS)).toBe(true)
  })

  it('does not count a zero-star record as solved', () => {
    const blob = JSON.stringify({
      version: 1,
      levels: {
        c1a: { stars: 0, bestAttempts: null, bestDv: null },
        c1b: { stars: 0, bestAttempts: null, bestDv: null },
        c1c: { stars: 1, bestAttempts: 2, bestDv: 100 },
      },
      settings: { muted: false, reducedMotion: false },
    })
    expect(isChapterUnlocked(loadProgress(storeWith(blob)), 2, LEVELS)).toBe(false)
  })

  it('ignores stored ids that are not in the campaign', () => {
    const p = solve(emptyProgress(), 'ghost1', 'ghost2', 'ghost3')
    expect(isChapterUnlocked(p, 2, LEVELS)).toBe(false)
  })

  it('does not double-count the same level solved twice', () => {
    let p = solve(emptyProgress(), 'c1a', 'c1b')
    p = recordWin(p, 'c1a', 3, 1, 100)
    expect(isChapterUnlocked(p, 2, LEVELS)).toBe(false)
  })

  it('locks a chapter with no levels ahead of it in the list', () => {
    expect(isChapterUnlocked(solve(emptyProgress(), 'c3a', 'c3b', 'c3c'), 5, LEVELS)).toBe(false)
  })
})
