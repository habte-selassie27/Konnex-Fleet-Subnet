import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BenchmarkTable } from './BenchmarkTable'
import { api } from '../../services/api'
import type { BenchmarkResult } from '../../types'

vi.mock('../../services/api', () => ({ api: { listBenchmarks: vi.fn(), getBenchmarkSummary: vi.fn() } }))

const listBenchmarks = vi.mocked(api.listBenchmarks)
const getBenchmarkSummary = vi.mocked(api.getBenchmarkSummary)

afterEach(cleanup)
beforeEach(() => {
  listBenchmarks.mockReset()
  getBenchmarkSummary.mockReset()
  // The run-history tests below are independent of the policy comparison.
  getBenchmarkSummary.mockResolvedValue({
    status: 'NOT_RUN',
    source: 'fleet_env_unified/result.json',
    harness: '',
    scenario: '',
    robot_count: 0,
    task_count: 0,
    seed_range: [],
    baseline: '',
    test: '',
    alpha: 0.05,
    git_commit: '',
    ran_at: '',
    rows: [],
  })
})

function row(overrides: Partial<BenchmarkResult> = {}): BenchmarkResult {
  return {
    experiment_id: 'fleet_env_unified',
    policy: 'mappo',
    scenario_id: 'warehouse_v1_20tasks',
    harness: 'FleetEnv',
    robot_count: 5,
    n_runs: 30,
    seed_range: [1000, 1029],
    mean_popw_score: 92.928,
    std_popw_score: 2.14,
    mean_success_rate: 1.0,
    std_success_rate: 0.0,
    mean_collision_count: 1.1,
    std_collision_count: 0.88,
    mean_completion_time_s: 135.6,
    std_completion_time_s: 14.2,
    status: 'COMPLETE',
    skip_reason: '',
    ran_at: '2026-11-03T09:15:29Z',
    git_commit: 'e014648c',
    source: 'fleet_env_unified',
    ...overrides,
  }
}

describe('BenchmarkTable', () => {
  it('renders measured scores, success, and collisions', async () => {
    listBenchmarks.mockResolvedValue([row()])
    render(<BenchmarkTable />)

    expect(await screen.findByText('mappo')).toBeInTheDocument()
    expect(screen.getByText('92.9 ± 2.1')).toBeInTheDocument()
    expect(screen.getByText('100.0% ± 0.0%')).toBeInTheDocument()
    expect(screen.getByText('1.1 ± 0.9')).toBeInTheDocument()
    expect(screen.getByText('COMPLETE')).toBeInTheDocument()
    expect(screen.getByText('fleet_env_unified · FleetEnv · 5 robots')).toBeInTheDocument()
    expect(screen.getByText('n=30')).toBeInTheDocument()
    expect(screen.getByText('1 measured')).toBeInTheDocument()
  })

  it('shows an em dash and the skip reason for an unmeasured row', async () => {
    listBenchmarks.mockResolvedValue([
      row({ policy: 'mappo', mean_popw_score: null, status: 'SKIPPED', skip_reason: 'no checkpoint' }),
    ])
    render(<BenchmarkTable />)

    expect(await screen.findByText('SKIPPED')).toBeInTheDocument()
    expect(screen.getByText('no checkpoint')).toBeInTheDocument()
  })

  it('keeps the honest empty state when no results exist', async () => {
    listBenchmarks.mockResolvedValue([])
    render(<BenchmarkTable />)

    expect(await screen.findByText(/No benchmark data yet/)).toBeInTheDocument()
  })

  it('reports an API failure instead of rendering numbers', async () => {
    listBenchmarks.mockRejectedValue(new Error('API 500: Internal Server Error'))
    render(<BenchmarkTable />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Benchmark results unavailable')
  })

  it('labels every row with the simulator that produced it, with a legend', async () => {
    listBenchmarks.mockResolvedValue([
      row(),
      row({ experiment_id: 'sim-240438', policy: 'nearest', harness: 'sim_mission', collision_rule: 'contact', n_runs: 1, source: 'sim-240438' }),
      row({ experiment_id: 'live_abc', policy: 'hungarian', harness: 'live_mission', n_runs: 1, source: 'live_abc' }),
    ])
    render(<BenchmarkTable />)

    expect(await screen.findByText('nearest')).toBeInTheDocument()
    // Each label appears once on its row and once in the legend.
    expect(screen.getAllByText('3D sim')).toHaveLength(2)
    expect(screen.getAllByText('Backend sim')).toHaveLength(2)
    expect(screen.getAllByText('FleetEnv')).toHaveLength(2)
    expect(screen.getByText(/only comparable within one source/)).toBeInTheDocument()
  })

  it('shows a single run as its value with n=1, never "± 0.0"', async () => {
    listBenchmarks.mockResolvedValue([
      row({
        experiment_id: 'sim-240438',
        policy: 'nearest',
        harness: 'sim_mission',
        n_runs: 1,
        mean_popw_score: 85.3,
        std_popw_score: 0,
        mean_success_rate: 1.0,
        std_success_rate: 0,
        mean_collision_count: 4,
        std_collision_count: 0,
        source: 'sim-240438',
      }),
    ])
    render(<BenchmarkTable />)

    expect(await screen.findByText('85.3')).toBeInTheDocument()
    expect(screen.getByText('n=1')).toBeInTheDocument()
    expect(screen.getByText('100.0%')).toBeInTheDocument()
    expect(screen.getByText('4.0')).toBeInTheDocument()
    expect(screen.queryByText(/± 0\.0/)).not.toBeInTheDocument()
  })

  it('says the policy comparison is NOT RUN when the unified benchmark is missing', async () => {
    listBenchmarks.mockResolvedValue([row()])
    render(<BenchmarkTable />)

    expect(await screen.findByText(/Policy comparison NOT RUN/)).toBeInTheDocument()
  })
})

