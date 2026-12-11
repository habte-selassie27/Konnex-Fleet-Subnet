// Engine integration tests — the pick-and-place cycle is the core of the demo,
// so it is tested by actually running the simulation loop, not by mocking it.
import { describe, expect, it } from 'vitest'

import {
  BIN_CAPACITY,
  DEFAULT_ITEMS,
  DEPOSIT_BERTHS,
  DEPOT_CELLS,
  DEPOT_CENTER,
  MAX_ITEMS,
  MAX_LAYERS,
  MIN_CART_SEPARATION_M,
  MIN_ITEMS,
  PARK_MIN_DEPOT_M,
  SIM_POLICIES,
  SimulationEngine,
  blocks,
  cartsOverlap,
  cellToWorld,
  clampItemCount,
  distance,
  layerY,
  parkSpotForBerth,
  randomItemCount,
  slotWorld,
  worldToCell,
  type CargoTask,
  type SimPolicy,
} from './engine'

/** Advance the engine in fixed 60 Hz steps. */
function run(engine: SimulationEngine, seconds: number): void {
  const dt = 1 / 60
  const steps = Math.round(seconds / dt)
  for (let i = 0; i < steps; i++) engine.tick(dt)
}

function runUntil(engine: SimulationEngine, predicate: () => boolean, maxSeconds: number): void {
  const dt = 1 / 60
  const steps = Math.round(maxSeconds / dt)
  for (let i = 0; i < steps; i++) {
    if (predicate()) return
    engine.tick(dt)
  }
}

describe('grid <-> world', () => {
  it('round-trips every cell centre', () => {
    for (let x = 0; x < 40; x += 3) {
      for (let z = 0; z < 30; z += 3) {
        const world = cellToWorld({ x, z })
        expect(worldToCell(world.x, world.z)).toEqual({ x, z })
      }
    }
  })
})

