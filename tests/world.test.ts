import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Heightmap } from '../src/data/heightmap.ts'
import { DEG, type LonLat } from '../src/globe/geo.ts'
import { direction, fieldLine } from '../src/globe/magnetosphere.ts'
import { PlanetSurface, place } from '../src/globe/surface.ts'
import { climateFor, cosmicDose, gasMass, gasWarming, mirrorArea, mirrorMass, temperatureAt, waterState } from '../src/sim/climate.ts'
import {
  auroraAngle,
  bubbleRadius,
  cosmicRayShare,
  lossFactor,
  magneticPoles,
  type MagneticField,
} from '../src/sim/magnetic.ts'
import { Planet } from '../src/sim/planet.ts'
import { simulate, type Controls } from '../src/sim/world.ts'

const field = (change: Partial<MagneticField> = {}): MagneticField => ({
  method: 'core', strength: 30_000, shieldTesla: 1, tilt: 10, toward: 0, flipped: false, ...change,
})
const none = field({ method: 'none' })

// North is low, south is high, like Mars. Ice covers the two polar bands.
const W = 72
const H = 360
const planet = new Planet(
  new Heightmap(
    Int16Array.from({ length: W * H }, (_, i) => (Math.floor(i / W) - H / 2) * 20),
    W,
    H,
  ),
  new Int16Array(W * 40 * 2).fill(1000),
)
const run = (change: Partial<Controls> = {}) =>
  simulate(planet, {
    mode: 'realistic', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, field: none, pressure: 6.1, soilCO2: 0, years: 0, season: null, sunlight: 0, gas: 0, melt: 0, sea: -9000, plants: 0, strikes: [], ...change,
  })

describe('magnetic poles', () => {
  const near = (p: LonLat, lon: number, lat: number) => {
    const angle = direction(p).angleTo(direction({ lon: lon * DEG, lat: lat * DEG }))
    expect(angle / DEG).toBeLessThan(1e-4)
  }
  it('land at the chosen coordinates, opposite each other', () => {
    const { north, south } = magneticPoles(field({ tilt: 25, toward: 140 }))
    near(north, 140, 65)
    near(south, -40, -65)
    const sideways = magneticPoles(field({ tilt: 90, toward: -30 }))
    near(sideways.north, -30, 0)
    near(sideways.south, 150, 0)
  })
  it('swap places when flipped', () => {
    const { north, south } = magneticPoles(field({ tilt: 25, toward: 140, flipped: true }))
    near(north, -40, -65)
    near(south, 140, 65)
  })
  it('field lines use the same directions as the terrain', () => {
    for (const centreLon of [0, 1.1, -2.5]) {
      const surface = Object.assign(new PlanetSurface(), { centreLon })
      const spot = { lon: 0.7, lat: -0.4 }
      const { u, v } = surface.fromLonLat(spot)
      const ground = place(1, u, v, 0).add(new Vector3(0, 0, 1))
      const turned = direction(spot).applyAxisAngle(new Vector3(0, 1, 0), -centreLon)
      expect(turned.distanceTo(ground)).toBeLessThan(1e-9)
    }
  })
  it('field lines start and end on the surface', () => {
    const line = fieldLine(2.5)
    expect(Math.hypot(...line[0])).toBeCloseTo(1, 9)
    expect(Math.hypot(...line[line.length - 1])).toBeCloseTo(1, 9)
    expect(Math.max(...line.map(([w]) => w))).toBeCloseTo(2.5, 9)
  })
})

