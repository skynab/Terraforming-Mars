import { Frustum, Sphere, Vector3 } from 'three'
import { place, type Surface } from './surface.ts'

/** Grid cells along each side of a terrain chunk. */
export const CHUNK_CELLS = 48
export const MAX_CHUNKS = 1500

export interface ChunkView {
  surface: Surface
  camera: Vector3
  frustum: Frustum
  /** Pixels covered by one radian at the centre of the screen. */
  pixelsPerRadian: number
  /** Largest allowed on-screen size of a grid cell, in pixels. */
  maxCellPixels: number
  /** Size of one data cell. Smaller grid cells would add no detail. */
  dataCell: number
  /** Lowest and highest drawn height. */
  low: number
  high: number
}

/**
 * Chooses the terrain chunks to draw: small ones close to the camera, large
 * ones far away. Near the poles, where meridians crowd together, chunks stay
 * wide in longitude so they do not become slivers. Writes
 * [west, south, width, height] per chunk; returns the count.
 */
export function selectChunks(view: ChunkView, out: Float32Array): number {
  const { surface, camera, frustum, low, high } = view
  const { curve } = surface
  const planetCentre = new Vector3(0, 0, -1)
  const toCamera = camera.clone().sub(planetCentre)
  const horizon =
    curve === 1
      ? Math.acos(Math.min(1, (1 + low) / toCamera.length())) + Math.acos((1 + low) / (1 + high))
      : Infinity
  const points = Array.from({ length: 9 }, () => new Vector3())
  const direction = new Vector3()
  const sphere = new Sphere()
  let count = 0

  const visit = (west: number, south: number, width: number, height: number) => {
    for (let i = 0; i < 9; i++) {
      place(curve, west + (width * (i % 3)) / 2, south + (height * Math.floor(i / 3)) / 2, 0, points[i])
    }
    const centre = points[4]
    let chord = 0
    for (const p of points) chord = Math.max(chord, centre.distanceTo(p))

    if (curve === 1) {
      const reach = 2 * Math.asin(Math.min(1, chord / 2))
      if (toCamera.angleTo(direction.copy(centre).sub(planetCentre)) - reach > horizon) return
    }
    sphere.center.copy(centre)
    sphere.radius = chord * (1 + high) + Math.max(high, -low)
    if (!frustum.intersectsSphere(sphere)) return

    const distance = Math.max(1e-4, camera.distanceTo(centre) - sphere.radius)
    // Longitude is squeezed least along the chunk's edge nearest the equator.
    const squeeze = Math.cos(Math.max(0, south, -(south + height)) * curve)
    const tooBig = (cell: number, stretch: number) =>
      cell > view.dataCell && ((cell * stretch) / distance) * view.pixelsPerRadian > view.maxCellPixels
    const wide = tooBig(width / CHUNK_CELLS, squeeze)
    const tall = tooBig(height / CHUNK_CELLS, 1)
    // Split a long chunk only across its length. That also brings its size and
    // distance closer to the truth, so the other way may not need splitting.
    const shape = (width * squeeze) / height
    const across = wide && (!tall || shape > 0.7) ? 2 : 1
    const along = tall && (!wide || shape < 1.4) ? 2 : 1
    if (across * along === 1) {
      if (count < MAX_CHUNKS) out.set([west, south, width, height], count++ * 4)
      return
    }
    const [w, h] = [width / across, height / along]
    for (let j = 0; j < along; j++) {
      for (let i = 0; i < across; i++) visit(west + i * w, south + j * h, w, h)
    }
  }

  for (const [west, south, size] of surface.roots) visit(west, south, size, size)
  return count
}
