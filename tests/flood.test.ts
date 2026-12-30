import { expect, it } from 'vitest'
import { cellAt, solve } from '../src/sim/flood.ts'

const [W, H, ROWS] = [24, 16, 4]

/** Repeatable random numbers from 0 to 1. */
const dice = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}

/** The same answer the slow way: repeat a simple rule until nothing changes. */
function slowly(heights: ArrayLike<number>, start: number[]) {
  const reach = Array<number>(W * H).fill(Infinity)
  for (const i of start) reach[i] = heights[i]
  for (let moving = true; moving; ) {
    moving = false
    for (let i = 0; i < W * H; i++) {
      const [row, col] = [Math.floor(i / W), i % W]
      for (const r of [row - 1, row, row + 1]) {
        if (r < 0 || r >= H) continue
        for (const c of [col - 1, col, col + 1]) {
          const at = Math.max(heights[i], reach[r * W + ((c + W) % W)])
          if (at < reach[i]) {
            reach[i] = at
            moving = true
          }
        }
      }
    }
  }
  return reach
}

it('finds the lowest pass to every cell, before and after ice melts', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = dice(seed)
    const data = Int16Array.from({ length: W * H }, () => random() * 4000 - 2000)
    // One clear lowest cell on the equator, at longitude 0.
    const first = (H / 2) * W + W / 2
    data[first] = -5000
    expect(cellAt({ lon: 0, lat: 0 }, W, H)).toBe(first)

    // Lower a random half of the ground near each pole.
    const heights = Int16Array.from({ length: W * ROWS * 2 }, (_, i) => data[i < W * ROWS ? i : i + W * (H - 2 * ROWS)])
    const changed = Int32Array.from(heights.keys()).filter(() => random() < 0.5)
    for (const i of changed) heights[i] -= random() * 3000
    const melted = data.slice()
    melted.set(heights.subarray(0, W * ROWS))
    melted.set(heights.subarray(W * ROWS), W * (H - ROWS))
    const solved = solve({ data, width: W, from: [first], unmelted: null, bands: { rows: ROWS, heights, changed }, water: null })
    expect([...solved.unmelted]).toEqual(slowly(data, [first]))
    expect([...solved.reach]).toEqual(slowly(melted, [first]))
    const middle = [...data.keys()].slice(W * ROWS, W * (H - ROWS))
    expect([...solved.sooner].sort((a, b) => a - b)).toEqual(middle.filter((i) => solved.reach[i] < solved.unmelted[i]))
  }
})
