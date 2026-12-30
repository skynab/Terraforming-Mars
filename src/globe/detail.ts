import {
  DataArrayTexture,
  DataTexture,
  NearestFilter,
  RedIntegerFormat,
  ShortType,
} from 'three'
import { MARS_RADIUS_M, inflate, type DetailEntry } from '../data/heightmap.ts'
import { craterFor, craterRadii, type Strike } from '../sim/crater.ts'
import { toTile, type LonLat } from './geo.ts'

/** Tiles kept in memory at once. */
export const LAYERS = 64
const PARALLEL = 6
const RETRY_MS = 30_000

interface Slot {
  key: number
  /** As downloaded, before craters smooth it out. */
  raw: Int16Array
  lastWanted: number
}

function asHeights<T extends DataTexture | DataArrayTexture>(texture: T): T {
  texture.format = RedIntegerFormat
  texture.type = ShortType
  texture.internalFormat = 'R16I'
  texture.minFilter = texture.magFilter = NearestFilter
  texture.unpackAlignment = 2
  texture.needsUpdate = true
  return texture
}

/**
 * Stand-ins for before any tiles exist. The shader needs whole-number textures
 * even when it does not read them; without these, browsers draw nothing.
 */
export const emptyTiles = () => ({
  index: asHeights(new DataTexture(new Int16Array([-1]), 1, 1)),
  tiles: asHeights(new DataArrayTexture(new Int16Array(1), 1, 1, 1)),
})

/** Loads close-up terrain for the places on screen and hands it to the shader. */
export class DetailTiles {
  readonly entry: DetailEntry
  readonly cols: number
  readonly rows: number
  readonly tiles: DataArrayTexture
  /** Which layer holds each tile, or -1. */
  readonly index: DataTexture
  private readonly side: number
  private readonly pixels: Int16Array<ArrayBuffer>
  private readonly layerOf: Int16Array<ArrayBuffer>
  private readonly slots: (Slot | null)[] = Array.from({ length: LAYERS }, () => null)
  private readonly loading = new Set<number>()
  private readonly failed = new Map<number, number>()
  private wanted: number[] = []
  private strikes: readonly Strike[] = []
  private clock = 0
  private readonly base: string
  private readonly onChange: () => void
  private readonly abort = new AbortController()

  constructor(entry: DetailEntry, base: string, onChange: () => void) {
    this.entry = entry
    this.base = base + entry.path
    this.onChange = onChange
    this.cols = entry.width / entry.tile
    this.rows = entry.height / entry.tile
    this.side = entry.tile + 1
    this.pixels = new Int16Array(this.side ** 2 * LAYERS)
    this.layerOf = new Int16Array(this.cols * this.rows).fill(-1)
    this.tiles = new DataArrayTexture(this.pixels, this.side, this.side, LAYERS)
    this.index = new DataTexture(this.layerOf, this.cols, this.rows)
    asHeights(this.tiles)
    asHeights(this.index)
  }

  get count() {
    return this.slots.reduce((n, s) => n + (s ? 1 : 0), 0)
  }

  /** Extra height at a place, or 0 where no tile is loaded. Same as closeUp() in shaders.ts. */
  sample(lon: number, lat: number): number {
    const { width, height, tile } = this.entry
    const x = (((lon / (2 * Math.PI) + 0.5) * width - 0.5) % width + width) % width
    const y = Math.min(height - 1, Math.max(0, (0.5 - lat / Math.PI) * height - 0.5))
    const [x0, y0] = [Math.min(width - 1, Math.floor(x)), Math.floor(y)]
    const [col, row] = [Math.floor(x0 / tile), Math.floor(y0 / tile)]
    const layer = this.layerOf[row * this.cols + col]
    if (layer < 0) return 0
    const { pixels, side } = this
    const i = layer * side * side + (y0 - row * tile) * side + (x0 - col * tile)
    const [fx, fy] = [x - x0, y - y0]
    const top = pixels[i] * (1 - fx) + pixels[i + 1] * fx
    const bottom = pixels[i + side] * (1 - fx) + pixels[i + side + 1] * fx
    return top * (1 - fy) + bottom * fy
  }

