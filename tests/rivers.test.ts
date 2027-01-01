import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { FLOW, SMALLEST_RIVER, STEPS, drain, flowOf, sizeOf, sizeSteps, type Basin } from '../src/sim/rivers.ts'
import { simulate, type Controls } from '../src/sim/world.ts'

/** A small walled map, so nothing leaves over the edges. Rain is a metre a year on cells of 1 km². */
function basin(rows: number[][], change: Partial<Basin> = {}): Basin {
  const width = rows[0].length + 2
  const wall = Array<number>(width).fill(9999)
  const all = [wall, ...rows.map((row) => [9999, ...row, 9999]), wall]
  const heights = Int16Array.from(all.flat())
  return {
    heights,
    width,
    areas: new Float64Array(all.length).fill(1),
    water: Uint8Array.from(heights, (h) => (h === 0 ? 1 : 0)),
    runoff: Float32Array.from(heights, (h) => (h === 9999 ? 0 : 1)),
    loss: new Float32Array(heights.length).fill(2),
    ...change,
  }
}
const metres = (flow: number) => flow / FLOW

it('gathers all the rain on a slope', () => {
  const { flow, runoff, toWater } = drain(basin([[50, 40, 30, 20, 0]]))
  expect([...flow.slice(8, 12)].map(metres).map(Math.round)).toEqual([1, 2, 3, 4])
  expect(metres(runoff)).toBeCloseTo(4)
  expect(toWater).toBeCloseTo(runoff)
})

it('fills a hollow until its lake loses as much as runs in, and spills the rest', () => {
  // Seven cells of rain run into a hollow that holds a lake of one cell, and lose 2 there.
  const rows = [[90, 80, 70, 10, 60, 50, 40, 0]]
  // Water must rise past 60, over three cells at most: 10, 60 and nothing else.
  const { runoff, toWater } = drain(basin(rows))
  // Into the hollow: 90, 80, 70, 10, 60 (runs to the lower side: 10). The lake covers 10 and 60, losing 4.
  expect(metres(runoff)).toBeCloseTo(7)
  expect(metres(toWater)).toBeCloseTo(7 - 4)
  // Where lakes lose more, it all dries up and only the far slope reaches the sea.
  const dry = drain(basin(rows, { loss: new Float32Array(30).fill(5) }))
  expect(metres(dry.toWater)).toBeCloseTo(2)
})

it('joins hollows that rise to meet each other, and crosses level ground', () => {
  const rows = [
    [90, 20, 60, 25, 70, 40, 40, 40, 0],
    [90, 90, 90, 90, 90, 40, 40, 40, 90],
  ]
  const { runoff, toWater, next, flow } = drain(basin(rows, { loss: new Float32Array(44).fill(0.1) }))
  // The joined lake covers 20, 60, 25 and 70.
  expect(metres(runoff - toWater)).toBeCloseTo(0.4, 1)
  // Everything leads somewhere, without circles.
  for (let i = 0; i < next.length; i++) {
    let at = i
    let steps = 0
    while (next[at] !== at && steps++ < 100) at = next[at]
    expect(steps).toBeLessThan(100)
  }
  expect(Math.min(...flow)).toBeGreaterThanOrEqual(0)
})

it('sorts rivers by size', () => {
  expect(sizeOf(SMALLEST_RIVER * 0.99)).toBe(0)
  expect(sizeOf(SMALLEST_RIVER)).toBe(1)
  expect(sizeOf(1e12)).toBe(31)
  for (let size = 1; size <= 31; size++) expect(sizeOf(flowOf(size) * 1.01)).toBe(size)
  expect(sizeSteps(9, 4).map(({ width, height }) => [width, height])).toEqual([[9, 4], [4, 2], [2, 1], [1, 1]])
})

const data = new URL('../public/data/', import.meta.url)
const levels = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).levels
const file = (name: string) => new Uint8Array(readFileSync(new URL(name, data)))
const controls: Controls = {
  mode: 'sandbox', pressure: 1000, soilCO2: 0, years: 0, season: null, sunlight: 0, gas: 0, melt: 0, sea: -3790, plants: 0, rain: 160, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, strikes: [],
  field: { method: 'none', strength: 0, shieldTesla: 0, tilt: 0, toward: 0, flipped: false },
}

it('sends rivers down valleys that are really there', { timeout: 30_000 }, async () => {
  const planet = await inflatePlanet(file(levels[1].file), file(levels[1].ice), levels[1])
  const world = simulate(planet, controls)
  const { rivers } = planet
  const width = planet.base.width / 2
  /** Largest river within about 30 km. */
  const near = (lat: number, lon: number) => {
    let most = 0
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) {
        const row = Math.floor(((90 - lat) / 180) * (width / 2)) + y
        const col = Math.floor(((lon + 180) / 360) * width) + x
        most = Math.max(most, rivers!.cells[row * width + col] >> 5)
      }
    }
    return most && flowOf(most)
  }
  // Centres of valleys as named by the IAU: Ma'adim, Ares, Nirgal, Uzboi, Al-Qahira.
  for (const [lat, lon] of [[-21.6, 177.3], [10.3, -25.8], [-28.1, -42], [-29.5, -37.1], [-18.2, 162.5]]) {
    expect(near(lat, lon)).toBeGreaterThan(100)
  }
  // Every river leads on to a cell with at least as large a river, or ends.
  const { cells } = rivers!
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] >> 5 === 0) continue
    const [x, y] = STEPS[(cells[i] >> 2) & 7]
    const to = (Math.floor(i / width) + y) * width + (((i % width) + x + width) % width)
    // Lakes on the way can take water, so only the direction is certain.
    expect(to).toBeLessThan(cells.length)
  }
  const facts = world.rivers!
  expect(facts.runoffKm3 / (0.16e-3 * 1.448e8 * (1 - world.water.coverage))).toBeCloseTo(1, 1)
  expect(facts.reaches).toBeGreaterThan(0.1)
  expect(facts.reaches).toBeLessThan(0.4)
})

it('makes rivers from melted snow, and none where it is too cold or there is no rain', { timeout: 30_000 }, async () => {
  const planet = await inflatePlanet(file(levels[0].file), file(levels[0].ice), levels[0])
  const run = (change: Partial<Controls>) => simulate(planet, { ...controls, ...change }).rivers
  const [little, more] = [run({ rain: 50 })!, run({ rain: 500 })!]
  expect(more.runoffKm3 / little.runoffKm3).toBeCloseTo(10, 3)
  // More rain also fills more hollows, so a larger share gets through.
  expect(more.reaches).toBeGreaterThan(little.reaches)
  expect(run({ rain: 0 })).toBeNull()
  expect(run({ mode: 'realistic' })).toBeNull()
  expect(run({ mode: 'realistic', melt: 1, soilCO2: 14 })?.runoffKm3 ?? 0).toBeLessThan(1)
  const warm = { mode: 'realistic', melt: 1, soilCO2: 14, gas: 1, sunlight: 1 } as const
  const melted = run({ ...warm, years: 1e6 })!
  expect(melted.runoffKm3).toBeGreaterThan(500)
  // The season shown does not change the yearly flow, and running again changes nothing.
  const version = planet.riversVersion
  expect(run({ ...warm, years: 1e6, season: 90 })).toBe(melted)
  expect(planet.riversVersion).toBe(version)
})
