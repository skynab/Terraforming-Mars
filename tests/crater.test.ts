import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { Heightmap, MARS_RADIUS_M, type HeightmapManifest } from '../src/data/heightmap.ts'
import { DEG, fromTile } from '../src/globe/geo.ts'
import { bowl, craterFor, type Impact, type Strike } from '../src/sim/crater.ts'
import { solve } from '../src/sim/flood.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { Planet } from '../src/sim/planet.ts'

const impact: Impact = { material: 'rock', size: 10_000, speed: 10_000, angle: 45, from: 270 }
const hit = (lonDeg: number, latDeg: number, change: Partial<Strike> = {}): Strike => ({
  ...impact, lon: lonDeg * DEG, lat: latDeg * DEG, melt: 0, ...change,
})
const flat = (iceDepth = 0, height = 0) => {
  const [W, H] = [1440, 720]
  return new Planet(
    new Heightmap(new Int16Array(W * H).fill(height), W, H),
    new Int16Array(W * 80 * 2).fill(iceDepth),
  )
}
/** Ground height some crater radii from a strike, toward a compass direction. */
const around = (p: Planet, s: Strike, radii: number, compass: number) => {
  const d = (radii * craterFor(s).diameter) / 2 / MARS_RADIUS_M
  const { lon, lat } = fromTile(s, d * Math.sin(compass * DEG), d * Math.cos(compass * DEG))
  return p.ground(lon, lat)
}

describe('crater size', () => {
  it('matches a hand calculation', () => {
    // 1.161 × (3000/2700)^⅓ × 10000^0.78 × 10000^0.44 × 3.72^-0.22 × sin(45°)^⅓
    // = 1.161 × 1.0357 × 1318.3 × 57.54 × 0.7491 × 0.8909 = 60.9 km, then
    // 1.17 × 60.9^1.13 / 8^0.13 = 92.8 km. Depth 0.323 × 92.8^0.538 = 3.70 km.
    const c = craterFor(impact)
    expect(c.transient / 1000).toBeCloseTo(60.9, 0)
    expect(c.diameter / 1000).toBeCloseTo(92.8, 0)
    expect(c.depth / 1000).toBeCloseTo(3.7, 1)
    // ½ × 1.5708e15 kg × (10 km/s)² = 7.85e22 J.
    expect(c.energy / 7.854e22).toBeCloseTo(1, 3)
  })
  it('never shrinks as the meteor grows', () => {
    let last = 0
    for (let size = 50; size < 1e5; size *= 1.05) {
      const { diameter } = craterFor({ ...impact, size })
      expect(diameter).toBeGreaterThanOrEqual(last)
      last = diameter
    }
  })
  it('has a rim at the edge of the bowl', () => {
    for (const size of [200, 3000, 10_000, 80_000]) {
      const c = craterFor({ ...impact, size })
      expect(bowl(c, 1)).toBeCloseTo(c.rim, -0.5)
      expect(c.rim).toBeLessThan(c.depth)
    }
  })
})

