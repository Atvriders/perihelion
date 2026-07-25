import { describe, it, expect } from 'vitest'
import { starsFor } from './scoring'
import type { LevelDef } from '../levels/schema'

const BASE: LevelDef = {
  id: 'l1',
  chapter: 1,
  name: 'First Light',
  hint: 'Drag from the surface to aim.',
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
  objective: { kind: 'land', bodyId: 'home', padCenter: Math.PI, padHalfWidth: 0.25, landSpeedLimit: 300 },
  parAttempts: 3,
  parDv: 2000,
  solution: null,
}

const level = (parAttempts: number, parDv: number): LevelDef => ({ ...BASE, parAttempts, parDv })

describe('starsFor', () => {
  it('awards three stars for a win inside both pars', () => {
    expect(starsFor(level(3, 2000), 1, 1200)).toBe(3)
  })

  it('treats par as inclusive on both axes', () => {
    expect(starsFor(level(3, 2000), 3, 2000)).toBe(3)
  })

  it('drops to two stars for a shot one m/s over par dv', () => {
    expect(starsFor(level(3, 2000), 3, 2001)).toBe(2)
  })

  it('drops to two stars for a shot far over par dv', () => {
    expect(starsFor(level(3, 2000), 1, 100000)).toBe(2)
  })

  it('drops to one star one attempt over par, however cheap the shot', () => {
    expect(starsFor(level(3, 2000), 4, 1)).toBe(1)
  })

  it('awards one star when both pars are missed', () => {
    expect(starsFor(level(3, 2000), 9, 2400)).toBe(1)
  })

  it('still earns three stars a hair under par dv', () => {
    expect(starsFor(level(3, 2000), 2, 1999.999999)).toBe(3)
  })

  it('reads the pars off the level it is given', () => {
    // The same shot: 2 attempts at 400 m/s.
    expect(starsFor(level(1, 500), 2, 400)).toBe(1)
    expect(starsFor(level(5, 300), 2, 400)).toBe(2)
    expect(starsFor(level(5, 500), 2, 400)).toBe(3)
  })

  it('never returns zero — a win is always worth at least one star', () => {
    for (const attempts of [1, 2, 3, 4, 17, 250]) {
      for (const dv of [0.5, 1999, 2000, 2001, 9e6]) {
        expect([1, 2, 3]).toContain(starsFor(level(3, 2000), attempts, dv))
      }
    }
  })

  it('does not mutate the level it scores', () => {
    const l = level(3, 2000)
    starsFor(l, 5, 5000)
    expect(l.parAttempts).toBe(3)
    expect(l.parDv).toBe(2000)
  })
})
