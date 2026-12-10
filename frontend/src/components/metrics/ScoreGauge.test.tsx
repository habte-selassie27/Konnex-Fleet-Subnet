import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ScoreGauge } from './ScoreGauge'

describe('ScoreGauge', () => {
  it('shows "No data yet" when no score exists (never zeros)', () => {
    render(<ScoreGauge score={null} />)
    expect(screen.getByText('No data yet')).toBeInTheDocument()
    expect(screen.getByLabelText('PoPW score: no data yet')).toBeInTheDocument()
  })

  it('renders the score value when provided', () => {
    render(<ScoreGauge score={94.2} />)
    expect(screen.getByText('94.2')).toBeInTheDocument()
    expect(screen.getByLabelText('PoPW score 94.2 out of 100')).toBeInTheDocument()
  })

  it('draws a rejected mission red whatever its score, and says so', () => {
    const { container } = render(<ScoreGauge score={85.3} verdict="REJECTED" />)
    expect(screen.getByLabelText('PoPW score 85.3 out of 100, validators rejected')).toBeInTheDocument()
    const arcs = container.querySelectorAll('path')
    expect(arcs[arcs.length - 1].getAttribute('stroke')).toBe('#ef4444')
  })

  it('keeps the score-based color when the validators accept', () => {
    const { container } = render(<ScoreGauge score={85.3} verdict="ACCEPTED" />)
    const arcs = container.querySelectorAll('path')
    expect(arcs[arcs.length - 1].getAttribute('stroke')).toBe('#10b981')
  })
})
