import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MARS_RADIUS_M } from '../src/data/heightmap.ts'
import { DEG, fromTile } from '../src/globe/geo.ts'
import { DEFAULTS, toControls, type Settings } from '../src/Tools.tsx'
import { MAX_COLONIES, REACH, around, asIfWarmer, drynessAt, edgeOf } from '../src/sim/colony.ts'
import { PRESETS } from '../src/presets.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { vaporPressure } from '../src/sim/vapor.ts'
import { LICHEN_TEMPERATURE, simulate } from '../src/sim/world.ts'

const site = { lon: -20 * DEG, lat: 8 * DEG }
const at = (metres: number, from = site) => fromTile(from, metres / MARS_RADIUS_M, 0)

describe('dry air', () => {
  it('is driest at the colony and recovers with distance', () => {
    const one = { sites: [site], draw: 0.6 }
    expect(drynessAt(one, site)).toBeCloseTo(0.6)
    expect(drynessAt(one, at(REACH))).toBeCloseTo(0.6 / Math.E, 2)
    expect(drynessAt(one, at(3 * REACH))).toBeLessThan(0.001)
    expect(drynessAt(one, at(edgeOf(0.6)))).toBeCloseTo(0.1, 2)
  })
  it('spreads less far with a shorter reach', () => {
    const near = { sites: [site], draw: 0.6, reach: 100_000 }
    expect(drynessAt(near, site)).toBeCloseTo(0.6)
    expect(drynessAt(near, at(100_000))).toBeCloseTo(0.6 / Math.E, 2)
    expect(edgeOf(0.6, 100_000)).toBeCloseTo(edgeOf(0.6) / 3, 5)
    // A third of the reach covers a ninth of the area.
    expect(around(near, (d) => d) / around({ sites: [site], draw: 0.6 }, (d) => d)).toBeCloseTo(1 / 9, 2)
  })
  it('works across the date line and at the poles', () => {
    for (const from of [{ lon: Math.PI - 0.01, lat: 0 }, { lon: 1, lat: 89.5 * DEG }]) {
      expect(drynessAt({ sites: [from], draw: 0.6 }, at(REACH, from))).toBeCloseTo(0.6 / Math.E, 2)
    }
  })
  it('never loses more than all its moisture', () => {
    const many = { sites: Array(MAX_COLONIES).fill(site), draw: 0.9 }
    expect(drynessAt(many, site)).toBeLessThanOrEqual(1)
    expect(Number.isFinite(asIfWarmer(210, 1))).toBe(true)
  })
  it('lowers the frost point as much as the vapor pressure of ice says', () => {
    // Air that was just saturated at 210 K, with half its moisture gone, meets ground that seems this much warmer.
    const warmer = asIfWarmer(210, 0.5)
    expect(vaporPressure(210) / vaporPressure(warmer)).toBeCloseTo(0.5, 1)
  })
  it('adds up over the area, counting shared air once', () => {
    const area = Math.PI * REACH ** 2
    const total = (sites: typeof site[]) => around({ sites, draw: 0.5 }, (d) => d) / area
    expect(total([site])).toBeCloseTo(0.5, 2)
    expect(total([site, { lon: 2, lat: 0 }])).toBeCloseTo(1, 2)
    // Two in one place take 1 − (1 − d)² = 2d − d² of what is there.
    expect(total([site, site])).toBeCloseTo(1 - 0.125, 2)
  })
})

