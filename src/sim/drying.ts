/** A lake that shrinks as its water evaporates. */
export class DryingLake {
  /** Metres that its surface has sunk so far. */
  drop = 0
  /** Height of the surface when full, in metres. */
  readonly level: number
  readonly lat: number
  /** Depth of the water over each cell when full, deepest first. */
  private readonly depths: Float32Array
  /** Total area, and area times depth, of the cells up to each one. */
  private readonly area: Float64Array
  private readonly bulk: Float64Array

  constructor(depths: Float32Array, areas: Float64Array, level: number, lat: number) {
    this.depths = depths
    this.level = level
    this.lat = lat
    this.area = new Float64Array(depths.length + 1)
    this.bulk = new Float64Array(depths.length + 1)
    for (let i = 0; i < depths.length; i++) {
      this.area[i + 1] = this.area[i] + areas[i]
      this.bulk[i + 1] = this.bulk[i] + areas[i] * depths[i]
    }
  }

  /** How many cells are still under water. */
  private wet() {
    let lo = 0
    let hi = this.depths.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.depths[mid] > this.drop) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  areaKm2() {
    return this.area[this.wet()]
  }

  km3() {
    const n = this.wet()
    return (this.bulk[n] - this.area[n] * this.drop) / 1000
  }

  /** Lowers the surface, and returns the water lost in km³. */
  lower(metres: number) {
    const before = this.km3()
    this.drop += metres
    return before - this.km3()
  }
}