describe('air loss', () => {
  // By hand: today 2.5 kg/s, so 100 million years (3.15576e15 s) takes 7.889e15 kg.
  // Pressure = mass × 3.72 / 1.4494e14 m² = 202.5 Pa = 2.025 mbar.
  it('matches a hand calculation without a field', () => {
    expect(run({ years: 1e8 }).pressure).toBeCloseTo(6.1 - 2.025, 3)
  })
  it('matches a hand calculation with an Earth-like field', () => {
    // 3 × (30000 / 50)^-0.67 = 0.0413, so 2.025 becomes 0.0836 mbar.
    expect(lossFactor(field())).toBeCloseTo(0.0413, 4)
    expect(run({ years: 1e8, field: field() }).pressure).toBeCloseTo(6.1 - 0.0836, 3)
  })
  it('is worse with a weak field than with none', () => {
    expect(lossFactor(field({ strength: 0 }))).toBe(1)
    expect(lossFactor(field({ strength: 50 }))).toBeCloseTo(3)
    expect(lossFactor(field({ strength: 250 }))).toBeGreaterThan(1)
    expect(lossFactor(field({ strength: 270 }))).toBeLessThan(1)
    // 3 × 2.025 mbar per 100 million years empties 6.1 mbar in 100.4 million.
    expect(run({ years: 0.96e8, field: field({ strength: 50 }) }).pressure).toBeGreaterThan(0)
    const empty = run({ years: 1.04e8, field: field({ strength: 50 }) })
    expect(empty.pressure).toBe(0)
    expect(Number.isFinite(empty.climate.mean)).toBe(true)
  })
  it('drops by up to 90% behind an orbital shield', () => {
    expect(lossFactor(field({ method: 'shield', shieldTesla: 0 }))).toBe(1)
    expect(lossFactor(field({ method: 'shield', shieldTesla: 1 }))).toBeCloseTo(0.1)
    expect(lossFactor(field({ method: 'shield', shieldTesla: 2 }))).toBeCloseTo(0.1)
  })
})

it('an Earth-like bubble reaches about 10 radii and auroras sit near the poles', () => {
  // By hand: (2 × (3e-5)² / (1.2566e-6 × 1e-9))^(1/6) = 10.6.
  expect(bubbleRadius(30_000)).toBeCloseTo(10.6, 1)
  expect(auroraAngle(30_000) / DEG).toBeCloseTo(17.9, 1)
})

describe('climate', () => {
  it('gives the published values', () => {
    // 213.5 + 40 × √0.0061 = 216.6 K, close to the measured average of Mars.
    expect(climateFor(6.1).mean).toBeCloseTo(216.6, 1)
    expect(climateFor(6.1).pole).toBeCloseTo(143.8, 1)
    // 20 mbar more CO2 adds only a few degrees, as the 2018 inventory study says.
    expect(climateFor(26.1).mean - climateFor(6.1).mean).toBeLessThan(10)
    expect(climateFor(1000).mean).toBeCloseTo(253.5, 5)
  })
  it('is coldest at the poles and on high ground', () => {
    const c = climateFor(100)
    expect(temperatureAt(c, 0, 0)).toBeCloseTo(c.equator)
    // The poles are never colder than their own sunlight keeps them.
    expect(temperatureAt(c, -Math.PI / 2, 0)).toBeGreaterThanOrEqual(c.pole)
    expect(temperatureAt(c, -Math.PI / 2, 0)).toBeLessThan(temperatureAt(c, -Math.PI / 4, 0))
    expect(temperatureAt(c, 0, 10_000)).toBeCloseTo(c.equator - 25)
  })
  it('draws cold water as ice in Sandbox only when asked', () => {
    expect(run({ mode: 'sandbox', sea: -3790 }).freezes).toBe(false)
    expect(run({ mode: 'sandbox', sea: -3790, freeze: true }).freezes).toBe(true)
    expect(run().freezes).toBe(true)
  })
  it('knows when water freezes and boils', () => {
    expect(waterState(260, 1000)).toBe('frozen')
    expect(waterState(280, 1000)).toBe('liquid')
    expect(waterState(280, 5)).toBe('boiling')
    // On Earth water boils at 373 K; the formula should be close to that.
    expect(waterState(365, 1013)).toBe('liquid')
    expect(waterState(380, 1013)).toBe('boiling')
  })
})

it('radiation falls with thicker air and, less, with a field', () => {
  expect(cosmicDose(6.1)).toBeCloseTo(233.8, 0)
  expect(cosmicDose(100)).toBeLessThan(cosmicDose(6.1))
  expect(cosmicRayShare(none)).toBe(1)
  expect(cosmicRayShare(field({ method: 'shield' }))).toBe(1)
  const strong = cosmicRayShare(field())
  expect(strong).toBeGreaterThan(0.7)
  expect(strong).toBeLessThan(1)
  expect(cosmicRayShare(field({ strength: 1000 }))).toBeGreaterThan(strong)
})

