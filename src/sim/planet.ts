import { MARS_RADIUS_M, type HeightField, type Heightmap } from '../data/heightmap.ts'
import type { LonLat } from '../globe/geo.ts'
import { shaper, type Strike } from './crater.ts'
import { NORTH_BASIN, cellAt, solve, spread, type Solved, type Task } from './flood.ts'

/** Ice thickness is stored for latitudes within this many degrees of each pole. */
export const ICE_BAND_DEG = 20
/** Ground this close above where the sea starts is all part of the first sea, in metres. */
const FIRST_SEA = 20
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
  /** Extra volume (km³) in basins that open up at each height. */
  private readonly opened: Float64Array
  /** Lowest ground reached by then. */
  private readonly floor: Float64Array

  constructor(min: number, max: number) {
    this.min = min
    this.area = new Float64Array(max - min + 2)
    this.volumes = new Float64Array(this.area.length)
    this.flooded = new Float64Array(this.area.length)
    this.opened = new Float64Array(this.area.length)
    this.floor = new Float64Array(this.area.length)
  }

  add(height: number, areaKm2: number) {
    this.area[Math.round(height) - this.min] += areaKm2
  }

  /** Adds a run of whole-metre heights that share one cell area. */
  addAll(heights: Int16Array, from: number, to: number, areaKm2: number) {
    const { area, min } = this
    for (let i = from; i < to; i++) area[heights[i] - min] += areaKm2
  }

  /** Adds cells that water only reaches at some greater height. */
  addReached(heights: Int16Array, reach: Int16Array, from: number, to: number, areaKm2: number, offset = 0) {
    const { area, opened, floor, min } = this
    for (let i = from; i < to; i++) {
      const h = heights[i - offset]
      const at = Math.max(h, reach[i])
      area[at - min] += areaKm2
      opened[at - min] += ((at - h) / 1000) * areaKm2
      if (h < floor[at - min]) floor[at - min] = h
    }
  }

  copy(from: Hypsometry) {
    this.area.set(from.area)
    this.opened.set(from.opened)
    this.floor.set(from.floor)
  }

  /** The sea now reaches a cell at `to` instead of `from`. */
  reachSooner(height: number, from: number, to: number, areaKm2: number) {
    const { area, opened, floor, min } = this
    area[from - min] -= areaKm2
    opened[from - min] -= ((from - height) / 1000) * areaKm2
    area[to - min] += areaKm2
    opened[to - min] += ((to - height) / 1000) * areaKm2
    floor[to - min] = Math.min(floor[to - min], height)
  }

  clear() {
    this.area.fill(0)
    this.opened.fill(0)
    this.floor.fill(Infinity)
  }

  finish() {
    for (let i = 1; i < this.area.length; i++) {
      this.flooded[i] = this.flooded[i - 1] + this.area[i - 1]
      // A basin that opens up fills over the next metre of sea level. That stands in
      // for the sea waiting at the pass while the water runs through.
      this.volumes[i] = this.volumes[i - 1] + this.flooded[i] / 1000 + this.opened[i - 1]
      this.floor[i] = Math.min(this.floor[i], this.floor[i - 1])
    }
  }

  volumeAt(level: number) {
    return this.lookup(this.volumes, level)
  }

  areaAt(level: number) {
    return this.lookup(this.flooded, level)
  }

  /** Lowest ground under a sea at this level. */
  floorAt(level: number) {
    const i = Math.ceil(level - this.min) - 1
    return i < 0 ? Infinity : this.floor[Math.min(i, this.floor.length - 1)]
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
  /** Share of the planet that is below sea level but that the sea cannot reach. */
  cutOff: number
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
  /** The same land, by when the sea reaches it. */
  private readonly reached: Hypsometry
  /** The part of `reached` between the icy bands, before any ice melts. */
  private readonly fixedReached: Hypsometry
  /** How high the sea must be to reach each map cell, in metres. */
  readonly reach: Int16Array
  /** Goes up whenever `reach` changes. */
  reachVersion = 0
  /** The same with no ice melted, or null when the terrain has changed since. */
  private unmelted: Int16Array | null
  /** Cells where the sea starts, and their original heights. */
  private readonly start: Int32Array
  private readonly startHeights: Int16Array
  /**
   * Runs solve() in the background. Until it answers, the sea keeps its old
   * limits. Without it, apply() waits for the answer.
   */
  solveLater: ((task: Task) => Promise<Solved>) | null = null
  /** Called when a background answer is in and apply() should run again. */
  onFlooded = () => {}
  private solving = false
  /** Counts the changes that need a new answer. */
  private asked = 0
  /** Whole-metre heights of the two icy bands with the melted ice removed. */
  private readonly bands: Int16Array
  private caps: Cap[] = []
  private readonly lowest: number
  private readonly highest: number
  private readonly originalIceKm3: number
  private melt = -1
  /** Strikes so far, with the map rows each one replaced. */
  private readonly struck: { strike: Strike; firstRow: number; heights: Int16Array; ice: Int16Array }[] = []

  /** The sea starts at `seaFrom` and spreads from there. */
  constructor(base: Heightmap, ice: Int16Array, seaFrom: LonLat = NORTH_BASIN, unmelted?: Int16Array) {
    this.base = base
    this.ice = ice
    this.iceRows = (base.height * ICE_BAND_DEG) / 180
    if (ice.length !== base.width * this.iceRows * 2) throw new Error('Ice map size mismatch')

    this.lowest = Math.max(-32_768, base.min - DIG_ROOM)
    this.highest = Math.min(32_767, base.max + PILE_ROOM)
    this.fixedLand = new Hypsometry(this.lowest, this.highest)
    this.land = new Hypsometry(this.lowest, this.highest)
    this.reached = new Hypsometry(this.lowest, this.highest)
    this.fixedReached = new Hypsometry(this.lowest, this.highest)
    this.bands = new Int16Array(ice.length)
    this.measureIce()
    this.measureLand()
    const { data, width, height } = base
    const first = cellAt(seaFrom, width, height)
    const reach = unmelted ?? spread({ data, width, from: [first] })
    this.start = Int32Array.from(cellsBelow(reach, data[first] + FIRST_SEA))
    this.startHeights = Int16Array.from(this.start, (i) => data[i])
    for (const i of this.start) reach[i] = data[i]
    this.unmelted = reach
    this.reach = reach.slice()
    this.measureReach()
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

  /** Everything solve() needs to know about the planet as it is now. */
  private task(): Task {
    const { base, ice, bands, iceRows, start, startHeights, unmelted } = this
    const { data, width, height } = base
    const skip = (height - 2 * iceRows) * width
    const changed = new Int32Array(this.caps[0].heights.length + this.caps[1].heights.length)
    let n = 0
    for (let i = 0; i < ice.length; i++) {
      const south = i >= ice.length / 2
      const loss = Math.min(ice[i], this.loss[south ? 1 : 0])
      bands[i] = Math.round(data[south ? i + skip : i] - loss)
      if (loss > 0) changed[n++] = i
    }
    // Craters dug into the starting area are cut off by their rims.
    const intact = start.filter((cell, k) => data[cell] >= startHeights[k])
    return {
      data,
      width,
      from: intact.length ? intact : start,
      unmelted,
      bands: { rows: iceRows, heights: bands, changed: changed.slice(0, n) },
    }
  }

  private measureReach() {
    const { base, iceRows, fixedReached, unmelted } = this
    const { width, height, data } = base
    fixedReached.clear()
    for (let row = iceRows; row < height - iceRows; row++) {
      fixedReached.addReached(data, unmelted!, row * width, (row + 1) * width, cellAreaKm2(width, height, row))
    }
  }

  private accept({ unmelted, reach, sooner }: Solved) {
    const { base, bands, iceRows, reached } = this
    const { width, height, data } = base
    const terrainChanged = !this.unmelted
    this.unmelted = unmelted
    this.reach.set(reach)
    this.reachVersion++
    if (terrainChanged) this.measureReach()

    reached.copy(this.fixedReached)
    for (const i of sooner) {
      reached.reachSooner(data[i], unmelted[i], reach[i], cellAreaKm2(width, height, Math.floor(i / width)))
    }
    const skip = (height - 2 * iceRows) * width
    for (let r = 0; r < iceRows * 2; r++) {
      const [row, offset] = r < iceRows ? [r, 0] : [r + height - 2 * iceRows, skip]
      const start = row * width
      reached.addReached(bands, reach, start, start + width, cellAreaKm2(width, height, row), offset)
    }
    reached.finish()
  }

  private async solveSoon() {
    if (this.solving) return
    this.solving = true
    try {
      for (let answered = -1; answered !== this.asked; ) {
        answered = this.asked
        const solved = await this.solveLater!(this.task())
        if (answered === this.asked) this.accept(solved)
      }
    } catch {
      this.solveLater = null
      this.accept(solve(this.task()))
    }
    this.solving = false
    this.onFlooded()
  }

  /**
   * Stands in until the answer comes: new holes stay dry, and raised ground
   * holds water back.
   */
  private guess(before: Int16Array, firstCell: number) {
    const { reach, highest } = this
    const { data } = this.base
    before.forEach((old, n) => {
      const i = firstCell + n
      if (data[i] < old) reach[i] = highest
      else if (data[i] > reach[i]) reach[i] = data[i]
    })
    this.reachVersion++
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
   * already there are kept, so adding one or undoing the last is quick. The sea
   * only takes notice at the next apply().
   */
  setStrikes(strikes: readonly Strike[]) {
    const { struck, base, ice } = this
    let same = 0
    while (same < struck.length && struck[same].strike === strikes[same]) same++
    if (same === struck.length && same === strikes.length) return
    let iceChanged = false
    // The rows that change, as they were, to guess at the water until it is worked out.
    const patches: { first: number; heights: Int16Array }[] = []
    while (struck.length > same) {
      const last = struck.pop()!
      const first = last.firstRow * base.width
      patches.push({ first, heights: base.data.slice(first, first + last.heights.length) })
      base.data.set(last.heights, first)
      if (last.ice.length) {
        ice.set(last.ice)
        iceChanged = true
      }
    }
    if (iceChanged) this.measureIce()
    for (const strike of strikes.slice(same)) {
      this.strike(strike)
      const { firstRow, heights } = struck[struck.length - 1]
      patches.push({ first: firstRow * base.width, heights })
    }
    base.measure()
    this.measureLand()
    this.version++
    this.unmelted = null
    this.melt = -1
    if (this.solveLater) for (const { first, heights } of patches) this.guess(heights, first)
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
    const level = sea === 'meltwater' ? this.reached.levelFor(meltwaterKm3) : sea
    const waterKm3 = this.reached.volumeAt(level)
    this.seaLevel = waterKm3 > 0 ? level : -Infinity
    const wet = this.reached.areaAt(level)
    return {
      seaLevel: this.seaLevel,
      coverage: wet / MARS_AREA_KM2,
      cutOff: waterKm3 > 0 ? Math.max(0, this.land.areaAt(level) - wet) / MARS_AREA_KM2 : 0,
      waterKm3,
      evenDepth: (waterKm3 / MARS_AREA_KM2) * 1000,
      deepest: waterKm3 > 0 ? Math.max(0, level - this.reached.floorAt(level)) : 0,
      meltwaterKm3,
      iceLeftKm3,
    }
  }

  /** Height of the drawn surface: land, ice or sea. */
  sample(lon: number, lat: number): number {
    return Math.max(this.seaAt(lon, lat), this.ground(lon, lat))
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

  /** Sea level here, or -Infinity where the sea does not reach. */
  seaAt(lon: number, lat: number): number {
    return this.reachAt(lon, lat) < this.seaLevel ? this.seaLevel : -Infinity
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
    this.land.copy(this.fixedLand)
    this.caps.forEach(({ heights, thickness, areas }, side) => {
      const loss = this.loss[side]
      for (let i = 0; i < heights.length; i++) {
        this.land.add(heights[i] - Math.min(thickness[i], loss), areas[i])
      }
    })
    this.land.finish()
    this.asked++
    if (this.solveLater) void this.solveSoon()
    else this.accept(solve(this.task()))
  }
}

function cellsBelow(reach: Int16Array, top: number): number[] {
  const cells: number[] = []
  for (let i = 0; i < reach.length; i++) if (reach[i] <= top) cells.push(i)
  return cells
}
