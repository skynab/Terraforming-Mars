import { MARS_RADIUS_M, type HeightField, type Heightmap } from '../data/heightmap.ts'

/** Ice thickness is stored for latitudes within this many degrees of each pole. */
export const ICE_BAND_DEG = 20
/** Litres of water from a litre of ice. */
const WATER_PER_ICE = 0.917

const RADIUS_KM = MARS_RADIUS_M / 1000
export const MARS_AREA_KM2 = 4 * Math.PI * RADIUS_KM ** 2

/** True ground area of one map cell, which shrinks toward the poles. */
export function cellAreaKm2(width: number, height: number, row: number): number {
  const north = Math.sin(Math.PI / 2 - (row / height) * Math.PI)
  const south = Math.sin(Math.PI / 2 - ((row + 1) / height) * Math.PI)
  return RADIUS_KM ** 2 * ((2 * Math.PI) / width) * (north - south)
}

/**
 * Area of ground at each whole metre of height, which answers "how much water
 * reaches this level?" and the reverse without looking at the map again.
 */
export class Hypsometry {
  private readonly min: number
  private readonly area: Float64Array
  /** Volume (km³) and flooded area (km²) for a sea at min + i metres. */
  private readonly volumes: Float64Array
  private readonly flooded: Float64Array

  constructor(min: number, max: number) {
    this.min = min
    this.area = new Float64Array(max - min + 2)
    this.volumes = new Float64Array(this.area.length)
    this.flooded = new Float64Array(this.area.length)
  }

  add(height: number, areaKm2: number) {
    this.area[Math.round(height) - this.min] += areaKm2
  }

  copyAreas(from: Hypsometry) {
    this.area.set(from.area)
  }

  finish() {
    for (let i = 1; i < this.area.length; i++) {
      this.flooded[i] = this.flooded[i - 1] + this.area[i - 1]
      this.volumes[i] = this.volumes[i - 1] + this.flooded[i] / 1000
    }
  }

  volumeAt(level: number) {
    return this.lookup(this.volumes, level)
  }

  areaAt(level: number) {
    return this.lookup(this.flooded, level)
  }

  levelFor(volume: number): number {
    let lo = 0
    let hi = this.volumes.length - 1
    if (volume <= 0) return this.min
    if (volume >= this.volumes[hi]) return this.min + hi
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (this.volumes[mid] < volume) lo = mid
      else hi = mid
    }
    const span = this.volumes[hi] - this.volumes[lo]
    return this.min + lo + (volume - this.volumes[lo]) / span
  }

  private lookup(table: Float64Array, level: number) {
    const x = Math.min(table.length - 1, Math.max(0, level - this.min))
    const i = Math.min(table.length - 2, Math.floor(x))
    return table[i] + (table[i + 1] - table[i]) * (x - i)
  }
}

export interface Settings {
  /** Share of the polar ice that has melted, 0 to 1. */
  melt: number
  /** Sea level in metres, or 'meltwater' to use only water from the ice. */
  sea: number | 'meltwater'
}

export interface Outcome {
  seaLevel: number
  /** Share of the planet under water, 0 to 1. */
  coverage: number
  waterKm3: number
  /** Depth if the water were spread evenly over the whole planet, in metres. */
  evenDepth: number
  deepest: number
  meltwaterKm3: number
  iceLeftKm3: number
}

interface Cap {
  volume: number
  areaByThickness: Float64Array
  /** Original height, ice thickness and ground area of every icy cell. */
  heights: Int16Array
  thickness: Int16Array
  areas: Float64Array
}

/** Mars as it currently is: original terrain, minus melted ice, plus the sea. */
export class Planet implements HeightField {
  readonly base: Heightmap
  /** Ice thickness in metres: the northern rows, then the southern rows. */
  readonly ice: Int16Array
  readonly iceRows: number
  /** Metres of ice lost from the top of the northern and southern caps. */
  readonly loss: [number, number] = [0, 0]
  seaLevel = -Infinity

  /** Land without ice, which never changes. */
  private readonly fixedLand: Hypsometry
  private readonly land: Hypsometry
  private readonly caps: Cap[]
  private readonly lowest: number
  private melt = -1