describe('modes', () => {
  it('realistic uses only what Mars has', () => {
    const all = run({ melt: 1, soilCO2: 14, sea: 4000, plants: 1, pressure: 3000 })
    expect(all.pressure).toBeCloseTo(26.1)
    expect(all.water.waterKm3).toBeCloseTo(all.water.meltwaterKm3, -2)
    expect(all.seaState).toBe('frozen')
    expect(all.plants.coverage).toBe(0)
    expect(all.plants.missing).toEqual(['a warm enough summer', 'air pressure', 'liquid water'])
  })
  it('sandbox controls do not affect each other', () => {
    const base = { mode: 'sandbox', sea: -1000, plants: 0.4 } as const
    const cold = run(base)
    const other = run({ ...base, pressure: 2000, field: field(), years: 1e9, soilCO2: 10 })
    expect(cold.pressure).toBe(6.1)
    expect(other.pressure).toBe(2000)
    expect(other.water).toEqual(cold.water)
    expect(other.plants.coverage).toBeCloseTo(cold.plants.coverage, 2)
  })
  it('sandbox plants cover the chosen share of dry land', () => {
    const land = 1 - run({ mode: 'sandbox', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, melt: 1 }).water.coverage
    for (const plants of [0, 0.25, 0.5, 1]) {
      const { coverage } = run({ mode: 'sandbox', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, melt: 1, plants }).plants
      expect(Math.abs(coverage - land * plants)).toBeLessThan(0.02)
    }
  })
})

describe('warming', () => {
  it('by mirrors matches a hand calculation', () => {
    // 213.5 × 1.1^0.25 + 20 × 2.1 × √0.0061 = 218.65 + 3.28 = 221.93 K.
    expect(climateFor(6.1, { sunlight: 0.1, gas: 0 }).mean).toBeCloseTo(221.93, 1)
  })
  it('by gas matches both published values', () => {
    expect(gasWarming(0)).toBe(0)
    expect(gasWarming(0.001)).toBeCloseTo(0.56, 6)
    expect(gasWarming(1)).toBeCloseTo(33.5, 6)
  })
  it('sizes the mirrors and the gas', () => {
    // Mars blocks π × 3390² = 36.1 million km² of sunlight.
    expect(mirrorArea(1) / 1e6).toBeCloseTo(36.1, 0)
    // One 125 km radius mirror from the paper: 49,087 km², about 200,000 tonnes.
    expect(mirrorMass(49_087 / mirrorArea(1)) / 1000).toBeCloseTo(196_350, -2)
    // 1 Pa × 1.449e14 m² / 3.72 × 188 / 44 = 1.66e14 kg.
    expect(gasMass(1) / 1e14).toBeCloseTo(1.66, 1)
  })
  it.each(['sandbox', 'realistic'] as const)('works in %s mode and adds up', (mode) => {
    const cold = run({ mode })
    const warm = run({ mode, sunlight: 0.3, gas: 0.2 })
    expect(warm.warming.mirrors).toBeGreaterThan(0)
    expect(warm.warming.gas).toBeCloseTo(gasWarming(0.2), 9)
    expect(warm.climate.mean - cold.climate.mean).toBeCloseTo(warm.warming.mirrors + warm.warming.gas, 9)
    // Only temperature changes: not air, water, radiation or loss.
    expect(warm.pressure).toBe(cold.pressure)
    expect(warm.water).toEqual(cold.water)
    expect(warm.lossRate).toBe(cold.lossRate)
    expect(warm.dose).toBe(cold.dose)
    expect(cold.warming).toEqual({ mirrors: 0, gas: 0 })
  })
})

it('a dust storm changes the temperature now, and nothing that takes years', () => {
  for (const mode of ['realistic', 'sandbox'] as const) {
    const change = { mode, season: 270, melt: 0.5, plants: 0.5, pressure: 300 }
    const { storm: none, ...calm } = run(change)
    const { storm, ...dusty } = run({ ...change, dust: 8.5 })
    expect(none).toBeNull()
    expect(storm?.sunlight).toBeLessThan(0.5)
    expect(JSON.stringify(dusty)).toBe(JSON.stringify(calm))
  }
})
