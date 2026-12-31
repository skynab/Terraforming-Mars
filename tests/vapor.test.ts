import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { DryingLake } from '../src/sim/drying.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { MAX_SNOW, dryOut, evaporation, steps, vaporPressure, type Body } from '../src/sim/vapor.ts'
import { simulate, type Controls } from '../src/sim/world.ts'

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
  surface: [{ temperature, share: 1 }],
  areaKm2() {
    return this.depth > 0 ? areaKm2 : 0
  },
  lower(metres) {
    const lost = Math.min(metres, this.depth)
    this.depth -= lost
    return (lost / 1000) * areaKm2
  },
})
const GROUND = Array.from({ length: 2000 }, (_, i) => 150 + i * 0.05)

it('keeps all the water, and moves it from warm places to the coldest', () => {
  let before = Infinity
  for (const years of [1, 30, 1000, 1e5, 1e7, 4e9]) {
    const [warm, cold] = [pool(255, 1e6, 500), pool(175, 1e6, 500)]
    const snow = dryOut([warm, cold], GROUND, 1000, 0, years)
    expect(warm.depth * 1000 + cold.depth * 1000 + snow.km3).toBeCloseTo(1e6, 0)
    expect(warm.depth).toBeLessThanOrEqual(cold.depth)
    expect(warm.depth).toBeLessThanOrEqual(before)
    before = warm.depth
    // Never thicker on warmer ground, and none where ice would melt.
    for (let t = 151; t < 249; t++) expect(snow.at(t)).toBeLessThanOrEqual(snow.at(t - 1) + 1e-6)
    expect(snow.at(275)).toBe(0)
    expect(snow.at(150.3)).toBeLessThanOrEqual(MAX_SNOW + 1)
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
      mode: 'realistic', pressure: 6.1, soilCO2: 14, years, sunlight: 1, gas: 1, melt: 1, sea: -9000, plants: 0, strikes: [],
      field: { method: 'none', strength: 0, shieldTesla: 0, tilt: 0, toward: 0, flipped: false }, ...change,
    })
  const full = run(0)
  const lakes = planet.lakes.slice()
  expect(full.snow.km3).toBe(0)
  let last = full.water.waterKm3
  for (const years of [10, 300, 1000, 1e5]) {
    const { water, snow } = run(years)
    expect(water.waterKm3 + snow.km3).toBeCloseTo(full.water.waterKm3, 0)
    expect(water.waterKm3).toBeLessThan(last)
    expect(water.coverage).toBeLessThanOrEqual(full.water.coverage)
    last = water.waterKm3
  }
  expect(last).toBeLessThan(full.water.waterKm3 * 0.05)
  const again = run(0)
  expect(again.water).toEqual(full.water)
  expect(planet.lakes).toEqual(lakes)
  // Without any warming, the same water lasts far longer.
  expect(run(1000, { sunlight: 0, gas: 0 }).water.waterKm3).toBeGreaterThan(full.water.waterKm3 * 0.98)
  // Sandbox has no clock.
  expect(run(1000, { mode: 'sandbox', sea: 'meltwater' }).snow.km3).toBe(0)
})