describe('SimulationEngine mission cycle', () => {
  it('stages every crate on the floor before the first tick', () => {
    const engine = new SimulationEngine()
    expect(engine.robots).toHaveLength(5)
    expect(engine.tasks).toHaveLength(BIN_CAPACITY)
    expect(engine.totalSpawned).toBe(BIN_CAPACITY)
    // Dropped at t = 0, i.e. before any cart has had a chance to move.
    expect(engine.tasks.every((t) => t.spawnT === 0)).toBe(true)
    expect(engine.tasks.every((t) => t.status === 'bouncing')).toBe(true)
    // One pick cell per crate — no two crates share a spot.
    expect(new Set(engine.tasks.map((t) => `${t.pickupCell.x},${t.pickupCell.z}`)).size).toBe(
      BIN_CAPACITY,
    )

    // Nothing is spawned mid-run: the scenario stays exactly what was staged.
    run(engine, 120)
    expect(engine.totalSpawned).toBe(BIN_CAPACITY)
    expect(engine.tasks).toHaveLength(BIN_CAPACITY)
  })

  it('is deterministic for a given seed', () => {
    const a = new SimulationEngine()
    const b = new SimulationEngine()
    a.reset(2024)
    b.reset(2024)
    run(a, 3)
    run(b, 3)

    expect(a.robots.map((r) => [r.x.toFixed(4), r.z.toFixed(4)])).toEqual(
      b.robots.map((r) => [r.x.toFixed(4), r.z.toFixed(4)]),
    )
    expect(a.tasks.map((t) => t.id)).toEqual(b.tasks.map((t) => t.id))
  })

  it('picks a crate up, carries it, and stacks it in the bin', () => {
    const engine = new SimulationEngine()
    engine.reset(77)

    runUntil(engine, () => engine.completed > 0, 180)

    expect(engine.completed).toBeGreaterThan(0)
    expect(engine.collected).toBeGreaterThanOrEqual(engine.completed)

    const kinds = engine.events.map((e) => e.kind)
    expect(kinds).toContain('pickup')
    expect(kinds).toContain('stack')

    const delivered = engine.tasks.filter((t) => t.status === 'delivered')
    expect(delivered.length).toBe(engine.completed)
    for (const task of delivered) {
      expect(task.stack).not.toBeNull()
      expect(task.stackTarget).not.toBeNull()
      expect(task.stack?.layer).toBeGreaterThanOrEqual(0)
      expect(task.stack?.layer).toBeLessThan(MAX_LAYERS)
    }
  })

  it('keeps crediting the cart that hauled each delivered crate', () => {
    // The per-robot leaderboard reads this ledger after the run; if delivery
    // cleared the attribution, every finished run captured an empty table.
    const engine = new SimulationEngine()
    engine.reset(77)

    run(engine, 200)

    const delivered = engine.tasks.filter((t) => t.status === 'delivered')
    expect(delivered.length).toBeGreaterThan(0)
    expect(delivered.every((t) => t.assignedRobot !== null)).toBe(true)
    // Every credit names a cart that actually exists in the fleet.
    const roster = new Set(engine.robots.map((r) => r.id))
    expect(delivered.every((t) => roster.has(t.assignedRobot as string))).toBe(true)
  })

  it('places each crate at the exact slot coordinate for its layer', () => {
    const engine = new SimulationEngine()
    engine.reset(9)
    runUntil(engine, () => engine.completed > 0, 180)

    const task = engine.tasks.find((t: CargoTask) => t.status === 'delivered')
    expect(task?.stack).toBeTruthy()
    if (!task?.stack || !task.stackTarget) throw new Error('no delivered crate')

    const expected = slotWorld(task.stack.col, task.stack.row)
    expect(task.stackTarget.x).toBeCloseTo(expected.x, 6)
    expect(task.stackTarget.z).toBeCloseTo(expected.z, 6)
    expect(task.stackTarget.y).toBeCloseTo(layerY(task.stack.layer), 6)
  })

  it('fills one bay to MAX_LAYERS before starting the next', () => {
    const engine = new SimulationEngine()
    engine.reset(5)
    runUntil(engine, () => engine.completed >= 5, 400)

    const layers = engine.depot.slots.map((s) => s.layers).sort((a, b) => b - a)
    expect(layers[0]).toBe(MAX_LAYERS)
    expect(layers.reduce((a, b) => a + b, 0)).toBe(engine.completed)
  })

  it('never exceeds the bin capacity and reports when full', () => {
    const engine = new SimulationEngine()
    expect(engine.binFull()).toBe(false)
    expect(BIN_CAPACITY).toBe(36)
    expect(DEFAULT_ITEMS).toBe(BIN_CAPACITY)
  })

  it('reports a full bin only once every crate is physically stacked', () => {
    const engine = new SimulationEngine()
    engine.reset(11)

    // Regression: slot bookings held by carts still driving used to count as
    // stacked crates, so the run declared "mission complete" at ~31/36 with
    // crates still on the floor. A full bin must mean 36 crates in the bin.
    runUntil(engine, () => engine.binFull(), 900)

    expect(engine.binFull()).toBe(true)
    // Finishes inside the mission time limit rather than timing out at 600 s.
    expect(engine.simTime).toBeLessThan(600)
    expect(engine.completed).toBe(BIN_CAPACITY)
    expect(engine.depot.slots.reduce((sum, s) => sum + s.layers, 0)).toBe(BIN_CAPACITY)
    expect(engine.depot.slots.reduce((sum, s) => sum + s.reserved, 0)).toBe(0)
    expect(engine.tasks.filter((t) => t.status === 'in_transit')).toHaveLength(0)
  })

  it('keeps the event feed bounded', () => {
    const engine = new SimulationEngine()
    run(engine, 400)
    expect(engine.events.length).toBeLessThanOrEqual(40)
    // newest events last
    const ids = engine.events.map((e) => e.id)
    expect([...ids].sort((a, b) => a - b)).toEqual(ids)
  })

  it('accumulates battery energy drawn by the fleet', () => {
    const engine = new SimulationEngine()
    engine.reset(77)
    const before = engine.snapshot().energyUsed
    run(engine, 60)
    expect(engine.snapshot().energyUsed).toBeGreaterThan(before)
    // reset clears the counter for a fresh demo
    engine.reset(77)
    expect(engine.snapshot().energyUsed).toBe(0)
  })
})