describe('strikes', { timeout: 30_000 }, () => {
  it('dig the calculated depth and leave distant ground alone', () => {
    const p = flat()
    const s = hit(20, 10, { size: 60_000 })
    const c = craterFor(s)
    p.setStrikes([s])
    const floor = around(p, s, 0.35, 0)
    const rim = Math.max(...Array.from({ length: 41 }, (_, i) => around(p, s, 0.9 + i / 200, 0)))
    expect((rim - floor) / c.depth).toBeGreaterThan(0.93)
    expect((rim - floor) / c.depth).toBeLessThan(1.03)
    expect(around(p, s, 6.5, 0)).toBe(0)
    expect(p.ground(-150 * DEG, -10 * DEG)).toBe(0)
  })
  it('look the same at the equator, across the date line and at a pole', () => {
    const shape = (lon: number, lat: number) => {
      const p = flat()
      const s = hit(lon, lat, { size: 60_000, angle: 90 })
      p.setStrikes([s])
      return [0, 0.5, 1.4, 2].flatMap((r) => [0, 90, 180, 270].map((a) => around(p, s, r, a)))
    }
    const expected = shape(0, 0)
    for (const [lon, lat] of [[180, 0], [-179.9, 30], [40, 89.9], [0, -88]]) {
      shape(lon, lat).forEach((h, i) => expect(Math.abs(h - expected[i])).toBeLessThan(200))
    }
  })
  it('throw debris forward when slanted', () => {
    const p = flat()
    const s = hit(0, 0, { size: 60_000, angle: 15, from: 270 })
    p.setStrikes([s])
    expect(around(p, s, 2, 90)).toBeGreaterThan(3 * around(p, s, 2, 270))
  })
  it('undo and reset restore the exact terrain and ice', () => {
    const p = flat(1000)
    const before = [p.base.data.slice(), p.ice.slice()]
    const a = hit(5, 80, { size: 40_000 })
    const b = hit(12, 78, { size: 40_000, melt: 0.5 })
    p.setStrikes([a])
    const one = [p.base.data.slice(), p.ice.slice()]
    p.setStrikes([a, b])
    expect(p.base.data).not.toEqual(one[0])
    p.setStrikes([a])
    expect([p.base.data, p.ice]).toEqual(one)
    p.setStrikes([b])
    p.setStrikes([])
    expect([p.base.data, p.ice]).toEqual(before)
    expect([p.min, p.max]).toEqual([0, 0])
  })
  it('stay within range when repeated in one place', () => {
    const p = flat(0, -8000)
    p.setStrikes(Array.from({ length: 6 }, () => hit(0, 0, { size: 100_000, speed: 40_000 })))
    expect(p.min).toBeGreaterThanOrEqual(-24_000)
    expect(p.apply({ melt: 0, sea: 'meltwater' }).waterKm3).toBe(0)
  })
  it('turn blasted ice into water, and hit bare rock once the ice is gone', () => {
    const p = flat(1000, 1000)
    const total = p.totalIceKm3
    const s = hit(0, 85, { size: 40_000 })
    p.setStrikes([s])
    const { meltwaterKm3, iceLeftKm3 } = p.apply({ melt: 0, sea: 'meltwater' })
    expect(iceLeftKm3).toBeLessThan(total)
    expect(meltwaterKm3).toBeCloseTo((total - iceLeftKm3) * 0.917, 3)
    expect(p.iceLeft(s.lon, 86.5 * DEG)).toBeLessThan(1000)

    const dry = flat(1000, 1000)
    const late = { ...s, melt: 1 }
    dry.setStrikes([late])
    dry.apply({ melt: 1, sea: -20_000 })
    const c = craterFor(late)
    expect(Math.abs(around(dry, late, 0.4, 180) - (c.rim - c.depth))).toBeLessThan(100)
  })
  it('blast southern ice into water that pools nearby', () => {
    // Low in the north and high in the south, like Mars.
    const [W, H] = [1440, 720]
    const heights = Int16Array.from({ length: W * H }, (_, i) => (i < (W * H) / 2 ? 1000 : 3000))
    const p = new Planet(new Heightmap(heights, W, H), new Int16Array(W * 80 * 2).fill(1000))
    p.setStrikes([hit(0, -85, { size: 40_000 })])
    const { lakesKm3, meltwaterKm3, largestLake } = p.apply({ melt: 0, sea: 'meltwater' })
    expect(lakesKm3).toBeGreaterThan(0)
    expect(lakesKm3).toBeCloseTo(meltwaterKm3, 3)
    expect(largestLake!.lat / DEG).toBeLessThan(-80)
    p.setStrikes([])
    expect(p.apply({ melt: 0, sea: 'meltwater' })).toMatchObject({ lakesKm3: 0, waterKm3: 0 })
  })
  it('stay dry behind their rims until the sea rises over them', () => {
    const p = flat(0, 100)
    const s = hit(0, 0, { size: 60_000 })
    p.setStrikes([s])
    const low = p.apply({ melt: 0, sea: 101 })
    expect(p.ground(0, 0)).toBeLessThan(-1000)
    expect(p.waterAt(0, 0)).toBe(-Infinity)
    expect(p.waterAt(2, 0.5)).toBe(101)
    expect(low.cutOff).toBeGreaterThan(0)
    const sea = Math.ceil(p.reachAt(0, 0)) + 1
    expect(sea).toBeGreaterThan(110)
    const { waterKm3, cutOff } = p.apply({ melt: 0, sea })
    expect(p.waterAt(0, 0)).toBe(sea)
    expect(cutOff).toBeCloseTo(0, 6)
    let km3 = 0
    const { width, height, data } = p.base
    for (let i = 0; i < data.length; i++) {
      const lat = (0.5 - (Math.floor(i / width) + 0.5) / height) * Math.PI
      const area = (((MARS_RADIUS_M / 1000) * 2 * Math.PI) / width) ** 2 * Math.cos(lat)
      km3 += (Math.max(0, sea - data[i]) / 1000) * area
    }
    expect(waterKm3 / km3).toBeCloseTo(1, 2)
  })
})

