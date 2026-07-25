// Imported for its type augmentation as well as its matchers: `vitest.setup.ts`
// registers them at runtime, but it sits outside tsconfig's `include`, so
// without this line `tsc --noEmit` does not know `toHaveClass` exists.
import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/svelte'
import Hud from './Hud.svelte'
import { NO_VALUE } from './format'
import type { Elements } from '../physics/orbit'
import type { Body, BodySnapshot } from '../physics/types'
import type { LevelDef, Objective } from '../levels/schema'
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

const LAND: Objective = {
  kind: 'land',
  bodyId: 'home',
  padCenter: Math.PI,
  padHalfWidth: 0.25,
  landSpeedLimit: 300,
}

function makeLevel(objective: Objective = LAND): LevelDef {
  return {
    id: 'l1',
    chapter: 1,
    name: 'First Light',
    hint: 'Drag off the surface to aim.',
    bodies: [HOME],
    startAngle: 0,
    maxLaunchSpeed: 2500,
    escapeRadius: 5e8,
    maxFlightSeconds: 7200,
    timeScaleDefault: 1,
    objective,
    parAttempts: 3,
    parDv: 2000,
    solution: null,
  }
}

const ELEMENTS: Elements = {
  a: 3e6,
  e: 0.2,
  periapsis: 2.4e6,
  apoapsis: 3.6e6,
  period: 5000,
  bound: true,
}

function makeSnap(over: Partial<WorldSnapshot> = {}): WorldSnapshot {
  return {
    t: 128,
    phase: 'flying',
    ship: { pos: { x: 2.1e6, y: 0 }, vel: { x: 0, y: 1200 }, t: 128 },
    bodies: [HOME_SNAP],
    trail: [],
    attempts: 2,
    dv: 1800,
    outcome: { kind: 'running' },
    elements: ELEMENTS,
    dominantId: 'home',
    altitude: 412_800,
    relSpeed: 186,
    rangeToTarget: 1.5e6,
    ...over,
  }
}

/** The aiming state the world reports before a shot commits: no ship, no numbers. */
function aimingSnap(): WorldSnapshot {
  return makeSnap({
    t: 0,
    phase: 'aiming',
    ship: null,
    elements: null,
    dominantId: null,
    altitude: NaN,
    relSpeed: NaN,
    rangeToTarget: NaN,
    attempts: 0,
    dv: 0,
  })
}

describe('Hud objective line', () => {
  it('states the landing target, the pad width and the speed limit', () => {
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(), warp: 1 } })
    const line = screen.getByTestId('objective').textContent ?? ''
    expect(line).toMatch(/LAND ON HOME/)
    expect(line).toMatch(/14°/)
    expect(line).toMatch(/300 m\/s/)
  })

  it('states the revolution and the altitude floor for an orbit objective', () => {
    const objective: Objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 50_000 }
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(objective), warp: 1 } })
    const line = screen.getByTestId('objective').textContent ?? ''
    expect(line).toMatch(/ORBIT HOME/)
    expect(line).toMatch(/1 REV/)
    expect(line).toMatch(/50\.0 km/)
  })

  it('states the gate radius for a gate objective', () => {
    const objective: Objective = { kind: 'gate', x: 4e7, y: 0, radius: 120_000 }
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(objective), warp: 1 } })
    const line = screen.getByTestId('objective').textContent ?? ''
    expect(line).toMatch(/GATE/)
    expect(line).toMatch(/120\.0 km/)
  })
})

