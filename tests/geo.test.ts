import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Heightmap } from '../src/data/heightmap.ts'
import { DEG, eastAt, northAt, pickTerrain, surfaceRadius, toLonLat, toUnit, wrapLon } from '../src/globe/geo.ts'
import { MAX_CHUNKS, selectChunks } from '../src/globe/quadtree.ts'

// Smooth bumpy planet, so tests do not depend on the real data files.
const W = 360
const H = 180
const map = new Heightmap(
  Int16Array.from({ length: W * H }, (_, i) => {
    const lon = ((i % W) + 0.5) * DEG
    const lat = (90 - Math.floor(i / W) - 0.5) * DEG
    return 6000 * Math.sin(3 * lon) * Math.cos(lat) ** 2
  }),
  W,
  H,
)

it('longitude and latitude survive a round trip', () => {
  for (const [lon, lat] of [[0, 0], [170, 60], [-133.8, 18.65], [-20, -80]]) {
    const back = toLonLat(toUnit(lon * DEG, lat * DEG).multiplyScalar(2))
    expect(back.lon / DEG).toBeCloseTo(lon, 8)
    expect(back.lat / DEG).toBeCloseTo(lat, 8)
  }
  expect(wrapLon(190 * DEG) / DEG).toBeCloseTo(-170)
})

it('east, north and up form a right-handed frame', () => {
  const cross = eastAt(1).cross(northAt(1, 0.5))
  expect(cross.distanceTo(toUnit(1, 0.5))).toBeLessThan(1e-12)
})

it('sampling is continuous across the 180° line', () => {
  expect(map.sample(Math.PI - 1e-9, 0.3)).toBeCloseTo(map.sample(-Math.PI + 1e-9, 0.3), 3)
})

it('picking finds the exact point aimed at', () => {
  for (const exaggeration of [1, 20]) {
    const lon = 40 * DEG
    const lat = 10 * DEG
    const target = toUnit(lon, lat).multiplyScalar(surfaceRadius(map, lon, lat, exaggeration))
    const origin = toUnit(45 * DEG, 5 * DEG).multiplyScalar(3)
    const hit = pickTerrain(origin, target.clone().sub(origin).normalize(), map, exaggeration)!
    expect(hit.lon / DEG).toBeCloseTo(40, 3)
    expect(hit.lat / DEG).toBeCloseTo(10, 3)
  }
})

it('picking misses when aimed at space', () => {
  expect(pickTerrain(new Vector3(3, 0, 0), new Vector3(0, 1, 0), map, 5)).toBeNull()
})

it('chunks cover what the camera sees without exceeding the limit', () => {
  const out = new Float32Array(MAX_CHUNKS * 4)
  for (const lat of [0, 45, 89.5]) {
    for (const distance of [1.03, 1.3, 4, 7]) {
      const camera = new PerspectiveCamera(40, 16 / 9, 0.001, 20)
      camera.position.copy(toUnit(0.5, lat * DEG).multiplyScalar(distance))
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld()
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      )
      const n = selectChunks(
        { camera: camera.position, frustum, pixelsPerRadian: 1500, maxCellPixels: 5, minRadius: 0.99, maxRadius: 1.03 },
        out,
      )
      expect(n).toBeGreaterThan(0)
      expect(n).toBeLessThan(MAX_CHUNKS)
      for (const x of [-0.9, 0, 0.9]) {
        for (const y of [-0.9, 0, 0.9]) {
          const dir = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize()
          const hit = pickTerrain(camera.position, dir, map, 1)
          if (!hit) continue
          const covering = Array.from({ length: n }, (_, i) => out.subarray(i * 4, i * 4 + 3)).filter(
            ([w, s, size]) => hit.lon >= w && hit.lon < w + size && hit.lat >= s && hit.lat < s + size,
          )
          expect(covering.length).toBe(1)
        }
      }
    }
  }
})
