import { MARS_RADIUS_M, type HeightField, type Heightmap } from '../data/heightmap.ts'
import { shaper, type Strike } from './crater.ts'

/** Ice thickness is stored for latitudes within this many degrees of each pole. */
export const ICE_BAND_DEG = 20
/** Litres of water from a litre of ice. */
const WATER_PER_ICE = 0.917

/** Room kept below and above the original terrain for craters and debris. */
const DIG_ROOM = 16_000
const PILE_ROOM = 8000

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

  /** Adds a run of whole-metre heights that share one cell area. */
  addAll(heights: Int16Array, from: number, to: number, areaKm2: number) {
    const { area, min } = this
    for (let i = from; i < to; i++) area[heights[i] - min] += areaKm2
  }

  copyAreas(from: Hypsometry) {
    this.area.set(from.area)
  }

  clear() {
    this.area.fill(0)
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

/**
 * Metres of ice to remove so that this share of a cap has melted. The same
 * depth melts off everywhere, so thin edges retreat first.
 */
function lossFor({ volume, areaByThickness }: Cap, melt: number): number {
  if (melt <= 0) return 0
  const left = (loss: number) => {
    let sum = 0
    for (let t = Math.ceil(loss); t < areaByThickness.length; t++) {
      sum += ((t - loss) / 1000) * areaByThickness[t]
    }
    return sum
  }
  let lo = 0
  let hi = areaByThickness.length
  for (let i = 0; i < 30 && hi - lo > 1e-3; i++) {
    const mid = (lo + hi) / 2
    if (left(mid) > volume * (1 - melt)) lo = mid
    else hi = mid
  }
  return hi
}

/** Mars as it currently is: terrain with craters, minus melted ice, plus the sea. */
export class Planet implements HeightField {
  readonly base: Heightmap
  /** Ice thickness in metres: the northern rows, then the southern rows. */
  readonly ice: Int16Array
  readonly iceRows: number
  /** Metres of ice lost from the top of the northern and southern caps. */
  readonly loss: [number, number] = [0, 0]
  seaLevel = -Infinity

  /** Goes up whenever the terrain itself changes. */
  version = 0

  /** Land without ice, which only strikes change. */
  private readonly fixedLand: Hypsometry
  private readonly land: Hypsometry
  private caps: Cap[] = []
  private readonly lowest: number
  private readonly highest: number
  private readonly originalIceKm3: number
  private melt = -1
  /** Strikes so far, with the map rows each one replaced. */
  private readonly struck: { strike: Strike; firstRow: number; heights: Int16Array; ice: Int16Array }[] = []

  constructor(base: Heightmap, ice: Int16Array) {
    this.base = base
    this.ice = ice
    this.iceRows = (base.height * ICE_BAND_DEG) / 180
    if (ice.length !== base.width * this.iceRows * 2) throw new Error('Ice map size mismatch')

    this.lowest = Math.max(-32_768, base.min - DIG_ROOM)
    this.highest = Math.min(32_767, base.max + PILE_ROOM)
    this.fixedLand = new Hypsometry(this.lowest, this.highest)
    this.land = new Hypsometry(this.lowest, this.highest)
    this.measureIce()
    this.measureLand()
    this.originalIceKm3 = this.totalIceKm3
    this.apply({ melt: 0, sea: -Infinity })
  }

  get strikes(): Strike[] {
    return this.struck.map((s) => s.strike)
  }

  private measureLand() {
    const { width, height, data } = this.base
    this.fixedLand.clear()
    for (let row = 0; row < height; row++) {
      const area = cellAreaKm2(width, height, row)
      const cap = this.capOf(row)
      const start = row * width
      if (cap === -1) this.fixedLand.addAll(data, start, start + width, area)
      else {
        for (let col = 0; col < width; col++) {
          if (this.iceCell(cap, col, row) <= 0) this.fixedLand.add(data[start + col], area)
        }
      }
    }
  }

  private measureIce() {
    const { width, height, data } = this.base
    this.caps = [0, 1].map((side) => {
      const half = this.ice.length / 2
      const thick = this.ice.subarray(side * half, (side + 1) * half)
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
          const t = thick[i]
          if (t <= 0) continue
          cap.heights[n] = data[firstRow * width + i]
          cap.thickness[n] = t
          cap.areas[n++] = area
          cap.areaByThickness[t] += area
          cap.volume += (t / 1000) * area
        }
      }
      return cap
    })
  }

  /**
   * Makes the terrain match a list of strikes, oldest first. Strikes that are
   * already there are kept, so adding one or undoing the last is quick.
   */
  setStrikes(strikes: readonly Strike[]) {
    const { struck, base, ice } = this
    let same = 0
    while (same < struck.length && struck[same].strike === strikes[same]) same++
    if (same === struck.length && same === strikes.length) return
    let iceChanged = false
    while (struck.length > same) {
      const last = struck.pop()!
      base.data.set(last.heights, last.firstRow * base.width)
      if (last.ice.length) {
        ice.set(last.ice)
        iceChanged = true
      }
    }
    if (iceChanged) this.measureIce()
    for (const strike of strikes.slice(same)) this.strike(strike)
    base.measure()
    this.measureLand()
    this.melt = -1
    this.version++
  }

  private strike(strike: Strike) {
    const { base, ice } = this
    const { width, height, data } = base
    // Meteors hit the surface as it was then, with some of the ice gone.
    this.caps.forEach((cap, side) => (this.loss[side] = lossFor(cap, strike.melt)))
    const { reach, apply } = shaper(strike, (lon, lat) => this.ground(lon, lat))

    const rowOf = (lat: number) => (0.5 - lat / Math.PI) * height - 0.5
    const firstRow = Math.max(0, Math.floor(rowOf(strike.lat + reach)))
    const lastRow = Math.min(height - 1, Math.ceil(rowOf(strike.lat - reach)))
    const touchesIce = firstRow < this.iceRows || lastRow >= height - this.iceRows
    this.struck.push({
      strike,
      firstRow,
      heights: data.slice(firstRow * width, (lastRow + 1) * width),
      ice: touchesIce ? ice.slice() : new Int16Array(0),
    })

    const [sin0, cos0, nearest] = [Math.sin(strike.lat), Math.cos(strike.lat), Math.cos(reach)]
    const turn = (col: number) => ((col + 0.5) / width - 0.5) * 2 * Math.PI - strike.lon
    const sinTurn = Float64Array.from({ length: width }, (_, col) => Math.sin(turn(col)))
    const cosTurn = Float64Array.from({ length: width }, (_, col) => Math.cos(turn(col)))
    for (let row = firstRow; row <= lastRow; row++) {
      const lat = (0.5 - (row + 0.5) / height) * Math.PI
      const [sin, cos] = [Math.sin(lat), Math.cos(lat)]
      const cap = this.capOf(row)
      for (let col = 0; col < width; col++) {
        // Same projection as toTile() in geo.ts, centred on the strike.
        const w = cos * cosTurn[col] * cos0 + sin * sin0
        if (w < nearest) continue
        const e = cos * sinTurn[col]
        const n = sin * cos0 - cos * cosTurn[col] * sin0
        const s = Math.sqrt(e * e + n * n)
        const k = s < 1e-12 ? 1 : Math.atan2(s, w) / s
        const i = row * width + col
        const thick = cap === -1 ? 0 : this.iceCell(cap, col, row)
        const left = cap === -1 ? 0 : Math.max(0, thick - this.loss[cap])
        const old = data[i] - (thick - left)
        const wanted = data[i] + Math.round(apply(e * k, n * k, old) - old)
        const next = Math.min(this.highest, Math.max(this.lowest, wanted))
        // Digging removes the remaining ice first, then rock.
        if (left > 0 && next < data[i]) {
          ice[this.iceIndex(cap, col, row)] = Math.round(thick - Math.min(left, data[i] - next))
        }
        data[i] = next
      }
    }
    if (touchesIce) this.measureIce()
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
    // Ice blasted out by meteors ends up as water too.
    const iceLeftKm3 = this.totalIceKm3 * (1 - melt)
    const meltwaterKm3 = Math.max(0, this.originalIceKm3 - iceLeftKm3) * WATER_PER_ICE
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
      iceLeftKm3,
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
    return this.ice[this.iceIndex(cap, col, row)]
  }

  private iceIndex(cap: number, col: number, row: number) {
    const r = cap === 0 ? row : row - this.base.height + this.iceRows * 2
    return r * this.base.width + col
  }

  private applyMelt(melt: number) {
    this.melt = melt
    this.caps.forEach((cap, side) => (this.loss[side] = lossFor(cap, melt)))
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
