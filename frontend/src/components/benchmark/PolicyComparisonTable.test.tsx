import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PolicyComparisonTable } from './PolicyComparisonTable'
import { api } from '../../services/api'
import type { BenchmarkSummary, PolicyComparisonRow } from '../../types'

vi.mock('../../services/api', () => ({ api: { getBenchmarkSummary: vi.fn() } }))

const getBenchmarkSummary = vi.mocked(api.getBenchmarkSummary)

afterEach(() => {
  cleanup()
  getBenchmarkSummary.mockReset()
})

function policy(overrides: Partial<PolicyComparisonRow>): PolicyComparisonRow {
  return {
    policy: 'nearest',
    n_runs: 30,
    is_baseline: false,
    success_rate: { mean: 1, std: 0 },
    popw_score: { mean: 90.75, std: 3.34 },
    completion_time_s: { mean: 163.5, std: 22.2 },
    energy_consumed: { mean: 58.0, std: 6.0 },
    collision_count: { mean: 1.6, std: 1.25 },
    p_popw_score: null,
    p_completion_time_s: null,
    p_energy_consumed: null,
    p_collision_count: null,
    ...overrides,
  }
}

function summary(rows: PolicyComparisonRow[]): BenchmarkSummary {
  return {
    status: 'COMPLETE',
    source: 'fleet_env_unified/result.json',
    harness: 'FleetEnv',
    scenario: 'warehouse_v1_20tasks',
    robot_count: 5,
    task_count: 20,
    seed_range: [1000, 1029],
    baseline: 'nearest',
    test: 'two-sided paired Wilcoxon signed-rank (paired by seed), Holm-adjusted vs baseline',
    alpha: 0.05,
    git_commit: 'e014648c42d3',
    ran_at: '2026-11-03T09:15:29Z',
    rows,
  }
}

describe('PolicyComparisonTable', () => {
  it('shows one row per policy with run counts, spread and paired p-values', async () => {
    getBenchmarkSummary.mockResolvedValue(
      summary([
        policy({ is_baseline: true }),
        policy({
          policy: 'mappo',
          popw_score: { mean: 92.93, std: 2.14 },
          completion_time_s: { mean: 135.6, std: 14.2 },
          energy_consumed: { mean: 46.5, std: 4 },
          collision_count: { mean: 1.1, std: 0.9 },
          p_popw_score: 0.0111,
          p_completion_time_s: 7.45e-9,
          p_energy_consumed: 7.45e-9,
          p_collision_count: 0.31,
        }),
      ]),
    )
    render(<PolicyComparisonTable />)

    expect(await screen.findByText('mappo')).toBeInTheDocument()
    expect(screen.getByText('baseline')).toBeInTheDocument()
    expect(screen.getAllByText('n=30')).toHaveLength(2)
    expect(screen.getByText('92.9 ± 2.1')).toBeInTheDocument()
    expect(screen.getByText('p=0.011 · better')).toBeInTheDocument()
    expect(screen.getAllByText('p<0.001 · better')).toHaveLength(2) // time and energy
    expect(screen.getByText('p=0.310 · no difference')).toBeInTheDocument()
    expect(screen.getByText(/seeds 1000–1029, identical for every policy/)).toBeInTheDocument()
  })

  it('says NOT RUN instead of inventing rows', async () => {
    getBenchmarkSummary.mockResolvedValue({ ...summary([]), status: 'NOT_RUN' })
    render(<PolicyComparisonTable />)

    expect(await screen.findByText(/Policy comparison NOT RUN/)).toBeInTheDocument()
  })

  it('reports an API failure', async () => {
    getBenchmarkSummary.mockRejectedValue(new Error('API 500'))
    render(<PolicyComparisonTable />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Policy comparison unavailable')
  })
})
