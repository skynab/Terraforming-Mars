/**
 * Estimates how thick the polar ice is and saves it next to the heightmaps.
 * Runs as part of `npm run data`; needs the finished heightmaps.
 *
 * There is no simple global ice-thickness file, so this works from the terrain:
 * find the raised cap around each pole, bridge the ground underneath smoothly
 * from its surroundings, and scale the result to volumes measured by radar.
 * The total volumes are therefore published values; the local detail is not.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { encodeHeights } from '../src/data/codec.ts'
import { inflateHeightmap, type HeightmapManifest } from '../src/data/heightmap.ts'
import { DEG, fromTile, toTile } from '../src/globe/geo.ts'
import { ICE_BAND_DEG } from '../src/sim/map.ts'
import { cellAreaKm2 } from '../src/sim/planet.ts'

const DIR = 'public/data'
const N = 512
const HALF = ICE_BAND_DEG * DEG
const CELL = (2 * HALF) / N

interface Cap {
  lat: number
  /** Everything farther than this many degrees from the pole is bare ground. */
  reach: number
  volumeKm3: number
  /** Metres the surface must rise above the ground to count as ice. */
  rise(lon: number, colat: number): number
}

const caps: Cap[] = [
  {
    // Layered deposits without the sandy basal unit: Putzig et al. 2009.
    lat: 90 * DEG,
    reach: 11.5,
    volumeKm3: 821_000,
    // Near 180° lies Olympia Undae, a low lobe of dunes rather than cap ice.
    rise: (lon) => (Math.abs(lon) > 120 ? 650 : 100),
  },
  {
    // Plaut et al. 2007.
    lat: -90 * DEG,
    reach: 19,
    volumeKm3: 1_600_000,
    // Two sectors where rugged highlands run up against the cap.
    rise: (lon, colat) =>
      (Math.abs(lon) < 60 && colat > 7) || (lon > -110 && lon < -45 && colat > 9.5) ? Infinity : 250,
  },
]

/** Smoothly fills the masked cells from the height of the cells around them. */
function bridge(heights: Float64Array, mask: Uint8Array): Float64Array {
  const out = heights.slice()
  let sum = 0
  let count = 0
  for (let i = 0; i < out.length; i++) if (!mask[i]) (sum += out[i]), count++
  for (let i = 0; i < out.length; i++) if (mask[i]) out[i] = sum / count
  for (let pass = 0; pass < 1500; pass++) {
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x
        if (!mask[i]) continue
        out[i] += 1.97 * ((out[i - 1] + out[i + 1] + out[i - N] + out[i + N]) / 4 - out[i])
      }
    }
  }
  return out
}

/** Cells of the mask connected to the pole. */
function connected(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(N * N)
  const queue = [(N / 2) * N + N / 2]
  out[queue[0]] = 1
  while (queue.length) {
    const i = queue.pop()!
    for (const j of [i - 1, i + 1, i - N, i + N]) {
      if (mask[j] && !out[j]) {
        out[j] = 1
        queue.push(j)
      }
    }
  }
  return out
}

/** Grows (value 1) or shrinks (value 0) a mask by a round brush. */
function spread(mask: Uint8Array, radius: number, value: 0 | 1): Uint8Array {
  const out = mask.slice()
  for (let y = radius; y < N - radius; y++) {
    for (let x = radius; x < N - radius; x++) {
      if (mask[y * N + x] !== value) continue
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy <= radius * radius) out[(y + dy) * N + x + dx] = value
        }
      }
    }
  }
  return out
}

function capThickness(cap: Cap, sample: (lon: number, lat: number) => number): Float64Array {
  const heights = new Float64Array(N * N)
  const rise = new Float64Array(N * N)
  let mask: Uint8Array = new Uint8Array(N * N)
  for (let i = 0; i < N * N; i++) {
    const u = ((i % N) + 0.5) * CELL - HALF
    const v = HALF - (Math.floor(i / N) + 0.5) * CELL
    const { lon, lat } = fromTile({ lon: 0, lat: cap.lat }, u, v)
    const colat = Math.hypot(u, v) / DEG
    heights[i] = sample(lon, lat)
    rise[i] = cap.rise(lon / DEG, colat)
    mask[i] = colat < cap.reach ? 1 : 0
  }
  const candidates = mask
  for (let pass = 0; pass < 2; pass++) {
    const bed = bridge(heights, mask)
    const raised = candidates.map((c, i) => (c && heights[i] > bed[i] + rise[i] ? 1 : 0))
    // Cut thin links to nearby hills, then restore the cap's own fine edges.
    const core = connected(spread(raised, 5, 0))
    const regrown = spread(core, 7, 1)
    mask = connected(raised.map((r, i) => r & regrown[i]))
  }
  const bed = bridge(heights, mask)
  return heights.map((h, i) => (mask[i] ? Math.max(0, h - bed[i]) : 0))
}

const manifest: HeightmapManifest = JSON.parse(await readFile(`${DIR}/manifest.json`, 'utf8'))
const finest = manifest.levels[manifest.levels.length - 1]
const map = await inflateHeightmap(new Uint8Array(await readFile(`${DIR}/${finest.file}`)), finest)
const thickness = caps.map((cap) => capThickness(cap, (lon, lat) => map.sample(lon, lat)))

for (const level of manifest.levels) {
  const { width, height } = level
  const rows = (height * ICE_BAND_DEG) / 180
  const out = new Int16Array(width * rows * 2)
  caps.forEach((cap, c) => {
    const values = new Float64Array(width * rows)
    let volume = 0
    for (let r = 0; r < rows; r++) {
      const mapRow = c === 0 ? r : height - rows + r
      const lat = Math.PI / 2 - ((mapRow + 0.5) / height) * Math.PI
      for (let x = 0; x < width; x++) {
        const lon = ((x + 0.5) / width) * Math.PI * 2 - Math.PI
        const { u, v } = toTile({ lon: 0, lat: cap.lat }, { lon, lat })
        const px = (u + HALF) / CELL - 0.5
        const py = (HALF - v) / CELL - 0.5
        const x0 = Math.floor(px)
        const y0 = Math.floor(py)
        const at = (i: number, j: number) =>
          i < 0 || j < 0 || i >= N || j >= N ? 0 : thickness[c][j * N + i]
        const top = at(x0, y0) * (x0 + 1 - px) + at(x0 + 1, y0) * (px - x0)
        const bottom = at(x0, y0 + 1) * (x0 + 1 - px) + at(x0 + 1, y0 + 1) * (px - x0)
        const t = top * (y0 + 1 - py) + bottom * (py - y0)
        values[r * width + x] = t
        volume += (t / 1000) * cellAreaKm2(width, height, mapRow)
      }
    }
    const scale = cap.volumeKm3 / volume
    let max = 0
    for (let i = 0; i < values.length; i++) {
      const t = Math.round(values[i] * scale)
      out[c * rows * width + i] = t
      max = Math.max(max, t)
    }
    console.log(
      `${c ? 'south' : 'north'} ${width}: raw ${Math.round(volume)} km3, scale ${scale.toFixed(2)}, thickest ${max} m`,
    )
  })
  level.ice = `ice-${width}.hgt`
  const gz = gzipSync(encodeHeights(out, width), { level: 9 })
  await writeFile(`${DIR}/${level.ice}`, gz)
  console.log(`${level.ice}: ${(gz.length / 1e6).toFixed(2)} MB`)
}
await writeFile(`${DIR}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n')
