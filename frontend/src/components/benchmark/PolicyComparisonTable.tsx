// PolicyComparisonTable — one row per policy from the unified FleetEnv benchmark
// (GET /experiments/summary): every policy ran the same scenario on the same
// seeds, so the rows are directly comparable. Each metric shows mean ± std over
// the runs and, for non-baseline policies, the backend's paired significance
// test against the baseline. Nothing here is computed in the browser except
// formatting (AGENTS.md Law 1).
import { useEffect, useState } from 'react'

import { compareToBaseline, formatP, formatStat, type MetricDirection } from '../../data/benchmarkFormat'
import { api } from '../../services/api'
import type { BenchmarkSummary, MetricStat, PolicyComparisonRow } from '../../types'
import { LoadingSpinner } from '../shared/LoadingSpinner'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'data'; summary: BenchmarkSummary }

interface MetricColumn {
  label: string
  stat: (row: PolicyComparisonRow) => MetricStat
  p: (row: PolicyComparisonRow) => number | null
  direction: MetricDirection
}

const METRICS: MetricColumn[] = [
  { label: 'PoPW score', stat: (r) => r.popw_score, p: (r) => r.p_popw_score, direction: 'higher' },
  { label: 'Time (s)', stat: (r) => r.completion_time_s, p: (r) => r.p_completion_time_s, direction: 'lower' },
  { label: 'Energy (u)', stat: (r) => r.energy_consumed, p: (r) => r.p_energy_consumed, direction: 'lower' },
  { label: 'Collisions', stat: (r) => r.collision_count, p: (r) => r.p_collision_count, direction: 'lower' },
]

const COMPARISON_STYLES = {
  better: 'text-emerald-500',
  worse: 'text-red-500',
  'no difference': 'text-subtle',
} as const

export function PolicyComparisonTable() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  useEffect(() => {
    let cancelled = false
    api
      .getBenchmarkSummary()
      .then((summary) => {
        if (!cancelled) setState({ kind: 'data', summary })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({ kind: 'error', message: error instanceof Error ? error.message : 'Request failed' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (state.kind === 'loading') return <LoadingSpinner label="Loading policy comparison…" />
  if (state.kind === 'error') {
    return (
      <p className="mt-3 text-xs text-red-500" role="alert">
        Policy comparison unavailable: {state.message}
      </p>
    )
  }

  const { summary } = state
  if (summary.status !== 'COMPLETE' || summary.rows.length === 0) {
    return (
      <p className="mt-3 text-xs text-subtle">
        Policy comparison NOT RUN — run{' '}
        <code className="font-mono text-muted">make benchmark-unified</code> to produce it.
      </p>
    )
  }

  const baseline = summary.rows.find((row) => row.is_baseline) ?? null
  const [seedFrom, seedTo] = summary.seed_range

  return (
    <div className="mt-3">
      <p className="text-[10px] text-subtle">
        {summary.harness} · {summary.scenario} · {summary.robot_count} robots · {summary.task_count} tasks
        {seedFrom !== undefined && ` · seeds ${seedFrom}–${seedTo}, identical for every policy`}
      </p>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-subtle">
              <th scope="col" className="pb-2 pr-2 font-medium">Policy</th>
              <th scope="col" className="pb-2 pr-2 font-medium">Runs</th>
              {METRICS.map((metric) => (
                <th key={metric.label} scope="col" className="pb-2 pr-2 font-medium">
                  {metric.label}
                </th>
              ))}
              <th scope="col" className="pb-2 pr-2 font-medium">Success</th>
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((row) => (
              <tr key={row.policy} className="border-b border-line/40 align-top last:border-b-0">
                <td className="py-2 pr-2">
                  <span className="font-mono text-fg">{row.policy}</span>
                  {row.is_baseline && (
                    <span className="ml-1.5 rounded bg-elevated px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-muted">
                      baseline
                    </span>
                  )}
                </td>
                <td className="py-2 pr-2 font-mono text-fg">n={row.n_runs}</td>
                {METRICS.map((metric) => (
                  <MetricCell
                    key={metric.label}
                    metric={metric}
                    row={row}
                    baseline={baseline}
                    alpha={summary.alpha}
                  />
                ))}
                <td className="py-2 pr-2 font-mono text-fg">
                  {(row.success_rate.mean * 100).toFixed(1)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] leading-snug text-subtle">
        Mean ± std over runs. p-values: {summary.test}; better/worse is shown only when p &lt;{' '}
        {summary.alpha}. Success is 100% for every policy here, so it does not separate them.
        {summary.git_commit && ` Commit ${summary.git_commit.slice(0, 8)}.`}
      </p>
    </div>
  )
}

function MetricCell({
  metric,
  row,
  baseline,
  alpha,
}: {
  metric: MetricColumn
  row: PolicyComparisonRow
  baseline: PolicyComparisonRow | null
  alpha: number
}) {
  const p = metric.p(row)
  const comparison =
    p !== null && baseline !== null
      ? compareToBaseline(metric.stat(row), metric.stat(baseline), p, metric.direction, alpha)
      : null
  return (
    <td className="py-2 pr-2">
      <span className="font-mono text-fg">{formatStat(metric.stat(row), row.n_runs)}</span>
      {p !== null && comparison !== null && (
        <span className={`mt-0.5 block text-[10px] ${COMPARISON_STYLES[comparison]}`}>
          {formatP(p)} · {comparison}
        </span>
      )}
    </td>
  )
}