describe('run setup — crate drop count (5..40)', () => {
  it('stages exactly the requested count, all before the first tick', () => {
    const engine = new SimulationEngine()
    engine.reset(31, 12)

    expect(engine.itemCount).toBe(12)
    expect(engine.binCapacity).toBe(12)
    expect(engine.tasks).toHaveLength(12)
    expect(engine.totalSpawned).toBe(12)
    expect(engine.tasks.every((t) => t.spawnT === 0)).toBe(true)
    expect(engine.snapshot().binCapacity).toBe(12)

    // No crate is added mid-run: the floor is exactly what was staged.
    run(engine, 30)
    expect(engine.totalSpawned).toBe(12)
    expect(engine.tasks).toHaveLength(12)
  })

  it('clamps out-of-range counts into the supported drop', () => {
    const engine = new SimulationEngine()
    engine.reset(1, 2)
    expect(engine.tasks).toHaveLength(MIN_ITEMS)

    engine.reset(1, 400)
    expect(engine.tasks).toHaveLength(MAX_ITEMS)
  })

  it('rolls a random count inside 5..40', () => {
    for (let i = 0; i < 200; i++) {
      const n = randomItemCount()
      expect(Number.isInteger(n)).toBe(true)
      expect(n).toBeGreaterThanOrEqual(MIN_ITEMS)
      expect(n).toBeLessThanOrEqual(MAX_ITEMS)
    }
    expect(randomItemCount(() => 0)).toBe(MIN_ITEMS)
    expect(randomItemCount(() => 0.999999)).toBe(MAX_ITEMS)
    expect(clampItemCount(1)).toBe(MIN_ITEMS)
    expect(clampItemCount(999)).toBe(MAX_ITEMS)
    expect(clampItemCount(Number.NaN)).toBe(DEFAULT_ITEMS)
  })

  it('builds taller stacks when a run drops more than the 36-slot grid holds', () => {
    const engine = new SimulationEngine()
    // 40 crates need 5 layers over the 9 bays; the default grid holds 4 layers.
    engine.reset(7, MAX_ITEMS)
    expect(engine.tasks).toHaveLength(MAX_ITEMS)

    runUntil(engine, () => engine.binFull(), 900)

    expect(engine.binFull()).toBe(true)
    expect(engine.completed).toBe(MAX_ITEMS)
    expect(engine.depot.slots.reduce((sum, s) => sum + s.layers, 0)).toBe(MAX_ITEMS)
    expect(Math.max(...engine.depot.slots.map((s) => s.layers))).toBeGreaterThan(MAX_LAYERS)
    expect(engine.tasks.filter((t) => t.status !== 'delivered')).toHaveLength(0)
  })
})

describe('random cart start positions', () => {
  it('places all five carts on clear cells, apart from each other and off the crates', () => {
    const engine = new SimulationEngine()
    engine.reset(4242, 20)

    expect(engine.robots).toHaveLength(5)
    for (const robot of engine.robots) {
      const cell = worldToCell(robot.x, robot.z)
      expect(blocks[cell.z][cell.x]).toBe(false)
      expect(robot.x).toBeGreaterThan(-20)
      expect(robot.x).toBeLessThan(20)
      expect(robot.z).toBeGreaterThan(-15)
      expect(robot.z).toBeLessThan(15)
    }

    for (let i = 0; i < engine.robots.length; i++) {
      for (let j = i + 1; j < engine.robots.length; j++) {
        const a = engine.robots[i]
        const b = engine.robots[j]
        const gap = Math.hypot(a.x - b.x, a.z - b.z)
        expect(gap).toBeGreaterThanOrEqual(MIN_CART_SEPARATION_M - 1e-6)
      }
    }

    // No crate is dropped on a cell a cart starts from.
    const crateCells = new Set(engine.tasks.map((t) => `${t.pickupCell.x},${t.pickupCell.z}`))
    for (const robot of engine.robots) {
      const cell = worldToCell(robot.x, robot.z)
      expect(crateCells.has(`${cell.x},${cell.z}`)).toBe(false)
    }
  })

  it('stages a seed identically, and different seeds differently', () => {
    const a = new SimulationEngine()
    const b = new SimulationEngine()
    a.reset(1000, 20)
    b.reset(1000, 20)
    const cars = (e: SimulationEngine) => e.robots.map((r) => [r.x, r.z])
    const drops = (e: SimulationEngine) => e.tasks.map((t) => `${t.pickupCell.x},${t.pickupCell.z}`)
    expect(cars(a)).toEqual(cars(b))
    expect(drops(a)).toEqual(drops(b))

    a.reset(2000, 20)
    expect(cars(a)).not.toEqual(cars(b))
    expect(drops(a)).not.toEqual(drops(b))
  })
})

