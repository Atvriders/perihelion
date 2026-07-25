// Imported for its type augmentation as well as its matchers: `vitest.setup.ts`
// registers them at runtime, but it sits outside tsconfig's `include`, so
// without this line `tsc --noEmit` does not know `toBeDisabled` exists.
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import App from './App.svelte'
import LevelSelect from './LevelSelect.svelte'
import { Explorer } from '../sim/explorer'
import { CLUSTER } from '../universe'
import { emptyProgress } from '../state/progress'
import type { ExplorerSnapshot } from '../sim/explorer'
import type { NavMarkerState } from './navMarker'
import type { Body, BodySnapshot } from '../physics/types'
import type { LevelDef } from '../levels/schema'
import type { WorldSnapshot } from '../sim/world'

const HOME: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0x8899aa,
  start: true,
  fixed: { x: 0, y: 0 },
}

const HOME_SNAP: BodySnapshot = { id: 'home', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, body: HOME }

function makeLevel(id: string, name: string): LevelDef {
  return {
    id,
    chapter: 1,
    name,
    hint: 'Drag off the surface to aim.',
    bodies: [HOME],
    startAngle: 0,
    maxLaunchSpeed: 2500,
    escapeRadius: 5e8,
    maxFlightSeconds: 7200,
    timeScaleDefault: 1,
    objective: {
      kind: 'land',
      bodyId: 'home',
      padCenter: Math.PI,
      padHalfWidth: 0.25,
      landSpeedLimit: 300,
    },
    parAttempts: 3,
    parDv: 2000,
    solution: null,
  }
}

const LEVELS: readonly LevelDef[] = [
  makeLevel('l01', 'First Light'),
  makeLevel('l02', 'Ballistic'),
]

function makeSnap(): WorldSnapshot {
  return {
    t: 0,
    phase: 'aiming',
    ship: null,
    bodies: [HOME_SNAP],
    trail: [],
    attempts: 0,
    dv: 0,
    outcome: { kind: 'running' },
    elements: null,
    dominantId: null,
    altitude: NaN,
    relSpeed: NaN,
    rangeToTarget: NaN,
  }
}

/**
 * A real explore snapshot, off a real `Explorer` over the shipped cluster.
 * Hand-faking one would only prove the fake matches the component.
 */
function exploreSnap(
  visited: readonly string[] = [],
  targetId: string | null = null,
): ExplorerSnapshot {
  const explorer = new Explorer(CLUSTER, visited)
  explorer.setTarget(targetId)
  return explorer.snapshot()
}

type Overrides = {
  explore?: ExplorerSnapshot | null
  navMarker?: NavMarkerState | null
}

function mountApp(over: Overrides = {}) {
  const handlers = {
    onSelectLevel: vi.fn(),
    onRetry: vi.fn(),
    onNext: vi.fn(),
    onMenu: vi.fn(),
    onSettingsChange: vi.fn(),
    onResetProgress: vi.fn(),
    onExplore: vi.fn(),
    onSetTarget: vi.fn(),
    onExitExplore: vi.fn(),
  }
  render(App, {
    props: {
      levels: LEVELS,
      sandbox: null,
      progress: emptyProgress(),
      level: LEVELS[0],
      next: LEVELS[1],
      snap: makeSnap(),
      warp: 1 as const,
      result: null,
      explore: over.explore === undefined ? exploreSnap() : over.explore,
      universe: CLUSTER,
      exploreWarp: 100 as const,
      navMarker: over.navMarker ?? null,
      ...handlers,
    },
  })
  return handlers
}

/** Opens the explore screen the way a player does: through the menu entry. */
async function enterExplore(over: Overrides = {}) {
  const handlers = mountApp(over)
  await fireEvent.click(screen.getByRole('button', { name: /explore/i }))
  return handlers
}

