// Imported for its type augmentation as well as its matchers: `vitest.setup.ts`
// registers them at runtime, but it sits outside tsconfig's `include`, so
// without this line `tsc --noEmit` does not know `toHaveClass` exists.
import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/svelte'
import ExploreHud from './ExploreHud.svelte'
import { NO_VALUE } from './format'
import type { Body, BodySnapshot } from '../physics/types'
import type { ExplorerSnapshot } from '../sim/explorer'
import type { UniverseDef } from '../universe/schema'

const SUN: Body = {
  id: 'sun',
  name: 'Lantern',
  mass: 1.99e30,
  radius: 6.96e8,
  color: 0xffd27f,
  fixed: { x: 0, y: 0 },
}

const HARBOR: Body = {
  id: 'harbor',
  name: 'Harbor',
  mass: 7.4e24,
  radius: 6.9e6,
  color: 0x2f7fd4,
  atmosphere: 0.62,
  rail: { parent: 'sun', a: 1.35e10, e: 0.02, phase: 0 },
}

const CORMORANT: Body = {
  id: 'cormorant',
  name: 'Cormorant',
  mass: 1.4e27,
  radius: 6.6e7,
  color: 0xd9a05b,
  atmosphere: 0.8,
  rail: { parent: 'sun', a: 2.1e10, e: 0.05, phase: 1 },
}

/** Filler worlds, so the universe under test is a real 37-body cluster. */
const FILLERS: Body[] = Array.from({ length: 34 }, (_, i) => ({
  id: `w${i}`,
  name: `World ${i}`,
  mass: 4e24,
  radius: 5e6,
  color: 0x8a7a6b,
  rail: { parent: 'sun', a: 6e9 + i * 4e8, e: 0.02, phase: i },
}))

const UNIVERSE: UniverseDef = {
  id: 'test-cluster',
  name: 'Test Cluster',
  bodies: [SUN, HARBOR, CORMORANT, ...FILLERS],
  startBodyId: 'harbor',
  startAngle: Math.PI / 2,
  maxLaunchSpeed: 12000,
}

const snapOf = (body: Body, pos: { x: number; y: number }): BodySnapshot => ({
  id: body.id,
  pos,
  vel: { x: 0, y: 0 },
  body,
})

function makeSnap(over: Partial<ExplorerSnapshot> = {}): ExplorerSnapshot {
  return {
    t: 48_200,
    phase: 'flying',
    ship: { pos: { x: 2.1e10, y: 0 }, vel: { x: 0, y: 1200 }, t: 48_200 },
    bodies: [snapOf(SUN, { x: 0, y: 0 }), snapOf(HARBOR, { x: 1.35e10, y: 0 })],
    trail: [],
    attempts: 0,
    dv: 0,
    outcome: { kind: 'running' },
    elements: null,
    dominantId: 'sun',
    altitude: 412_800,
    relSpeed: 186,
    rangeToTarget: NaN,

    explorePhase: 'flying',
    thrustLevel: 'gentle',
    thrusting: false,
    landedOn: null,
    hardLanding: false,
    targetId: null,
    targetRange: NaN,
    targetClosing: NaN,
    targetEta: Infinity,
    visited: ['harbor'],
    ...over,
  }
}

type Warp = 1 | 10 | 100 | 1000 | 10000

function mount(snap: ExplorerSnapshot = makeSnap(), warp: Warp = 1) {
  return render(ExploreHud, { props: { snap, universe: UNIVERSE, warp } })
}

