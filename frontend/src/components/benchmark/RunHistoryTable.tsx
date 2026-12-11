// RunHistoryTable — every measured benchmark row (GET /experiments/benchmarks):
// single dashboard/backend missions plus batch experiments, newest scores first.
//
// Rows come from different simulators and run counts, so each row names its
// source and its run count. A single run has no spread, so it shows its value
// with n=1 instead of "± 0.0". Unmeasured rows keep their em dashes and skip
// reason; API failures surface as an alert, never as fake rows (AGENTS.md Law 1).
import { useEffect, useRef, useState } from 'react'

import { formatMeanStd } from '../../data/benchmarkFormat'
import { BENCHMARK_SOURCES, benchmarkSource, type BenchmarkSourceKind } from '../../data/benchmarkSource'
import { isMissionRun } from '../../data/missionRuns'
import { api } from '../../services/api'
import type { BenchmarkResult } from '../../types'
import { LoadingSpinner } from '../shared/LoadingSpinner'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'empty' }
  | { kind: 'data'; rows: BenchmarkResult[] }

const SOURCE_STYLES: Record<BenchmarkSourceKind, string> = {
  sim3d: 'bg-cyan-500/15 text-cyan-500',
  sim3dLegacy: 'bg-slate-500/15 text-subtle',
  backend: 'bg-violet-500/15 text-violet-500',
  fleetenv: 'bg-emerald-500/15 text-emerald-500',
}

const COLUMNS = ['Policy', 'Runs', 'Score', 'Success', 'Collisions', 'Status'] as const
const MEASURED = /COMPLETE|UNSTABLE/

/** Meta line under the policy name, segments dropped when absent. */
function metaLine(row: BenchmarkResult): string {
  const segments: string[] = [row.experiment_id]
  if (row.harness) segments.push(row.harness)
  if (row.robot_count) segments.push(`${row.robot_count} robots`)
  return segments.join(' · ')
}

function successText(row: BenchmarkResult): string {
  if (row.mean_success_rate === null) return '—'
  const mean = `${(row.mean_success_rate * 100).toFixed(1)}%`
  if (row.n_runs <= 1 || row.std_success_rate === null) return mean
  return `${mean} ± ${(row.std_success_rate * 100).toFixed(1)}%`
}

export function RunHistoryTable({ onCount }: { onCount?: (count: number) => void }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [missionRunsOnly, setMissionRunsOnly] = useState(false)
  const prevScoresRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    let cancelled = false
    const load = () => {
      api
        .listBenchmarks()
        .then((rows) => {
          if (cancelled) return
          setState(rows.length > 0 ? { kind: 'data', rows } : { kind: 'empty' })
          onCount?.(rows.length)
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setState({ kind: 'error', message: error instanceof Error ? error.message : 'Request failed' })
        })
    }
    load()
    // A finished mission writes a new row: refresh.
    window.addEventListener('mission-complete', load)
    return () => {
      cancelled = true
      window.removeEventListener('mission-complete', load)
    }
  }, [onCount])

  if (state.kind === 'loading') return <LoadingSpinner label="Loading benchmark results…" />
  if (state.kind === 'error') {
    return (
      <p className="mt-3 text-xs text-red-500" role="alert">
        Benchmark results unavailable: {state.message}
      </p>
    )
  }
  if (state.kind === 'empty') {
    return (
      <p className="mt-3 text-xs text-subtle">
        No benchmark data yet — run <code className="font-mono text-muted">make benchmark</code> to produce
        results.
      </p>
    )
  }

  const displayed = missionRunsOnly ? state.rows.filter((r) => isMissionRun(r.harness)) : state.rows

  return (
    <>
      <button
        type="button"
        onClick={() => setMissionRunsOnly((v) => !v)}
        className="mt-2 rounded-md border border-line/60 px-2 py-0.5 text-[10px] font-medium text-muted hover:text-fg"
        aria-pressed={missionRunsOnly}
      >
        {missionRunsOnly ? 'Showing single missions — show all' : 'Show single missions only'}
      </button>
      <table className="mt-2 w-full text-left text-xs">
        <thead>
          <tr className="border-b border-line text-subtle">
            {COLUMNS.map((column) => (
              <th key={column} scope="col" className="pb-2 pr-2 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {displayed.map((row) => {
            const key = `${row.policy}-${row.source}`
            const rowSource = benchmarkSource(row)
            const prev = prevScoresRef.current.get(key)
            const delta = prev !== undefined && row.mean_popw_score !== null ? row.mean_popw_score - prev : null
            if (row.mean_popw_score !== null) prevScoresRef.current.set(key, row.mean_popw_score)
            return (
              <tr key={key} className="border-b border-line/40 last:border-b-0">
                <td className="py-2 pr-2">
                  <span className="flex items-center gap-1.5">
                    <span className="font-mono text-fg">{row.policy}</span>
                    <span
                      className={`rounded px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide ${SOURCE_STYLES[rowSource.kind]}`}
                      title={`Source: ${rowSource.collisionRule}`}
                    >
                      {rowSource.label}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[10px] text-subtle">{metaLine(row)}</span>
                </td>
                <td className="py-2 pr-2 font-mono text-fg">n={row.n_runs}</td>
                <td className="py-2 pr-2 font-mono text-fg">
                  {formatMeanStd(row.mean_popw_score, row.std_popw_score, row.n_runs)}
                  {delta !== null && Math.abs(delta) >= 0.05 && (
                    <span className={`ml-1 text-[10px] ${delta > 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                      {delta > 0 ? '+' : ''}
                      {delta.toFixed(1)}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-2 font-mono text-fg">{successText(row)}</td>
                <td className="py-2 pr-2 font-mono text-fg">
                  {formatMeanStd(row.mean_collision_count, row.std_collision_count, row.n_runs)}
                </td>
                <td className="py-2 pr-2">
                  <span className="text-muted">{row.status}</span>
                  {row.skip_reason && <span className="mt-0.5 block text-[10px] text-subtle">{row.skip_reason}</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {displayed.some((row) => MEASURED.test(row.status)) && (
        <p className="mt-2 text-[10px] uppercase tracking-wide text-subtle">{displayed.length} measured</p>
      )}
      <div className="mt-3 border-t border-line/60 pt-2.5 text-[10px] leading-snug text-subtle">
        <p className="font-semibold text-muted">Collision counts are only comparable within one source:</p>
        <ul className="mt-1 space-y-0.5">
          {Object.values(BENCHMARK_SOURCES).map((src) => (
            <li key={src.kind}>
              <span
                className={`mr-1.5 rounded px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide ${SOURCE_STYLES[src.kind]}`}
              >
                {src.label}
              </span>
              {src.collisionRule}.
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
