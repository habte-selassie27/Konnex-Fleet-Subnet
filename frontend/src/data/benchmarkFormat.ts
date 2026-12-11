// benchmarkFormat.ts — honest number formatting for the Benchmarks panel.
//
//  • A single run has no spread: show the value and "n=1", never "± 0.0".
//  • A p-value is shown as measured; a difference is only called better/worse
//    when it is significant at alpha, in the direction that is good for that
//    metric (higher score; lower time, energy and collisions).
import type { MetricStat } from '../types'

export type MetricDirection = 'higher' | 'lower'

/** "92.9 ± 2.1", or "92.9" when there is only one run. */
export function formatStat(stat: MetricStat, nRuns: number, digits = 1): string {
  const mean = stat.mean.toFixed(digits)
  return nRuns > 1 ? `${mean} ± ${stat.std.toFixed(digits)}` : mean
}

/** Same as formatStat for a mean/std pair that may be missing (unmeasured rows). */
export function formatMeanStd(mean: number | null, std: number | null, nRuns: number, digits = 1): string {
  if (mean === null) return '—'
  return formatStat({ mean, std: std ?? 0 }, nRuns, digits)
}

/** "p<0.001" or "p=0.011". */
export function formatP(p: number): string {
  return p < 0.001 ? 'p<0.001' : `p=${p.toFixed(3)}`
}

export type Comparison = 'better' | 'worse' | 'no difference'

/** Verdict of one metric against the baseline. */
export function compareToBaseline(
  value: MetricStat,
  baseline: MetricStat,
  p: number,
  direction: MetricDirection,
  alpha: number,
): Comparison {
  if (p >= alpha || value.mean === baseline.mean) return 'no difference'
  const higher = value.mean > baseline.mean
  return higher === (direction === 'higher') ? 'better' : 'worse'
}