describe('LevelSelect explore entry', () => {
  function mountSelect(visited: readonly string[] = []) {
    const onSelect = vi.fn()
    const onExplore = vi.fn()
    render(LevelSelect, {
      props: {
        levels: LEVELS,
        sandbox: null,
        progress: emptyProgress(),
        onSelect,
        universe: CLUSTER,
        visited,
        onExplore,
      },
    })
    return { onSelect, onExplore }
  }

  it('offers an EXPLORE entry naming the cluster', () => {
    mountSelect()
    const entry = screen.getByTestId('explore-entry')
    expect(entry).toBeInTheDocument()
    expect(entry).toHaveTextContent('EXPLORE')
    expect(entry).toHaveTextContent('The Lantern Cluster')
  })

  it('never disables the EXPLORE entry, whatever the progress', () => {
    mountSelect()
    const button = screen.getByRole('button', { name: /explore/i })
    expect(button).not.toBeDisabled()
    expect(button).not.toHaveAttribute('aria-disabled')
  })

  it('opens explore mode when the entry is clicked', async () => {
    const { onExplore, onSelect } = mountSelect()
    await fireEvent.click(screen.getByRole('button', { name: /explore/i }))
    expect(onExplore).toHaveBeenCalledTimes(1)
    // Explore is not a level: the campaign callback must stay untouched.
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('counts the worlds logged so far against the whole cluster', () => {
    mountSelect(['harbor', 'cinder', 'wick'])
    expect(screen.getByTestId('explore-worlds')).toHaveTextContent('WORLDS 3 / 37')
  })

  it('shows a zero count before anything has been visited', () => {
    mountSelect()
    expect(screen.getByTestId('explore-worlds')).toHaveTextContent('WORLDS 0 / 37')
  })

  it('ignores duplicate and unknown ids in the log', () => {
    mountSelect(['harbor', 'harbor', 'not-a-world'])
    expect(screen.getByTestId('explore-worlds')).toHaveTextContent('WORLDS 1 / 37')
  })

  it('still lists the campaign alongside it', () => {
    mountSelect()
    expect(screen.getByTestId('chapter-1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /First Light/ })).toBeInTheDocument()
  })
})

describe('App explore routing', () => {
  it('stays on the campaign menu until explore is chosen', () => {
    mountApp()
    expect(screen.getByTestId('menu')).toBeInTheDocument()
    expect(screen.queryByTestId('explore')).not.toBeInTheDocument()
  })

  it('raises the explore screen and tells the host', async () => {
    const { onExplore } = await enterExplore()
    expect(onExplore).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('explore')).toBeInTheDocument()
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument()
    expect(screen.queryByTestId('play')).not.toBeInTheDocument()
  })

  it('flies the explore HUD and no campaign screen behind it', async () => {
    await enterExplore()
    expect(screen.getByTestId('explore-hud')).toBeInTheDocument()
    expect(screen.queryByTestId('play')).not.toBeInTheDocument()
  })

  it('flies the campaign HUD and not the explore HUD on a mission', async () => {
    mountApp()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.getByTestId('play')).toBeInTheDocument()
    expect(screen.getByLabelText('Telemetry')).toBeInTheDocument()
    expect(screen.queryByTestId('explore-hud')).not.toBeInTheDocument()
    expect(screen.queryByTestId('explore')).not.toBeInTheDocument()
  })

  it('holds the explore screen up while the first snapshot is still missing', async () => {
    await enterExplore({ explore: null })
    expect(screen.getByTestId('explore')).toBeInTheDocument()
    expect(screen.queryByTestId('explore-hud')).not.toBeInTheDocument()
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument()
  })

  it('leaves explore mode from the exit control', async () => {
    const { onExitExplore, onMenu } = await enterExplore()
    await fireEvent.click(screen.getByTestId('explore-exit'))
    expect(onExitExplore).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('menu')).toBeInTheDocument()
    // Leaving explore is not leaving a mission.
    expect(onMenu).not.toHaveBeenCalled()
  })

  it('leaves the campaign alone: a mission still routes as it always did', async () => {
    const { onSelectLevel } = mountApp()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(onSelectLevel).toHaveBeenCalledWith('l01')
    expect(screen.getByTestId('play')).toBeInTheDocument()
  })
})

describe('App explore target list', () => {
  it('keeps the target list down until it is asked for', async () => {
    await enterExplore()
    expect(screen.queryByTestId('target-list')).not.toBeInTheDocument()
  })

  it('toggles the target list on Tab', async () => {
    await enterExplore()
    await fireEvent.keyDown(window, { key: 'Tab' })
    expect(screen.getByTestId('target-list')).toBeInTheDocument()
    await fireEvent.keyDown(window, { key: 'Tab' })
    expect(screen.queryByTestId('target-list')).not.toBeInTheDocument()
  })

  it('opens the target list from its button too', async () => {
    await enterExplore()
    await fireEvent.click(screen.getByTestId('explore-targets'))
    expect(screen.getByTestId('target-list')).toBeInTheDocument()
  })

  it('passes a chosen target up to the host', async () => {
    const { onSetTarget } = await enterExplore()
    await fireEvent.keyDown(window, { key: 'Tab' })
    await fireEvent.click(screen.getByTestId('target-cormorant'))
    expect(onSetTarget).toHaveBeenCalledWith('cormorant')
  })

  it('closes on Escape and stays in explore mode', async () => {
    const { onExitExplore } = await enterExplore()
    await fireEvent.keyDown(window, { key: 'Tab' })
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('target-list')).not.toBeInTheDocument()
    expect(screen.getByTestId('explore')).toBeInTheDocument()
    expect(onExitExplore).not.toHaveBeenCalled()
  })

  it('leaves explore mode on Escape once the list is down', async () => {
    const { onExitExplore } = await enterExplore()
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(onExitExplore).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('menu')).toBeInTheDocument()
  })

  it('comes back to explore with the list closed', async () => {
    await enterExplore()
    await fireEvent.keyDown(window, { key: 'Tab' })
    expect(screen.getByTestId('target-list')).toBeInTheDocument()
    await fireEvent.keyDown(window, { key: 'Escape' })
    await fireEvent.keyDown(window, { key: 'Escape' })
    await fireEvent.click(screen.getByRole('button', { name: /explore/i }))
    expect(screen.queryByTestId('target-list')).not.toBeInTheDocument()
  })

  it('ignores Tab outside explore mode', async () => {
    mountApp()
    await fireEvent.keyDown(window, { key: 'Tab' })
    expect(screen.queryByTestId('target-list')).not.toBeInTheDocument()
    expect(screen.getByTestId('menu')).toBeInTheDocument()
  })
})