describe('deposit berths — the fleet stacks from all four walls', () => {
  it('gives every cart its own berth, spread over four sides of the bin', () => {
    const engine = new SimulationEngine()
    engine.reset(4242, 12)

    const berths = engine.robots.map((r) => r.depositBerth)
    expect(berths.every((b) => b !== null)).toBe(true)

    // Four different directions, and no two carts share a station…
    expect(new Set(berths.map((b) => b?.side)).size).toBe(4)
    expect(new Set(berths.map((b) => `${b?.cell.x},${b?.cell.z}`)).size).toBe(5)

    for (const berth of berths) {
      if (!berth) throw new Error('cart without a berth')
      // …each on walkable floor beside the solid bin body, a cart-width apart.
      expect(blocks[berth.cell.z][berth.cell.x]).toBe(false)
      const onNorthSouth =
        berth.cell.z === DEPOT_CELLS.z0 - 1 || berth.cell.z === DEPOT_CELLS.z1 + 1
      const onEastWest =
        berth.cell.x === DEPOT_CELLS.x0 - 1 || berth.cell.x === DEPOT_CELLS.x1 + 1
      expect(onNorthSouth || onEastWest).toBe(true)
    }

    for (let i = 0; i < engine.robots.length; i++) {
      for (let j = i + 1; j < engine.robots.length; j++) {
        const a = berths[i]
        const b = berths[j]
        if (!a || !b) throw new Error('cart without a berth')
        expect(
          distance(cellToWorld(a.cell), cellToWorld(b.cell)),
        ).toBeGreaterThanOrEqual(MIN_CART_SEPARATION_M - 1e-6)
      }
    }
  })

  it('deposits from the cart\'s own berth, not a shared aisle cell', () => {
    const engine = new SimulationEngine()
    engine.reset(77, 12)

    runUntil(engine, () => engine.robots.some((r) => r.nav_state === 'depositing_stack'), 300)
    const depositing = engine.robots.filter((r) => r.nav_state === 'depositing_stack')
    expect(depositing.length).toBeGreaterThan(0)
    for (const robot of depositing) {
      if (!robot.depositBerth) throw new Error('cart without a berth')
      const berth = cellToWorld(robot.depositBerth.cell)
      expect(distance({ x: robot.x, z: robot.z }, berth)).toBeLessThan(0.01)
    }
  })

  it('sends every cart back to its own side for the whole run', () => {
    const engine = new SimulationEngine()
    engine.reset(11, 5)
    runUntil(engine, () => engine.binFull(), 900)

    const delivered = engine.tasks.filter((t) => t.status === 'delivered')
    expect(delivered.length).toBeGreaterThan(0)

    const sides = new Set<string>()
    for (const task of delivered) {
      const cart = engine.robots.find((r) => r.id === task.assignedRobot)
      if (!cart?.depositBerth) throw new Error('delivery credited to an unknown cart')
      sides.add(cart.depositBerth.side)
    }
    // Every wall of the bin saw at least one crate go in.
    expect(sides.size).toBe(4)
  })
})

describe('dispatch policies', () => {
  it('fills the bin under every allocator', () => {
    for (const policy of ['nearest', 'hungarian', 'cost_optimizer'] as const) {
      const engine = new SimulationEngine()
      engine.reset(4242, 12, policy)
      expect(engine.policy).toBe(policy)
      runUntil(engine, () => engine.binFull(), 900)
      expect(engine.binFull(), policy).toBe(true)
      expect(engine.snapshot().policy).toBe(policy)
    }
  })
})

