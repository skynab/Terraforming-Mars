import type { LonLat } from '../globe/geo.ts'
import { Hypsometry } from './hypsometry.ts'
import { fillLakes, type Lake, type Pour } from './lakes.ts'

/**
 * Where the sea starts: the lowlands around the north polar cap, which is where
 * its meltwater would collect.
 */
export const NORTH_BASIN: LonLat = { lon: (-150 * Math.PI) / 180, lat: (76 * Math.PI) / 180 }

const UNREACHED = 32_767
const LOWEST = -32_768
const KEYS = 65_536

export function cellAt({ lon, lat }: LonLat, width: number, height: number): number {
  const col = Math.floor((lon / (2 * Math.PI) + 0.5) * width) % width
  return Math.min(height - 1, Math.floor((0.5 - lat / Math.PI) * height)) * width + col
}

/** Rows at the top and bottom of the map with their melted ice removed. */
export interface Bands {
  rows: number
  heights: Int16Array
  /** Positions in `heights` that are lower than on the main map. */
  changed: Int32Array
}

/** Ground heights in metres, and the cells where the sea starts. */
export interface Spread {
  data: Int16Array
  width: number
  from: ArrayLike<number>
}

export interface Task extends Spread {
  /** How high the sea must rise to reach each cell with no ice melted, if known. */
  unmelted: Int16Array | null
  bands: Bands
  water: Meltwater | null
}

/** Water from the ice, in km³. */
export interface Meltwater {
  /** From the northern ice, which drains straight into the sea. */
  north: number
  /** From the southern ice, wherever `bands` is lower than the main map. */
  south: number
  /** Southern ice turned to water by meteors. */
  blasted: Pour[]
  /** Ground the sea reaches below this height counts as sea even when it is empty. */
  firstSea: number
  /** Area of a cell in each row, in km². */
  areas: Float64Array
  /** Range of heights on the map. */
  lowest: number
  highest: number
}

export interface LakeShape {
  /** Its cells run from here up to the next lake's. */
  start: number
  level: number
  /** Its lowest cell. */
  bottom: number
}

export interface Solved {
  unmelted: Int16Array
  /** The same with the melted ice gone. The sea reaches a cell once it is above this. */
  reach: Int16Array
  /** Cells outside the bands that the sea reaches sooner because of the melting. */
  sooner: Int32Array
  lakes: {
    /** Cells under lakes, and the height of the surface there in whole metres. */
    cells: Int32Array
    levels: Int16Array
    /** Metres of water over each cell. Lakes follow each other, each with its deepest cells first. */
    depths: Float32Array
    list: LakeShape[]
    totals: {
      km3: number
      areaKm2: number
      /** Area of lake beds that lie below sea level. */
      belowSeaKm2: number
      deepest: number
      toSeaKm3: number
      largest: Omit<Lake, 'cells'> | null
    } | null
  }
}

/**
 * Works out, for every map cell, how high the sea must rise before water can
 * flow there. That is the lowest pass on the best route from where the sea
 * starts. Water also passes between cells that only touch at a corner.
 */
export function solve(task: Task): Solved {
  const unmelted = task.unmelted ?? spread(task)
  const melted = melt(task.data, task.width, unmelted, task.bands)
  return { unmelted, ...melted, lakes: southernLakes(task, melted.reach) }
}

/** Where the southern meltwater goes. */
function southernLakes({ data, width, bands, water }: Task, reach: Int16Array): Solved['lakes'] {
  if (!water || water.south + water.blasted.length === 0) {
    return { cells: new Int32Array(0), levels: new Int16Array(0), depths: new Float32Array(0), list: [], totals: null }
  }
  const { areas, north, south, blasted, firstSea } = water
  const height = data.length / width
  const half = bands.rows * width
  const skip = data.length - 2 * half
  const ground = data.slice()
  ground.set(bands.heights.subarray(0, half))
  ground.set(bands.heights.subarray(half), data.length - half)

  const pours: Pour[] = []
  let sum = 0
  for (const b of bands.changed) {
    if (b < half) continue
    const cell = b + skip
    // Heights are whole metres, so a little melting may not show in them.
    const km3 = Math.max(0.01, data[cell] - ground[cell]) * areas[Math.floor(cell / width)]
    pours.push({ cell, km3 })
    sum += km3
  }
  for (const p of pours) p.km3 *= south / sum
  pours.push(...blasted)

  const table = new Hypsometry(water.lowest, water.highest)
  table.clear()
  for (let row = 0; row < height; row++) table.addReached(ground, reach, row * width, (row + 1) * width, areas[row])
  table.finish()
  // Water that runs into the sea raises it, and it may then swallow lakes nearby.
  let level = 0
  let toSea = 0
  let result = { lakes: [] as Lake[], toSeaKm3: 0 }
  for (let round = 0; round < 4; round++) {
    level = north + toSea > 0 ? table.levelFor(north + toSea) : -Infinity
    const top = Math.max(level, firstSea)
    result = fillLakes(ground, width, (row) => areas[row], pours, (cell) => reach[cell] < top)
    if (Math.abs(result.toSeaKm3 - toSea) < 1) break
    toSea = result.toSeaKm3
  }

  const { lakes, toSeaKm3 } = result
  const count = lakes.reduce((n, lake) => n + lake.cells.length, 0)
  const cells = new Int32Array(count)
  const levels = new Int16Array(count)
  const depths = new Float32Array(count)
  const list: LakeShape[] = []
  const totals = { km3: 0, areaKm2: 0, belowSeaKm2: 0, deepest: 0, toSeaKm3, largest: null as Omit<Lake, 'cells'> | null }
  let n = 0
  for (const { cells: under, ...lake } of lakes) {
    totals.km3 += lake.km3
    totals.areaKm2 += lake.areaKm2
    totals.deepest = Math.max(totals.deepest, lake.level - ground[lake.bottom])
    if (lake.km3 > (totals.largest?.km3 ?? 0)) totals.largest = lake
    list.push({ start: n, level: lake.level, bottom: lake.bottom })
    under.sort((a, b) => ground[a] - ground[b])
    for (const cell of under) {
      if (ground[cell] < level) totals.belowSeaKm2 += areas[Math.floor(cell / width)]
      cells[n] = cell
      depths[n] = lake.level - ground[cell]
      levels[n++] = Math.round(lake.level)
    }
  }
  return { cells, levels, depths, list, totals }
}

