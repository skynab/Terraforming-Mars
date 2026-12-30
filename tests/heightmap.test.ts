import { readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, it } from 'vitest'
import { decodeHeights, encodeHeights } from '../src/data/codec.ts'
import { inflateHeightmap, type Heightmap, type HeightmapManifest } from '../src/data/heightmap.ts'
import { DEG } from '../src/globe/geo.ts'

it('codec round-trips, including jumps larger than 16 bits', () => {
  const heights = Int16Array.from([-32768, 32767, 0, -1, 5, 21000, -8200, 300])
  expect(decodeHeights(encodeHeights(heights, 4), 4)).toEqual(heights)
})

describe('Mars data', () => {
  const maps: Heightmap[] = []
  beforeAll(async () => {
    const manifest: HeightmapManifest = JSON.parse(await readFile('public/data/manifest.json', 'utf8'))
    for (const level of manifest.levels) {
      const file = await readFile(`public/data/${level.file}`)
      maps.push(await inflateHeightmap(new Uint8Array(file), level))
    }
  })
  const fine = () => maps[maps.length - 1]

  /** Position and value of the highest (sign 1) or lowest (sign -1) cell. */
  const extreme = (map: Heightmap, sign: 1 | -1) => {
    const value = sign === 1 ? map.max : map.min
    const i = map.data.indexOf(value)
    return {
      value,
      lon: (((i % map.width) + 0.5) / map.width) * 360 - 180,
      lat: 90 - ((Math.floor(i / map.width) + 0.5) / map.height) * 180,
    }
  }

  it('puts the highest point on Olympus Mons', () => {
    const top = extreme(fine(), 1)
    expect(top.value).toBeGreaterThan(21000)
    expect(top.value).toBeLessThan(21400)
    // The summit is on the caldera's southern rim, not at the volcano's centre.
    expect(Math.abs(top.lat - 18.65)).toBeLessThan(2)
    expect(Math.abs(top.lon + 133.8)).toBeLessThan(2)
  })

  it('centres Olympus Mons on its published position', () => {
    const map = fine()
    let lonSum = 0
    let latSum = 0
    let n = 0
    for (let lat = 11; lat <= 26; lat += 0.1) {
      for (let lon = -141; lon <= -127; lon += 0.1) {
        if (map.sample(lon * DEG, lat * DEG) < 8000) continue
        lonSum += lon
        latSum += lat
        n++
      }
    }
    expect(Math.abs(latSum / n - 18.65)).toBeLessThan(0.5)
    expect(Math.abs(lonSum / n + 133.8)).toBeLessThan(0.5)
  })

  it('puts the lowest point in Hellas Basin', () => {
    const bottom = extreme(fine(), -1)
    expect(bottom.value).toBeGreaterThan(-8300)
    expect(bottom.value).toBeLessThan(-7800)
    expect(bottom.lat).toBeGreaterThan(-55)
    expect(bottom.lat).toBeLessThan(-28)
    expect(bottom.lon).toBeGreaterThan(45)
    expect(bottom.lon).toBeLessThan(95)
  })

  // Published landing-site elevations: an independent check on map alignment.
  it.each([
    ['Viking 1', 22.27, -47.95, -3627],
    ['Viking 2', 47.64, 134.29, -4505],
    ['Opportunity', -1.95, -5.53, -1385],
    ['Curiosity', -4.59, 137.44, -4501],
    ['InSight', 4.5, 135.62, -2613],
  ])('matches the %s landing site', (_name, lat, lon, elevation) => {
    expect(Math.abs(fine().sample(lon * DEG, lat * DEG) - elevation)).toBeLessThan(150)
  })

  it('coarse and fine maps agree on average', () => {
    const mean = (m: Heightmap) => m.data.reduce((a, b) => a + b, 0) / m.data.length
    expect(Math.abs(mean(maps[0]) - mean(fine()))).toBeLessThan(1)
  })
})
