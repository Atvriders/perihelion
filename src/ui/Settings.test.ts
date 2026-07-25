import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import Settings from './Settings.svelte'
import type { Progress } from '../state/progress'

type SettingsValue = Progress['settings']

const DEFAULTS: SettingsValue = { muted: false, reducedMotion: false }

function mount(settings: SettingsValue = DEFAULTS) {
  const onChange = vi.fn()
  const onResetProgress = vi.fn()
  render(Settings, { props: { settings, onChange, onResetProgress } })
  return { onChange, onResetProgress }
}

const toggle = (name: RegExp): HTMLElement => screen.getByRole('switch', { name })
const button = (name: RegExp): HTMLElement => screen.getByRole('button', { name })

describe('Settings toggles', () => {
  it('reflects the current settings', () => {
    mount({ muted: true, reducedMotion: false })
    expect(toggle(/audio/i)).toHaveAttribute('aria-checked', 'true')
    expect(toggle(/motion/i)).toHaveAttribute('aria-checked', 'false')
  })

  it('flips mute without disturbing the other setting', async () => {
    const { onChange } = mount({ muted: false, reducedMotion: true })
    await fireEvent.click(toggle(/audio/i))
    expect(onChange).toHaveBeenCalledWith({ muted: true, reducedMotion: true })
  })

  it('flips reduced motion without disturbing the other setting', async () => {
    const { onChange } = mount({ muted: true, reducedMotion: false })
    await fireEvent.click(toggle(/motion/i))
    expect(onChange).toHaveBeenCalledWith({ muted: true, reducedMotion: true })
  })

  it('unmutes again on a second press', async () => {
    const { onChange } = mount({ muted: true, reducedMotion: false })
    await fireEvent.click(toggle(/audio/i))
    expect(onChange).toHaveBeenCalledWith({ muted: false, reducedMotion: false })
  })
})

describe('Settings reset', () => {
  it('does not wipe progress on the first press', async () => {
    const { onResetProgress } = mount()
    await fireEvent.click(button(/reset progress/i))
    expect(onResetProgress).not.toHaveBeenCalled()
  })

  it('asks for confirmation before wiping progress', async () => {
    mount()
    await fireEvent.click(button(/reset progress/i))
    expect(button(/confirm/i)).toBeInTheDocument()
    expect(button(/cancel/i)).toBeInTheDocument()
  })

  it('wipes progress on the confirming press', async () => {
    const { onResetProgress } = mount()
    await fireEvent.click(button(/reset progress/i))
    await fireEvent.click(button(/confirm/i))
    expect(onResetProgress).toHaveBeenCalledTimes(1)
  })

  it('backs out of the confirmation without wiping anything', async () => {
    const { onResetProgress } = mount()
    await fireEvent.click(button(/reset progress/i))
    await fireEvent.click(button(/cancel/i))
    expect(onResetProgress).not.toHaveBeenCalled()
    expect(button(/reset progress/i)).toBeInTheDocument()
  })
})

describe('Settings shortcuts', () => {
  it('documents the keyboard controls', () => {
    mount()
    const keys = screen.getByTestId('shortcuts').textContent ?? ''
    for (const key of ['SPACE', 'R', 'F', 'ESC', '1']) expect(keys).toContain(key)
  })
})
