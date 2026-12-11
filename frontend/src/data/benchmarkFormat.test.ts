// benchmarkFormat.test.ts — single runs never show a fake spread, and a
// difference is only called better/worse when it is significant.
import { describe, expect, it } from 'vitest'

import { compareToBaseline, formatMeanStd, formatP, formatStat } from './benchmarkFormat'

describe('formatStat', () => {
  it('shows mean ± std for several runs', () => {
    expect(formatStat({ mean: 92.928, std: 2.14 }, 30)).toBe('92.9 ± 2.1')
  })

  it('shows only the value for a single run', () => {
    expect(formatStat({ mean: 85.3, std: 0 }, 1)).toBe('85.3')
  })
})

describe('formatMeanStd', () => {
  it('keeps the em dash for unmeasured rows', () => {
    expect(formatMeanStd(null, null, 30)).toBe('—')
  })
})

describe('formatP', () => {
  it('formats small and ordinary p-values', () => {
    expect(formatP(7.45e-9)).toBe('p<0.001')
    expect(formatP(0.0111)).toBe('p=0.011')
  })
})

describe('compareToBaseline', () => {
  const base = { mean: 163.5, std: 22.2 }

  it('calls a significantly lower time better', () => {
    expect(compareToBaseline({ mean: 135.6, std: 14.2 }, base, 1e-8, 'lower', 0.05)).toBe('better')
  })

  it('calls a significantly lower score worse', () => {
    expect(compareToBaseline({ mean: 80, std: 2 }, { mean: 90, std: 2 }, 0.001, 'higher', 0.05)).toBe('worse')
  })

  it('reports no difference when not significant', () => {
    expect(compareToBaseline({ mean: 165.8, std: 18.7 }, base, 0.149, 'lower', 0.05)).toBe('no difference')
  })
})
