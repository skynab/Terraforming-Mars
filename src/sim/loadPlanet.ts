import {
  inflate,
  inflateHeightmap,
  type HeightmapEntry,
  type HeightmapManifest,
  type Packed,
} from '../data/heightmap.ts'
import { NORTH_BASIN, cellAt, type Solved, type Task } from './flood.ts'
import { Planet } from './planet.ts'

export async function inflatePlanet(map: Packed, ice: Packed, entry: HeightmapEntry) {
  const [base, thickness] = await Promise.all([
    inflateHeightmap(map, entry),
    inflate(ice, entry.width),
  ])
  return new Planet(base, thickness)
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`)
  return res
}

export async function loadManifest(base: string): Promise<HeightmapManifest> {
  return (await get(`${base}manifest.json`)).json()
}

export async function loadPlanet(base: string, entry: HeightmapEntry): Promise<Planet> {
  if (!entry.ice) throw new Error('The ice data is missing. Run npm run data.')
  const [map, ice] = await Promise.all(
    [entry.file, entry.ice].map(async (file) => (await get(base + file)).arrayBuffer()),
  )
  const [heights, thickness] = await Promise.all([inflateHeightmap(map, entry), inflate(ice, entry.width)])
  const { data, width, height } = heights
  // Without a background thread, the planet works everything out by itself.
  const solved = await inBackground({
    data,
    width,
    from: [cellAt(NORTH_BASIN, width, height)],
    unmelted: null,
    bands: { rows: 0, heights: new Int16Array(0), changed: new Int32Array(0) },
    water: null,
  }).catch(() => null)
  const planet = new Planet(heights, thickness, NORTH_BASIN, solved?.unmelted)
  if (solved) planet.solveLater = inBackground
  return planet
}

function inBackground(task: Task): Promise<Solved> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./flood.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => worker.terminate()
    worker.onmessage = ({ data }: MessageEvent<Solved>) => (finish(), resolve(data))
    worker.onerror = () => (finish(), reject(new Error('The background thread failed')))
    worker.postMessage(task)
  })
}
