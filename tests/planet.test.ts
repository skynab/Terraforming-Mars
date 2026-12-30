import { readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, it } from 'vitest'
import { Heightmap, MARS_RADIUS_M, type HeightmapManifest } from '../src/data/heightmap.ts'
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
  const planet = new Planet(new Heightmap(data, W, H), new Int16Array(W * 200 * 2))
  for (const level of [-3000, 0, 2500]) {
    const { waterKm3, coverage } = planet.apply({ melt: 0, sea: level })
    const exact = (2 * Math.PI * MARS_RADIUS_M ** 2 * (level + 5000) ** 2) / (2 * 5000) / 1e9
    within(waterKm3, exact, 0.002)
    within(coverage, (level + 5000) / 10000, 0.002)
  }
})

describe('Mars', () => {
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
  const survey = (planet: Planet) => {
    const N = 400_000
    let depth = 0
    let wet = 0
    for (let i = 0; i < N; i++) {
      const lat = Math.asin(1 - (2 * (i + 0.5)) / N)
      const lon = ((i * 2.399963229728653) % (2 * Math.PI)) - Math.PI
      const d = planet.seaLevel - planet.ground(lon, lat)
      if (d <= 0) continue
      depth += d
      wet++
    }
    return { volume: (depth / N / 1000) * MARS_AREA_KM2, coverage: wet / N }
  }

  it.each([
    [-5000, 0],
    [-2540, 0],
    [0, 0],
    [-3000, 0.6],
    [-4000, 1],
  ])('sea at %i m with %f of the ice melted matches a separate survey', (sea, melt) => {
    const out = mars.apply({ melt, sea })
    const check = survey(mars)
    within(out.waterKm3, check.volume, 0.01)
    within(out.coverage, check.coverage, 0.01)
  })

  it('agrees with a published ocean volume', () => {
    // Carr & Head 2003: 19 million km³ below the Deuteronilus shoreline at -3792 m.
    for (const planet of [coarse, mars]) {
      within(planet.apply({ melt: 0, sea: -3792 }).waterKm3, 19e6, 0.05)
    }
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

  it('goes back to the original planet', () => {
    mars.apply({ melt: 1, sea: 0 })
    const out = mars.apply({ melt: 0, sea: -8200 })
    expect(out).toMatchObject({ waterKm3: 0, coverage: 0, deepest: 0, meltwaterKm3: 0 })
    for (const [lon, lat] of [[0, 89], [10, -86], [-133.8, 18.65]]) {
      expect(mars.sample(lon * DEG, lat * DEG)).toBeCloseTo(mars.base.sample(lon * DEG, lat * DEG), 2)
    }
  })
})
