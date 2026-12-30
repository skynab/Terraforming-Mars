import { readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, it } from 'vitest'
import { Heightmap, MARS_RADIUS_M, type HeightmapManifest } from '../src/data/heightmap.ts'
import { DRY_LEVEL } from '../src/Tools.tsx'
import { DEG } from '../src/globe/geo.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { MARS_AREA_KM2, Planet } from '../src/sim/planet.ts'

const within = (actual: number, expected: number, share: number) =>
  expect(Math.abs(actual / expected - 1), `${actual} vs ${expected}`).toBeLessThan(share)

it('matches the exact volume on a planet with a simple shape', () => {
  // Height is 5000 m × sin(latitude), so the sea has a closed-form volume.
  const W = 72
  const H = 1800
  const data = Int16Array.from({ length: W * H }, (_, i) =>
    Math.round(5000 * Math.sin((90 - ((Math.floor(i / W) + 0.5) / H) * 180) * DEG)),
  )
  const planet = new Planet(new Heightmap(data, W, H), new Int16Array(W * 200 * 2), { lon: 0, lat: -89.9 * DEG })
  for (const level of [-3000, 0, 2500]) {
    const { waterKm3, coverage } = planet.apply({ melt: 0, sea: level })
    const exact = (2 * Math.PI * MARS_RADIUS_M ** 2 * (level + 5000) ** 2) / (2 * 5000) / 1e9
    within(waterKm3, exact, 0.002)
    within(coverage, (level + 5000) / 10000, 0.002)
  }
})