/** Solves the unmelted map, visiting cells from the lowest pass upward. */
export function spread({ data, width, from }: Spread): Int16Array<ArrayBuffer> {
  const reach = new Int16Array(data.length).fill(UNREACHED)
  // Cells waiting at each height, as linked lists. A cell joins only one.
  const heads = new Int32Array(KEYS).fill(-1)
  const next = new Int32Array(data.length)
  for (let n = 0; n < from.length; n++) {
    const i = from[n]
    reach[i] = data[i]
    next[i] = heads[data[i] - LOWEST]
    heads[data[i] - LOWEST] = i
  }
  const last = data.length - width
  for (let key = 0; key < KEYS; key++) {
    const level = key + LOWEST
    for (let i = heads[key]; i >= 0; i = heads[key]) {
      heads[key] = next[i]
      const col = i % width
      const west = col === 0 ? width - 1 : -1
      const east = col === width - 1 ? 1 - width : 1
      for (let row = i < width ? 0 : -width; row <= (i >= last ? 0 : width); row += width) {
        for (let k = 0; k < 3; k++) {
          const j = i + row + (k === 0 ? west : k === 1 ? 0 : east)
          if (reach[j] !== UNREACHED) continue
          const h = data[j]
          const at = h > level ? h : level
          reach[j] = at
          next[j] = heads[at - LOWEST]
          heads[at - LOWEST] = j
        }
      }
    }
  }
  return reach
}

/** Melting only lowers ground, so this only has to look for routes that got lower. */
function melt(data: Int16Array, width: number, unmelted: Int16Array, { rows, heights, changed }: Bands) {
  const height = data.length / width
  const reach = unmelted.slice()
  const south = height - rows
  const skip = (south - rows) * width
  const heightAt = (i: number) =>
    i < rows * width ? heights[i] : i >= south * width ? heights[i - skip] : data[i]

  const heads = new Int32Array(KEYS).fill(-1)
  let cells = new Int32Array(1 << 16)
  let next = new Int32Array(1 << 16)
  let used = 0
  const sooner: number[] = []
  const improve = (i: number, at: number) => {
    if (reach[i] === unmelted[i] && i >= rows * width && i < south * width) sooner.push(i)
    reach[i] = at
    if (used === cells.length) {
      const [a, b] = [new Int32Array(used * 2), new Int32Array(used * 2)]
      a.set(cells)
      b.set(next)
      ;[cells, next] = [a, b]
    }
    cells[used] = i
    next[used] = heads[at - LOWEST]
    heads[at - LOWEST] = used++
  }
  const last = data.length - width
  const around = (i: number, visit: (j: number) => void) => {
    const col = i % width
    const west = col === 0 ? width - 1 : -1
    const east = col === width - 1 ? 1 - width : 1
    for (let row = i < width ? 0 : -width; row <= (i >= last ? 0 : width); row += width) {
      visit(i + row + west)
      if (row !== 0) visit(i + row)
      visit(i + row + east)
    }
  }

  let lowest = UNREACHED
  const look = (j: number) => {
    if (reach[j] < lowest) lowest = reach[j]
  }
  for (const b of changed) {
    const i = b < rows * width ? b : b + skip
    const h = heights[b]
    if (h >= reach[i]) continue
    lowest = UNREACHED
    around(i, look)
    const at = Math.max(h, lowest)
    if (at < reach[i]) improve(i, at)
  }
  let level = 0
  const pass = (j: number) => {
    if (reach[j] <= level) return
    const at = Math.max(level, heightAt(j))
    if (at < reach[j]) improve(j, at)
  }
  for (let key = 0; key < KEYS; key++) {
    level = key + LOWEST
    while (heads[key] >= 0) {
      const n = heads[key]
      heads[key] = next[n]
      // Skip entries that a lower route has since replaced.
      if (reach[cells[n]] === level) around(cells[n], pass)
    }
  }
  return { reach, sooner: Int32Array.from(sooner) }
}
