import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { airMass } from '../src/sim/climate.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { MOMENTS } from '../src/sim/seasons.ts'
import { simulate, type Controls } from '../src/sim/world.ts'

const data = new URL('../public/data/', import.meta.url)
const level = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).levels[0]
const file = (name: string) => new Uint8Array(readFileSync(new URL(name, data)))
const mars = await inflatePlanet(file(level.file), file(level.ice), level)
const run = (change: Partial<Controls> = {}) =>
  simulate(mars, {
    mode: 'sandbox', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, pressure: 6.1, soilCO2: 0, years: 0, season: null, sunlight: 0, gas: 0, melt: 0, sea: -9000, plants: 0, strikes: [],
    field: { method: 'none', strength: 3e4, shieldTesla: 1, tilt: 10, toward: 0, flipped: false }, ...change,
  })
const mean = (values: number[]) => values.reduce((a, b) => a + b) / values.length
const degrees = MOMENTS.map((m) => (m * 180) / Math.PI)

it('keeps all the CO2: what freezes leaves the air', () => {
  for (const pressure of [6.1, 50]) {
    const year = degrees.map((season) => run({ pressure, season }))
    const totals = year.map((w) => airMass(w.pressureNow) + w.frostMass)
    for (const total of totals) expect(total / totals[0]).toBeCloseTo(1, 6)
    // The year averages out to the pressure that was chosen.
    expect(mean(year.map((w) => w.pressureNow))).toBeCloseTo(pressure, 6)
    expect(Math.min(...year.map((w) => w.pressureNow))).toBeCloseTo(year[0].pressureRange[0], 6)
    expect(Math.max(...year.map((w) => w.pressureNow))).toBeCloseTo(year[0].pressureRange[1], 6)
  }
})

it('follows the Viking landers through the year', () => {
  // Our 30-degree averages of the daily means in NASA's VL_AVEP table, all years, in millibar.
  const landers = [
    [8.13, 8.29, 8.1, 7.42, 6.92, 6.95, 7.47, 8.35, 8.89, 8.73, 8.32, 8.05],
    [8.88, 9.03, 8.96, 7.91, 7.51, 7.51, 8.18, 9.23, 9.81, 9.78, 9.23, 8.86],
  ]
  const seasons = landers[0].map((_, i) => i * 30 + 15)
  const ours = seasons.map((season) => run({ season }).pressureNow / 6.1)
  for (const measured of landers) {
    // Averaged over time: Mars spends longer in some seasons than in others.
    const average = mean(degrees.map((d) => measured[Math.floor(d / 30) % 12]))
    const off = ours.map((p, i) => p - measured[i] / average)
    expect(Math.sqrt(mean(off.map((x) => x * x)))).toBeLessThan(0.075)
    // Lowest in late southern winter, as measured.
    const lowest = seasons[ours.indexOf(Math.min(...ours))]
    expect(Math.abs(lowest - seasons[measured.indexOf(Math.min(...measured))])).toBeLessThanOrEqual(30)
  }
  // The first of the two yearly peaks, in northern spring.
  expect(ours[1]).toBeGreaterThan(ours[0])
  expect(ours[1]).toBeGreaterThan(ours[2])
})

it('never freezes more air than there is, and barely changes thick air', () => {
  for (const pressure of [0.01, 0.5, 2]) {
    for (const season of [0, 90, 150, 270, 330]) {
      const w = run({ pressure, season })
      expect(w.pressureNow).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(w.frostMass)).toBe(true)
    }
  }
  const [low, high] = run({ pressure: 1000 }).pressureRange
  expect(high - low).toBeLessThan(10)
  const none = run({ mode: 'realistic', years: 4e9 })
  expect(none.pressureRange.every((p) => p >= 0 && Number.isFinite(p))).toBe(true)
})