describe('ExploreHud telemetry', () => {
  it('labels every readout', () => {
    mount()
    for (const label of ['ALT', 'VEL', 'ENGINE', 'WARP', 'WORLDS']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('formats altitude and speed in the largest readable unit', () => {
    mount()
    expect(screen.getByTestId('alt')).toHaveTextContent('412.8 km')
    expect(screen.getByTestId('vel')).toHaveTextContent('1.20 km/s')
  })

  it('reads out a placeholder speed when there is no ship yet', () => {
    mount(makeSnap({ ship: null }))
    expect(screen.getByTestId('vel')).toHaveTextContent(NO_VALUE)
  })

  it('names the explore warp tier', () => {
    mount(makeSnap(), 10000)
    expect(screen.getByTestId('warp')).toHaveTextContent('10000x')
  })

  it('counts the worlds seen against the size of the cluster', () => {
    mount(makeSnap({ visited: ['harbor', 'sun', 'cormorant'] }))
    expect(screen.getByTestId('worlds')).toHaveTextContent('3 / 37')
  })

  it('never shows attempts or launch burn — explore scores nothing', () => {
    mount(makeSnap({ attempts: 4, dv: 2200 }))
    expect(screen.queryByText(/ATTEMPT/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ΔV/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('attempt')).not.toBeInTheDocument()
  })
})

describe('ExploreHud engine', () => {
  it('starts on the gentle engine', () => {
    mount()
    expect(screen.getByTestId('thrust')).toHaveTextContent('GENTLE')
  })

  it('renders POWERFUL after a thrust-level change', async () => {
    const { rerender } = mount()
    expect(screen.getByTestId('thrust')).toHaveTextContent('GENTLE')

    await rerender({ snap: makeSnap({ thrustLevel: 'powerful' }) })
    expect(screen.getByTestId('thrust')).toHaveTextContent('POWERFUL')
  })

  it('marks the engine while it is actually burning', () => {
    mount(makeSnap({ thrusting: true }))
    expect(screen.getByTestId('thrust')).toHaveTextContent('BURN')
    expect(screen.getByTestId('thrust')).toHaveClass('accent')
  })

  it('leaves the engine unmarked while coasting', () => {
    mount()
    expect(screen.getByTestId('thrust')).not.toHaveTextContent('BURN')
    expect(screen.getByTestId('thrust')).not.toHaveClass('accent')
  })
})

describe('ExploreHud status', () => {
  it('names the world the ship is parked on', () => {
    mount(makeSnap({ explorePhase: 'landed', landedOn: 'harbor' }))
    expect(screen.getByTestId('status')).toHaveTextContent('LANDED')
    expect(screen.getByTestId('status')).toHaveTextContent('HARBOR')
  })

  it('flags a hard landing without calling it a failure', () => {
    mount(makeSnap({ explorePhase: 'landed', landedOn: 'harbor', hardLanding: true }))
    expect(screen.getByTestId('status')).toHaveTextContent('HARD')
    expect(screen.getByTestId('status')).not.toHaveTextContent(/LOST|CRASH|FAIL/)
  })

  it('names the dominant attractor in flight', () => {
    mount()
    expect(screen.getByTestId('status')).toHaveTextContent('IN FLIGHT')
    expect(screen.getByTestId('status')).toHaveTextContent('LANTERN')
  })

  it('says deep space when nothing is pulling', () => {
    mount(makeSnap({ dominantId: null }))
    expect(screen.getByTestId('status')).toHaveTextContent('DEEP SPACE')
  })
})

describe('ExploreHud target readout', () => {
  const targeted = (over: Partial<ExplorerSnapshot> = {}): ExplorerSnapshot =>
    makeSnap({
      targetId: 'cormorant',
      targetRange: 1.24e10,
      targetClosing: 4200,
      targetEta: 7200,
      ...over,
    })

  it('shows no target block until something is targeted', () => {
    mount()
    expect(screen.queryByTestId('target')).not.toBeInTheDocument()
    expect(screen.queryByTestId('target-name')).not.toBeInTheDocument()
  })

  it('names the target and formats its range', () => {
    mount(targeted())
    expect(screen.getByTestId('target-name')).toHaveTextContent('CORMORANT')
    expect(screen.getByTestId('target-range')).toHaveTextContent('12.40 Gm')
  })

  it('shows closing speed and ETA', () => {
    mount(targeted())
    expect(screen.getByTestId('target-closing')).toHaveTextContent('4.20 km/s')
    expect(screen.getByTestId('target-eta')).toHaveTextContent('2:00:00')
  })

  it('has no ETA while receding, and says so in warning colour', () => {
    mount(targeted({ targetClosing: -240, targetEta: Infinity }))
    expect(screen.getByTestId('target-eta')).toHaveTextContent(NO_VALUE)
    expect(screen.getByTestId('target-closing')).toHaveTextContent('-240 m/s')
    expect(screen.getByTestId('target-closing')).toHaveClass('warn')
  })

  it('leaves an approaching target unwarned', () => {
    mount(targeted())
    expect(screen.getByTestId('target-closing')).not.toHaveClass('warn')
  })

  it('falls back to the id when the universe does not name the target', () => {
    mount(targeted({ targetId: 'ghost' }))
    expect(screen.getByTestId('target-name')).toHaveTextContent('GHOST')
  })
})
