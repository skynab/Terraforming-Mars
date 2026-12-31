/** Marks map cells without a lake. */
export const NO_LAKE = -32_768

/** Water poured onto one map cell, in cubic kilometres. */
export interface Pour {
  cell: number
  km3: number
}

export interface Lake {
  /** Height of the surface, in metres. */
  level: number
  km3: number
  areaKm2: number
  /** Its lowest cell. */
  bottom: number
  cells: number[]
}

export interface Lakes {
  lakes: Lake[]
  /** Water that ran all the way to the sea. */
  toSeaKm3: number
}

interface Pool extends Lake {
  /** Its place in the list of pools, counting from 1. */
  id: number
  /** Its highest covered cell, where it spills over once full. */
  brim: number
  /** Cells along the shore, as a heap with the lowest first. */
  shore: Heap
  /** The lake that this one became part of. */
  joined: Pool | null
}

/**
 * Pours water onto the ground and lets it run downhill. It fills each hollow to
 * its lowest outlet, spills over into the next, and stops when it runs out or
 * reaches the sea. Lakes that rise to meet each other become one.
 */
export function fillLakes(
  heights: Int16Array,
  width: number,
  areaOfRow: (row: number) => number,
  pours: Iterable<Pour>,
  isSea: (cell: number) => boolean,
): Lakes {
  const last = heights.length - width
  const near = new Int32Array(8)
  /** Fills `near` with the cells around one, and says how many there are. */
  const look = (i: number) => {
    const col = i % width
    const west = i + (col === 0 ? width - 1 : -1)
    const east = i + (col === width - 1 ? 1 - width : 1)
    let n = 0
    near[n++] = west
    near[n++] = east
    if (i >= width) {
      near[n++] = west - width
      near[n++] = i - width
      near[n++] = east - width
    }
    if (i < last) {
      near[n++] = west + width
      near[n++] = i + width
      near[n++] = east + width
    }
    return n
  }

  /** Where water on each cell ends up: 1 + the lowest cell, or 0 if not known yet. */
  const ends = new Grid(heights.length)
  const path: number[] = []
  const runDown = (from: number) => {
    let i = from
    path.length = 0
    while (ends.get(i) === 0) {
      path.push(i)
      let next = i
      if (!isSea(i)) {
        const n = look(i)
        for (let k = 0; k < n; k++) if (heights[near[k]] < heights[next]) next = near[k]
      }
      if (next === i) ends.set(i, i + 1)
      i = next
    }
    const end = ends.get(i)
    for (const p of path) ends.set(p, end)
    return end - 1
  }

  const pools: Pool[] = []
  /** The pool that covers each cell, and the last one with the cell on its shore. */
  const covers = new Grid(heights.length)
  const shores = new Grid(heights.length)
  const find = (cell: number) => {
    let pool: Pool | undefined = pools[covers.get(cell) - 1]
    while (pool?.joined) pool = pool.joined
    return pool
  }
  const add = (pool: Pool, cell: number) => {
    covers.set(cell, pool.id)
    pool.cells.push(cell)
    if (heights[cell] >= heights[pool.brim]) pool.brim = cell
    pool.areaKm2 += areaOfRow(Math.floor(cell / width))
    const n = look(cell)
    for (let k = 0; k < n; k++) {
      const j = near[k]
      if (shores.get(j) === pool.id || find(j) === pool) continue
      shores.set(j, pool.id)
      pool.shore.push(heights[j], j)
    }
  }
  const poolAt = (cell: number) => {
    const found = find(cell)
    if (found) return found
    const pool: Pool = {
      level: heights[cell], km3: 0, areaKm2: 0, bottom: cell, cells: [], shore: new Heap(), joined: null, id: pools.length + 1,
      brim: cell,
    }
    pools.push(pool)
    add(pool, cell)
    return pool
  }

  let toSeaKm3 = 0
  const pour = (cell: number, km3: number) => {
    let left = km3
    let end = runDown(cell)
    while (left > 0) {
      if (isSea(end)) {
        toSeaKm3 += left
        return
      }
      let pool = poolAt(end)
      for (;;) {
        const { shore } = pool
        if (shore.size === 0) {
          // The whole planet is under this one lake.
          pool.level += (left / pool.areaKm2) * 1000
          pool.km3 += left
          return
        }
        const next = shore.cell
        const other = find(next)
        if (other === pool) {
          shore.pop()
          continue
        }
        // A shore under another lake is as high as that lake's surface.
        const height = Math.max(heights[next], other?.level ?? -Infinity)
        if (height > shore.height) {
          shore.pop()
          shore.push(height, next)
          continue
        }
        if (height < pool.level) {
          // Full: the rest spills over, taking the steepest way down from the brim.
          let out = next
          const n = look(pool.brim)
          for (let k = 0; k < n; k++) if (heights[near[k]] < heights[out] && find(near[k]) !== pool) out = near[k]
          end = find(out)?.bottom ?? runDown(out)
          break
        }
        const room = (pool.areaKm2 * (height - pool.level)) / 1000
        if (room >= left) {
          pool.level += (left / pool.areaKm2) * 1000
          pool.km3 += left
          return
        }
        left -= room
        pool.km3 += room
        pool.level = height
        if (!other) {
          shore.pop()
          add(pool, next)
          continue
        }
        // Two lakes at the same height become one.
        const [big, small] = pool.cells.length >= other.cells.length ? [pool, other] : [other, pool]
        small.joined = big
        big.km3 += small.km3
        big.areaKm2 += small.areaKm2
        for (const c of small.cells) big.cells.push(c)
        if (heights[small.brim] > heights[big.brim]) big.brim = small.brim
        if (heights[small.bottom] < heights[big.bottom]) big.bottom = small.bottom
        big.shore.pushAll(small.shore)
        small.cells = []
        pool = big
      }
    }
  }

  // Water that ends up in the same hollow is poured in one go.
  const totals = new Map<number, number>()
  for (const { cell, km3 } of pours) {
    const end = runDown(cell)
    totals.set(end, (totals.get(end) ?? 0) + km3)
  }
  for (const [end, km3] of totals) pour(end, km3)
  return {
    lakes: pools
      .filter((p) => !p.joined && p.km3 > 0)
      .map(({ level, km3, areaKm2, bottom, cells }) => ({ level, km3, areaKm2, bottom, cells })),
    toSeaKm3,
  }
}

