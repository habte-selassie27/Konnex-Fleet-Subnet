// BenchmarkTable — the Benchmarks panel (AGENTS.md §1.2 benchmark/).
//
// Two views of measured data, never fabricated (AGENTS.md Law 1):
//   1. Policy comparison — one row per policy from the unified FleetEnv run
//      (same seeds for every policy) with paired significance tests against
//      the nearest baseline. This is the headline result.
//   2. Run history — every individual measured row (dashboard missions, backend
//      missions, batch experiments), collapsed by default because the rows come
//      from different simulators and run counts.
import { BarChart3 } from 'lucide-react'
import { useState } from 'react'

import { PolicyComparisonTable } from './PolicyComparisonTable'
import { RunHistoryTable } from './RunHistoryTable'

export function BenchmarkTable() {
  const [runCount, setRunCount] = useState<number | null>(null)

  return (
    <section aria-label="Benchmark results" className="rounded-xl border border-line/60 bg-panel p-4 transition-colors duration-200">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
        Benchmarks — policy comparison
      </h2>
      <PolicyComparisonTable />

      <details className="mt-4 border-t border-line/60 pt-3">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted hover:text-fg">
          Run history{runCount !== null && ` (${runCount} rows)`}
        </summary>
        <p className="mt-1 text-[10px] text-subtle">
          Individual missions and earlier experiments, from three simulators. Use the policy comparison
          above to compare policies.
        </p>
        <RunHistoryTable onCount={setRunCount} />
      </details>
    </section>
  )
}
