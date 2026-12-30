import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Heightmap } from '../src/data/heightmap.ts'
import { DEG, fromTile, toTile, wrapLon, type LonLat } from '../src/globe/geo.ts'
import { MAX_CHUNKS, selectChunks } from '../src/globe/quadtree.ts'
import {
  PlanetSurface,
  RegionSurface,
  frameAt,
  locate,
  pickTerrain,
  place,
  terrainHeight,
  type Surface,
} from '../src/globe/surface.ts'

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

const planet = (curve: number, centreLon: number) =>
  Object.assign(new PlanetSurface(), { curve, centreLon })
const at = (lon: number, lat: number): LonLat => ({ lon: lon * DEG, lat: lat * DEG })
const ground = (s: Surface, u: number, v: number, exaggeration: number) =>
  place(s.curve, u, v, terrainHeight(s, map, exaggeration, u, v))

const PLACES: [string, LonLat][] = [
  ['Olympus Mons', at(-133.8, 18.65)],
  ['Hellas', at(70.5, -42.4)],
  ['a point on the 180° line', at(179.99, 30)],
  ['a point near the north pole', at(25, 88)],
  ['a point near the south pole', at(-60, -87)],
]

describe.each(PLACES)('%s keeps its coordinates', (_name, spot) => {
  const surfaces: [string, Surface][] = [
    ['globe', planet(1, spot.lon + 0.4)],
    ['half-unrolled globe', planet(0.5, spot.lon + 0.4)],
    ['nearly flat map', planet(0.002, spot.lon + 0.4)],
    ['flat map', planet(0, spot.lon + 0.4)],
    ['region', new RegionSurface(fromTile(spot, 0.05, -0.03), 0.15)],
  ]
  it.each(surfaces)('on the %s', (_kind, surface) => {
    for (const exaggeration of [1, 20]) {
      const { u, v } = surface.fromLonLat(spot)
      const target = ground(surface, u, v, exaggeration)
      const { east, up } = frameAt(surface.curve, u, v)
      const eye = target.clone().addScaledVector(up, 1).addScaledVector(east, 0.3)
      const hit = pickTerrain(surface, eye, target.sub(eye).normalize(), map, exaggeration)!
      const found = surface.toLonLat(hit.u, hit.v)
      // Ground distance between where we aimed and what was read: under 10 m.
      const off = toTile(spot, found)
      expect(Math.hypot(off.u, off.v) * 3396190).toBeLessThan(10)
    }
  })
})

it('wraps longitudes', () => {
  expect(wrapLon(190 * DEG) / DEG).toBeCloseTo(-170)
})

it('sampling is continuous across the 180° line', () => {
  expect(map.sample(Math.PI - 1e-9, 0.3)).toBeCloseTo(map.sample(-Math.PI + 1e-9, 0.3), 3)
})

it('region tiles keep true distance from their centre', () => {
  const pole = at(0, 90)
  const { u, v } = toTile(pole, at(40, 80))
  expect(Math.hypot(u, v) / DEG).toBeCloseTo(10, 8)
})

it('place and locate undo each other, and the frame matches the shape', () => {
  for (const curve of [1, 0.4, 0.001, 0]) {
    const p = place(curve, 1.2, -0.7, 0.01)
    const back = locate(curve, p)
    expect(back.u).toBeCloseTo(1.2, 9)
    expect(back.v).toBeCloseTo(-0.7, 9)
    expect(back.h).toBeCloseTo(0.01, 9)
    const { east, north, up } = frameAt(curve, 1.2, -0.7)
    const d = 1e-6
    const move = (u: number, v: number, h: number) => place(curve, u, v, h).sub(p).normalize()
    expect(move(1.2 + d, -0.7, 0.01).dot(east)).toBeCloseTo(1, 6)
    expect(move(1.2, -0.7 + d, 0.01).dot(north)).toBeCloseTo(1, 6)
    expect(move(1.2, -0.7, 0.01 + d).dot(up)).toBeCloseTo(1, 6)
  }
})

