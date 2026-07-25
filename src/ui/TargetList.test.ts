// Imported for its type augmentation as well as its matchers: `vitest.setup.ts`
// registers them at runtime, but it sits outside tsconfig's `include`, so
// without this line `tsc --noEmit` does not know `toHaveAttribute` exists.
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import TargetList from './TargetList.svelte'
import type { Body } from '../physics/types'
import type { UniverseDef } from '../universe/schema'

const star = (id: string, name: string, x: number, y: number): Body => ({
  id,
  name,
  mass: 1.99e30,
  radius: 6.96e8,
  color: 0xffd27f,
  fixed: { x, y },
})

const orbiter = (id: string, name: string, parent: string, a: number): Body => ({
  id,
  name,
  mass: 5.2e24,
  radius: 6.2e6,
  color: 0x2f7fd4,
  rail: { parent, a, e: 0.02, phase: 0 },
})

/** Two systems: one with a moon, one without. Enough to prove the grouping. */
const UNIVERSE: UniverseDef = {
  id: 'test-cluster',
  name: 'Test Cluster',
  bodies: [
    star('lantern', 'Lantern', 0, 0),
    orbiter('cinder', 'Cinder', 'lantern', 4.6e9),
    orbiter('harbor', 'Harbor', 'lantern', 1.35e10),
    orbiter('cormorant', 'Cormorant', 'lantern', 2.1e10),
    orbiter('tallow', 'Tallow', 'cormorant', 2.6e8),
    star('corvus', 'Corvus', -2.2e11, 1.1e11),
    orbiter('rook', 'Rook', 'corvus', 5.8e9),
    orbiter('quill', 'Quill', 'corvus', 1.1e10),
  ],
  startBodyId: 'harbor',
  startAngle: Math.PI / 2,
  maxLaunchSpeed: 12000,
}

type Handlers = { onSelect: ReturnType<typeof vi.fn>; onClose: ReturnType<typeof vi.fn> }

function mount(
  over: { visited?: readonly string[]; targetId?: string | null } = {},
): Handlers {
  const onSelect = vi.fn()
  const onClose = vi.fn()
  render(TargetList, {
    props: {
      universe: UNIVERSE,
      visited: over.visited ?? [],
      targetId: over.targetId ?? null,
      onSelect,
      onClose,
    },
  })
  return { onSelect, onClose }
}

const filter = (): HTMLElement => screen.getByTestId('target-filter')

const type = async (text: string): Promise<void> => {
  await fireEvent.input(filter(), { target: { value: text } })
}

describe('TargetList grouping', () => {
  it('renders one group per star', () => {
    mount()
    expect(screen.getByTestId('system-lantern')).toBeInTheDocument()
    expect(screen.getByTestId('system-corvus')).toBeInTheDocument()
  })

  it('files every planet and moon under its own star', () => {
    mount()
    const lantern = screen.getByTestId('system-lantern')
    for (const name of ['Cinder', 'Harbor', 'Cormorant', 'Tallow']) {
      expect(lantern).toHaveTextContent(name)
    }
    expect(lantern).not.toHaveTextContent('Rook')
    expect(screen.getByTestId('system-corvus')).toHaveTextContent('Quill')
  })

  it('offers the star itself as a target', () => {
    mount()
    expect(screen.getByTestId('target-lantern')).toBeInTheDocument()
  })

  it('says what each row is', () => {
    mount()
    expect(screen.getByTestId('target-lantern')).toHaveTextContent('STAR')
    expect(screen.getByTestId('target-harbor')).toHaveTextContent('PLANET')
    expect(screen.getByTestId('target-tallow')).toHaveTextContent('MOON')
  })

  it('counts the worlds seen across the cluster', () => {
    mount({ visited: ['harbor', 'tallow'] })
    expect(screen.getByTestId('target-count')).toHaveTextContent('2 / 8')
  })

  it('ignores saved ids this universe knows nothing about', () => {
    mount({ visited: ['harbor', 'ghost'] })
    expect(screen.getByTestId('target-count')).toHaveTextContent('1 / 8')
  })
})

describe('TargetList rows', () => {
  it('makes every row a real button', () => {
    mount()
    for (const name of ['Lantern', 'Cinder', 'Tallow', 'Rook']) {
      expect(screen.getByRole('button', { name: new RegExp(name) })).toBeInTheDocument()
    }
  })

  it('calls onSelect with the body id of the row pressed', async () => {
    const { onSelect } = mount()
    await fireEvent.click(screen.getByTestId('target-cormorant'))
    expect(onSelect).toHaveBeenCalledWith('cormorant')
  })

  it('can target a star as readily as a planet', async () => {
    const { onSelect } = mount()
    await fireEvent.click(screen.getByTestId('target-corvus'))
    expect(onSelect).toHaveBeenCalledWith('corvus')
  })

  it('ticks a visited world and leaves an unvisited one blank', () => {
    mount({ visited: ['harbor'] })
    expect(screen.getByTestId('tick-harbor')).toBeInTheDocument()
    expect(screen.queryByTestId('tick-cinder')).not.toBeInTheDocument()
  })

  it('marks the current target and nothing else', () => {
    mount({ targetId: 'harbor' })
    expect(screen.getByTestId('target-harbor')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('target-cinder')).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('TargetList filtering', () => {
  it('narrows to the worlds whose names match', async () => {
    mount()
    await type('har')
    expect(screen.getByTestId('target-harbor')).toBeInTheDocument()
    expect(screen.queryByTestId('target-cinder')).not.toBeInTheDocument()
    expect(screen.queryByTestId('system-corvus')).not.toBeInTheDocument()
  })

  it('ignores case', async () => {
    mount()
    await type('QUILL')
    expect(screen.getByTestId('target-quill')).toBeInTheDocument()
    expect(screen.queryByTestId('system-lantern')).not.toBeInTheDocument()
  })

  it('keeps a whole system when the star itself matches', async () => {
    mount()
    await type('corvus')
    expect(screen.getByTestId('target-rook')).toBeInTheDocument()
    expect(screen.getByTestId('target-quill')).toBeInTheDocument()
  })

  it('says so when nothing matches', async () => {
    mount()
    await type('zzz')
    expect(screen.getByTestId('target-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('system-lantern')).not.toBeInTheDocument()
  })

  it('restores the full list when the filter is cleared', async () => {
    mount()
    await type('har')
    await type('')
    expect(screen.getByTestId('target-cinder')).toBeInTheDocument()
    expect(screen.getByTestId('system-corvus')).toBeInTheDocument()
  })
})

describe('TargetList actions', () => {
  it('closes on the close button', async () => {
    const { onClose } = mount()
    await fireEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('clears the target with null once one is set', async () => {
    const { onSelect } = mount({ targetId: 'harbor' })
    await fireEvent.click(screen.getByRole('button', { name: /clear/i }))
    expect(onSelect).toHaveBeenCalledWith(null)
  })

  it('offers nothing to clear when nothing is targeted', () => {
    mount()
    expect(screen.queryByRole('button', { name: /clear/i })).not.toBeInTheDocument()
  })
})
