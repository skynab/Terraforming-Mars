/**
 * Rivers. Rain and melted snow run downhill into hollows. Each hollow fills
 * until as much evaporates from its lake as runs in. If it is full before that,
 * the rest spills over and flows on, until it reaches standing water or a
 * hollow that can hold it.
 */
import { asIfWarmer, drynessAt, type Colonies } from './colony.ts'
import { temperatureAt, type Climate } from './climate.ts'
import { Heap } from './lakes.ts'
import { ICY } from './seasons.ts'
import { classOf } from './vapor.ts'

const SECONDS_PER_YEAR = 3.15576e7
/** Smallest river that is drawn, in cubic metres a second. */
export const SMALLEST_RIVER = 10
/** Sizes per tenfold increase in flow. Sizes run from 1 to 31. */
export const SIZES = 6
/** Cubic metres a second from a metre of water a year on a square kilometre. */
export const FLOW = 1e6 / SECONDS_PER_YEAR

/** The river leaving each cell: 0, or its size, then the neighbour it runs to, then where in the cell it starts. */
export const pack = (size: number, way: number, corner: number) => (size << 5) | (way << 2) | corner
export const sizeOf = (flow: number) =>
  flow < SMALLEST_RIVER ? 0 : Math.min(31, 1 + Math.floor(SIZES * Math.log10(flow / SMALLEST_RIVER)))

/** The least flow of a river of this size. */
export const flowOf = (size: number) => SMALLEST_RIVER * 10 ** ((size - 1) / SIZES)

/** Steps to the eight neighbours, in the order that `way` counts them. */
export const STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const

export interface Basin {
  /** Ground heights in metres, by row from the north. Columns wrap around. */
  heights: Int16Array
  width: number
  /** Area of a cell in each row, in km². */
  areas: Float64Array
  /** 1 where there is already a sea or lake to run into. */
  water: Uint8Array
  /** Water running off each cell, in metres a year. */
  runoff: Float32Array
  /** What a lake there would lose to the air beyond what falls on it, in metres a year. */
  loss: Float32Array
}

export interface Flows {
  /** The cell that each one drains to. Itself where water stops. */
  next: Int32Array
  /** Water leaving each cell, in cubic metres a second. */
  flow: Float32Array
  /** All the runoff, and the part that gets to standing water. */
  runoff: number
  toWater: number
}

interface Pool {
  id: number
  level: number
  /** Water running in, less any that spilled, and what its lake loses. */
  inflow: number
  loss: number
  brim: number
  /** Where it spills to, or -1 while it holds everything. */
  out: number
  cells: number[]
  shore: Heap
  joined: Pool | null
}