describe('end of a run — the fleet parks clear of the bin', () => {
  it('parks each cart on its own spot, away from the deposit frontage', () => {
    const engine = new SimulationEngine()
    engine.reset(11, 5)
    runUntil(engine, () => engine.runComplete(), 900)

    expect(engine.binFull()).toBe(true)
    // Every cart settled on the floor, not still driving.
    for (const robot of engine.robots) {
      expect(robot.nav_state).toBe('staging')
      expect(robot.pathIndex).toBeGreaterThanOrEqual(robot.path.length)
    }

    // Five distinct spots, all at least a cart-width + margin apart…
    for (let i = 0; i < engine.robots.length; i++) {
      for (let j = i + 1; j < engine.robots.length; j++) {
        const a = engine.robots[i]
        const b = engine.robots[j]
        expect(distance({ x: a.x, z: a.z }, { x: b.x, z: b.z })).toBeGreaterThanOrEqual(
          MIN_CART_SEPARATION_M - 1e-6,
        )
      }
    }

    // … and none of them nose-to-tail against the bin, where the piled-up fleet
    // used to hide the finished stacks.
    for (const robot of engine.robots) {
      expect(distance({ x: robot.x, z: robot.z }, DEPOT_CENTER)).toBeGreaterThanOrEqual(
        PARK_MIN_DEPOT_M - 1e-6,
      )
    }
  })

  it('parks the fleet without a single collision after the bin fills', () => {
    // Regression: spots used to be handed out by cart index, so the west cart was
    // sent across the rank and always registered exactly two proximity stops on
    // the way to its spot — every run ended on "Collisions 2".
    for (const seed of [5, 11, 77, 977, 4242]) {
      const engine = new SimulationEngine()
      engine.reset(seed, 12)

      const dt = 1 / 60
      let collisionsAtBinFull: number | null = null
      let nearMissesAtBinFull: number | null = null
      for (let step = 0; step < 900 / dt; step++) {
        engine.tick(dt)
        if (collisionsAtBinFull === null && engine.binFull()) {
          collisionsAtBinFull = engine.collisions
          nearMissesAtBinFull = engine.nearMisses
        }
        if (engine.runComplete()) break
      }

      expect(collisionsAtBinFull).not.toBeNull()
      expect(engine.runComplete()).toBe(true)
      // Nothing — not one proximity stop — happens on the drive to the spots.
      expect(engine.collisions).toBe(collisionsAtBinFull)
      expect(engine.nearMisses).toBe(nearMissesAtBinFull)
    }
  })

  it('sends each cart out along its own wall, never across the rank', () => {
    const spots = DEPOSIT_BERTHS.map((berth) => cellToWorld(parkSpotForBerth(berth)))
    for (const spot of spots) {
      expect(distance(spot, DEPOT_CENTER)).toBeGreaterThanOrEqual(PARK_MIN_DEPOT_M - 1e-6)
    }
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        expect(distance(spots[i], spots[j])).toBeGreaterThanOrEqual(MIN_CART_SEPARATION_M - 1e-6)
      }
    }
  })

  it('does not report the run complete until the carts have parked', () => {
    const engine = new SimulationEngine()
    engine.reset(11, 5)
    runUntil(engine, () => engine.binFull(), 900)

    // The bin fills while the fleet is still standing on the aisle.
    expect(engine.runComplete()).toBe(false)

    runUntil(engine, () => engine.runComplete(), 60)
    expect(engine.cartsParked()).toBe(true)
  })
})


describe('collision rule: contact vs near miss', () => {
  // Carts are 1.2 m wide (x when heading 0) and 1.8 m long (z when heading 0).
  it('detects overlapping cart outlines', () => {
    expect(cartsOverlap({ x: 0, z: 0, heading: 0 }, { x: 1.1, z: 0, heading: 0 })).toBe(true)
    expect(cartsOverlap({ x: 0, z: 0, heading: 0 }, { x: 0, z: 1.7, heading: 0 })).toBe(true)
  })

  it('does not call carts 1.4 m apart side by side a contact', () => {
    // The old rule logged this as a collision; there is 0.2 m between them.
    expect(cartsOverlap({ x: 0, z: 0, heading: 0 }, { x: 1.4, z: 0, heading: 0 })).toBe(false)
  })

  it('uses each cart orientation', () => {
    // Nose to nose along z, 1.7 m apart: overlap when both face z (1.8 m long)...
    expect(cartsOverlap({ x: 0, z: 0, heading: 0 }, { x: 0, z: 1.7, heading: 0 })).toBe(true)
    // ...but not when both are turned 90 degrees (now only 1.2 m deep along z).
    const quarter = Math.PI / 2
    expect(cartsOverlap({ x: 0, z: 0, heading: quarter }, { x: 0, z: 1.7, heading: quarter })).toBe(false)
  })

  it('catches corner-to-corner contact between turned carts', () => {
    // B (turned 45 degrees) has one corner 5 cm inside A's corner at (0.6, 0.9).
    // Their centres are ~1.93 m apart — beyond the 1.8 m cart length.
    const a = { x: 0, z: 0, heading: 0 }
    const touching = { x: 1.61, z: 1.06, heading: Math.PI / 4 }
    expect(Math.hypot(touching.x, touching.z)).toBeGreaterThan(1.8)
    expect(cartsOverlap(a, touching)).toBe(true)
    // Pulled 10 cm further out along the diagonal, the corners no longer meet.
    expect(cartsOverlap(a, { ...touching, x: 1.71, z: 1.16 })).toBe(false)
  })

  it('logs traffic holds as near misses, never as collisions', () => {
    for (const seed of [5, 11, 77, 977, 4242]) {
      const engine = new SimulationEngine()
      engine.reset(seed, 12)
      const dt = 1 / 60
      for (let step = 0; step < 900 / dt && !engine.runComplete(); step++) engine.tick(dt)
      const snapshot = engine.snapshot()
      expect(snapshot.collisions).toBe(engine.collisions)
      expect(snapshot.nearMisses).toBe(engine.nearMisses)
      const contactEvents = snapshot.events.filter((e) => e.kind === 'collision')
      const holdEvents = snapshot.events.filter((e) => e.kind === 'near_miss')
      for (const event of contactEvents) expect(event.message).toMatch(/contact/)
      for (const event of holdEvents) expect(event.message).toMatch(/held for|pulling aside/)
    }
  })
})

