import { MARS_RADIUS_M, type Heightmap } from '../data/heightmap.ts'
import type { LonLat } from '../globe/geo.ts'
import type { Colonies } from './colony.ts'
import { shaper, type Strike } from './crater.ts'
import { Hypsometry } from './hypsometry.ts'
import { NORTH_BASIN, cellAt, solve, spread, type Solved, type Task } from './flood.ts'
import { DryingLake } from './drying.ts'
import { MarsMap, NOTHING, spanOf, type Span } from './map.ts'
import { NO_LAKE, type Pour } from './lakes.ts'
import { solveRivers, type RiverTask, type Rivers } from './rivers.ts'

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

export interface Settings {
  /** Share of the polar ice that has melted, 0 to 1. */
  melt: number
  /** Sea level in metres, or 'meltwater' to use only water from the ice. */
  sea: number | 'meltwater'
  /** Takes water out of the sea and lakes before they are drawn. */
  dry?: (water: Water) => void
}

/** Water that can be lowered. Only comes from the ice, never from a chosen sea level. */
export interface Water {
  seaLevel: number
  sea: { areaKm2(): number; lower(metres: number): number } | null
  lakes: DryingLake[]
}

export interface LakeInfo extends LonLat {
  /** Height of the surface, in metres. */
  level: number
  km3: number
}

export interface Outcome {
  seaLevel: number
  /** Share of the planet under water, 0 to 1. */
  coverage: number
  /** Share of the planet that is below sea level but that the sea cannot reach. */
  cutOff: number
  /** All the water, in the sea and in lakes. */
  waterKm3: number
  lakesKm3: number
  largestLake: LakeInfo | null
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

type LakeTotals = NonNullable<Solved['lakes']['totals']>

/** Mars as it currently is: terrain with craters, minus melted ice, plus the sea. */
export class Planet extends MarsMap {
  /** Land without ice, which only strikes change. */
  private readonly fixedLand: Hypsometry
  private readonly land: Hypsometry
  /** The same land, by when the sea reaches it. */
  private readonly reached: Hypsometry
  /** The part of `reached` between the icy bands, before any ice melts. */
  private readonly fixedReached: Hypsometry
  private solvedLakes: Solved['lakes'] | null = null
  /** First and last map cell with a lake on it. */
  private lakeSpan: Span = NOTHING
  /** The same lakes in a form that can dry out, made when first needed. */
  private drying: DryingLake[] | null = null
  /** Whether `lakes` shows them full, before any drying. */
  private lakesFull = true
  private rowAreas: Float64Array
  /** `reach` with no ice melted, or null when the terrain has changed since. */
  private unmelted: Int16Array | null
  /** Cells where the sea starts, and their original heights. */
  private readonly start: Int32Array
  private readonly startHeights: Int16Array
  private readonly firstSea: number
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
  /** The same for solveRivers(). The old rivers stay until it answers. */
  riversLater: ((task: RiverTask) => Promise<Rivers>) | null = null
  private routing = false
  /** What the rivers were last asked for: the ground, the water and the rain. */
  private riverKey = ''
  private riverTask: RiverTask | null = null
  /** The lowest height in each 2 by 2 cells, and which one it was. */
  private lowGround: { version: number; melt: number; heights: Int16Array; corners: Uint8Array } | null = null
  /** Whole-metre heights of the two icy bands with the melted ice removed. */
  private readonly bands: Int16Array
  private caps: Cap[] = []
  private readonly lowest: number
  private readonly highest: number
  /** Ice in the northern and southern caps before any strikes. */
  private readonly originalIce: number[]
  private melt = -1
  /** Strikes so far, with the map rows each one replaced. */
  private readonly struck: { strike: Strike; firstRow: number; heights: Int16Array; ice: Int16Array; blasted: Pour | null }[] = []

