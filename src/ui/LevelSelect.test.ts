// Imported for its type augmentation as well as its matchers: `vitest.setup.ts`
// registers them at runtime, but it sits outside tsconfig's `include`, so
// without this line `tsc --noEmit` does not know `toHaveAttribute` exists.
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import LevelSelect from './LevelSelect.svelte'
import { emptyProgress, recordWin } from '../state/progress'
import type { Progress } from '../state/progress'
import type { Body } from '../physics/types'
import type { LevelDef } from '../levels/schema'
import type { Stars } from '../sim/scoring'

const HOME: Body = {
  id: 'home',
  name: 'Home',
  mass: 7.35e22,
  radius: 1.737e6,
  color: 0x8899aa,
  start: true,
  fixed: { x: 0, y: 0 },
}

function makeLevel(id: string, chapter: 1 | 2 | 3 | 4 | 5, name: string): LevelDef {
  return {
    id,
    chapter,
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

const CHAPTER_ONE = ['First Light', 'Ballistic', 'The Neighbor', 'Soft Touch']
const CHAPTER_TWO = ['Falling Sideways', 'Low Pass', 'Moving Target', 'Threading']

const LEVELS: readonly LevelDef[] = [
  ...CHAPTER_ONE.map((name, i) => makeLevel(`l0${i + 1}`, 1, name)),
  ...CHAPTER_TWO.map((name, i) => makeLevel(`l0${i + 5}`, 2, name)),
]

const SANDBOX = makeLevel('sandbox', 1, 'Sandbox')

/** Progress with the listed levels solved at the listed star counts. */
function solved(...wins: readonly (readonly [string, Stars])[]): Progress {
  let p = emptyProgress()
  for (const [id, stars] of wins) p = recordWin(p, id, stars, 1, 1000)
  return p
}

function mount(progress: Progress = emptyProgress()) {
  const onSelect = vi.fn()
  render(LevelSelect, { props: { levels: LEVELS, sandbox: SANDBOX, progress, onSelect } })
  return onSelect
}

const card = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })

describe('LevelSelect layout', () => {
  it('lays the campaign out as one row per chapter', () => {
    mount()
    expect(screen.getByTestId('chapter-1')).toBeInTheDocument()
    expect(screen.getByTestId('chapter-2')).toBeInTheDocument()
    expect(screen.queryByTestId('chapter-3')).not.toBeInTheDocument()
  })

  it('names every chapter', () => {
    mount()
    expect(screen.getByTestId('chapter-1')).toHaveTextContent('BASICS')
    expect(screen.getByTestId('chapter-2')).toHaveTextContent('ORBITS')
  })

  it('renders a card for every campaign level', () => {
    mount()
    for (const name of [...CHAPTER_ONE, ...CHAPTER_TWO]) {
      expect(card(new RegExp(name))).toBeInTheDocument()
    }
  })

  it('numbers the missions in campaign order', () => {
    mount()
    expect(screen.getByTestId('index-l01')).toHaveTextContent('01')
    expect(screen.getByTestId('index-l05')).toHaveTextContent('05')
  })

  it('offers the sandbox regardless of progress', async () => {
    const onSelect = mount()
    await fireEvent.click(card(/Sandbox/))
    expect(onSelect).toHaveBeenCalledWith('sandbox')
  })
})

describe('LevelSelect stars', () => {
  it('shows three hollow stars for a level that has never been solved', () => {
    mount()
    expect(screen.getByTestId('stars-l01')).toHaveTextContent('☆☆☆')
  })

  it('shows the stars earned on a solved level', () => {
    mount(solved(['l01', 2], ['l02', 3]))
    expect(screen.getByTestId('stars-l01')).toHaveTextContent('★★☆')
    expect(screen.getByTestId('stars-l02')).toHaveTextContent('★★★')
  })

  it('totals the stars earned across the campaign', () => {
    mount(solved(['l01', 2], ['l02', 3]))
    expect(screen.getByTestId('star-total')).toHaveTextContent('5')
    expect(screen.getByTestId('star-total')).toHaveTextContent('24')
  })
})

describe('LevelSelect locking', () => {
  it('opens chapter one from the start', async () => {
    const onSelect = mount()
    const first = card(/First Light/)
    expect(first).not.toBeDisabled()
    await fireEvent.click(first)
    expect(onSelect).toHaveBeenCalledWith('l01')
  })

  it('locks a chapter whose predecessor is unsolved', () => {
    mount()
    const locked = card(/Falling Sideways/)
    expect(locked).toBeDisabled()
    expect(locked).toHaveAttribute('aria-disabled', 'true')
  })

  it('refuses to select a locked level', async () => {
    const onSelect = mount()
    await fireEvent.click(card(/Low Pass/))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('says what it will take to unlock a locked chapter', () => {
    mount()
    expect(screen.getByTestId('chapter-2')).toHaveTextContent(/SOLVE 3/i)
  })

  it('still locks the next chapter at two solved levels', () => {
    mount(solved(['l01', 1], ['l02', 1]))
    expect(card(/Falling Sideways/)).toBeDisabled()
  })

  it('unlocks the next chapter at three solved levels', async () => {
    const onSelect = mount(solved(['l01', 1], ['l02', 1], ['l03', 1]))
    const unlocked = card(/Falling Sideways/)
    expect(unlocked).not.toBeDisabled()
    await fireEvent.click(unlocked)
    expect(onSelect).toHaveBeenCalledWith('l05')
  })

  it('drops the unlock note once the chapter is open', () => {
    mount(solved(['l01', 1], ['l02', 1], ['l03', 1]))
    expect(screen.getByTestId('chapter-2')).not.toHaveTextContent(/SOLVE 3/i)
  })
})