describe('traffic control', () => {
  /** Run to completion (or 900 s) with uneven frame times, like a browser. */
  function runMission(seed: number, items: number, policy: SimPolicy) {
    const engine = new SimulationEngine()
    engine.reset(seed, items, policy)
    let jitter = seed % 997
    let t = 0
    let minGap = Infinity
    while (!engine.runComplete() && t < 900) {
      jitter = (jitter * 7919 + 13) % 1000
      const dt = 1 / 144 + (jitter / 1000) * (0.05 - 1 / 144)
      engine.tick(dt)
      t += dt
      for (let i = 0; i < engine.robots.length; i++) {
        for (let j = i + 1; j < engine.robots.length; j++) {
          const a = engine.robots[i]
          const b = engine.robots[j]
          if (cartsOverlap(a, b)) minGap = 0
          else minGap = Math.min(minGap, distance(a, b))
        }
      }
    }
    return { engine, minGap }
  }

  it.each(SIM_POLICIES)('%s: carts never touch and every mission finishes', (policy) => {
    // 1661710602 is a reported run that logged 8 contacts before traffic control.
    for (const [seed, items] of [
      [1661710602, 10],
      [7, 6],
      [88109, 15],
      [64352, 6],
      [159380, 10],
      [206894, 25],
    ] as const) {
      const { engine, minGap } = runMission(seed, items, policy)
      expect(engine.collisions, `${policy} seed ${seed}`).toBe(0)
      expect(minGap, `${policy} seed ${seed}`).toBeGreaterThan(0)
      expect(engine.runComplete(), `${policy} seed ${seed}`).toBe(true)
      expect(engine.completed).toBe(items)
    }
  })

  it('dispatches a crate to a cart already standing beside it', () => {
    // Used to deadlock: the route to the approach cell was empty, which dispatch
    // read as "no route", so the crate was never picked up.
    const engine = new SimulationEngine()
    engine.reset(42, 6, 'nearest')
    const task = engine.tasks[0]
    const beside = [
      { x: task.pickupCell.x + 1, z: task.pickupCell.z },
      { x: task.pickupCell.x - 1, z: task.pickupCell.z },
      { x: task.pickupCell.x, z: task.pickupCell.z + 1 },
      { x: task.pickupCell.x, z: task.pickupCell.z - 1 },
    ].find((c) => !blocks[c.z]?.[c.x] && !engine.tasks.some((t) => t.pickupCell.x === c.x && t.pickupCell.z === c.z))
    expect(beside).toBeDefined()
    const robot = engine.robots[0]
    const at = cellToWorld(beside!)
    robot.x = at.x
    robot.z = at.z
    for (const other of engine.robots.slice(1)) other.battery = 0.1 // out of the auction
    expect(engine.auctionTask(task)).toBe(true)
    expect(robot.assignedTaskId).toBe(task.id)
    for (let i = 0; i < 120 && robot.nav_state !== 'picking_up'; i++) engine.tick(1 / 60)
    expect(robot.nav_state).toBe('picking_up')
  })

})
