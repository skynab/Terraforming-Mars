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
