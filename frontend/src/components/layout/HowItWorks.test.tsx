import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { HowItWorks } from './HowItWorks'

describe('HowItWorks', () => {
  it('explains the flow in four ordered steps', () => {
    render(<HowItWorks />)
    expect(screen.getByRole('navigation', { name: 'How this dashboard works' })).toBeInTheDocument()
    const steps = screen.getAllByRole('listitem')
    expect(steps).toHaveLength(4)
    expect(steps[0]).toHaveTextContent('Pick a task-allocation policy')
    expect(steps[3]).toHaveTextContent('PoPW score (prototype) — accepted or rejected')
  })
})
