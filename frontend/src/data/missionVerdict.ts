// missionVerdict.ts — the validator consensus for the mission on screen, in the
// short form the PoPW score panel shows next to the number.
import type { ConsensusDecision, ValidatorNetwork } from '../types'

export interface MissionVerdict {
  decision: ConsensusDecision
  /** Short cause shown next to the decision, e.g. "safety veto". */
  label: string | null
  reason: string
}

/** Consensus for `missionId`, or null when the network verified another mission. */
export function verdictFor(network: ValidatorNetwork | null, missionId: string | null): MissionVerdict | null {
  const verification = network?.verification ?? null
  if (!verification || missionId === null || verification.mission_id !== missionId) return null
  const { decision, reason } = verification.consensus
  const safetyFailed = verification.assessments.some((a) => a.role === 'safety' && a.verdict === 'FAIL')
  const label = decision === 'REJECTED' && safetyFailed ? 'safety veto' : null
  return { decision, label, reason }
}
