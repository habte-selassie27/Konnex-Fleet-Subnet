import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { FleetRobotCard } from '../../data/fleetRail'
import { RobotCard } from './RobotCard'

afterEach(cleanup)

function card(overrides: Partial<FleetRobotCard> = {}): FleetRobotCard {
  return {
    id: 'Cart-01',
    nav: 'idle',
    battery_pct: 0.66,
    task_label: null,
    position: { x: 13.5, y: -6.5 },
    offline: false,
    ...overrides,
  }
}

describe('RobotCard', () => {
  it('shows a parked cart at the end of the run as done, with the mission complete', () => {
    render(<RobotCard robot={card({ nav: 'done' })} />)
    expect(screen.getByText('Done')).toBeInTheDocument()
    expect(screen.getByText('Mission complete')).toBeInTheDocument()
    expect(screen.queryByText('No task assigned')).not.toBeInTheDocument()
  })

  it('shows a cart driving to its parking spot as parking', () => {
    render(<RobotCard robot={card({ nav: 'staging' })} />)
    expect(screen.getByText('Parking')).toBeInTheDocument()
  })

  it('shows an idle cart without a task as unassigned', () => {
    render(<RobotCard robot={card()} />)
    expect(screen.getByText('Idle')).toBeInTheDocument()
    expect(screen.getByText('No task assigned')).toBeInTheDocument()
  })
})
