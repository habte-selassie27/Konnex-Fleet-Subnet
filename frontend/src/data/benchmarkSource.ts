// benchmarkSource.ts — which simulator produced a benchmark row.
//
// The benchmark table mixes rows from three simulators that count collisions
// differently, so their collision numbers (and the PoPW safety component built
// on them) are not directly comparable. Every row is labelled with its source
// and the legend states each source's collision rule. Thresholds below mirror
// the code that produces the rows:
//   • 3D sim      — frontend/src/simulation/engine.ts detectCollisions (1.4 m proximity stop)
//   • Backend sim — fleet/collision/monitor.py COLLISION_DISTANCE_M (0.5 m contact),
//                   used by the backend fleet loop and experiments/scripts/run_experiment.py
//   • FleetEnv    — ml/env/fleet_env.py _check_collisions (0.7 m contact)
import type { BenchmarkResult } from '../types'

export type BenchmarkSourceKind = 'sim3d' | 'backend' | 'fleetenv'

export interface BenchmarkSource {
  kind: BenchmarkSourceKind
  /** Short badge text shown on the row. */
  label: string
  /** How this simulator counts a collision — shown in the legend and tooltip. */
  collisionRule: string
}

export const BENCHMARK_SOURCES: Record<BenchmarkSourceKind, BenchmarkSource> = {
  sim3d: {
    kind: 'sim3d',
    label: '3D sim',
    collisionRule: 'dashboard 3D simulation; every proximity stop (carts closing within 1.4 m) counts as a collision',
  },
  backend: {
    kind: 'backend',
    label: 'Backend sim',
    collisionRule:
      'headless fleet orchestrator; only contact (robots under 0.5 m apart) counts, near misses are logged separately',
  },
  fleetenv: {
    kind: 'fleetenv',
    label: 'FleetEnv',
    collisionRule: 'FleetEnv batch benchmark; only contact (robots under 0.7 m apart) counts',
  },
}

/** Source of a row, from the harness that wrote it. */
export function benchmarkSource(row: Pick<BenchmarkResult, 'harness'>): BenchmarkSource {
  if (row.harness === 'sim_mission') return BENCHMARK_SOURCES.sim3d
  if (row.harness === 'FleetEnv') return BENCHMARK_SOURCES.fleetenv
  // live_mission rows and experiment-runner rows (exp_*) both run the
  // FleetOrchestrator with fleet/collision/monitor.py.
  return BENCHMARK_SOURCES.backend
}