describe('Mars', { timeout: 30_000 }, () => {
  let mars: Planet
  let coarse: Planet
  beforeAll(async () => {
    const manifest: HeightmapManifest = JSON.parse(await readFile('public/data/manifest.json', 'utf8'))
    const load = async (i: number) => {
      const level = manifest.levels[i]
      const [map, ice] = await Promise.all(
        [level.file, level.ice!].map(async (f) => new Uint8Array(await readFile(`public/data/${f}`))),
      )
      return inflatePlanet(map, ice, level)
    }
    ;[coarse, mars] = await Promise.all([load(0), load(manifest.levels.length - 1)])
  })

  /** Water volume and coverage from evenly spread sample points, not map cells. */
  const survey = (planet: Planet, level = (lon: number, lat: number) => planet.waterAt(lon, lat)) => {
    const N = 400_000
    let depth = 0
    let wet = 0
    for (let i = 0; i < N; i++) {
      const lat = Math.asin(1 - (2 * (i + 0.5)) / N)
      const lon = ((i * 2.399963229728653) % (2 * Math.PI)) - Math.PI
      const d = level(lon, lat) - planet.ground(lon, lat)
      if (d <= 0) continue
      depth += d
      wet++
    }
    return { volume: (depth / N / 1000) * MARS_AREA_KM2, coverage: wet / N }
  }

  it.each([
    [-4500, 0],
    [-2540, 0],
    [0, 0],
    [2000, 0],
    [-3000, 0.6],
    [-4000, 1],
  ])('sea at %i m with %f of the ice melted matches a separate survey', (sea, melt) => {
    const out = mars.apply({ melt, sea })
    const check = survey(mars)
    within(out.waterKm3, check.volume, 0.01)
    within(out.coverage, check.coverage, 0.01)
  })

  it('agrees with published volumes at the Deuteronilus shoreline', () => {
    for (const planet of [coarse, mars]) {
      const out = planet.apply({ melt: 0, sea: -3792 })
      // The northern ocean alone: 12 million km³ (Citron et al. 2018) to 14 million (Head et al. 1999).
      expect(out.waterKm3).toBeGreaterThan(12e6)
      expect(out.waterKm3).toBeLessThan(14e6)
      // Carr & Head 2003: 19 million km³ in all the ground below -3792 m, cut off or not.
      const all = survey(planet, () => -3792)
      within(all.volume, 19e6, 0.05)
      expect(Math.abs(out.cutOff - (all.coverage - out.coverage))).toBeLessThan(0.003)
    }
  })

  it('keeps cut-off basins dry until the sea reaches their lowest pass', () => {
    const wet = (sea: number, lon: number, lat: number) => {
      mars.apply({ melt: 0, sea })
      return mars.sample(lon * DEG, lat * DEG) === sea
    }
    // The north pole basin first, then Utopia, and Hellas last, though it is far deeper.
    expect([wet(-4600, -150, 76), wet(-4600, 118, 46)]).toEqual([true, false])
    expect([wet(-4300, 118, 46), wet(-4300, 70, -42)]).toEqual([true, false])
    expect([wet(1200, 70, -42), wet(1400, 70, -42)]).toEqual([false, true])
  })

  it('has the published amount of ice', () => {
    for (const planet of [coarse, mars]) within(planet.totalIceKm3, 821_000 + 1_600_000, 0.005)
  })

  it('melting removes the requested share of ice and keeps all the water', () => {
    for (const melt of [0.1, 0.5, 0.9, 1]) {
      const out = mars.apply({ melt, sea: 'meltwater' })
      within(out.waterKm3, out.meltwaterKm3, 1e-6)
      within(out.waterKm3, 2_421_000 * melt * 0.917, 0.005)
      // Measure the ice that is left by sampling it.
      let left = 0
      const N = 200_000
      const band = 1 - Math.cos(20 * DEG)
      for (let i = 0; i < N; i++) {
        const lat = Math.asin(1 - (band * (i + 0.5)) / N)
        const lon = ((i * 2.399963229728653) % (2 * Math.PI)) - Math.PI
        left += mars.iceLeft(lon, lat) + mars.iceLeft(lon, -lat)
      }
      const volume = (left / N / 1000) * MARS_AREA_KM2 * (band / 2)
      expect(Math.abs(volume - 2_421_000 * (1 - melt))).toBeLessThan(2_421_000 * 0.01)
    }
  })

  it('gathers southern meltwater in lakes, and keeps the lakes off a chosen sea level', () => {
    for (const melt of [0.002, 0.3, 1]) {
      const out = mars.apply({ melt, sea: 'meltwater' })
      // The south holds 1.6 of the 2.421 million km³ of ice.
      within(out.lakesKm3, 1_600_000 * melt * 0.917, 0.005)
      within(out.waterKm3, out.meltwaterKm3, 1e-6)
      const check = survey(mars)
      if (melt < 0.3) continue
      within(check.volume, out.waterKm3, 0.03)
      within(check.coverage, out.coverage, 0.03)
    }
    // With all the ice gone, Hellas holds a lake far below the northern sea.
    const hellas = mars.waterAt(62 * DEG, -33 * DEG)
    expect(hellas).toBeGreaterThan(-7000)
    expect(hellas).toBeLessThan(mars.seaLevel)
    const chosen = mars.apply({ melt: 1, sea: -4600 })
    expect(chosen).toMatchObject({ lakesKm3: 0, largestLake: null })
    expect(mars.waterAt(62 * DEG, -33 * DEG)).toBe(-Infinity)
  })

  it('is dry at the lowest slider position, and starts to fill soon after', () => {
    for (const planet of [coarse, mars]) {
      expect(planet.apply({ melt: 0, sea: DRY_LEVEL }).waterKm3).toBe(0)
      expect(planet.apply({ melt: 1, sea: DRY_LEVEL }).waterKm3).toBe(0)
      expect(planet.apply({ melt: 0, sea: DRY_LEVEL + 300 }).waterKm3).toBeGreaterThan(0)
    }
  })

  it('goes back to the original planet', () => {
    mars.apply({ melt: 1, sea: 0 })
    const out = mars.apply({ melt: 0, sea: -8200 })
    expect(out).toMatchObject({ waterKm3: 0, coverage: 0, deepest: 0, meltwaterKm3: 0 })
    for (const [lon, lat] of [[0, 89], [10, -86], [-133.8, 18.65]]) {
      expect(mars.sample(lon * DEG, lat * DEG)).toBeCloseTo(mars.base.sample(lon * DEG, lat * DEG), 2)
    }
  })
})
