import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import ResultModal from './ResultModal.svelte'
import type { Body } from '../physics/types'
import type { LevelDef, Objective } from '../levels/schema'
import type { LossResult, Result, WinResult } from './result'

const HOME: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0x8899aa,
  start: true,
  fixed: { x: 0, y: 0 },
}

const NEIGHBOR: Body = {
  id: 'neighbor',
  name: 'Vesper',
  mass: 1.3e22,
  radius: 1.19e6,
  color: 0xcc9977,
  fixed: { x: 4e8, y: 0 },
}

const LAND: Objective = {
  kind: 'land',
  bodyId: 'home',
  padCenter: Math.PI,
  padHalfWidth: 0.25,
  landSpeedLimit: 300,
}

function makeLevel(objective: Objective = LAND, bodies: Body[] = [HOME]): LevelDef {
  return {
    id: 'l01',
    chapter: 1,
    name: 'First Light',
    hint: 'Drag off the surface to aim.',
    bodies,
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

const NEXT = { ...makeLevel(), id: 'l02', name: 'Ballistic' }

const win = (over: Partial<WinResult> = {}): Result => ({
  kind: 'won',
  stars: 3,
  attempts: 2,
  dv: 1421,
  ...over,
})

const loss = (over: Partial<LossResult> = {}): Result => ({
  kind: 'lost',
  reason: 'hard-impact',
  impactSpeed: 412,
  bodyId: 'home',
  ...over,
})

function mount(result: Result, level: LevelDef = makeLevel(), next: LevelDef | null = NEXT) {
  const onRetry = vi.fn()
  const onNext = vi.fn()
  const onMenu = vi.fn()
  render(ResultModal, { props: { result, level, next, onRetry, onNext, onMenu } })
  return { onRetry, onNext, onMenu }
}

const button = (name: RegExp): HTMLElement => screen.getByRole('button', { name })

describe('ResultModal on a win', () => {
  it('announces itself as a modal dialog', () => {
    mount(win())
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  })

  it('titles a landing LANDED', () => {
    mount(win())
    expect(screen.getByTestId('result-title')).toHaveTextContent('LANDED')
  })

  it('titles a completed revolution ORBIT ACHIEVED', () => {
    const objective: Objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 50_000 }
    mount(win(), makeLevel(objective))
    expect(screen.getByTestId('result-title')).toHaveTextContent('ORBIT ACHIEVED')
  })

  it('titles a gate pass GATE CLEARED', () => {
    const objective: Objective = { kind: 'gate', x: 4e8, y: 0, radius: 120_000 }
    mount(win(), makeLevel(objective))
    expect(screen.getByTestId('result-title')).toHaveTextContent('GATE CLEARED')
  })

  it('fills one star glyph per star earned', () => {
    mount(win({ stars: 2 }))
    expect(screen.getByTestId('stars')).toHaveTextContent('★★☆')
  })

  it('labels the star row for a screen reader', () => {
    mount(win({ stars: 2 }))
    expect(screen.getByTestId('stars')).toHaveAttribute('aria-label', '2 of 3 stars')
  })

  it('scores attempts against par', () => {
    mount(win({ attempts: 2 }))
    expect(screen.getByTestId('stat-attempts')).toHaveTextContent('2 / 3')
  })

  it('scores launch dv against par', () => {
    mount(win({ dv: 1421 }))
    expect(screen.getByTestId('stat-dv')).toHaveTextContent('1.42 km/s')
    expect(screen.getByTestId('stat-dv')).toHaveTextContent('2.00 km/s')
  })

  it('flags the axis that cost a star', () => {
    mount(win({ stars: 2, attempts: 2, dv: 2400 }))
    expect(screen.getByTestId('stat-attempts')).not.toHaveClass('over')
    expect(screen.getByTestId('stat-dv')).toHaveClass('over')
  })

  it('offers the next mission when there is one', async () => {
    const { onNext } = mount(win())
    const next = button(/next/i)
    expect(next).toHaveTextContent(/Ballistic/)
    await fireEvent.click(next)
    expect(onNext).toHaveBeenCalledTimes(1)
  })

  it('drops the next button on the last mission of the campaign', () => {
    mount(win(), makeLevel(), null)
    expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument()
  })

  it('still offers retry and the mission list', async () => {
    const { onRetry, onMenu } = mount(win())
    await fireEvent.click(button(/retry/i))
    await fireEvent.click(button(/missions/i))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onMenu).toHaveBeenCalledTimes(1)
  })
})

describe('ResultModal on a loss', () => {
  it('never offers the next mission', () => {
    mount(loss())
    expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument()
  })

  it('shows no stars', () => {
    mount(loss())
    expect(screen.queryByTestId('stars')).not.toBeInTheDocument()
  })

  it('reports a touchdown over the speed limit with both numbers', () => {
    mount(loss({ impactSpeed: 412 }))
    expect(screen.getByTestId('result-title')).toHaveTextContent('IMPACT')
    const reason = screen.getByTestId('result-reason').textContent ?? ''
    expect(reason).toMatch(/412 m\/s/)
    expect(reason).toMatch(/300 m\/s/)
  })

  it('reports a gentle touchdown off the pad as a miss, not a crash speed', () => {
    mount(loss({ impactSpeed: 120 }))
    const reason = screen.getByTestId('result-reason').textContent ?? ''
    expect(reason).toMatch(/pad/i)
    expect(reason).not.toMatch(/120 m\/s/)
  })

  it('names the wrong world that was struck', () => {
    mount(
      loss({ reason: 'wrong-body', bodyId: 'neighbor' }),
      makeLevel(LAND, [HOME, NEIGHBOR]),
    )
    const reason = screen.getByTestId('result-reason').textContent ?? ''
    expect(reason).toMatch(/Vesper/)
    expect(reason).toMatch(/Home/)
  })

  it('reports an escape with the radius that was crossed', () => {
    mount(loss({ reason: 'escaped', impactSpeed: null, bodyId: null }))
    expect(screen.getByTestId('result-title')).toHaveTextContent(/DEEP SPACE/i)
    expect(screen.getByTestId('result-reason')).toHaveTextContent('500.00 Mm')
  })

  it('reports an altitude-floor breach with the floor', () => {
    const objective: Objective = { kind: 'orbit', bodyId: 'home', revolutions: 1, minAltitude: 50_000 }
    mount(loss({ reason: 'too-low', impactSpeed: null, bodyId: null }), makeLevel(objective))
    expect(screen.getByTestId('result-reason')).toHaveTextContent('50.0 km')
  })

  it('reports a timeout with the flight budget', () => {
    mount(loss({ reason: 'timeout', impactSpeed: null, bodyId: null }))
    expect(screen.getByTestId('result-reason')).toHaveTextContent('2:00:00')
  })

  it('offers retry', async () => {
    const { onRetry } = mount(loss())
    await fireEvent.click(button(/retry/i))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