it('work out the water in the background and end up the same', async () => {
  const strikes = [hit(20, 10, { size: 40_000 }), hit(-60, 80, { size: 30_000 })]
  const [now, later] = [flat(500, 0), flat(500, 0)]
  let asked = 0
  later.solveLater = async (task) => (asked++, solve(task))
  const done = new Promise<void>((resolve) => (later.onFlooded = resolve))
  now.setStrikes(strikes)
  later.setStrikes(strikes.slice(0, 1))
  // New holes start out dry, and a second strike before the answer is not lost.
  later.apply({ melt: 0, sea: 5000 })
  expect(later.waterAt(20 * DEG, 10 * DEG)).toBe(-Infinity)
  later.setStrikes(strikes)
  later.apply({ melt: 0, sea: 50 })
  await done
  later.apply({ melt: 0, sea: 50 })
  expect(asked).toBe(2)
  later.solveLater = null
  for (const melt of [0, 0.4, 1]) {
    expect(later.apply({ melt, sea: 50 })).toEqual(now.apply({ melt, sea: 50 }))
    expect(later.reach).toEqual(now.reach)
  }
})

it('is quick on the real map, and matches between detail levels', async () => {
  const { levels }: HeightmapManifest = JSON.parse(await readFile('public/data/manifest.json', 'utf8'))
  const [coarse, fine] = await Promise.all(
    levels.map(async (l) =>
      inflatePlanet(
        new Uint8Array(await readFile(`public/data/${l.file}`)),
        new Uint8Array(await readFile(`public/data/${l.ice!}`)),
        l,
      ),
    ),
  )
  const s = hit(-100, -20, { size: 30_000 })
  const start = performance.now()
  fine.setStrikes([s])
  const small = performance.now()
  fine.setStrikes([s, hit(30, 80, { size: 100_000, speed: 40_000 })])
  const big = performance.now()
  fine.setStrikes([s])
  const undone = performance.now()
  fine.apply({ melt: 0, sea: 0 })
  const applied = performance.now()
  fine.apply({ melt: 0.5, sea: 0 })
  const melted = performance.now()
  fine.apply({ melt: 1, sea: 0 })
  console.log(`water ${(applied - undone).toFixed()} ms, half melted ${(melted - applied).toFixed()} ms, all melted ${(performance.now() - melted).toFixed()} ms`)
  console.log(`strike ${(small - start).toFixed()} ms, largest at pole ${(big - small).toFixed()} ms, undo ${(undone - big).toFixed()} ms`)
  coarse.setStrikes([s])
  for (const r of [0, 0.4, 1.5]) {
    expect(Math.abs(around(fine, s, r, 45) - around(coarse, s, r, 45))).toBeLessThan(400)
  }
}, 20_000)