  constructor(base: Heightmap, ice: Int16Array) {
    this.base = base
    this.ice = ice
    const { width, height, data } = base
    this.iceRows = (height * ICE_BAND_DEG) / 180
    if (ice.length !== width * this.iceRows * 2) throw new Error('Ice map size mismatch')

    this.lowest = base.min - 1
    this.fixedLand = new Hypsometry(this.lowest - 5000, base.max)
    for (let row = this.iceRows; row < height - this.iceRows; row++) {
      const area = cellAreaKm2(width, height, row)
      for (let i = row * width; i < (row + 1) * width; i++) this.fixedLand.add(data[i], area)
    }
    this.caps = [0, 1].map((side) => {
      const half = ice.length / 2
      const thick = ice.subarray(side * half, (side + 1) * half)
      const firstRow = side === 0 ? 0 : height - this.iceRows
      const count = thick.reduce((n, t) => n + (t > 0 ? 1 : 0), 0)
      const cap: Cap = {
        volume: 0,
        areaByThickness: new Float64Array(6000),
        heights: new Int16Array(count),
        thickness: new Int16Array(count),
        areas: new Float64Array(count),
      }
      let n = 0
      for (let r = 0; r < this.iceRows; r++) {
        const area = cellAreaKm2(width, height, firstRow + r)
        for (let i = r * width; i < (r + 1) * width; i++) {
          const h = data[firstRow * width + i]
          const t = thick[i]
          if (t <= 0) {
            this.fixedLand.add(h, area)
            continue
          }
          cap.heights[n] = h
          cap.thickness[n] = t
          cap.areas[n++] = area
          cap.areaByThickness[t] += area
          cap.volume += (t / 1000) * area
        }
      }
      return cap
    })
    this.land = new Hypsometry(this.lowest - 5000, base.max)
    this.apply({ melt: 0, sea: -Infinity })
  }

  get min() {
    return this.base.min
  }
  get max() {
    return this.base.max
  }

  get totalIceKm3() {
    return this.caps[0].volume + this.caps[1].volume
  }

  /** Changes the planet to match the controls and reports what happened. */
  apply({ melt, sea }: Settings): Outcome {
    if (melt !== this.melt) this.applyMelt(melt)
    const meltwaterKm3 = this.totalIceKm3 * melt * WATER_PER_ICE
    const level = sea === 'meltwater' ? this.land.levelFor(meltwaterKm3) : sea
    const waterKm3 = this.land.volumeAt(level)
    this.seaLevel = waterKm3 > 0 ? level : -Infinity
    return {
      seaLevel: this.seaLevel,
      coverage: this.land.areaAt(level) / MARS_AREA_KM2,
      waterKm3,
      evenDepth: (waterKm3 / MARS_AREA_KM2) * 1000,
      deepest: Math.max(0, this.seaLevel - this.base.min),
      meltwaterKm3,
      iceLeftKm3: this.totalIceKm3 * (1 - melt),
    }
  }

  /** Height of the drawn surface: land, ice or sea. */
  sample(lon: number, lat: number): number {
    return Math.max(this.seaLevel, this.ground(lon, lat))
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

  private iceBefore(lon: number, lat: number): number {
    return this.base.blend(lon, lat, (col, row) => {
      const cap = this.capOf(row)
      return cap === -1 ? 0 : this.iceCell(cap, col, row)
    })
  }

  private capOf(row: number): 0 | 1 | -1 {
    return row < this.iceRows ? 0 : row >= this.base.height - this.iceRows ? 1 : -1
  }

  private iceCell(cap: number, col: number, row: number) {
    const r = cap === 0 ? row : row - this.base.height + this.iceRows * 2
    return this.ice[r * this.base.width + col]
  }

  /** The same depth melts off everywhere, so thin edges retreat first. */
  private applyMelt(melt: number) {
    this.melt = melt
    this.caps.forEach(({ volume, areaByThickness }, cap) => {
      const left = (loss: number) => {
        let sum = 0
        for (let t = Math.ceil(loss); t < areaByThickness.length; t++) {
          sum += ((t - loss) / 1000) * areaByThickness[t]
        }
        return sum
      }
      let lo = 0
      let hi = areaByThickness.length
      if (melt <= 0) hi = 0
      for (let i = 0; i < 30 && hi - lo > 1e-3; i++) {
        const mid = (lo + hi) / 2
        if (left(mid) > volume * (1 - melt)) lo = mid
        else hi = mid
      }
      this.loss[cap] = hi
    })
    this.land.copyAreas(this.fixedLand)
    this.caps.forEach(({ heights, thickness, areas }, side) => {
      const loss = this.loss[side]
      for (let i = 0; i < heights.length; i++) {
        this.land.add(heights[i] - Math.min(thickness[i], loss), areas[i])
      }
    })
    this.land.finish()
  }
}
