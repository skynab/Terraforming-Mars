import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { HeightmapManifest } from '../src/data/heightmap.ts'
import { DEG } from '../src/globe/geo.ts'
import { DetailTiles, LAYERS } from '../src/globe/detail.ts'
import type { Strike } from '../src/sim/crater.ts'

let manifest: HeightmapManifest
const make = () => new DetailTiles(manifest.detail!, 'public/data/', () => {})
beforeAll(async () => {
  manifest = JSON.parse(await readFile('public/data/manifest.json', 'utf8'))
  vi.stubGlobal('fetch', async (path: string) => new Response(await readFile(path)))
})
afterAll(() => vi.unstubAllGlobals())

const at = (lon: number, lat: number) => ({ lon: lon * DEG, lat: lat * DEG })
const loaded = (t: DetailTiles, n: number) => vi.waitFor(() => expect(t.count).toBe(n), { timeout: 5000 })

it('adds nothing until a tile arrives, then adds real detail', async () => {
  const t = make()
  const spot = at(-133.8, 18.65)
  expect(t.sample(spot.lon, spot.lat)).toBe(0)
  t.want([t.keyAt(spot)])
  await loaded(t, 1)
  let sum = 0
  let square = 0
  for (let i = 0; i < 2000; i++) {
    const v = t.sample(spot.lon + (i % 50) * 1e-3, spot.lat + Math.floor(i / 50) * 1e-3)
    sum += v / 2000
    square += v ** 2 / 2000
  }
  // Differences from the main map should average out to nearly nothing.
  expect(Math.abs(sum)).toBeLessThan(5)
  expect(Math.sqrt(square)).toBeGreaterThan(2)
  expect(Math.sqrt(square)).toBeLessThan(200)
})

it('joins neighbouring tiles without steps, also across the date line', async () => {
  const t = make()
  const step = (2 * Math.PI) / t.cols
  const seams = [-Math.PI + 3 * step, Math.PI]
  const lat = 5 * DEG
  t.want(seams.flatMap((s) => [t.keyAt({ lon: s - 1e-3, lat }), t.keyAt({ lon: s + 1e-3, lat })]))
  await loaded(t, 4)
  for (const seam of seams) {
    for (let i = 0; i < 50; i++) {
      const here = lat + i * 1e-3
      expect(Math.abs(t.sample(seam - 1e-7, here) - t.sample(seam + 1e-7, here))).toBeLessThan(1)
    }
  }
})

it('is smoothed away inside craters and restored by undo', async () => {
  const t = make()
  const spot = at(-133.8, 18.65)
  t.want([t.keyAt(spot)])
  await loaded(t, 1)
  const places = Array.from({ length: 40 }, (_, i) => [spot.lon + i * 2e-4, spot.lat - i * 1e-4])
  const read = () => places.map(([lon, lat]) => t.sample(lon, lat))
  const before = read()
  const strike: Strike = { ...spot, material: 'rock', size: 30_000, speed: 10_000, angle: 45, from: 270, melt: 0 }
  t.setStrikes([strike])
  expect(Math.max(...read().map(Math.abs))).toBeLessThan(2)
  t.setStrikes([])
  expect(read()).toEqual(before)
})

it('never holds more tiles than it has room for, and drops the oldest', async () => {
  const t = make()
  t.want([0, 1, 2])
  await loaded(t, 3)
  t.want(Array.from({ length: 200 }, (_, i) => 100 + i))
  await loaded(t, LAYERS)
  await vi.waitFor(() => expect(t.index.image.data!.slice(100, 100 + LAYERS).every((v) => v >= 0)).toBe(true))
  expect(Array.from(t.index.image.data!.slice(0, 3))).toEqual([-1, -1, -1])
})