describe('Hud telemetry', () => {
  it('labels every readout', () => {
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(), warp: 1 } })
    for (const label of ['ALT', 'VEL', 'REL VEL', 'PERI', 'APO', 'RANGE', 'ATTEMPT', 'WARP']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('shows the objective and telemetry', () => {
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(), warp: 1 } })
    expect(screen.getByText(/ALT/)).toBeInTheDocument()
    expect(screen.getByText('412.8 km')).toBeInTheDocument()
  })

  it('formats each value in the largest readable unit', () => {
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(), warp: 25 } })
    expect(screen.getByTestId('alt')).toHaveTextContent('412.8 km')
    expect(screen.getByTestId('vel')).toHaveTextContent('1.20 km/s')
    expect(screen.getByTestId('relvel')).toHaveTextContent('186 m/s')
    expect(screen.getByTestId('peri')).toHaveTextContent('2400.0 km')
    expect(screen.getByTestId('apo')).toHaveTextContent('3600.0 km')
    expect(screen.getByTestId('range')).toHaveTextContent('1500.0 km')
  })

  it('counts attempts against par and shows the current warp', () => {
    render(Hud, { props: { snap: makeSnap({ attempts: 2 }), level: makeLevel(), warp: 100 } })
    expect(screen.getByTestId('attempt')).toHaveTextContent('2 / 3')
    expect(screen.getByTestId('warp')).toHaveTextContent('100x')
  })

  it('reads out nothing but placeholders before a shot is committed', () => {
    render(Hud, { props: { snap: aimingSnap(), level: makeLevel(), warp: 1 } })
    for (const id of ['alt', 'vel', 'relvel', 'peri', 'apo', 'range']) {
      expect(screen.getByTestId(id)).toHaveTextContent(NO_VALUE)
    }
  })

  it('reports no apoapsis on an escape trajectory', () => {
    const elements: Elements = {
      a: -4e6,
      e: 1.4,
      periapsis: 1.9e6,
      apoapsis: Infinity,
      period: Infinity,
      bound: false,
    }
    render(Hud, { props: { snap: makeSnap({ elements }), level: makeLevel(), warp: 1 } })
    expect(screen.getByTestId('apo')).toHaveTextContent(NO_VALUE)
    expect(screen.getByTestId('peri')).toHaveTextContent('1900.0 km')
  })
})

describe('Hud warnings', () => {
  it('leaves periapsis plain when it clears the dominant body', () => {
    render(Hud, { props: { snap: makeSnap(), level: makeLevel(), warp: 1 } })
    expect(screen.getByTestId('peri')).not.toHaveClass('warn')
  })

  it('warns when periapsis is below the surface', () => {
    const elements: Elements = { ...ELEMENTS, periapsis: 1.0e6 }
    render(Hud, { props: { snap: makeSnap({ elements }), level: makeLevel(), warp: 1 } })
    expect(screen.getByTestId('peri')).toHaveClass('warn')
  })

  it('does not warn when there is no dominant body to fall into', () => {
    const elements: Elements = { ...ELEMENTS, periapsis: 1.0e6 }
    render(Hud, {
      props: { snap: makeSnap({ elements, dominantId: null }), level: makeLevel(), warp: 1 },
    })
    expect(screen.getByTestId('peri')).not.toHaveClass('warn')
  })

  it('flags a hot approach in danger colour', () => {
    const snap = makeSnap({ altitude: 12_000, relSpeed: 412 })
    render(Hud, { props: { snap, level: makeLevel(), warp: 1 } })
    expect(screen.getByTestId('relvel')).toHaveClass('danger')
  })

  it('leaves a slow approach alone', () => {
    const snap = makeSnap({ altitude: 12_000, relSpeed: 240 })
    render(Hud, { props: { snap, level: makeLevel(), warp: 1 } })
    expect(screen.getByTestId('relvel')).not.toHaveClass('danger')
  })

  it('leaves a fast pass at altitude alone', () => {
    const snap = makeSnap({ altitude: 400_000, relSpeed: 1200 })
    render(Hud, { props: { snap, level: makeLevel(), warp: 1 } })
    expect(screen.getByTestId('relvel')).not.toHaveClass('danger')
  })

  it('has no landing speed limit to break when the objective is a gate', () => {
    const objective: Objective = { kind: 'gate', x: 4e7, y: 0, radius: 120_000 }
    const snap = makeSnap({ altitude: 12_000, relSpeed: 412 })
    render(Hud, { props: { snap, level: makeLevel(objective), warp: 1 } })
    expect(screen.getByTestId('relvel')).not.toHaveClass('danger')
  })
})
