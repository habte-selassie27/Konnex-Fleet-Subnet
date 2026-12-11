import { describe, expect, it } from 'vitest'

import {
  CART_LENGTH_M,
  CART_WIDTH_M,
  TURN_RADIUS_M,
  cartsOverlap,
  claimsTouch,
  footprint,
  shapesTouch,
  sweep,
  turnDisc,
} from './traffic'

describe('traffic claims', () => {
  it('a straight step sweeps the outline at both ends', () => {
    const from = { x: 0, z: 0 }
    const to = { x: 1, z: 0 }
    const strip = sweep(from, to)
    const heading = Math.atan2(1, 0)
    // a cart just past either end of the strip touches it; one clear of it does not
    expect(shapesTouch(strip, footprint({ x: -CART_LENGTH_M, z: 0, heading }))).toBe(false)
    expect(shapesTouch(strip, footprint({ x: -CART_LENGTH_M + 0.05, z: 0, heading }))).toBe(true)
    expect(shapesTouch(strip, footprint({ x: 1 + CART_LENGTH_M - 0.05, z: 0, heading }))).toBe(true)
    expect(shapesTouch(strip, footprint({ x: 0.5, z: CART_WIDTH_M + 0.05, heading }))).toBe(false)
  })

  it('the turning circle covers the outline at every heading', () => {
    expect(TURN_RADIUS_M).toBeCloseTo(Math.hypot(0.6, 0.9))
    const disc = turnDisc({ x: 0, z: 0 })
    for (let h = 0; h < Math.PI * 2; h += 0.1) {
      // a cart touching this outline from outside also touches the disc
      const probe = footprint({ x: 0, z: 0, heading: h })
      expect(shapesTouch(disc, probe)).toBe(true)
    }
    // and something just outside the circle is clear of it
    const outside = footprint({ x: TURN_RADIUS_M + CART_WIDTH_M / 2 + 0.02, z: 0, heading: 0 })
    expect(shapesTouch(disc, outside)).toBe(false)
  })

  it('claims that do not touch keep the outlines apart', () => {
    const a = [footprint({ x: 0, z: 0, heading: 0 })]
    const b = [footprint({ x: CART_WIDTH_M + 0.05, z: 0, heading: 0 })]
    expect(claimsTouch(a, b)).toBe(false)
    expect(
      cartsOverlap({ x: 0, z: 0, heading: 0 }, { x: CART_WIDTH_M + 0.05, z: 0, heading: 0 }),
    ).toBe(false)
    const c = [footprint({ x: CART_WIDTH_M - 0.05, z: 0, heading: 0 })]
    expect(claimsTouch(a, c)).toBe(true)
  })
})
