// Imported for its type augmentation as well as its matchers: `vitest.setup.ts`
// registers them at runtime, but it sits outside tsconfig's `include`, so
// without this line `tsc --noEmit` does not know `toHaveStyle` exists.
import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/svelte'
import NavMarker from './NavMarker.svelte'

const W = window.innerWidth
const H = window.innerHeight

/** How far a clamped marker stays clear of the viewport edge, in px. */
const EDGE = 28

function mount(
  over: {
    screen?: { x: number; y: number }
    onScreen?: boolean
    label?: string
    distance?: number
  } = {},
) {
  render(NavMarker, {
    props: {
      screen: over.screen ?? { x: 300, y: 200 },
      onScreen: over.onScreen ?? true,
      label: over.label ?? 'Cormorant',
      distance: over.distance ?? 1.24e10,
    },
  })
}

const marker = (): HTMLElement => screen.getByTestId('nav-marker')

/** The raw attribute, not the CSSOM: jsdom does not parse `transform`. */
const styleOf = (el: HTMLElement): string => el.getAttribute('style') ?? ''

describe('NavMarker on screen', () => {
  it('sits exactly where the caller put it', () => {
    mount({ screen: { x: 300, y: 200 } })
    expect(marker()).toHaveStyle({ left: '300px', top: '200px' })
  })

  it('draws a reticle and no edge pointer', () => {
    mount()
    expect(screen.getByTestId('nav-reticle')).toBeInTheDocument()
    expect(screen.queryByTestId('nav-pointer')).not.toBeInTheDocument()
  })

  it('names the target and its distance', () => {
    mount({ label: 'Cormorant', distance: 1.24e10 })
    expect(screen.getByText('Cormorant')).toBeInTheDocument()
    expect(screen.getByTestId('nav-range')).toHaveTextContent('12.40 Gm')
  })

  it('does not clamp a point that is merely near the edge', () => {
    mount({ screen: { x: 2, y: 3 } })
    expect(marker()).toHaveStyle({ left: '2px', top: '3px' })
  })
})

describe('NavMarker off screen', () => {
  it('clamps to the far edge of the viewport', () => {
    mount({ screen: { x: 5000, y: 384 }, onScreen: false })
    expect(marker()).toHaveStyle({ left: `${W - EDGE}px`, top: '384px' })
  })

  it('clamps to the near edge for negative coordinates', () => {
    mount({ screen: { x: -900, y: -900 }, onScreen: false })
    expect(marker()).toHaveStyle({
      left: `${EDGE}px`,
      top: `${EDGE}px`,
    })
  })

  it('clamps the bottom edge too', () => {
    mount({ screen: { x: 400, y: 9000 }, onScreen: false })
    expect(marker()).toHaveStyle({ left: '400px', top: `${H - EDGE}px` })
  })

  it('swaps the reticle for a pointer', () => {
    mount({ screen: { x: 5000, y: 384 }, onScreen: false })
    expect(screen.getByTestId('nav-pointer')).toBeInTheDocument()
    expect(screen.queryByTestId('nav-reticle')).not.toBeInTheDocument()
  })

  it('rotates the pointer at the target, not at the clamped position', () => {
    mount({ screen: { x: 5000, y: H / 2 }, onScreen: false })
    expect(styleOf(screen.getByTestId('nav-pointer'))).toContain('rotate(0deg)')
  })

  it('points straight up for a target above the viewport', () => {
    mount({ screen: { x: W / 2, y: -4000 }, onScreen: false })
    expect(styleOf(screen.getByTestId('nav-pointer'))).toContain('rotate(-90deg)')
  })

  it('points back the other way for a target off the left', () => {
    mount({ screen: { x: -4000, y: H / 2 }, onScreen: false })
    expect(styleOf(screen.getByTestId('nav-pointer'))).toContain('rotate(180deg)')
  })

  it('still names the target and its distance', () => {
    mount({ screen: { x: 5000, y: 384 }, onScreen: false, distance: 4.2e8 })
    expect(screen.getByText('Cormorant')).toBeInTheDocument()
    expect(screen.getByTestId('nav-range')).toHaveTextContent('420.00 Mm')
  })
})