describe('colonies on Mars', { timeout: 30_000 }, async () => {
  const file = (name: string) => readFileSync(`public/data/${name}`)
  const { levels } = JSON.parse(file('manifest.json').toString())
  const planet = await inflatePlanet(file(levels[0].file), file(levels[0].ice), levels[0])
  const run = (change: Partial<Settings>) => simulate(planet, toControls({ ...DEFAULTS, ...change }))
  const green: Partial<Settings> = { seaLevel: -3790, pressure: 2000, rain: 160, plants: 0.7, colonies: [site] }

  it('find about as much water in the air as spacecraft do', () => {
    // 10 to 20 micrometres over the planet, in air about 10 km deep, is 1 to 2 mg/m³.
    const { vapor, perDay } = run({ colonies: [site], moisture: 0.5 }).colonies!
    expect(vapor).toBeGreaterThan(0.8e-6)
    expect(vapor).toBeLessThan(2.5e-6)
    expect(run({ colonies: [site], moisture: 0.25 }).colonies!.perDay / perDay).toBeCloseTo(0.5, 2)
  })
  it('thin plants and rivers more, the more they draw', () => {
    const [none, some, all] = [0, 0.5, 1].map((moisture) => run({ ...green, moisture }))
    expect(some.plants.coverage).toBeLessThan(none.plants.coverage)
    expect(all.plants.coverage).toBeLessThan(some.plants.coverage)
    expect(some.rivers!.runoffKm3).toBeLessThan(none.rivers!.runoffKm3)
    expect(all.rivers!.runoffKm3).toBeLessThan(some.rivers!.runoffKm3)
  })
  it('change nothing when they draw nothing', () => {
    const facts = ({ colonies, ...rest }: ReturnType<typeof run>) => JSON.stringify(rest)
    expect(facts(run({ ...green, moisture: 0 }))).toBe(facts(run({ ...green, colonies: [] })))
  })
  it('keep new snow from settling nearby', () => {
    const olympus = { lon: -133.8 * DEG, lat: 18.65 * DEG }
    const old = { mode: 'realistic', melt: 1, soilCO2: 14, gas: 1, sunlight: 0.7, years: 1000, colonies: [olympus] } as const
    expect(run({ ...old, moisture: 1 }).snowCover).toBeLessThan(run({ ...old, moisture: 0 }).snowCover)
  })
  it('do not thin lichen, which stays off the coldest ground', () => {
    const lichen = { ...green, plants: 1, lichen: true }
    const [none, all] = [0, 1].map((moisture) => run({ ...lichen, moisture }).plants)
    expect(all.coverage).toBe(none.coverage)
    expect(all.coverage).toBeGreaterThan(0.5)
    expect(run({ plants: 1, lichen: true, pressure: 300 }).plants.minTemperature).toBe(LICHEN_TEMPERATURE)
    expect(run({ plants: 1, lichen: true, pressure: 300 }).plants.coverage).toBeLessThan(run({ plants: 1, pressure: 300 }).plants.coverage)
  })
  it('water a circle of land where it is warm and the air is thick enough', () => {
    const wet: Partial<Settings> = { pressure: 1000, gas: 1, colonies: [site], moisture: 0.7, reach: 100_000, watering: true }
    const circle = Math.PI * 80 ** 2
    const { colonies } = run(wet)
    expect(colonies!.gardenKm2 / circle).toBeCloseTo(1, 1)
    // Two in one place water the same land.
    expect(run({ ...wet, colonies: [site, site] }).colonies!.gardenKm2).toBeCloseTo(colonies!.gardenKm2)
    expect(run({ ...wet, gas: 0, pressure: 101 }).colonies!.gardenKm2).toBe(0)
    expect(run({ ...wet, pressure: 50 }).colonies!.gardenKm2).toBe(0)
    expect(run({ ...wet, watering: false }).colonies!.gardenKm2).toBe(0)
    expect(run({ ...wet, mode: 'realistic' }).colonies!.gardenKm2).toBe(0)
  })
  it('all stand on green land in the comet scenario', () => {
    const { settings } = PRESETS.find((p) => p.name === 'Comets and lichen')!
    const w = run(settings)
    expect(w.colonies!.drowned).toBe(0)
    expect(w.colonies!.sites).toHaveLength(24)
    expect(w.colonies!.gardenKm2 / (24 * Math.PI * 160 ** 2)).toBeGreaterThan(0.9)
    expect(w).toMatchObject({ freezes: true, seaState: 'frozen' })
    expect(w.water.coverage).toBeLessThan(0.05)
    expect(w.plants.coverage).toBeGreaterThan(0.7)
    expect(w.plants.coverage).toBeLessThan(0.95)
    planet.setStrikes([])
  })
  it('collect nothing under water', () => {
    const { colonies } = run({ ...green, colonies: [{ lon: -30 * DEG, lat: 70 * DEG }] })
    expect(colonies).toMatchObject({ drowned: 1, sites: [], perDay: 0 })
  })
})