it('picking misses when aimed at space or past a tile edge', () => {
  const down = new Vector3(0, 0, -1)
  const region = new RegionSurface(at(10, 10), 0.1)
  expect(pickTerrain(planet(1, 0), new Vector3(0, 0, 2), new Vector3(0, 1, 0), map, 5)).toBeNull()
  expect(pickTerrain(region, new Vector3(0.11, 0, 1), down, map, 5)).toBeNull()
  expect(pickTerrain(region, new Vector3(0.09, 0, 1), down, map, 5)).not.toBeNull()
  // Enters through the side wall, well below the surface.
  const low = terrainHeight(region, map, 5, 0.1, 0) - 0.002
  const sideways = new Vector3(-1, 0, -0.01).normalize()
  const eye = new Vector3(0.1, 0, low).addScaledVector(sideways, -0.5)
  expect(pickTerrain(region, eye, sideways, map, 5)).toBeNull()
})

it.each([
  ['globe', planet(1, 0.5), [0, 0.8, 1.55], [0.03, 0.3, 3, 6]],
  ['half-unrolled globe', planet(0.5, 0.5), [0, 0.8], [0.3, 3, 6]],
  ['flat map', planet(0, 0.5), [0, 0.8, 1.5], [0.03, 0.3, 3, 8]],
  ['region', new RegionSurface(at(20, 89), 0.3), [0, 0.2], [0.03, 0.3, 1.2]],
] as [string, Surface, number[], number[]][])(
  'chunks cover the visible %s exactly once',
  (_kind, surface, rows, distances) => {
    const out = new Float32Array(MAX_CHUNKS * 4)
    for (const v of rows) {
      for (const distance of distances) {
        const { up, north } = frameAt(surface.curve, 0, v)
        const camera = new PerspectiveCamera(40, 16 / 9, 0.001, 20)
        const target = ground(surface, 0, v, 1)
        camera.position.copy(target).addScaledVector(up, distance)
        camera.up.copy(north)
        camera.lookAt(target)
        camera.updateMatrixWorld()
        const n = selectChunks(
          {
            surface,
            camera: camera.position,
            frustum: new Frustum().setFromProjectionMatrix(
              new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
            ),
            pixelsPerRadian: 1500,
            maxCellPixels: 5,
            dataCell: Math.PI / 2304,
            low: -0.002,
            high: 0.002,
          },
          out,
        )
        expect(n).toBeGreaterThan(0)
        expect(n).toBeLessThan(MAX_CHUNKS)
        for (const x of [-0.9, 0.01, 0.9]) {
          for (const y of [-0.9, 0.01, 0.9]) {
            const dir = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize()
            const hit = pickTerrain(surface, camera.position, dir, map, 1)
            if (!hit) continue
            let covering = 0
            for (let i = 0; i < n; i++) {
              const [w, s, width, height] = out.subarray(i * 4, i * 4 + 4)
              if (hit.u >= w && hit.u < w + width && hit.v >= s && hit.v < s + height) covering++
            }
            expect(covering).toBe(1)
          }
        }
      }
    }
  },
)

describe('chunks over the poles', () => {
  const chunksOver = (lat: number, distance: number) => {
    const surface = planet(1, 0)
    const { up, north } = frameAt(1, 0, lat * DEG)
    const target = place(1, 0, lat * DEG, 0)
    const camera = new PerspectiveCamera(40, 1.5, 0.001, 20)
    camera.position.copy(target).addScaledVector(up, distance)
    camera.up.copy(north)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    const out = new Float32Array(MAX_CHUNKS * 4)
    const n = selectChunks(
      {
        surface,
        camera: camera.position,
        frustum: new Frustum().setFromProjectionMatrix(
          new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
        ),
        pixelsPerRadian: 1000,
        maxCellPixels: 5,
        dataCell: Math.PI / 9216,
        low: -0.002,
        high: 0.002,
      },
      out,
    )
    return n
  }

  it.each([0.1, 0.4, 1, 2])('need little more work than the equator from %f radii', (distance) => {
    const equator = chunksOver(0, distance)
    for (const lat of [60, 80, 86, 89.5, -89.5]) {
      expect(chunksOver(lat, distance)).toBeLessThan(equator * 2)
    }
  })
})
