/**
 * Shrinks the USGS MOLA elevation map into the small files the site loads.
 *
 *   npm run data [-- path/to/Mars_MGS_MOLA_DEM_mosaic_global_463m.tif]
 *
 * Source: https://astrogeology.usgs.gov/search/map/mars_mgs_mola_dem_463m
 */
import { mkdir, open, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { fromFile } from 'geotiff'
import { encodeHeights } from '../src/data/codec.ts'
import type { HeightmapEntry, HeightmapManifest } from '../src/data/heightmap.ts'

const SOURCE = process.argv[2] ?? 'data/raw/Mars_MGS_MOLA_DEM_mosaic_global_463m.tif'
const OUT = 'public/data'
/** Source pixels averaged per pixel of the detailed map. */
const FINE = 10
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
  sum: new Float64Array(w * h),
  count: new Uint32Array(w * h),
})
const fine = makeLevel(width / FINE, height / FINE)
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
    let o = Math.floor(r / FINE) * fine.w
    for (let c = 0; c < fine.w; c++, o++) {
      for (let k = 0; k < FINE; k++) {
        const v = band[i++]
        if (v === nodata) continue
        fine.sum[o] += v
        fine.count[o]++
      }
    }
  }
}
await source.close()
for (let i = 0; i < fine.sum.length; i++) {
  const col = Math.floor((i % fine.w) / COARSE)
  const o = Math.floor(i / fine.w / COARSE) * coarse.w + col
  coarse.sum[o] += fine.sum[i]
  coarse.count[o] += fine.count[i]
}

await mkdir(OUT, { recursive: true })
const entries: HeightmapEntry[] = []
for (const { w, h, sum, count } of [coarse, fine]) {
  const heights = new Int16Array(w * h)
  for (let i = 0; i < heights.length; i++) {
    if (count[i] === 0) throw new Error(`No data for output pixel ${i}`)
    heights[i] = Math.round(sum[i] / count[i])
  }
  // Not named .gz, so servers do not add a Content-Encoding header of their own.
  const file = `mola-${w}.hgt`
  const gz = gzipSync(encodeHeights(heights, w), { level: 9 })
  await writeFile(`${OUT}/${file}`, gz)
  entries.push({ file, width: w, height: h })
  console.log(`${file}: ${w}x${h}, ${(gz.length / 1e6).toFixed(1)} MB`)
}
const manifest: HeightmapManifest = {
  source: 'USGS Astrogeology / NASA MGS MOLA DEM 463m',
  levels: entries,
}
await writeFile(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n')
await tiff.close()