export function drain({ heights, width, areas, water, runoff, loss }: Basin): Flows {
  const n = heights.length
  const rows = n / width
  const next = new Int32Array(n).fill(-1)
  const near = new Int32Array(8)
  const look = (i: number) => {
    const col = i % width
    const west = i + (col === 0 ? width - 1 : -1)
    const east = i + (col === width - 1 ? 1 - width : 1)
    near[0] = west
    near[1] = east
    let count = 2
    if (i >= width) {
      near[count++] = west - width
      near[count++] = i - width
      near[count++] = east - width
    }
    if (i < n - width) {
      near[count++] = west + width
      near[count++] = i + width
      near[count++] = east + width
    }
    return count
  }

  // The steepest way down from each cell. Cells narrow toward the poles.
  for (let row = 0; row < rows; row++) {
    const across = 1 / Math.max(0.02, Math.cos((0.5 - (row + 0.5) / rows) * Math.PI))
    const [up, down] = [row === 0 ? 0 : -width, row === rows - 1 ? 0 : width]
    const corner = across / Math.hypot(1, across)
    for (let col = 0; col < width; col++) {
      const i = row * width + col
      if (water[i]) {
        next[i] = i
        continue
      }
      const h = heights[i]
      const west = i + (col === 0 ? width - 1 : -1)
      const east = i + (col === width - 1 ? 1 - width : 1)
      let best = 0
      let to = -1
      let s = (h - heights[west]) * across
      if (s > best) (best = s), (to = west)
      s = (h - heights[east]) * across
      if (s > best) (best = s), (to = east)
      for (const v of [up, down]) {
        if (v === 0) continue
        s = h - heights[i + v]
        if (s > best) (best = s), (to = i + v)
        s = (h - heights[west + v]) * corner
        if (s > best) (best = s), (to = west + v)
        s = (h - heights[east + v]) * corner
        if (s > best) (best = s), (to = east + v)
      }
      next[i] = to
    }
  }

  // Water crosses level ground toward the nearest way down.
  const queue = new Int32Array(n)
  let end = 0
  const crossLevel = (from: number) => {
    for (let q = from; q < end; q++) {
      const i = queue[q]
      const count = look(i)
      for (let k = 0; k < count; k++) {
        const j = near[k]
        if (next[j] !== -1 || heights[j] !== heights[i]) continue
        next[j] = i
        queue[end++] = j
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (next[i] !== -1) continue
    const count = look(i)
    for (let k = 0; k < count; k++) {
      const j = near[k]
      if (next[j] < 0 || heights[j] !== heights[i] || (!water[j] && heights[next[j]] >= heights[j])) continue
      next[i] = -2 - j
      queue[end++] = i
      break
    }
  }
  for (let q = 0; q < end; q++) next[queue[q]] = -2 - next[queue[q]]
  crossLevel(0)
  // What is left is the bottom of a hollow: each level floor gets one lowest cell.
  const pits: number[] = []
  for (let i = 0; i < n; i++) {
    if (next[i] !== -1) continue
    next[i] = i
    pits.push(i)
    const from = end
    queue[end++] = i
    crossLevel(from)
  }

  const flow = new Float32Array(n)
  const order = queue
  const waiting = new Uint8Array(n)
  /** Adds up everything upstream of each cell. `lost` is taken out as water leaves a cell. */
  const gather = (lost: Map<number, number>) => {
    waiting.fill(0)
    for (let i = 0; i < n; i++) if (next[i] !== i) waiting[next[i]]++
    let tail = 0
    for (let row = 0, i = 0; row < rows; row++) {
      const share = areas[row] * FLOW
      for (let col = 0; col < width; col++, i++) {
        flow[i] = water[i] ? 0 : runoff[i] * share
        if (waiting[i] === 0) order[tail++] = i
      }
    }
    for (let q = 0; q < tail; q++) {
      const i = order[q]
      const to = next[i]
      if (to === i) continue
      const taken = lost.get(i)
      if (taken !== undefined) flow[i] = Math.max(0, flow[i] - taken)
      flow[to] += flow[i]
      if (--waiting[to] === 0) order[tail++] = to
    }
    return tail
  }
  gather(new Map())

  const endOf = (i: number) => {
    while (next[i] !== i) i = next[i]
    return i
  }
  const pools: Pool[] = []
  const covers = new Int32Array(n)
  const shores = new Int32Array(n)
  const find = (cell: number) => {
    let pool: Pool | null = covers[cell] === 0 ? null : pools[covers[cell] - 1]
    while (pool?.joined) pool = pool.joined
    return pool
  }
  const add = (pool: Pool, cell: number) => {
    covers[cell] = pool.id
    pool.cells.push(cell)
    pool.brim = cell
    pool.level = Math.max(pool.level, heights[cell])
    pool.loss += Math.max(1e-3, loss[cell]) * areas[Math.floor(cell / width)] * FLOW
    const count = look(cell)
    for (let k = 0; k < count; k++) {
      const j = near[k]
      if (shores[j] === pool.id || find(j) === pool) continue
      shores[j] = pool.id
      pool.shore.push(heights[j], j)
    }
  }
  const pour = (at: number, amount: number) => {
    let left = amount
    let bottom = at
    while (left > 0 && !water[bottom]) {
      let pool: Pool = find(bottom) ?? { id: pools.length + 1, level: heights[bottom], inflow: 0, loss: 0, brim: bottom, out: -1, cells: [], shore: new Heap(), joined: null }
      if (pool.cells.length === 0) {
        pools.push(pool)
        add(pool, bottom)
      }
      pool.inflow += left
      left = 0
      while (pool.inflow > pool.loss) {
        const shore: Heap = pool.shore
        if (shore.size === 0) break
        const cell = shore.cell
        const other: Pool | null = find(cell)
        if (other === pool) {
          shore.pop()
          continue
        }
        const height = Math.max(heights[cell], other?.level ?? -Infinity)
        if (height > shore.height) {
          shore.pop()
          shore.push(height, cell)
          continue
        }
        if (height < pool.level || water[cell]) {
          // Full, so the rest runs on from here.
          left = pool.inflow - pool.loss
          pool.inflow = pool.loss
          pool.out = cell
          bottom = other ? other.cells[0] : endOf(cell)
          break
        }
        if (!other) {
          shore.pop()
          add(pool, cell)
          continue
        }
        const [big, small]: [Pool, Pool] = pool.cells.length >= other.cells.length ? [pool, other] : [other, pool]
        small.joined = big
        big.inflow += small.inflow
        big.loss += small.loss
        big.level = Math.max(big.level, small.level)
        big.out = -1
        for (const c of small.cells) big.cells.push(c)
        big.shore.pushAll(small.shore)
        small.cells = []
        pool = big
      }
    }
  }
  for (const pit of pits) if (flow[pit] > 0) pour(pit, flow[pit])

  // Inside a hollow that spills over, water runs along the lowest way to the outlet.
  const lost = new Map<number, number>()
  const seen = shores.fill(0)
  for (const pool of pools) {
    if (pool.joined || pool.out < 0) continue
    // The outlet is a cell of the lake beside the place it spills to.
    const count = look(pool.out)
    let brim = -1
    for (let k = 0; k < count; k++) {
      if (find(near[k]) === pool && (brim < 0 || heights[near[k]] < heights[brim])) brim = near[k]
    }
    const heap = new Heap()
    next[brim] = pool.out
    lost.set(brim, pool.loss)
    seen[brim] = 1
    heap.push(heights[brim], brim)
    while (heap.size > 0) {
      const i = heap.cell
      heap.pop()
      const around = look(i)
      for (let k = 0; k < around; k++) {
        const j = near[k]
        if (seen[j] || find(j) !== pool) continue
        seen[j] = 1
        next[j] = i
        heap.push(heights[j], j)
      }
    }
  }
  const done = gather(lost)
  if (done !== n) throw new Error('Rivers run in circles')

  let total = 0
  let toWater = 0
  for (let row = 0, i = 0; row < rows; row++) {
    for (let col = 0; col < width; col++, i++) {
      if (water[i]) toWater += flow[i]
      else total += runoff[i] * areas[row] * FLOW
    }
  }
  return { next, flow, runoff: total, toWater }
}

/** Where water runs off, by latitude and yearly average temperature, as in vapor.ts. */
export interface Melting {
  climate: Climate
  runoff: Float64Array
  loss: Float64Array
}

export interface RiverTask extends Pick<Basin, 'heights' | 'width' | 'areas' | 'water'> {
  /** Which quarter of its cell each height was taken from. */
  corners: Uint8Array
  /** The same runoff and lake loss everywhere, or a table. In metres a year. */
  rain: { runoff: number; loss: number } | Melting
  /** Colonies that dry the air, so that less falls around them. */
  colonies: Colonies | null
}

export interface RiverFacts {
  /** Water that runs off the land in a year, in km³. */
  runoffKm3: number
  /** Share of it that reaches the sea or a lake. The rest dries up in hollows. */
  reaches: number
  /** The largest river, where it carries the most water. */
  largest: { lon: number; lat: number; flow: number } | null
  /** Share of all cells with a river of each size or larger. */
  shares: Float32Array
}

export interface Rivers {
  /** One packed number for each cell, for drawing close up. */
  cells: Uint16Array
  /** Sizes only, then the largest size in each 2 by 2 cells, and so on, for drawing from afar. */
  sizes: Uint8Array
  facts: RiverFacts
}

/** Width and height of each step of `sizes`. */
export function sizeSteps(width: number, height: number) {
  const steps = [{ width, height, start: 0 }]
  for (let last = steps[0]; last.width > 1 || last.height > 1; ) {
    last = {
      width: Math.max(1, last.width >> 1),
      height: Math.max(1, last.height >> 1),
      start: last.start + last.width * last.height,
    }
    steps.push(last)
  }
  return steps
}

export function solveRivers({ heights, width, areas, water, corners, rain, colonies }: RiverTask): Rivers {
  const n = heights.length
  const height = n / width
  const runoff = new Float32Array(n)
  const loss = new Float32Array(n)
  const dryness = (lat: number, col: number) =>
    colonies ? drynessAt(colonies, { lat, lon: ((col + 0.5) / width - 0.5) * 2 * Math.PI }) : 0
  if ('climate' in rain) {
    for (let row = 0, i = 0; row < height; row++) {
      const lat = (0.5 - (row + 0.5) / height) * Math.PI
      for (let col = 0; col < width; col++, i++) {
        const temperature = temperatureAt(rain.climate, lat, heights[i], ICY)
        const k = classOf({ lat, temperature })
        const dry = dryness(lat, col)
        // Snow falls less, and what does fall is all that can melt.
        runoff[i] = dry === 0 ? rain.runoff[k] : Math.min(rain.runoff[k], rain.runoff[classOf({ lat, temperature: asIfWarmer(temperature, dry) })])
        loss[i] = rain.loss[k]
      }
    }
  } else {
    runoff.fill(rain.runoff)
    if (colonies) {
      for (let row = 0, i = 0; row < height; row++) {
        const lat = (0.5 - (row + 0.5) / height) * Math.PI
        for (let col = 0; col < width; col++, i++) runoff[i] *= 1 - dryness(lat, col)
      }
    }
    loss.fill(rain.loss)
  }
  const { next, flow, runoff: total, toWater } = drain({ heights, width, areas, water, runoff, loss })

  const steps = sizeSteps(width, height)
  const cells = new Uint16Array(n)
  const sizes = new Uint8Array(steps[steps.length - 1].start + 1)
  const shares = new Float32Array(33)
  let largest = -1
  for (let i = 0; i < n; i++) {
    if (water[i]) continue
    const size = sizeOf(flow[i])
    if (size === 0) continue
    shares[size]++
    if (largest < 0 || flow[i] > flow[largest]) largest = i
    if (next[i] === i) continue
    const down = Math.floor(next[i] / width) - Math.floor(i / width)
    let east = (next[i] % width) - (i % width)
    if (Math.abs(east) > 1) east = -Math.sign(east)
    const way = STEPS.findIndex(([x, y]) => x === east && y === down)
    cells[i] = pack(size, way, corners[i])
    sizes[i] = size
  }
  // Cells without a river still say where one that ends there is heading.
  for (let i = 0; i < n; i++) if (cells[i] === 0) cells[i] = corners[i]
  for (let size = 31; size > 0; size--) shares[size] += shares[size + 1]
  for (let k = 1; k < steps.length; k++) {
    const [from, to] = [steps[k - 1], steps[k]]
    for (let row = 0; row < to.height; row++) {
      for (let col = 0; col < to.width; col++) {
        let most = 0
        for (let q = 0; q < 4; q++) {
          const r = Math.min(from.height - 1, row * 2 + (q >> 1))
          const c = Math.min(from.width - 1, col * 2 + (q & 1))
          most = Math.max(most, sizes[from.start + r * from.width + c])
        }
        sizes[to.start + row * to.width + col] = most
      }
    }
  }
  return {
    cells,
    sizes,
    facts: {
      runoffKm3: (total * SECONDS_PER_YEAR) / 1e9,
      reaches: total > 0 ? toWater / total : 0,
      largest: largest < 0 ? null : {
        lon: (((largest % width) + 0.5) / width - 0.5) * 2 * Math.PI,
        lat: (0.5 - (Math.floor(largest / width) + 0.5) / height) * Math.PI,
        flow: flow[largest],
      },
      shares: shares.map((count) => count / n),
    },
  }
}
