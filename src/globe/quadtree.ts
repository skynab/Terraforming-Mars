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
 * ones far away. Writes [west, south, size, level] per chunk; returns the count.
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

  const visit = (west: number, south: number, size: number, level: number) => {
    for (let i = 0; i < 9; i++) {
      place(curve, west + (size * (i % 3)) / 2, south + (size * Math.floor(i / 3)) / 2, 0, points[i])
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

    const cell = size / CHUNK_CELLS
    const distance = Math.max(1e-4, camera.distanceTo(centre) - sphere.radius)
    if (cell > view.dataCell && (cell / distance) * view.pixelsPerRadian > view.maxCellPixels) {
      const half = size / 2
      visit(west, south, half, level + 1)
      visit(west + half, south, half, level + 1)
      visit(west, south + half, half, level + 1)
      visit(west + half, south + half, half, level + 1)
      return
    }
    if (count < MAX_CHUNKS) out.set([west, south, size, level], count++ * 4)
  }

  for (const [west, south, size] of surface.roots) visit(west, south, size, 0)
  return count
}
