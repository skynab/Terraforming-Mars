import {
  inflate,
  inflateHeightmap,
  type HeightmapEntry,
  type HeightmapManifest,
  type Packed,
} from '../data/heightmap.ts'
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
  return inflatePlanet(map, ice, entry)
}
