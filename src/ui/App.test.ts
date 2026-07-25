import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import App from './App.svelte'
import { emptyProgress } from '../state/progress'
import type { Progress } from '../state/progress'
import type { Body, BodySnapshot } from '../physics/types'
import type { LevelDef } from '../levels/schema'
import type { WorldSnapshot } from '../sim/world'
import type { Result } from './result'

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
const SANDBOX = makeLevel('sandbox', 'Sandbox')

function makeSnap(over: Partial<WorldSnapshot> = {}): WorldSnapshot {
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
    ...over,
  }
}

type Overrides = {
  level?: LevelDef | null
  snap?: WorldSnapshot | null
  result?: Result | null
  progress?: Progress
}

function mount(over: Overrides = {}) {
  const handlers = {
    onSelectLevel: vi.fn(),
    onRetry: vi.fn(),
    onNext: vi.fn(),
    onMenu: vi.fn(),
    onSettingsChange: vi.fn(),
    onResetProgress: vi.fn(),
  }
  render(App, {
    props: {
      levels: LEVELS,
      sandbox: SANDBOX,
      progress: over.progress ?? emptyProgress(),
      level: over.level === undefined ? LEVELS[0] : over.level,
      next: LEVELS[1],
      snap: over.snap === undefined ? makeSnap() : over.snap,
      warp: 1 as const,
      result: over.result ?? null,
      ...handlers,
    },
  })
  return handlers
}

describe('App routing', () => {
  it('opens on the mission list', () => {
    mount()
    expect(screen.getByTestId('menu')).toBeInTheDocument()
    expect(screen.queryByTestId('play')).not.toBeInTheDocument()
  })

  it('shows the game title on the menu', () => {
    mount()
    expect(screen.getByTestId('menu')).toHaveTextContent('PERIHELION')
  })

  it('goes to the play screen when a mission is chosen', async () => {
    const { onSelectLevel } = mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(onSelectLevel).toHaveBeenCalledWith('l01')
    expect(screen.getByTestId('play')).toBeInTheDocument()
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument()
  })

  it('flies the HUD alongside the level while playing', async () => {
    mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.getByLabelText('Telemetry')).toBeInTheDocument()
    expect(screen.getByTestId('mission-name')).toHaveTextContent('First Light')
  })

  it('returns to the mission list from the play screen', async () => {
    const { onMenu } = mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    await fireEvent.click(screen.getByRole('button', { name: /missions/i }))
    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('menu')).toBeInTheDocument()
  })

  it('returns to the mission list on Escape', async () => {
    const { onMenu } = mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('menu')).toBeInTheDocument()
  })

  it('ignores Escape while already on the mission list', async () => {
    const { onMenu } = mount()
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(onMenu).not.toHaveBeenCalled()
  })

  it('stays on the menu when there is no level loaded', async () => {
    mount({ level: null, snap: null })
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.queryByTestId('play')).not.toBeInTheDocument()
  })
})

describe('App play screen', () => {
  it('shows the level hint until the shot is away', async () => {
    mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.getByTestId('tutorial')).toHaveTextContent('Drag off the surface to aim.')
  })

  it('hides the hint once the shot is flying', async () => {
    mount({ snap: makeSnap({ phase: 'flying', attempts: 1 }) })
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.queryByTestId('tutorial')).not.toBeInTheDocument()
  })

  it('retries the mission', async () => {
    const { onRetry } = mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    await fireEvent.click(screen.getByRole('button', { name: /^retry/i }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('raises the result modal when a shot resolves', async () => {
    const result: Result = { kind: 'won', stars: 3, attempts: 1, dv: 1200 }
    mount({ result })
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('result-title')).toHaveTextContent('LANDED')
  })

  it('leaves the result modal down while the shot is live', async () => {
    mount()
    await fireEvent.click(screen.getByRole('button', { name: /First Light/ }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('App settings', () => {
  it('passes a settings change straight through', async () => {
    const { onSettingsChange } = mount()
    await fireEvent.click(screen.getByRole('switch', { name: /audio/i }))
    expect(onSettingsChange).toHaveBeenCalledWith({ muted: true, reducedMotion: false })
  })

  it('passes a confirmed progress reset straight through', async () => {
    const { onResetProgress } = mount()
    await fireEvent.click(screen.getByRole('button', { name: /reset progress/i }))
    await fireEvent.click(screen.getByRole('button', { name: /confirm/i }))
    expect(onResetProgress).toHaveBeenCalledTimes(1)
  })
})
