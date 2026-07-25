import { describe, it, expect, beforeEach } from 'vitest'
import {
  DISCOVERY_KEY,
  emptyDiscovery,
  loadDiscovery,
  saveDiscovery,
  markVisited,
  visitRadius,
} from './discovery'
import { PROGRESS_KEY, emptyProgress, loadProgress, recordWin, saveProgress } from './progress'
import type { Body } from '../physics/types'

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

const storeWith = (blob: string): Storage => memoryStorage({ [DISCOVERY_KEY]: blob })

const body = (id: string, radius: number): Body => ({
  id,
  name: id.toUpperCase(),
  mass: 5.97e24,
  radius,
  color: 0x8899aa,
  fixed: { x: 0, y: 0 },
})

describe('emptyDiscovery', () => {
  it('is version 1 with nothing visited', () => {
    expect(emptyDiscovery()).toEqual({ version: 1, visited: [] })
  })

  it('hands out a fresh object every call', () => {
    const a = emptyDiscovery()
    a.visited.push('lantern')
    expect(emptyDiscovery().visited).toEqual([])
    expect(emptyDiscovery()).not.toBe(a)
  })
})

describe('loadDiscovery', () => {
  it('returns an empty log when nothing has been stored', () => {
    expect(loadDiscovery(memoryStorage())).toEqual(emptyDiscovery())
  })

  it('recovers from unparseable JSON instead of throwing', () => {
    expect(loadDiscovery(storeWith('{not json at all'))).toEqual(emptyDiscovery())
  })

  it('discards a blob from a different schema version', () => {
    const old = JSON.stringify({ version: 0, visited: ['lantern', 'ember'] })
    expect(loadDiscovery(storeWith(old))).toEqual(emptyDiscovery())
  })

  it('discards a blob with no version at all', () => {
    expect(loadDiscovery(storeWith(JSON.stringify({ visited: ['lantern'] })))).toEqual(
      emptyDiscovery(),
    )
  })

  it('discards a blob that is not an object', () => {
    expect(loadDiscovery(storeWith('7'))).toEqual(emptyDiscovery())
    expect(loadDiscovery(storeWith('null'))).toEqual(emptyDiscovery())
    expect(loadDiscovery(storeWith('"lantern"'))).toEqual(emptyDiscovery())
    expect(loadDiscovery(storeWith('[1,2,3]'))).toEqual(emptyDiscovery())
  })

  it('discards a blob whose visited field is not an array', () => {
    expect(loadDiscovery(storeWith(JSON.stringify({ version: 1, visited: 'lantern' })))).toEqual(
      emptyDiscovery(),
    )
    expect(
      loadDiscovery(storeWith(JSON.stringify({ version: 1, visited: { lantern: true } }))),
    ).toEqual(emptyDiscovery())
  })

  it('treats a missing visited field as nothing visited', () => {
    expect(loadDiscovery(storeWith(JSON.stringify({ version: 1 })))).toEqual(emptyDiscovery())
  })

  it('drops malformed entries but keeps the sound ones, in order', () => {
    const blob = JSON.stringify({
      version: 1,
      visited: ['lantern', 7, 'ember', null, '', { id: 'corvus' }, 'thule'],
    })
    expect(loadDiscovery(storeWith(blob)).visited).toEqual(['lantern', 'ember', 'thule'])
  })

  it('collapses duplicate ids stored by an older build', () => {
    const blob = JSON.stringify({ version: 1, visited: ['lantern', 'ember', 'lantern'] })
    expect(loadDiscovery(storeWith(blob)).visited).toEqual(['lantern', 'ember'])
  })

  it('survives a storage that throws on read', () => {
    expect(loadDiscovery(hostileStorage())).toEqual(emptyDiscovery())
  })

  it('round-trips a saved discovery log', () => {
    const store = memoryStorage()
    const d = markVisited(markVisited(emptyDiscovery(), 'lantern'), 'ember')
    saveDiscovery(d, store)
    expect(loadDiscovery(store)).toEqual(d)
  })

  it('hands back a log that is safe to mutate', () => {
    const store = memoryStorage()
    saveDiscovery(markVisited(emptyDiscovery(), 'lantern'), store)
    const a = loadDiscovery(store)
    a.visited.push('ember')
    expect(loadDiscovery(store).visited).toEqual(['lantern'])
  })
})

describe('saveDiscovery', () => {
  it('writes JSON under the versioned key', () => {
    const store = memoryStorage()
    saveDiscovery(markVisited(emptyDiscovery(), 'lantern'), store)
    const raw = store.getItem(DISCOVERY_KEY)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string)).toEqual({ version: 1, visited: ['lantern'] })
  })

  it('uses the key documented in the spec', () => {
    expect(DISCOVERY_KEY).toBe('perihelion.discovery.v1')
  })

  it('swallows a storage that refuses to write', () => {
    expect(() => saveDiscovery(emptyDiscovery(), hostileStorage())).not.toThrow()
  })
})

