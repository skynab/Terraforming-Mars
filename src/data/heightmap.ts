import { decodeHeights } from './codec.ts'

/** Radius of the sphere used by the USGS map projection, in metres. */
export const MARS_RADIUS_M = 3396190

const TAU = Math.PI * 2

/** Anything that has a height in metres everywhere on the planet. */
export interface HeightField {
  readonly min: number
  readonly max: number
  /** Angles in radians, longitude positive east. */
  sample(lon: number, lat: number): number
}

/**
 * Global elevation grid in metres above the areoid (Mars's "sea level").
 * Equirectangular: row 0 is the north edge, column 0 starts at 180° west.
 */
export class Heightmap implements HeightField {
  readonly data: Int16Array
  readonly width: number
  readonly height: number
  min = 0
  max = 0

  /** `range` saves looking for the lowest and highest point, when they are known. */
  constructor(data: Int16Array, width: number, height: number, range?: { min: number; max: number }) {
    if (data.length !== width * height) throw new Error('Heightmap size mismatch')
    this.data = data
    this.width = width
    this.height = height
    if (range) {
      this.min = range.min
      this.max = range.max
    } else this.measure()
  }

  /** Call after changing the data. */
  measure() {
    let min = Infinity
    let max = -Infinity
    for (const v of this.data) {
      if (v < min) min = v
      if (v > max) max = v
    }
    this.min = min
    this.max = max
  }

  sample(lon: number, lat: number): number {
    return this.blend(lon, lat, (col, row) => this.data[row * this.width + col])
  }

  /** Bilinear blend of a value read from the four grid cells around a place. */
  blend(lon: number, lat: number, cell: (col: number, row: number) => number): number {
    const x = (lon / TAU + 0.5) * this.width - 0.5
    const y = (0.5 - lat / Math.PI) * this.height - 0.5
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const fx = x - x0
    const fy = y - y0
    const col = (c: number) => ((c % this.width) + this.width) % this.width
    const row = (r: number) => Math.min(this.height - 1, Math.max(0, r))
    const [c0, c1, r0, r1] = [col(x0), col(x0 + 1), row(y0), row(y0 + 1)]
    const top = cell(c0, r0) * (1 - fx) + cell(c1, r0) * fx
    const bottom = cell(c0, r1) * (1 - fx) + cell(c1, r1) * fx
    return top * (1 - fy) + bottom * fy
  }
}

export interface HeightmapEntry {
  file: string
  width: number
  height: number
  /** Matching polar ice thickness file. */
  ice?: string
}

/** Close-up tiles: differences from the largest level, one file per tile. */
export interface DetailEntry {
  path: string
  /** Size of the whole grid in pixels. */
  width: number
  height: number
  /** Pixels along each side of a tile. Files hold one more row and column. */
  tile: number
}

export interface HeightmapManifest {
  source: string
  /** Smallest first. */
  levels: HeightmapEntry[]
  detail?: DetailEntry
}

export type Packed = ArrayBuffer | Uint8Array<ArrayBuffer>

export async function inflate(gz: Packed, width: number): Promise<Int16Array> {
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return decodeHeights(bytes, width)
}

export async function inflateHeightmap(gz: Packed, entry: HeightmapEntry): Promise<Heightmap> {
  return new Heightmap(await inflate(gz, entry.width), entry.width, entry.height)
}

