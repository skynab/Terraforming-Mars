/**
 * Shrinks the USGS MOLA elevation map into the small files the site loads.
 *
 *   npm run data [-- path/to/Mars_MGS_MOLA_DEM_mosaic_global_463m.tif]
 *
 * Source: https://astrogeology.usgs.gov/search/map/mars_mgs_mola_dem_463m
 */
import { mkdir, open, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gzip, gzipSync } from 'node:zlib'
import { fromFile } from 'geotiff'
import { encodeHeights } from '../src/data/codec.ts'
import {
  Heightmap,
  type DetailEntry,
  type HeightmapEntry,
  type HeightmapManifest,
} from '../src/data/heightmap.ts'

const SOURCE = process.argv[2] ?? 'data/raw/Mars_MGS_MOLA_DEM_mosaic_global_463m.tif'
const OUT = 'public/data'
/** Source pixels averaged per pixel of the close-up tiles. */
const CLOSE = 5
/** Close-up pixels combined per pixel of the detailed map. */
const FINE = 2
/** Pixels along each side of a close-up tile. */
const TILE = 256
/** Detailed pixels combined per pixel of the quick-loading map. */
const COARSE = 4

const tiff = await fromFile(SOURCE)
const image = await tiff.getImage()
const width = image.getWidth()
const height = image.getHeight()
const nodata = image.getGDALNoData()
console.log(`Source ${width}x${height}, bounds ${image.getBoundingBox()}, nodata ${nodata}`)
if (width !== 46080 || height !== 23040) throw new Error('Unexpected source size')

// The file is uncompressed with one row per strip, so rows can be read straight
// from disk. That is many times faster than decoding through the TIFF library.
const rowBytes = width * 2
const directory = image.fileDirectory
const offsets = Array.from((await directory.loadValue('StripOffsets')) as ArrayLike<number>, Number)
const stride = offsets[1] - offsets[0]
const simple =
  image.littleEndian &&
  directory.getValue('Compression') === 1 &&
  image.getBitsPerSample() === 16 &&
  image.getSampleFormat() === 2 &&
  offsets.length === height &&
  offsets.every((o, i) => o === offsets[0] + i * stride) &&
  stride === rowBytes
if (!simple) throw new Error('Unexpected source layout')

const makeLevel = (w: number, h: number) => ({
  w,
  h,
  sum: new Int32Array(w * h),
  count: new Int32Array(w * h),
})
const close = makeLevel(width / CLOSE, height / CLOSE)
const fine = makeLevel(close.w / FINE, close.h / FINE)
const coarse = makeLevel(fine.w / COARSE, fine.h / COARSE)

const ROWS = 160
const band = new Int16Array(ROWS * width)
const source = await open(SOURCE)
for (let y = 0; y < height; y += ROWS) {
  const bottom = Math.min(height, y + ROWS)
  const length = (bottom - y) * rowBytes
  const { bytesRead } = await source.read(band, 0, length, offsets[y])
  if (bytesRead !== length) throw new Error('Source file is incomplete')
  let i = 0
  for (let r = y; r < bottom; r++) {
    let o = Math.floor(r / CLOSE) * close.w
    for (let c = 0; c < close.w; c++, o++) {
      for (let k = 0; k < CLOSE; k++) {
        const v = band[i++]
        if (v === nodata) continue
        close.sum[o] += v
        close.count[o]++
      }
    }
  }
}
await source.close()
const combine = (from: typeof close, to: typeof close, factor: number) => {
  for (let i = 0; i < from.sum.length; i++) {
    const col = Math.floor((i % from.w) / factor)
    const o = Math.floor(i / from.w / factor) * to.w + col
    to.sum[o] += from.sum[i]
    to.count[o] += from.count[i]
  }
}
combine(close, fine, FINE)
combine(fine, coarse, COARSE)

await mkdir(OUT, { recursive: true })
const entries: HeightmapEntry[] = []
let base: Heightmap
for (const { w, h, sum, count } of [coarse, fine]) {
  const heights = new Int16Array(w * h)
  for (let i = 0; i < heights.length; i++) {
    if (count[i] === 0) throw new Error(`No data for output pixel ${i}`)
    heights[i] = Math.round(sum[i] / count[i])
  }
  base = new Heightmap(heights, w, h)
  // Not named .gz, so servers do not add a Content-Encoding header of their own.
  const file = `mola-${w}.hgt`
  const gz = gzipSync(encodeHeights(heights, w), { level: 9 })
  await writeFile(`${OUT}/${file}`, gz)
  entries.push({ file, width: w, height: h })
  console.log(`${file}: ${w}x${h}, ${(gz.length / 1e6).toFixed(1)} MB`)
}

// Close-up tiles hold only the difference from the detailed map, which packs
// smaller and lets craters and ice keep working on the detailed map alone. Each
// repeats the first row and column of its neighbours, so it can be drawn alone.
const detail: DetailEntry = { path: 'tiles/', width: close.w, height: close.h, tile: TILE }
await rm(`${OUT}/tiles`, { recursive: true, force: true })
await mkdir(`${OUT}/tiles`)
const jobs: { file: string; data: Uint8Array }[] = []
for (let row = 0; row < close.h / TILE; row++) {
  for (let col = 0; col < close.w / TILE; col++) {
    const side = TILE + 1
    const out = new Int16Array(side * side)
    for (let i = 0; i < out.length; i++) {
      const x = (col * TILE + (i % side)) % close.w
      const y = Math.min(close.h - 1, row * TILE + Math.floor(i / side))
      const o = y * close.w + x
      if (close.count[o] === 0) continue
      const lon = ((x + 0.5) / close.w - 0.5) * 2 * Math.PI
      const lat = (0.5 - (y + 0.5) / close.h) * Math.PI
      out[i] = Math.round(close.sum[o] / close.count[o] - base!.sample(lon, lat))
    }
    jobs.push({ file: `${OUT}/tiles/${row}-${col}.hgt`, data: encodeHeights(out, side) })
  }
}
// Compression runs on several threads at once.
const pack = promisify(gzip)
const sizes = await Promise.all(
  jobs.map(async ({ file, data }) => {
    const gz = await pack(data, { level: 9 })
    await writeFile(file, gz)
    return gz.length
  }),
)
console.log(`${jobs.length} tiles, ${(sizes.reduce((a, b) => a + b) / 1e6).toFixed(1)} MB`)

const manifest: HeightmapManifest = {
  source: 'USGS Astrogeology / NASA MGS MOLA DEM 463m',
  levels: entries,
  detail,
}
await writeFile(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n')
await tiff.close()
