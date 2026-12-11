// benchmarkSource.test.ts — every benchmark row is attributed to the simulator
// that produced it, because collision counts differ by simulator.
import { describe, expect, it } from 'vitest'

import { benchmarkSource } from './benchmarkSource'

describe('benchmarkSource', () => {
  it('maps each harness to its simulator', () => {
    expect(benchmarkSource({ harness: 'sim_mission', collision_rule: 'contact' }).label).toBe('3D sim')
    expect(benchmarkSource({ harness: 'live_mission' }).label).toBe('Backend sim')
    expect(benchmarkSource({ harness: 'FleetEnv' }).label).toBe('FleetEnv')
  })

  it('treats experiment-runner rows as the backend orchestrator', () => {
    expect(benchmarkSource({ harness: '' }).kind).toBe('backend')
    expect(benchmarkSource({ harness: 'orchestrator' }).kind).toBe('backend')
  })

  it('keeps 3D runs recorded under the old 1.4 m proximity rule apart', () => {
    for (const rule of [undefined, '', 'proximity_1.4m']) {
      const source = benchmarkSource({ harness: 'sim_mission', collision_rule: rule })
      expect(source.kind).toBe('sim3dLegacy')
      expect(source.collisionRule).toMatch(/1\.4 m/)
    }
  })

  it('states the collision rule of each source', () => {
    expect(benchmarkSource({ harness: 'sim_mission', collision_rule: 'contact' }).collisionRule).toMatch(
      /contact/,
    )
    expect(benchmarkSource({ harness: 'live_mission' }).collisionRule).toMatch(/0\.5 m/)
    expect(benchmarkSource({ harness: 'FleetEnv' }).collisionRule).toMatch(/0\.7 m/)
  })
})