  /** The sea starts at `seaFrom` and spreads from there. */
  constructor(base: Heightmap, ice: Int16Array, seaFrom: LonLat = NORTH_BASIN, unmelted?: Int16Array) {
    super(base, ice)
    this.lowest = Math.max(-32_768, base.min - DIG_ROOM)
    this.highest = Math.min(32_767, base.max + PILE_ROOM)
    this.fixedLand = new Hypsometry(this.lowest, this.highest)
    this.land = new Hypsometry(this.lowest, this.highest)
    this.reached = new Hypsometry(this.lowest, this.highest)
    this.fixedReached = new Hypsometry(this.lowest, this.highest)
    this.bands = new Int16Array(ice.length)
    this.rowAreas = Float64Array.from({ length: base.height }, (_, row) => cellAreaKm2(base.width, base.height, row))
    this.measureIce()
    this.measureLand()
    const { data, width, height } = base
    const first = cellAt(seaFrom, width, height)
    const reach = unmelted ?? spread({ data, width, from: [first] })
    this.start = Int32Array.from(cellsBelow(reach, data[first] + FIRST_SEA))
    this.firstSea = data[first] + FIRST_SEA
    this.startHeights = Int16Array.from(this.start, (i) => data[i])
    for (const i of this.start) reach[i] = data[i]
    this.unmelted = reach
    this.reach.set(reach)
    this.measureReach()
    this.originalIce = this.caps.map((cap) => cap.volume)
    this.apply({ melt: 0, sea: -Infinity })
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
      water: {
        north: this.meltwaterOf(0),
        south: this.caps[1].volume * this.melt * WATER_PER_ICE,
        blasted: this.struck.flatMap(({ blasted }) => blasted ?? []),
        firstSea: this.firstSea,
        areas: this.rowAreas.slice(),
        lowest: this.lowest,
        highest: this.highest,
      },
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

  private accept({ unmelted, reach, sooner, lakes }: Solved) {
    const { base, bands, iceRows, reached } = this
    const { width, height, data } = base
    const terrainChanged = !this.unmelted
    this.unmelted = unmelted
    this.reach.set(reach)
    this.reachVersion++
    const old = this.solvedLakes?.cells ?? new Int32Array(0)
    for (const i of old) this.lakes[i] = NO_LAKE
    this.touchLakes(this.lakeSpan)
    this.solvedLakes = lakes
    this.lakeSpan = spanOf(lakes.cells)
    this.drying = null
    this.fillLakes()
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

  private fillLakes() {
    const { cells, levels } = this.solvedLakes!
    for (let n = 0; n < cells.length; n++) this.lakes[cells[n]] = levels[n]
    this.lakesFull = true
    this.touchLakes(this.lakeSpan)
  }

  /** Lowers the lakes on the map to match, and adds up what is left. */
  private showDried(lakes: DryingLake[], seaLevel: number) {
    const { cells, depths, list } = this.solvedLakes!
    const totals = { km3: 0, areaKm2: 0, belowSeaKm2: 0, deepest: 0, toSeaKm3: this.solvedLakes!.totals?.toSeaKm3 ?? 0, largest: null as LakeTotals['largest'] }
    lakes.forEach((lake, k) => {
      const { drop } = lake
      const { level, bottom, start } = list[k]
      const now = level - drop
      const end = list[k + 1]?.start ?? cells.length
      for (let n = start; n < end; n++) {
        const wet = depths[n] > drop
        this.lakes[cells[n]] = wet ? Math.round(now) : NO_LAKE
        if (wet && level - depths[n] < seaLevel) totals.belowSeaKm2 += this.rowAreas[Math.floor(cells[n] / this.base.width)]
      }
      const km3 = lake.km3()
      totals.km3 += km3
      totals.areaKm2 += lake.areaKm2()
      if (km3 > 0) totals.deepest = Math.max(totals.deepest, depths[start] - drop)
      if (km3 > (totals.largest?.km3 ?? 0)) totals.largest = { level: now, bottom, km3, areaKm2: lake.areaKm2() }
    })
    this.lakesFull = false
    this.touchLakes(this.lakeSpan)
    return totals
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
    while (same < struck.length && sameStrike(struck[same].strike, strikes[same])) same++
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
    this.strikes = struck.map((s) => s.strike)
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
      blasted: null,
    })
    const southBefore = this.caps[1].volume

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
    // Southern ice blasted to water runs off from the crater.
    const km3 = (southBefore - this.caps[1].volume) * WATER_PER_ICE
    if (km3 > 0) this.struck[this.struck.length - 1].blasted = { cell: cellAt(strike, width, height), km3 }
  }

