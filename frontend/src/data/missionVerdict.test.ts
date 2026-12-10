// missionVerdict.test.ts — the score panel's verdict must come from the
// validators for the SAME mission, and name a safety veto when that is the cause.
import { describe, expect, it } from 'vitest'

import { SimulationEngine } from '../simulation/engine'
import type { ValidatorNetwork } from '../types'
import { verdictFor } from './missionVerdict'
import { simValidatorNetwork } from './simValidator'

function network(): ValidatorNetwork {
  return simValidatorNetwork(new SimulationEngine().snapshot())!
}

function withSafetyVeto(base: ValidatorNetwork): ValidatorNetwork {
  const v = base.verification!
  return {
    ...base,
    verification: {
      ...v,
      assessments: v.assessments.map((a) => (a.role === 'safety' ? { ...a, verdict: 'FAIL' as const } : a)),
      consensus: { ...v.consensus, decision: 'REJECTED', reason: 'Safety validator vetoed the mission.' },
    },
  }
}

describe('verdictFor', () => {
  it('returns the consensus for the mission on screen', () => {
    const net = network()
    const verdict = verdictFor(net, net.verification!.mission_id)
    expect(verdict?.decision).toBe('PENDING')
    expect(verdict?.label).toBeNull()
  })

  it('labels a rejection caused by the safety validator as a safety veto', () => {
    const net = withSafetyVeto(network())
    const verdict = verdictFor(net, net.verification!.mission_id)
    expect(verdict).toEqual({
      decision: 'REJECTED',
      label: 'safety veto',
      reason: 'Safety validator vetoed the mission.',
    })
  })

  it('ignores a verification of a different mission', () => {
    expect(verdictFor(network(), 'live_other-mission')).toBeNull()
  })

  it('returns null without a network or mission', () => {
    expect(verdictFor(null, 'sim-1337')).toBeNull()
    expect(verdictFor(network(), null)).toBeNull()
  })
})
