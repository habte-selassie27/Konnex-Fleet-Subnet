// benchmarkSource.ts — which simulator produced a benchmark row.
//
// The benchmark table mixes rows from three simulators that count collisions
// differently, so their collision numbers (and the PoPW safety component built
// on them) are not directly comparable. Every row is labelled with its source
// and the legend states each source's collision rule. Thresholds below mirror
// the code that produces the rows:
//   • 3D sim      — frontend/src/simulation/engine.ts detectCollisions (cart outlines overlap);
//                   runs recorded before that rule counted 1.4 m proximity stops ("old rule")
//   • Backend sim — fleet/collision/monitor.py COLLISION_DISTANCE_M (0.5 m contact),
//                   used by the backend fleet loop and experiments/scripts/run_experiment.py
//   • FleetEnv    — ml/env/fleet_env.py _check_collisions (0.7 m contact)
import type { BenchmarkResult } from '../types'

export type BenchmarkSourceKind = 'sim3d' | 'sim3dLegacy' | 'backend' | 'fleetenv'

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
    collisionRule:
      'dashboard 3D simulation; only contact (1.2 x 1.8 m cart outlines overlapping) counts, a cart waiting for another to clear the way is a near miss',
  },
  sim3dLegacy: {
    kind: 'sim3dLegacy',
    label: '3D sim · old rule',
    collisionRule:
      'dashboard 3D simulation recorded before the contact rule; every proximity stop (carts within 1.4 m) was counted as a collision, so these counts are higher and not comparable',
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
export function benchmarkSource(
  row: Pick<BenchmarkResult, 'harness' | 'collision_rule'>,
): BenchmarkSource {
  if (row.harness === 'sim_mission') {
    return row.collision_rule === 'contact' ? BENCHMARK_SOURCES.sim3d : BENCHMARK_SOURCES.sim3dLegacy
  }
  if (row.harness === 'FleetEnv') return BENCHMARK_SOURCES.fleetenv
  // live_mission rows and experiment-runner rows (exp_*) both run the
  // FleetOrchestrator with fleet/collision/monitor.py.
  return BENCHMARK_SOURCES.backend
}