describe('the default store', () => {
  beforeEach(() => {
    globalThis.localStorage.clear()
  })

  it('reads and writes localStorage when no store is passed', () => {
    const d = markVisited(emptyDiscovery(), 'pale')
    saveDiscovery(d)
    expect(globalThis.localStorage.getItem(DISCOVERY_KEY)).not.toBeNull()
    expect(loadDiscovery()).toEqual(d)
  })

  it('returns an empty log when localStorage holds junk', () => {
    globalThis.localStorage.setItem(DISCOVERY_KEY, 'not json')
    expect(loadDiscovery()).toEqual(emptyDiscovery())
  })
})

describe('markVisited', () => {
  it('records a first visit', () => {
    expect(markVisited(emptyDiscovery(), 'lantern').visited).toEqual(['lantern'])
  })

  it('is pure — the input log is untouched', () => {
    const before = emptyDiscovery()
    const after = markVisited(before, 'lantern')
    expect(before.visited).toEqual([])
    expect(after).not.toBe(before)
    expect(after.visited).not.toBe(before.visited)
  })

  it('is idempotent — a second visit adds nothing', () => {
    const once = markVisited(emptyDiscovery(), 'lantern')
    const twice = markVisited(once, 'lantern')
    expect(twice.visited).toEqual(['lantern'])
    expect(twice).toEqual(once)
  })

  it('preserves insertion order', () => {
    let d = emptyDiscovery()
    for (const id of ['thule', 'lantern', 'ember', 'corvus']) d = markVisited(d, id)
    d = markVisited(d, 'lantern')
    expect(d.visited).toEqual(['thule', 'lantern', 'ember', 'corvus'])
  })

  it('ignores an empty id rather than storing a blank world', () => {
    const d = markVisited(markVisited(emptyDiscovery(), 'lantern'), '')
    expect(d.visited).toEqual(['lantern'])
  })

  it('stays version 1', () => {
    expect(markVisited(emptyDiscovery(), 'lantern').version).toBe(1)
  })

  it('survives a save/load round trip of a long log', () => {
    const store = memoryStorage()
    let d = emptyDiscovery()
    for (const id of ['lantern', 'ember', 'corvus', 'thule', 'pale']) d = markVisited(d, id)
    saveDiscovery(d, store)
    expect(loadDiscovery(store).visited).toEqual(['lantern', 'ember', 'corvus', 'thule', 'pale'])
  })
})

describe('visitRadius', () => {
  it('is three body radii', () => {
    expect(visitRadius(body('p', 6.37e6))).toBeCloseTo(3 * 6.37e6, 6)
    expect(visitRadius(body('star', 6.96e8))).toBeCloseTo(3 * 6.96e8, 3)
  })

  it('scales with the body, not with anything else', () => {
    expect(visitRadius(body('big', 2e7)) / visitRadius(body('small', 1e6))).toBeCloseTo(20, 9)
  })
})

describe('independence from campaign progress', () => {
  it('writing discovery leaves a stored progress blob untouched', () => {
    const store = memoryStorage()
    const p = recordWin(emptyProgress(), 'c1a', 3, 2, 1234.5)
    saveProgress(p, store)
    const before = store.getItem(PROGRESS_KEY)

    saveDiscovery(markVisited(emptyDiscovery(), 'lantern'), store)

    expect(store.getItem(PROGRESS_KEY)).toBe(before)
    expect(loadProgress(store)).toEqual(p)
  })

  it('writing progress leaves a stored discovery log untouched', () => {
    const store = memoryStorage()
    const d = markVisited(emptyDiscovery(), 'ember')
    saveDiscovery(d, store)

    saveProgress(recordWin(emptyProgress(), 'c1a', 1, 1, 100), store)

    expect(loadDiscovery(store)).toEqual(d)
  })

  it('does not read discovery out of the progress key', () => {
    const store = memoryStorage()
    saveProgress(recordWin(emptyProgress(), 'c1a', 3, 1, 500), store)
    expect(loadDiscovery(store)).toEqual(emptyDiscovery())
  })

  it('does not read progress out of the discovery key', () => {
    const store = memoryStorage()
    saveDiscovery(markVisited(emptyDiscovery(), 'lantern'), store)
    expect(loadProgress(store)).toEqual(emptyProgress())
  })

  it('uses a different key from progress', () => {
    expect(DISCOVERY_KEY).not.toBe(PROGRESS_KEY)
  })
})
