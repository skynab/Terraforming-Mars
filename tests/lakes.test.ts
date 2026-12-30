import { expect, it } from 'vitest'
import { fillLakes, type Pour } from '../src/sim/lakes.ts'

const [W, H] = [16, 12]

const dice = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}

function around(i: number) {
  const [row, col] = [Math.floor(i / W), i % W]
  const cells: number[] = []
  for (const r of [row - 1, row, row + 1]) {
    if (r < 0 || r >= H) continue
    for (const c of [-1, 0, 1]) if (r !== row || c !== 0) cells.push(r * W + ((col + c + W) % W))
  }
  return cells
}

/** Cells of 1 km², so a kilometre of depth in one cell is 1 km³. */
const fill = (heights: Int16Array, pours: Pour[], sea = -1) => fillLakes(heights, W, () => 1, pours, (i) => i === sea)

/** One row of ground with walls on both sides. */
const valley = (floor: number[]) => {
  const heights = new Int16Array(W * H).fill(9000)
  heights.set(floor, W * 5)
  return { heights, at: (x: number) => W * 5 + x }
}

it('fills a hollow, spills into the next, then rises as one lake', () => {
  const { heights, at } = valley([9000, 0, 2000, 0, 9000])
  const pour = (km3: number) => fill(heights, [{ cell: at(1), km3 }]).lakes
  // By hand: each hollow holds 2 km³ below the 2000 m pass.
  expect(pour(1)).toMatchObject([{ level: 1000, km3: 1, areaKm2: 1, bottom: at(1) }])
  expect(pour(3).map((l) => [l.bottom, l.level])).toEqual([[at(1), 2000], [at(3), 1000]])
  // Once both are full, 5.5 km³ leaves 1.5 for three cells: 500 m above the pass.
  const [one, ...others] = pour(5.5)
  expect(others).toEqual([])
  expect(one).toMatchObject({ level: 2500, km3: 5.5, areaKm2: 3 })
})

it('runs past full lakes to the sea', () => {
  const { heights, at } = valley([9000, 3000, 1000, 2000, 500, 0, 9000])
  const { lakes, toSeaKm3 } = fill(heights, [{ cell: at(1), km3: 5 }], at(5))
  // Only 1 km³ stays behind the 2000 m pass.
  expect(lakes).toMatchObject([{ level: 2000, km3: 1 }])
  expect(toSeaKm3).toBe(4)
})

it('settles into a state that real water could be in, on random ground', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const random = dice(seed)
    const heights = Int16Array.from({ length: W * H }, () => random() * 3000)
    const sea = seed % 2 ? Math.floor(random() * W * H) : -1
    const pours = Array.from({ length: 1 + (seed % 6) }, () => ({
      cell: Math.floor(random() * W * H),
      km3: random() ** 3 * 60,
    }))
    const total = pours.reduce((sum, p) => sum + p.km3, 0)
    const { lakes, toSeaKm3 } = fill(heights, pours, sea)

    // No water is lost or made.
    expect(lakes.reduce((sum, l) => sum + l.km3, toSeaKm3)).toBeCloseTo(total, 6)
    const surface = Array.from(heights)
    const owner = new Map<number, number>()
    lakes.forEach((lake, n) => {
      const held = lake.cells.reduce((sum, i) => sum + (lake.level - heights[i]) / 1000, 0)
      expect(held).toBeCloseTo(lake.km3, 6)
      expect(lake.areaKm2).toBe(lake.cells.length)
      for (const i of lake.cells) {
        expect(owner.has(i)).toBe(false)
        expect(lake.level).toBeGreaterThanOrEqual(heights[i])
        owner.set(i, n)
        surface[i] = lake.level
      }
    })
    lakes.forEach((lake, n) => {
      const shore = lake.cells.flatMap(around).filter((i) => owner.get(i) !== n)
      const lowest = Math.min(...shore.map((i) => (i === sea ? heights[i] : surface[i])))
      // Water never stands above its shore. (A full lake sits level with its outlet.)
      expect(lake.level).toBeLessThanOrEqual(Math.max(lowest, ...lake.cells.map((i) => heights[i])) + 1e-6)
    })
  }
})

it('does not depend on the order the water arrives in', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const random = dice(seed)
    // Every height is different, because water may go either way at a tie.
    const ranks = Array.from({ length: W * H }, (_, n) => ({ n, key: random() })).sort((a, b) => a.key - b.key)
    const heights = Int16Array.from(ranks, ({ n }) => n * 15)
    const pours = Array.from({ length: 6 }, () => ({ cell: Math.floor(random() * W * H), km3: random() * 6 }))
    const sizes = (list: Pour[]) => {
      const { lakes } = fill(heights, list)
      const surface = Array.from(heights)
      for (const lake of lakes) for (const i of lake.cells) surface[i] = Math.round(lake.level * 1000) / 1000
      return surface
    }
    expect(sizes([...pours].reverse())).toEqual(sizes(pours))
  }
})
