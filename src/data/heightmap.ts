import { decodeHeights } from './codec.ts'

/** Radius of the sphere used by the USGS map projection, in metres. */
export const MARS_RADIUS_M = 3396190

const TAU = Math.PI * 2

/**
 * Global elevation grid in metres above the areoid (Mars's "sea level").
 * Equirectangular: row 0 is the north edge, column 0 starts at 180° west.
 */
export class Heightmap {
  readonly data: Int16Array
  readonly width: number
  readonly height: number
  readonly min: number
  readonly max: number

  constructor(data: Int16Array, width: number, height: number) {
    if (data.length !== width * height) throw new Error('Heightmap size mismatch')
    this.data = data
    this.width = width
    this.height = height
    let min = Infinity
    let max = -Infinity
    for (const v of data) {
      if (v < min) min = v
      if (v > max) max = v
    }
    this.min = min
    this.max = max
  }

  /** Bilinear elevation in metres. Angles in radians, longitude positive east. */
  sample(lon: number, lat: number): number {
    const x = (lon / TAU + 0.5) * this.width - 0.5
    const y = (0.5 - lat / Math.PI) * this.height - 0.5
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const fx = x - x0
    const fy = y - y0
    const top = this.at(x0, y0) * (1 - fx) + this.at(x0 + 1, y0) * fx
    const bottom = this.at(x0, y0 + 1) * (1 - fx) + this.at(x0 + 1, y0 + 1) * fx
    return top * (1 - fy) + bottom * fy
  }

  private at(col: number, row: number): number {
    const c = ((col % this.width) + this.width) % this.width
    const r = Math.min(this.height - 1, Math.max(0, row))
    return this.data[r * this.width + c]
  }
}

export interface HeightmapEntry {
  file: string
  width: number
  height: number
}

export interface HeightmapManifest {
  source: string
  /** Smallest first. */
  levels: HeightmapEntry[]
}

export async function inflateHeightmap(
  gz: ArrayBuffer | Uint8Array<ArrayBuffer>,
  entry: HeightmapEntry,
): Promise<Heightmap> {
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return new Heightmap(decodeHeights(bytes, entry.width), entry.width, entry.height)
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`)
  return res
}

export async function loadManifest(base: string): Promise<HeightmapManifest> {
  return (await get(`${base}manifest.json`)).json()
}

export async function loadHeightmap(base: string, entry: HeightmapEntry): Promise<Heightmap> {
  return inflateHeightmap(await (await get(base + entry.file)).arrayBuffer(), entry)
}