  get totalIceKm3() {
    return this.caps[0].volume + this.caps[1].volume
  }

  /** Water made from one cap so far, whether melted or blasted by meteors. */
  private meltwaterOf(side: 0 | 1) {
    return Math.max(0, this.originalIce[side] - this.caps[side].volume * (1 - this.melt)) * WATER_PER_ICE
  }

  /** Changes the planet to match the controls and reports what happened. */
  apply({ melt, sea, dry }: Settings): Outcome {
    if (melt !== this.melt) this.applyMelt(melt)
    const { land, reached } = this
    this.lakesOn = sea === 'meltwater'
    // Southern meltwater gathers in lakes, and only what runs that far joins the sea.
    let lakes: LakeTotals | null = this.lakesOn ? (this.solvedLakes?.totals ?? null) : null
    let level = sea === 'meltwater' ? reached.levelFor(this.meltwaterOf(0) + (lakes?.toSeaKm3 ?? 0)) : sea
    if (dry && this.lakesOn && (lakes || reached.volumeAt(level) > 0)) {
      const drying = this.dryingLakes()
      dry({
        seaLevel: level,
        sea: {
          areaKm2: () => reached.areaAt(level),
          lower: (metres) => {
            const before = reached.volumeAt(level)
            const lost = Math.min(before, (metres / 1000) * reached.areaAt(level))
            // A trace of water that no longer covers anything is gone.
            level = before - lost < 0.01 ? reached.levelFor(0) : reached.levelFor(before - lost)
            return before - reached.volumeAt(level)
          },
        },
        lakes: drying,
      })
      if (lakes) lakes = this.showDried(drying, level)
    } else if (!this.lakesFull) this.fillLakes()
    const seaKm3 = reached.volumeAt(level)
    this.seaLevel = seaKm3 > 0 ? level : -Infinity
    const wet = reached.areaAt(level)
    const waterKm3 = seaKm3 + (lakes?.km3 ?? 0)
    const cutOff = seaKm3 > 0 ? land.areaAt(level) - wet - (lakes?.belowSeaKm2 ?? 0) : 0
    const { width, height } = this.base
    return {
      seaLevel: this.seaLevel,
      coverage: (wet + (lakes?.areaKm2 ?? 0)) / MARS_AREA_KM2,
      cutOff: Math.max(0, cutOff) / MARS_AREA_KM2,
      waterKm3,
      lakesKm3: lakes?.km3 ?? 0,
      largestLake: lakes?.largest
        ? { level: lakes.largest.level, km3: lakes.largest.km3, ...lonLatOf(lakes.largest.bottom, width, height) }
        : null,
      evenDepth: (waterKm3 / MARS_AREA_KM2) * 1000,
      deepest: Math.max(0, lakes?.deepest ?? 0, seaKm3 > 0 ? level - reached.floorAt(level) : 0),
      meltwaterKm3: this.meltwaterOf(0) + this.meltwaterOf(1),
      iceLeftKm3: this.totalIceKm3 * (1 - melt),
    }
  }

  /**
   * Makes rivers from this much rain, or none. Call after apply(). `name` must
   * change whenever the rain does.
   */
  setRain(rain: RiverTask['rain'] | null, name: string, colonies: Colonies | null = null) {
    const key = rain ? [name, JSON.stringify(colonies), this.version, this.melt, this.reachVersion, this.seaLevel, this.lakesOn].join() : ''
    if (key === this.riverKey) return
    this.riverKey = key
    if (!rain) {
      this.riverTask = null
      this.showRivers(null)
      return
    }
    this.riverTask = { ...this.toRivers(rain), colonies }
    if (!this.riversLater) this.showRivers(solveRivers(this.riverTask))
    else if (!this.routing) void this.routeSoon()
  }

