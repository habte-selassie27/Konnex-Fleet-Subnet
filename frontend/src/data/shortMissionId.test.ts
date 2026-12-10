// shortMissionId.test.ts — one run is named the same in every panel.
import { describe, expect, it } from 'vitest'

import { shortMissionId } from './missionView'

describe('shortMissionId', () => {
  it('shows short sim ids whole, matching the benchmark table', () => {
    expect(shortMissionId('sim-240438')).toBe('sim-240438')
    expect(shortMissionId('sim-3543680221')).toBe('sim-3543680221')
  })

  it('shortens long UUIDs with an ellipsis', () => {
    expect(shortMissionId('00dd54ff-fb54-4049-8534-a1db98dedbfe')).toBe('00dd54ff…')
  })
})
