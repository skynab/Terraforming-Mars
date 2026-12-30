import { Vector3 } from 'three'
import { MARS_RADIUS_M, type HeightField } from '../data/heightmap.ts'
import { fromTile, toTile, wrapLon, type LonLat } from './geo.ts'

/**
 * A shape the terrain can be drawn on. Points on it have flat coordinates u, v
 * and a height h, all in Mars radii. In the 3D scene the shape's middle is at
 * the origin with X east, Y north and Z up. shaders.ts mirrors this maths.
 */
export interface Surface {
  /** 1 is a full globe, 0 is flat. */
  readonly curve: number
  /** Square areas [west, south, size] that together cover the surface. */
  readonly roots: [number, number, number][]
  toLonLat(u: number, v: number): LonLat
  fromLonLat(p: LonLat): { u: number; v: number }
  contains(u: number, v: number): boolean
}

/** The whole planet: a globe that unrolls into a flat map as curve goes to 0. */
export class PlanetSurface implements Surface {
  curve = 1
  /** Longitude in the middle of the map. */
  centreLon = 0
  readonly roots: [number, number, number][] = [
    [-Math.PI, -Math.PI / 2, Math.PI],
    [0, -Math.PI / 2, Math.PI],
  ]

  toLonLat(u: number, v: number): LonLat {
    return { lon: wrapLon(u + this.centreLon), lat: v }
  }

  fromLonLat({ lon, lat }: LonLat) {
    return { u: wrapLon(lon - this.centreLon), v: lat }
  }

  contains(u: number, v: number) {
    return Math.abs(u) <= Math.PI && Math.abs(v) <= Math.PI / 2
  }
}

/** A square piece of the planet laid flat. */
export class RegionSurface implements Surface {
  readonly curve = 0
  readonly centre: LonLat
  /** Half the side length. */
  readonly half: number
  readonly roots: [number, number, number][]

  constructor(centre: LonLat, half: number) {
    this.centre = centre
    this.half = half
    this.roots = [[-half, -half, half * 2]]
  }

  toLonLat(u: number, v: number) {
    return fromTile(this.centre, u, v)
  }

  fromLonLat(p: LonLat) {
    return toTile(this.centre, p)
  }

  contains(u: number, v: number) {
    return Math.max(Math.abs(u), Math.abs(v)) <= this.half
  }
}

/** Scene position of a surface point. */
export function place(curve: number, u: number, v: number, h: number, out = new Vector3()): Vector3 {
  if (curve === 0) return out.set(u, v, h)
  const a = u * curve
  const b = v * curve
  const r = 1 / curve + h
  // Written with half angles so it stays exact as the surface becomes flat.
  const sag = (2 * (Math.sin(b / 2) ** 2 + Math.cos(b) * Math.sin(a / 2) ** 2)) / curve
  return out.set(
    r * Math.cos(b) * Math.sin(a),
    r * Math.sin(b),
    h * Math.cos(b) * Math.cos(a) - sag,
  )
}

/** Inverse of place(). */
export function locate(curve: number, p: Vector3): { u: number; v: number; h: number } {
  if (curve === 0) return { u: p.x, v: p.y, h: p.z }
  const z = p.z + 1 / curve
  const r = Math.hypot(p.x, p.y, z)
  return {
    u: Math.atan2(p.x, z) / curve,
    v: Math.asin(p.y / r) / curve,
    h: r - 1 / curve,
  }
}

/** Unit east, north and up directions at a surface point. */
export function frameAt(curve: number, u: number, v: number) {
  const a = u * curve
  const b = v * curve
  return {
    east: new Vector3(Math.cos(a), 0, -Math.sin(a)),
    north: new Vector3(-Math.sin(b) * Math.sin(a), Math.cos(b), -Math.sin(b) * Math.cos(a)),
    up: new Vector3(Math.cos(b) * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a)),
  }
}

/** Drawn height of the terrain, in Mars radii. */
export function terrainHeight(
  surface: Surface,
  map: HeightField,
  exaggeration: number,
  u: number,
  v: number,
): number {
  const { lon, lat } = surface.toLonLat(u, v)
  return (map.sample(lon, lat) * exaggeration) / MARS_RADIUS_M
}

/** Part of a ray that lies between the highest and lowest possible terrain. */
function rayRange(curve: number, origin: Vector3, dir: Vector3, low: number, high: number) {
  if (curve === 0) {
    if (dir.z >= -1e-9) return null
    return [Math.max(0, (high - origin.z) / dir.z), (low - origin.z) / dir.z]
  }
  const o = origin.clone()
  o.z += 1 / curve
  const outer = 1 / curve + high
  const inner = 1 / curve + low
  const b = o.dot(dir)
  const off = o.lengthSq() - b * b
  if (off > outer * outer) return null
  const reach = Math.sqrt(outer * outer - off)
  const end = off < inner * inner ? -b - Math.sqrt(inner * inner - off) : -b + reach
  return [Math.max(0, -b - reach), end]
}

/** First terrain point a ray meets, as flat coordinates, or null for a miss. */
export function pickTerrain(
  surface: Surface,
  origin: Vector3,
  dir: Vector3,
  map: HeightField,
  exaggeration: number,
): { u: number; v: number } | null {
  const scale = exaggeration / MARS_RADIUS_M
  const range = rayRange(surface.curve, origin, dir, map.min * scale - 1e-6, map.max * scale + 1e-6)
  if (!range || range[1] <= range[0]) return null
  const [start, end] = range
  const p = new Vector3()
  /** Height above the terrain, or null outside the surface's edges. */
  const gap = (t: number) => {
    const at = locate(surface.curve, p.copy(dir).multiplyScalar(t).add(origin))
    if (!surface.contains(at.u, at.v)) return null
    return at.h - terrainHeight(surface, map, exaggeration, at.u, at.v)
  }
  const STEPS = 256
  let lo = start
  let wasInside = gap(start) !== null
  for (let i = 1; i <= STEPS; i++) {
    let hi = start + ((end - start) * i) / STEPS
    const g = gap(hi)
    if (g !== null && g <= 0) {
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2
        const m = gap(mid)
        if (m === null || m > 0) lo = mid
        else hi = mid
      }
      // Entering underground through a tile's side wall is not a surface hit.
      const step = (end - start) / STEPS
      if (!wasInside && Math.abs(gap(hi)!) > step * 1e-3) return null
      const { u, v } = locate(surface.curve, p.copy(dir).multiplyScalar(hi).add(origin))
      return { u, v }
    }
    wasInside = g !== null
    lo = hi
  }
  return null
}