  private showRivers(rivers: Rivers | null) {
    if (!rivers && !this.rivers) return
    this.rivers = rivers
    this.riversVersion++
  }

  private async routeSoon() {
    this.routing = true
    for (let task = this.riverTask; task; ) {
      let rivers: Rivers
      try {
        rivers = await this.riversLater!(task)
      } catch {
        this.riversLater = null
        rivers = solveRivers(task)
      }
      // Rain that has changed since still gets drawn on the way, unless it stopped.
      if (this.riverTask) this.showRivers(rivers)
      const done = this.riverTask === task || !this.riverTask
      task = done ? null : this.riverTask
      if (!done) this.onFlooded()
    }
    this.routing = false
    this.onFlooded()
  }

  /** The ground and water on a grid with half as many rows and columns. */
  private toRivers(rain: RiverTask['rain']): Omit<RiverTask, 'colonies'> {
    const { base, loss, reach, lakes, lakesOn, seaLevel } = this
    const { data } = base
    const [width, height] = [base.width / 2, base.height / 2]
    const at = (row: number, col: number, corner: number) => (row * 2 + (corner >> 1)) * base.width + col * 2 + (corner & 1)
    if (this.lowGround?.version !== this.version || this.lowGround.melt !== this.melt) {
      const heights = new Int16Array(width * height)
      const corners = new Uint8Array(width * height)
      for (let row = 0, i = 0; row < height; row++) {
        for (let col = 0; col < width; col++, i++) {
          let lowest = Infinity
          for (let corner = 0; corner < 4; corner++) {
            const fullRow = row * 2 + (corner >> 1)
            const cap = this.capOf(fullRow)
            let h = data[at(row, col, corner)]
            if (cap !== -1) h -= Math.round(Math.min(this.iceCell(cap, col * 2 + (corner & 1), fullRow), loss[cap]))
            if (h >= lowest) continue
            lowest = h
            corners[i] = corner
          }
          heights[i] = lowest
        }
      }
      this.lowGround = { version: this.version, melt: this.melt, heights, corners }
    }
    const { heights, corners } = this.lowGround
    const water = new Uint8Array(width * height)
    for (let row = 0, i = 0; row < height; row++) {
      for (let col = 0; col < width; col++, i++) {
        const cell = at(row, col, corners[i])
        if (reach[cell] < seaLevel || (lakesOn && lakes[cell] !== NO_LAKE)) water[i] = 1
      }
    }
    const areas = Float64Array.from({ length: height }, (_, row) => cellAreaKm2(width, height, row))
    return { heights, corners, water, width, areas, rain }
  }

  /** The lakes, all full. */
  private dryingLakes(): DryingLake[] {
    if (!this.drying) {
      const { cells, depths, list } = this.solvedLakes!
      const { width, height } = this.base
      const areas = new Float64Array(cells.length)
      for (let n = 0; n < cells.length; n++) areas[n] = this.rowAreas[Math.floor(cells[n] / width)]
      this.drying = list.map(({ start, level, bottom }, k) => {
        const end = list[k + 1]?.start ?? cells.length
        return new DryingLake(depths.subarray(start, end), areas.subarray(start, end), level, lonLatOf(bottom, width, height).lat)
      })
    }
    for (const lake of this.drying) lake.drop = 0
    return this.drying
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

/** Strikes are compared by value, because copies arrive from the page. */
function sameStrike(a: Strike, b: Strike | undefined) {
  if (!b) return false
  return a === b || (Object.keys(a) as (keyof Strike)[]).every((key) => a[key] === b[key])
}

function cellsBelow(reach: Int16Array, top: number): number[] {
  const cells: number[] = []
  for (let i = 0; i < reach.length; i++) if (reach[i] <= top) cells.push(i)
  return cells
}

function lonLatOf(cell: number, width: number, height: number): LonLat {
  const row = Math.floor(cell / width)
  return { lon: ((cell - row * width + 0.5) / width - 0.5) * 2 * Math.PI, lat: (0.5 - (row + 0.5) / height) * Math.PI }
}