describe('App explore wiring', () => {
  it('hands the universe to the explore HUD', async () => {
    await enterExplore({ explore: exploreSnap(['cinder', 'verity']) })
    // 37 is the cluster's body count: it can only have come from `universe`.
    expect(screen.getByTestId('explore-hud')).toHaveTextContent(/37/)
  })

  it('hands the live snapshot to the explore HUD', async () => {
    await enterExplore({ explore: exploreSnap([], 'cormorant') })
    expect(screen.getByTestId('explore-hud')).toHaveTextContent(/cormorant/i)
  })
})

describe('App nav marker', () => {
  const marker = (over: Partial<NavMarkerState> = {}): NavMarkerState => ({
    screen: { x: 400, y: 300 },
    onScreen: true,
    label: 'Cormorant',
    distance: 4.2e8,
    ...over,
  })

  it('does not draw a marker when nothing is targeted', async () => {
    await enterExplore({ navMarker: null })
    expect(screen.queryByTestId('nav-marker')).not.toBeInTheDocument()
  })

  it('draws a reticle on the target when it is on screen', async () => {
    await enterExplore({ navMarker: marker() })
    expect(screen.getByTestId('nav-marker')).toBeInTheDocument()
    expect(screen.getByTestId('nav-reticle')).toBeInTheDocument()
    expect(screen.getByTestId('nav-marker')).toHaveTextContent(/cormorant/i)
  })

  it('draws an edge pointer instead when the target is off screen', async () => {
    await enterExplore({ navMarker: marker({ onScreen: false, screen: { x: -9000, y: 120 } }) })
    expect(screen.getByTestId('nav-pointer')).toBeInTheDocument()
    expect(screen.queryByTestId('nav-reticle')).not.toBeInTheDocument()
  })

  it('never draws the marker outside explore mode', () => {
    mountApp({ navMarker: marker() })
    expect(screen.queryByTestId('nav-marker')).not.toBeInTheDocument()
  })

  it('hides the marker while the target list covers the screen', async () => {
    await enterExplore({ navMarker: marker() })
    expect(screen.getByTestId('nav-marker')).toBeInTheDocument()
    await fireEvent.keyDown(window, { key: 'Tab' })
    expect(screen.getByTestId('target-list')).toBeInTheDocument()
    expect(screen.queryByTestId('nav-marker')).not.toBeInTheDocument()
  })
})
