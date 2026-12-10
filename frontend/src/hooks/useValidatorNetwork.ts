// useValidatorNetwork — the validator network for the mission on screen.
//
// SIM runs are verified locally from the engine snapshot (data/simValidator.ts);
// live/recorded missions are verified by the backend (GET /validators/network),
// refetched when the mission changes or reaches a terminal status. The PoPW
// score panel and the validator panel both read this hook, so the score can
// never be shown as a success while the validators reject the mission.
import { useEffect, useMemo, useState } from 'react'

import { api } from '../services/api'
import type { ValidatorNetwork } from '../types'
import { useMissionView } from './useMissionView'

export type ValidatorNetworkState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'data'; data: ValidatorNetwork }

export interface ValidatorNetworkResult {
  /** The network to display (local for SIM, fetched otherwise); null until known. */
  network: ValidatorNetwork | null
  /** Fetch state for live/recorded sources; always 'data' or 'loading' for SIM. */
  state: ValidatorNetworkState
}

export function useValidatorNetwork(): ValidatorNetworkResult {
  const { mission, source, validatorNetwork: simNetwork } = useMissionView()
  const missionId = mission?.mission_id
  const missionStatus = mission?.status
  const [state, setState] = useState<ValidatorNetworkState>({ kind: 'loading' })

  useEffect(() => {
    // SIM runs are computed locally — no backend fetch.
    if (source === 'simulation') return

    let cancelled = false
    setState({ kind: 'loading' })
    api
      .getValidatorNetwork()
      .then((data) => {
        if (!cancelled) setState({ kind: 'data', data })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            kind: 'error',
            message: error instanceof Error ? error.message : 'Request failed',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [source, missionId, missionStatus])

  const network = useMemo<ValidatorNetwork | null>(() => {
    if (source === 'simulation') return simNetwork
    return state.kind === 'data' ? state.data : null
  }, [source, simNetwork, state])

  return { network, state }
}
