// traffic.ts — floor-space claims that keep carts from ever touching.
//
// Every cart holds a claim on the floor. A cart may start its next grid step
// only when the space that step needs does not touch any other cart's claim,
// and it never leaves its own claim while it moves, so two carts' outlines can
// never overlap. Shapes (metres, world x/z):
//   - rect: the cart outline, or the strip it sweeps driving one step straight
//   - disc: the circle a cart sweeps turning on the spot (radius = half diagonal)

/** Cart footprint (metres): 1.2 m wide, 1.8 m long; forks along local +Z. */
export const CART_WIDTH_M = 1.2
export const CART_LENGTH_M = 1.8

export type Shape =
  | { kind: 'rect'; x: number; z: number; heading: number; halfL: number; halfW: number }
  | { kind: 'disc'; x: number; z: number; r: number }

/** Radius swept by a cart turning on the spot. */
export const TURN_RADIUS_M = Math.hypot(CART_WIDTH_M / 2, CART_LENGTH_M / 2)
/** Clearance kept between any two claims. */
export const CLAIM_MARGIN_M = 0.01

export interface Pose {
  x: number
  z: number
  heading: number
}

export function footprint(pose: Pose): Shape {
  return {
    kind: 'rect',
    x: pose.x,
    z: pose.z,
    heading: pose.heading,
    halfL: CART_LENGTH_M / 2,
    halfW: CART_WIDTH_M / 2,
  }
}

export function turnDisc(at: { x: number; z: number }): Shape {
  return { kind: 'disc', x: at.x, z: at.z, r: TURN_RADIUS_M }
}

/** The strip a cart covers driving straight from `from` to `to`. */
export function sweep(from: { x: number; z: number }, to: { x: number; z: number }): Shape {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const length = Math.hypot(dx, dz)
  return {
    kind: 'rect',
    x: (from.x + to.x) / 2,
    z: (from.z + to.z) / 2,
    heading: Math.atan2(dx, dz),
    halfL: CART_LENGTH_M / 2 + length / 2,
    halfW: CART_WIDTH_M / 2,
  }
}

// Forward = (sin h, cos h), side = (cos h, -sin h): local +Z is the fork side.
function axes(heading: number): [[number, number], [number, number]] {
  return [
    [Math.sin(heading), Math.cos(heading)],
    [Math.cos(heading), -Math.sin(heading)],
  ]
}

function rectsTouch(
  a: Extract<Shape, { kind: 'rect' }>,
  b: Extract<Shape, { kind: 'rect' }>,
  margin: number,
): boolean {
  const [aF, aS] = axes(a.heading)
  const [bF, bS] = axes(b.heading)
  const dx = b.x - a.x
  const dz = b.z - a.z
  const dot = (u: [number, number], vx: number, vz: number) => Math.abs(u[0] * vx + u[1] * vz)
  for (const axis of [aF, aS, bF, bS]) {
    const ra = a.halfL * dot(axis, aF[0], aF[1]) + a.halfW * dot(axis, aS[0], aS[1])
    const rb = b.halfL * dot(axis, bF[0], bF[1]) + b.halfW * dot(axis, bS[0], bS[1])
    if (dot(axis, dx, dz) >= ra + rb + margin) return false
  }
  return true
}

function discTouchesRect(
  d: Extract<Shape, { kind: 'disc' }>,
  r: Extract<Shape, { kind: 'rect' }>,
  margin: number,
): boolean {
  const [f, s] = axes(r.heading)
  const dx = d.x - r.x
  const dz = d.z - r.z
  const along = Math.max(-r.halfL, Math.min(r.halfL, f[0] * dx + f[1] * dz))
  const across = Math.max(-r.halfW, Math.min(r.halfW, s[0] * dx + s[1] * dz))
  const nearX = r.x + f[0] * along + s[0] * across
  const nearZ = r.z + f[1] * along + s[1] * across
  return Math.hypot(d.x - nearX, d.z - nearZ) < d.r + margin
}

export function shapesTouch(a: Shape, b: Shape, margin = 0): boolean {
  if (a.kind === 'disc' && b.kind === 'disc')
    return Math.hypot(a.x - b.x, a.z - b.z) < a.r + b.r + margin
  if (a.kind === 'disc' && b.kind === 'rect') return discTouchesRect(a, b, margin)
  if (a.kind === 'rect' && b.kind === 'disc') return discTouchesRect(b, a, margin)
  return rectsTouch(
    a as Extract<Shape, { kind: 'rect' }>,
    b as Extract<Shape, { kind: 'rect' }>,
    margin,
  )
}

export function claimsTouch(
  a: readonly Shape[],
  b: readonly Shape[],
  margin = CLAIM_MARGIN_M,
): boolean {
  for (const x of a) for (const y of b) if (shapesTouch(x, y, margin)) return true
  return false
}

/** True when two carts' outlines overlap — physical contact. */
export function cartsOverlap(a: Pose, b: Pose): boolean {
  return shapesTouch(footprint(a), footprint(b))
}
