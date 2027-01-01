import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { DryingLake } from '../src/sim/drying.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { MAX_SNOW, dryOut, evaporation, steps, vaporPressure, type Body } from '../src/sim/vapor.ts'
import { BANDS, ICY } from '../src/sim/seasons.ts'
import { temperatureAt } from '../src/sim/climate.ts'
import { THIN_SNOW, simulate, type Controls } from '../src/sim/world.ts'

it('uses the vapor pressures in standard tables', () => {
  expect(vaporPressure(273.15)).toBeCloseTo(611, -1)
  expect(vaporPressure(233.15)).toBeCloseTo(12.84, 1)
  expect(vaporPressure(193.15)).toBeCloseTo(0.0547, 3)
  expect(vaporPressure(293.15) / 2339).toBeCloseTo(1, 1)
})

it('evaporates at the rate worked out by hand', () => {
  // At 250 K: 76.0 Pa is 0.000659 kg/m3, times 0.012 m/s for a year.
  expect(evaporation(250)).toBeCloseTo(0.2496, 2)
  // Warm water is held back by the sunlight there is: 73.5 W/m2 over 2.8 MJ/kg.
  expect(evaporation(290)).toBeCloseTo(0.828, 2)
  expect(evaporation(290, 1)).toBeLessThanOrEqual(2 * 0.829)
})

it('covers exactly the time asked for', () => {
  for (const years of [0, 0.5, 1, 7, 12_345, 4e9]) {
    expect([...steps(years)].reduce((a, b) => a + b, 0)).toBeCloseTo(years, 3)
  }
})

it('lowers a lake with a stepped bed by hand-worked amounts', () => {
  const lake = new DryingLake(Float32Array.of(300, 100), Float64Array.of(10, 20), 0, 0)
  expect(lake.km3()).toBeCloseTo(5)
  expect(lake.lower(100)).toBeCloseTo(3)
  expect(lake.areaKm2()).toBe(10)
  expect(lake.lower(1000)).toBeCloseTo(2)
  expect(lake.areaKm2()).toBe(0)
})

const pool = (temperature: number, areaKm2: number, depth: number): Body & { depth: number } => ({
  depth,
  surface: [{ lat: 0, temperature, share: 1 }],
  areaKm2() {
    return this.depth > 0 ? areaKm2 : 0
  },
  lower(metres) {
    const lost = Math.min(metres, this.depth)
    this.depth -= lost
    return (lost / 1000) * areaKm2
  },
})
const GROUND = Array.from({ length: 2000 }, (_, i) => ({ lat: 0, temperature: 150 + i * 0.05 }))
const AIR = { pressure: 6.1, sunlight: 0, mean: 216.6 }

it('keeps all the water, and moves it from warm places to the coldest', () => {
  let before = Infinity
  for (const years of [1, 30, 1000, 1e5, 1e7, 4e9]) {
    const [warm, cold] = [pool(255, 1e6, 500), pool(175, 1e6, 500)]
    const { snow } = dryOut([warm, cold], GROUND, 1000, AIR, years)
    expect(warm.depth * 1000 + cold.depth * 1000 + snow.km3).toBeCloseTo(1e6, 0)
    expect(warm.depth).toBeLessThanOrEqual(cold.depth)
    expect(warm.depth).toBeLessThanOrEqual(before)
    before = warm.depth
    // Never thicker on warmer ground, and none where ice would melt.
    for (let t = 151; t < 249; t++) expect(snow.at(0, t)).toBeLessThanOrEqual(snow.at(0, t - 1) + 1e-6)
    expect(snow.at(0, 275)).toBe(0)
    expect(snow.at(0, 150.3)).toBeLessThanOrEqual(MAX_SNOW + 1)
  }
  expect(before).toBe(0)
})

it('dries out real Mars over time and brings it back when time is reset', { timeout: 30_000 }, async () => {
  const data = new URL('../public/data/', import.meta.url)
  const level = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).levels[0]
  const file = (name: string) => new Uint8Array(readFileSync(new URL(name, data)))
  const planet = await inflatePlanet(file(level.file), file(level.ice), level)
  const run = (years: number, change: Partial<Controls> = {}) =>
    simulate(planet, {
      mode: 'realistic', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, pressure: 6.1, soilCO2: 14, years, season: null, sunlight: 0, gas: 1, melt: 1, sea: -9000, plants: 0, strikes: [],
      field: { method: 'none', strength: 0, shieldTesla: 0, tilt: 0, toward: 0, flipped: false }, ...change,
    })
  const full = run(0)
  const lakes = planet.lakes.slice()
  expect(full.snow.km3).toBe(0)
  let last = full.water.waterKm3
  for (const years of [10, 300, 1000, 1e6]) {
    const { water, snow } = run(years)
    expect(water.waterKm3 + snow.km3).toBeCloseTo(full.water.waterKm3, 0)
    expect(water.waterKm3).toBeLessThan(last)
    expect(water.coverage).toBeLessThanOrEqual(full.water.coverage)
    last = water.waterKm3
  }
  expect(last).toBeLessThan(full.water.waterKm3 * 0.05)
  // The snow line that is drawn covers the same ground as the snow itself.
  for (const [years, sunlight] of [[300, 0.7], [1e6, 0.7], [1e6, 1], [1e7, 0]]) {
    const { snow, before, snowCover } = run(years, { sunlight })
    const lines = snow.edges(THIN_SNOW)
    let drawn = 0
    const N = 20_000
    for (let i = 0; i < N; i++) {
      const lat = Math.asin(1 - (2 * (i + 0.5)) / N)
      const lon = ((i * 2.399963229728653) % (2 * Math.PI)) - Math.PI
      const x = (lat / Math.PI + 0.5) * (BANDS - 1)
      const b = Math.min(BANDS - 2, Math.floor(x))
      if (temperatureAt(before, lat, planet.ground(lon, lat), ICY) < lines[b] + (lines[b + 1] - lines[b]) * (x - b)) drawn++
    }
    expect(Math.abs(drawn / N - snowCover)).toBeLessThan(0.004 + snowCover * 0.1)
  }
  const again = run(0)
  expect(again.water).toEqual(full.water)
  expect(planet.lakes).toEqual(lakes)
  // Without any warming, the same water lasts longer.
  expect(run(1000, { gas: 0 }).water.waterKm3).toBeGreaterThan(run(1000).water.waterKm3)
  // With the most warming, snow melts each summer and keeps lakes going for good.
  const steady = run(1e6, { sunlight: 1 })
  expect(steady.water.lakesKm3).toBeGreaterThan(full.water.lakesKm3 * 0.4)
  expect(run(1e9, { sunlight: 1 }).water.waterKm3).toBeCloseTo(steady.water.waterKm3, 0)
  // The season shown does not change how much water there is.
  expect(run(1000, { season: 270 }).water).toEqual(run(1000).water)
  // Sandbox has no clock.
  expect(run(1000, { mode: 'sandbox', sea: 'meltwater' }).snow.km3).toBe(0)
})
