import type { HeightField, Heightmap } from '../data/heightmap.ts'
import type { Strike } from './crater.ts'
import { NO_LAKE } from './lakes.ts'
import { flowOf, type Rivers } from './rivers.ts'

/** Ice thickness is stored for latitudes within this many degrees of each pole. */
export const ICE_BAND_DEG = 20

/** A stretch of map cells: the first, and the one after the last. */
export type Span = [from: number, to: number]
export const NOTHING: Span = [Infinity, 0]

export function spanOf(cells: Int32Array): Span {
  let from = Infinity
  let to = 0
  for (const i of cells) {
    if (i < from) from = i
    if (i >= to) to = i + 1
  }
  return [from, to]
}

/**
 * Everything needed to draw Mars and to read heights from it. The page has one
 * of these, and the simulation keeps it up to date from the background.
 */
export class MarsMap implements HeightField {
  readonly base: Heightmap
  /** Ice thickness in metres: the northern rows, then the southern rows. */
  readonly ice: Int16Array
  readonly iceRows: number
  /** Metres of ice lost from the top of the northern and southern caps. */
  readonly loss: [number, number] = [0, 0]
  seaLevel = -Infinity
  strikes: readonly Strike[] = []
  /** Goes up whenever the terrain itself changes. */
  version = 0

  /** How high the sea must be to reach each map cell, in metres. */
  readonly reach: Int16Array
  /** Goes up whenever `reach` changes. */
  reachVersion = 0

  /** Surface height of the lake on each cell, or NO_LAKE. They only count while `lakesOn`. */
  readonly lakes: Int16Array
  lakesOn = false
  /** Goes up whenever `lakes` changes. */
  lakesVersion = 0
  private lakeChanges: Span = NOTHING

  /** On a grid with half as many rows and columns. Null when nothing flows. */
  rivers: Rivers | null = null
  /** Goes up whenever `rivers` changes. */
  riversVersion = 0

  constructor(base: Heightmap, ice: Int16Array) {
    this.base = base
    this.ice = ice
    this.iceRows = (base.height * ICE_BAND_DEG) / 180
    if (ice.length !== base.width * this.iceRows * 2) throw new Error('Ice map size mismatch')
    this.reach = new Int16Array(base.data.length)
    this.lakes = new Int16Array(base.data.length).fill(NO_LAKE)
  }

  /** Call after changing `lakes` within these cells. */
  touchLakes([from, to]: Span) {
    this.lakeChanges = [Math.min(this.lakeChanges[0], from), Math.max(this.lakeChanges[1], to)]
    this.lakesVersion++
  }

  /** The cells whose lakes may have changed since this was last asked. */
  takeLakeChanges(): Span {
    const span = this.lakeChanges
    this.lakeChanges = NOTHING
    return span
  }

  get min() {
    return this.base.min
  }
  get max() {
    return this.base.max
  }

  /** Height of the drawn surface: land, ice, sea or lake. */
  sample(lon: number, lat: number): number {
    return Math.max(this.waterAt(lon, lat), this.ground(lon, lat))
  }

  /**
   * How high the sea must be to reach a place. Uses the lowest of the four cells
   * around it, so that shorelines follow the ground between cells.
   */
  reachAt(lon: number, lat: number): number {
    let lowest = Infinity
    this.base.blend(lon, lat, (col, row) => {
      lowest = Math.min(lowest, this.reach[row * this.base.width + col])
      return 0
    })
    return lowest
  }

  /** Surface height of any lake here, or -Infinity. */
  lakeAt(lon: number, lat: number): number {
    let level = NO_LAKE
    this.base.blend(lon, lat, (col, row) => {
      level = Math.max(level, this.lakes[row * this.base.width + col])
      return 0
    })
    return level === NO_LAKE ? -Infinity : level
  }

  /** Height of the sea or lake here, or -Infinity where no water reaches. */
  waterAt(lon: number, lat: number): number {
    if (this.reachAt(lon, lat) < this.seaLevel) return this.seaLevel
    return this.lakesOn ? this.lakeAt(lon, lat) : -Infinity
  }

  /** Flow of the river that passes here, in cubic metres a second, or 0. */
  riverAt(lon: number, lat: number): number {
    if (!this.rivers) return 0
    const { cells } = this.rivers
    const [width, height] = [this.base.width / 2, this.base.height / 2]
    const col = Math.floor((((lon / (2 * Math.PI) + 0.5) % 1) + 1) % 1 * width)
    const row = Math.min(height - 1, Math.max(0, Math.floor((0.5 - lat / Math.PI) * height)))
    const size = cells[row * width + col] >> 5
    return size === 0 ? 0 : flowOf(size)
  }

  /** Height of the land, including any ice still on it. */
  ground(lon: number, lat: number): number {
    return this.base.sample(lon, lat) - (this.iceBefore(lon, lat) - this.iceLeft(lon, lat))
  }

  /** Height of the land with every bit of ice removed. */
  bed(lon: number, lat: number): number {
    return this.base.sample(lon, lat) - this.iceBefore(lon, lat)
  }

  /** Thickness of the ice still present. */
  iceLeft(lon: number, lat: number): number {
    return this.base.blend(lon, lat, (col, row) => {
      const cap = this.capOf(row)
      return cap === -1 ? 0 : Math.max(0, this.iceCell(cap, col, row) - this.loss[cap])
    })
  }

  protected iceBefore(lon: number, lat: number): number {
    return this.base.blend(lon, lat, (col, row) => {
      const cap = this.capOf(row)
      return cap === -1 ? 0 : this.iceCell(cap, col, row)
    })
  }

  protected capOf(row: number): 0 | 1 | -1 {
    return row < this.iceRows ? 0 : row >= this.base.height - this.iceRows ? 1 : -1
  }

  protected iceCell(cap: number, col: number, row: number) {
    return this.ice[this.iceIndex(cap, col, row)]
  }

  protected iceIndex(cap: number, col: number, row: number) {
    const r = cap === 0 ? row : row - this.base.height + this.iceRows * 2
    return r * this.base.width + col
  }
}
