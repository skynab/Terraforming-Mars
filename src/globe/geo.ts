export const DEG = Math.PI / 180

export interface LonLat {
  lon: number
  lat: number
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Brings a longitude into -180°..180°. */
export const wrapLon = (lon: number) => lon - Math.PI * 2 * Math.floor((lon + Math.PI) / (Math.PI * 2))

// Azimuthal equidistant projection: distances and directions from the centre
// are true, so small areas keep their shape anywhere, including at the poles.
// The shader in shaders.ts has matching copies of both functions.

export function toTile(centre: LonLat, p: LonLat): { u: number; v: number } {
  const d = p.lon - centre.lon
  const x = Math.cos(p.lat) * Math.cos(d)
  const e = Math.cos(p.lat) * Math.sin(d)
  const z = Math.sin(p.lat)
  const n = z * Math.cos(centre.lat) - x * Math.sin(centre.lat)
  const w = x * Math.cos(centre.lat) + z * Math.sin(centre.lat)
  const s = Math.hypot(e, n)
  const k = s < 1e-12 ? 1 : Math.atan2(s, w) / s
  return { u: e * k, v: n * k }
}

export function fromTile(centre: LonLat, u: number, v: number): LonLat {
  const c = Math.hypot(u, v)
  const k = c < 1e-12 ? 1 : Math.sin(c) / c
  const e = u * k
  const n = v * k
  const w = Math.cos(c)
  const x = w * Math.cos(centre.lat) - n * Math.sin(centre.lat)
  const z = w * Math.sin(centre.lat) + n * Math.cos(centre.lat)
  return { lon: wrapLon(centre.lon + Math.atan2(e, x)), lat: Math.atan2(z, Math.hypot(x, e)) }
}