/** A number for every map cell, using memory only for the parts that are touched. */
class Grid {
  private readonly blocks: (Int32Array | undefined)[]

  constructor(size: number) {
    this.blocks = Array<undefined>((size >> 14) + 1).fill(undefined)
  }
  get(i: number) {
    const block = this.blocks[i >> 14]
    return block ? block[i & 16383] : 0
  }
  set(i: number, value: number) {
    const block = (this.blocks[i >> 14] ??= new Int32Array(16384))
    block[i & 16383] = value
  }
}

export class Heap {
  private readonly heights: number[] = []
  private readonly cells: number[] = []

  get size() {
    return this.cells.length
  }
  get height() {
    return this.heights[0]
  }
  get cell() {
    return this.cells[0]
  }

  push(height: number, cell: number) {
    const { heights, cells } = this
    let i = cells.length
    while (i > 0) {
      const up = (i - 1) >> 1
      if (heights[up] <= height) break
      heights[i] = heights[up]
      cells[i] = cells[up]
      i = up
    }
    heights[i] = height
    cells[i] = cell
  }

  pushAll(from: Heap) {
    for (let i = 0; i < from.cells.length; i++) this.push(from.heights[i], from.cells[i])
  }

  pop() {
    const { heights, cells } = this
    const height = heights.pop()!
    const cell = cells.pop()!
    const n = cells.length
    if (n === 0) return
    let i = 0
    for (;;) {
      let down = 2 * i + 1
      if (down >= n) break
      if (down + 1 < n && heights[down + 1] < heights[down]) down++
      if (heights[down] >= height) break
      heights[i] = heights[down]
      cells[i] = cells[down]
      i = down
    }
    heights[i] = height
    cells[i] = cell
  }
}
