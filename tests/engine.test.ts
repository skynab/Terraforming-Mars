import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { DEG } from '../src/globe/geo.ts'
import { Engine, applyUpdate, partsOf } from '../src/sim/engine.ts'
import { inflatePlanet } from '../src/sim/loadPlanet.ts'
import { MarsMap } from '../src/sim/map.ts'
import { Heightmap } from '../src/data/heightmap.ts'
import { simulate, type Controls } from '../src/sim/world.ts'

const data = new URL('../public/data/', import.meta.url)
const level = JSON.parse(readFileSync(new URL('manifest.json', data), 'utf8')).levels[0]
const file = (name: string) => new Uint8Array(readFileSync(new URL(name, data)))
const load = () => inflatePlanet(file(level.file), file(level.ice), level)

it('keeps the page in step with the simulation, change after change', { timeout: 60_000 }, async () => {
  const [here, there] = await Promise.all([load(), load()])
  const engine = new Engine(there)
  const { base } = here
  const map = new MarsMap(new Heightmap(base.data.slice(), base.width, base.height), here.ice.slice())
  const strike = { material: 'rock', size: 20_000, speed: 15_000, angle: 60, from: 0, lon: 1, lat: -75 * DEG, melt: 0.3 } as const
  const start: Controls = {
    mode: 'realistic', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, pressure: 6.1, soilCO2: 14, years: 0, season: null, sunlight: 0.7, gas: 1, melt: 0, sea: -9000, plants: 0.5, strikes: [],
    field: { method: 'none', strength: 3e4, shieldTesla: 1, tilt: 10, toward: 0, flipped: false },
  }
  const changes: Partial<Controls>[] = [
    {}, { melt: 1 }, { years: 300 }, { years: 1e5, season: 90 }, { years: 10 }, { strikes: [strike] }, { melt: 0.4 },
    { mode: 'sandbox', sea: 1000 }, { strikes: [] }, { mode: 'realistic', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, melt: 1, years: 1000 }, { years: 0 },
  ]
  let controls = start
  for (const change of changes) {
    controls = { ...controls, ...change }
    // Copied both ways, as between threads.
    const update = engine.run(structuredClone(controls))
    const { world } = applyUpdate(map, structuredClone(update, { transfer: partsOf(update) }))
    const { snow, ...expected } = simulate(here, controls)
    const { snow: sent, ...rest } = world
    expect(rest).toEqual(expected)
    expect(sent.km3).toBe(snow.km3)
    expect(sent.edges(0.1)).toEqual(snow.edges(0.1))
    for (const part of ['reach', 'lakes', 'ice'] as const) expect(Buffer.compare(bytes(map[part]), bytes(here[part]))).toBe(0)
    expect(Buffer.compare(bytes(map.base.data), bytes(base.data))).toBe(0)
    expect([map.base.min, map.base.max, map.seaLevel, map.lakesOn, map.loss]).toEqual([base.min, base.max, here.seaLevel, here.lakesOn, here.loss])
    for (const lat of [-80, -40, 0, 50, 85]) expect(map.sample(2, lat * DEG)).toBe(here.sample(2, lat * DEG))
  }
})

it('sends only what changed', async () => {
  const engine = new Engine(await load())
  const controls: Controls = {
    mode: 'realistic', rain: 0, dust: 0.5, colonies: [], moisture: 0.3, reach: 300_000, watering: false, freeze: false, lichen: false, pressure: 6.1, soilCO2: 14, years: 300, season: null, sunlight: 0.7, gas: 1, melt: 1, sea: -9000, plants: 0, strikes: [],
    field: { method: 'none', strength: 3e4, shieldTesla: 1, tilt: 10, toward: 0, flipped: false },
  }
  engine.run(controls)
  const { terrain, reach, lakes } = engine.run({ ...controls, years: 400 })
  expect(terrain).toBeNull()
  expect(reach).toBeNull()
  expect(lakes!.levels.length).toBeLessThan(engine.planet.lakes.length / 2)
})

const bytes = (a: Int16Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