  keyAt({ lon, lat }: LonLat): number {
    const col = Math.floor((lon / (2 * Math.PI) + 0.5) * this.cols)
    const row = Math.floor((0.5 - lat / Math.PI) * this.rows)
    return (
      Math.min(this.rows - 1, Math.max(0, row)) * this.cols + (((col % this.cols) + this.cols) % this.cols)
    )
  }

  /** Asks for tiles, most important first. */
  want(keys: number[]) {
    this.wanted = keys.slice(0, LAYERS)
    this.clock++
    for (const slot of this.slots) if (slot && this.wanted.includes(slot.key)) slot.lastWanted = this.clock
    this.loadNext()
  }

  /** Smooths away old detail inside craters, as the strikes did to the main map. */
  setStrikes(strikes: readonly Strike[]) {
    this.strikes = strikes
    this.slots.forEach((slot, layer) => slot && this.write(layer, slot))
  }

  dispose() {
    this.abort.abort()
    this.tiles.dispose()
    this.index.dispose()
  }

  private loadNext() {
    for (const key of this.wanted) {
      if (this.loading.size >= PARALLEL) return
      if (this.layerOf[key] >= 0 || this.loading.has(key)) continue
      if (performance.now() < (this.failed.get(key) ?? 0)) continue
      void this.load(key)
    }
  }

  private async load(key: number) {
    this.loading.add(key)
    try {
      const file = `${this.base}${Math.floor(key / this.cols)}-${key % this.cols}.hgt`
      const res = await fetch(file, { signal: this.abort.signal })
      if (!res.ok) throw new Error(`Could not load ${file}`)
      const raw = await inflate(await res.arrayBuffer(), this.side)
      if (raw.length !== this.side ** 2) throw new Error(`Unexpected size: ${file}`)
      if (!this.abort.signal.aborted) this.store(key, raw)
    } catch {
      // The main map still shows this place, so a missing tile is not an error.
      this.failed.set(key, performance.now() + RETRY_MS)
    }
    this.loading.delete(key)
    if (!this.abort.signal.aborted) this.loadNext()
  }

  private store(key: number, raw: Int16Array) {
    let layer = this.slots.indexOf(null)
    if (layer < 0) {
      // Replace the tile that has gone unseen the longest.
      layer = this.slots.reduce((a, s, i) => (s!.lastWanted < this.slots[a]!.lastWanted ? i : a), 0)
      if (this.slots[layer]!.lastWanted === this.clock) return
      this.layerOf[this.slots[layer]!.key] = -1
    }
    const slot = { key, raw, lastWanted: this.clock }
    this.slots[layer] = slot
    this.layerOf[key] = layer
    this.write(layer, slot)
    this.index.needsUpdate = true
    this.onChange()
  }

  private write(layer: number, { key, raw }: Slot) {
    const { side, pixels, cols } = this
    const { width, height, tile } = this.entry
    const start = layer * side * side
    pixels.set(raw, start)
    const place = (i: number): LonLat => ({
      lon: (((key % cols) * tile + (i % side) + 0.5) / width - 0.5) * 2 * Math.PI,
      lat: (0.5 - (Math.floor(key / cols) * tile + Math.floor(i / side) + 0.5) / height) * Math.PI,
    })
    const middle = place((side * side - 1) / 2)
    const corner = Math.hypot(tile / width, tile / height / 2) * Math.PI
    for (const strike of this.strikes) {
      const radius = (craterFor(strike).diameter / MARS_RADIUS_M) * 0.7
      const away = toTile(strike, middle)
      if (Math.hypot(away.u, away.v) > radius + corner) continue
      const radii = craterRadii(strike)
      for (let i = 0; i < raw.length; i++) {
        const { u, v } = toTile(strike, place(i))
        const x = radii(u, v)
        if (x < 1) pixels[start + i] *= x ** 6
      }
    }
    this.tiles.addLayerUpdate(layer)
    this.tiles.needsUpdate = true
  }
}
