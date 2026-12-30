import { Vector3 } from 'three'
import { MARS_RADIUS_M, type Heightmap } from '../data/heightmap.ts'

// Scene units: 1 = Mars radius. Y points to the north pole, X to 0°N 0°E.

export const DEG = Math.PI / 180

export interface LonLat {
  lon: number
  lat: number
}

export const wrapLon = (lon: number) => lon - Math.PI * 2 * Math.floor((lon + Math.PI) / (Math.PI * 2))

export function toUnit(lon: number, lat: number, out = new Vector3()): Vector3 {
  const c = Math.cos(lat)
  return out.set(c * Math.cos(lon), Math.sin(lat), -c * Math.sin(lon))
}

export function toLonLat(p: Vector3): LonLat {
  return { lon: Math.atan2(-p.z, p.x), lat: Math.asin(Math.min(1, Math.max(-1, p.y / p.length()))) }
}

export const northAt = (lon: number, lat: number) =>
  new Vector3(-Math.sin(lat) * Math.cos(lon), Math.cos(lat), Math.sin(lat) * Math.sin(lon))

export const eastAt = (lon: number) => new Vector3(-Math.sin(lon), 0, -Math.cos(lon))

/** Distance from the planet's centre to the drawn surface. */
export const surfaceRadius = (map: Heightmap, lon: number, lat: number, exaggeration: number) =>
  1 + (map.sample(lon, lat) * exaggeration) / MARS_RADIUS_M

/** First point where a ray meets the drawn terrain, or null if it misses. */
export function pickTerrain(
  origin: Vector3,
  dir: Vector3,
  map: Heightmap,
  exaggeration: number,
): LonLat | null {
  const outer = 1 + (map.max * exaggeration) / MARS_RADIUS_M
  const inner = 1 + (map.min * exaggeration) / MARS_RADIUS_M
  const b = origin.dot(dir)
  const c = origin.lengthSq()
  const outerDisc = b * b - c + outer * outer
  if (outerDisc < 0) return null
  const start = Math.max(0, -b - Math.sqrt(outerDisc))
  const innerDisc = b * b - c + inner * inner
  const end = innerDisc >= 0 ? -b - Math.sqrt(innerDisc) : -b + Math.sqrt(outerDisc)
  if (end <= start) return null

  const p = new Vector3()
  const above = (t: number) => {
    p.copy(dir).multiplyScalar(t).add(origin)
    const { lon, lat } = toLonLat(p)
    return p.length() - surfaceRadius(map, lon, lat, exaggeration)
  }
  const STEPS = 256
  let lo = start
  for (let i = 1; i <= STEPS; i++) {
    let hi = start + ((end - start) * i) / STEPS
    if (above(hi) <= 1e-9) {
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2
        if (above(mid) > 0) lo = mid
        else hi = mid
      }
      above(hi)
      return toLonLat(p)
    }
    lo = hi
  }
  return null
}
