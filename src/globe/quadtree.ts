import { Frustum, Sphere, Vector3 } from 'three'
import { toUnit } from './geo.ts'

/** Grid cells along each side of a terrain chunk. */
export const CHUNK_CELLS = 48
export const MAX_LEVEL = 6
export const MAX_CHUNKS = 1500

export interface ChunkView {
  camera: Vector3
  frustum: Frustum
  /** Pixels covered by one radian at the centre of the screen. */
  pixelsPerRadian: number
  /** Largest allowed on-screen size of a grid cell, in pixels. */
  maxCellPixels: number
  /** Lowest and highest drawn radius anywhere on the planet. */
  minRadius: number
  maxRadius: number
}

/**
 * Chooses the terrain chunks to draw: small ones close to the camera, large
 * ones far away. Writes [west, south, size, level] per chunk; returns the count.
 */
export function selectChunks(view: ChunkView, out: Float32Array): number {
  const { camera, frustum, minRadius, maxRadius } = view
  const camDist = camera.length()
  const camDir = camera.clone().divideScalar(camDist)
  const horizon =
    Math.acos(Math.min(1, minRadius / camDist)) + Math.acos(Math.min(1, minRadius / maxRadius))
  const centre = new Vector3()
  const corner = new Vector3()
  const sphere = new Sphere()
  let count = 0

  const visit = (west: number, south: number, size: number, level: number) => {
    toUnit(west + size / 2, south + size / 2, centre)
    // The chunk's farthest point from its centre is a corner or an edge middle.
    let angle = 0
    for (let i = 0; i <= 2; i++) {
      for (let j = 0; j <= 2; j++) {
        toUnit(west + (size * i) / 2, south + (size * j) / 2, corner)
        angle = Math.max(angle, centre.angleTo(corner))
      }
    }
    if (camDir.angleTo(centre) - angle > horizon) return

    const chord = 2 * Math.sin(Math.min(angle, Math.PI) / 2)
    sphere.center.copy(centre)
    sphere.radius = chord * maxRadius + Math.max(maxRadius - 1, 1 - minRadius)
    if (!frustum.intersectsSphere(sphere)) return

    const distance = Math.max(1e-4, camera.distanceTo(centre) - sphere.radius)
    const cellPixels = (size / CHUNK_CELLS / distance) * view.pixelsPerRadian
    if (level < MAX_LEVEL && cellPixels > view.maxCellPixels) {
      const half = size / 2
      visit(west, south, half, level + 1)
      visit(west + half, south, half, level + 1)
      visit(west, south + half, half, level + 1)
      visit(west + half, south + half, half, level + 1)
      return
    }
    if (count < MAX_CHUNKS) out.set([west, south, size, level], count++ * 4)
  }

  visit(-Math.PI, -Math.PI / 2, Math.PI, 0)
  visit(0, -Math.PI / 2, Math.PI, 0)
  return count
}
