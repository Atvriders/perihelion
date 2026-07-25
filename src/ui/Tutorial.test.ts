import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import Tutorial from './Tutorial.svelte'

const HINT = 'Drag off the surface to aim, release to commit.'

describe('Tutorial', () => {
  it('shows the level hint before a shot is committed', () => {
    render(Tutorial, { props: { hint: HINT, launched: false } })
    expect(screen.getByTestId('tutorial')).toHaveTextContent(HINT)
  })

  it('can be dismissed', async () => {
    render(Tutorial, { props: { hint: HINT, launched: false } })
    await fireEvent.click(screen.getByRole('button', { name: /dismiss/i }))
    expect(screen.queryByTestId('tutorial')).not.toBeInTheDocument()
  })

  it('gets out of the way once the shot is away', () => {
    render(Tutorial, { props: { hint: HINT, launched: true } })
    expect(screen.queryByTestId('tutorial')).not.toBeInTheDocument()
  })

  it('renders nothing at all when the level has no hint', () => {
    render(Tutorial, { props: { hint: '', launched: false } })
    expect(screen.queryByTestId('tutorial')).not.toBeInTheDocument()
  })
})
