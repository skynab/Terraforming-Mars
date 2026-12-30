import { MARS_RADIUS_M } from '../data/heightmap.ts'
import { DEG, type LonLat } from '../globe/geo.ts'

export type Material = 'ice' | 'rock' | 'iron'

/** Kilograms per cubic metre. */
export const DENSITY: Record<Material, number> = { ice: 1000, rock: 3000, iron: 7800 }

export interface Impact {
  material: Material
  /** Diameter of the meteor, in metres. */
  size: number
  /** Metres per second at the ground. */
  speed: number
  /** Degrees above the horizon: 90 is straight down. */
  angle: number
  /** Compass direction the meteor comes from, in degrees. */
  from: number
}

export interface Strike extends Impact, LonLat {
  /** Share of the polar ice that had melted when it hit. */
  melt: number
}

export interface Crater {
  /** Rim to rim, in metres. */
  diameter: number
  /** Rim to floor, in metres. */
  depth: number
  /** Height of the rim above the old ground, in metres. */
  rim: number
  /** Diameter of the short-lived first cavity, which sets the amount of debris. */
  transient: number
  /** Joules. */
  energy: number
}

const GRAVITY = 3.72
const CRUST_DENSITY = 2700
/** Above this diameter craters on Mars collapse into a wider, flatter shape. */
export const COMPLEX_FROM = 8000
/** Debris is drawn out to this many crater radii. */
const DEBRIS_REACH = 6

/**
 * Size of the crater, from Collins, Melosh & Marcus 2005 (equations 21, 22, 27
 * and 48) with Martian gravity. Their formulas are uncertain by tens of percent.
 */
export function craterFor({ material, size, speed, angle }: Impact): Crater {
  const density = DENSITY[material]
  const transient =
    1.161 *
    (density / CRUST_DENSITY) ** (1 / 3) *
    size ** 0.78 *
    speed ** 0.44 *
    GRAVITY ** -0.22 *
    Math.sin(angle * DEG) ** (1 / 3)
  const diameter =
    1.25 * transient <= COMPLEX_FROM
      ? 1.25 * transient
      : Math.max(COMPLEX_FROM, (1.17 * transient ** 1.13) / COMPLEX_FROM ** 0.13)
  // Depths measured on Mars: Garvin & Frawley 1998 for small craters, and
  // Tornabene et al. 2018 for the best-preserved large ones.
  const km = diameter / 1000
  const depth = 1000 * Math.min(0.14 * km ** 0.9, 0.323 * km ** 0.538)
  return {
    diameter,
    depth,
    rim: debrisDepth(transient, diameter / 2),
    transient,
    energy: (Math.PI / 12) * density * size ** 3 * speed ** 2,
  }
}

/** Debris thickness at a distance from the centre (equation 47). */
const debrisDepth = (transient: number, distance: number) => transient ** 4 / (112 * distance ** 3)

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (lo: number, hi: number, v: number) => {
  const t = clamp01((v - lo) / (hi - lo))
  return t * t * (3 - 2 * t)
}

/**
 * Floor height relative to the old ground, x crater radii from the centre.
 * The flat floor and central peak of large craters are our own approximation.
 */
export function bowl({ diameter, depth, rim }: Crater, x: number): number {
  const flat = 0.55 * smooth(COMPLEX_FROM, 50_000, diameter)
  const wall = Math.max(0, x - flat) / (1 - flat)
  // Peaks appear with the flat floor and give way to broad basins.
  const peak = 0.3 * smooth(COMPLEX_FROM, 30_000, diameter) * (1 - smooth(120_000, 250_000, diameter))
  return rim - depth + depth * wall ** 2 + depth * peak * Math.exp(-((x / 0.14) ** 2))
}

const directionOf = (strike: Impact) => {
  const travel = (strike.from + 180) * DEG
  return [Math.sin(travel), Math.cos(travel)]
}
/** Very shallow strikes leave long craters. The amount is our approximation. */
const stretchOf = (strike: Impact) => 1 + 0.6 * clamp01((15 - strike.angle) / 10)

/** Distance from the centre in crater radii, for a place given in radians east and north. */
export function craterRadii(strike: Impact) {
  const radius = craterFor(strike).diameter / 2 / MARS_RADIUS_M
  const [goE, goN] = directionOf(strike)
  const stretch = stretchOf(strike)
  return (east: number, north: number) => {
    const along = (east * goE + north * goN) / radius
    const across = (east * goN - north * goE) / radius
    return Math.sqrt((along * along) / stretch + across * across * stretch)
  }
}

/** How a strike changes ground height, given the heights around its rim. */
export function shaper(strike: Strike, heightAt: (lon: number, lat: number) => number) {
  const crater = craterFor(strike)
  const radius = crater.diameter / 2 / MARS_RADIUS_M
  const [goE, goN] = directionOf(strike)
  const stretch = stretchOf(strike)
  const radii = craterRadii(strike)
  // Slanted strikes throw most debris forward. Also our approximation.
  const forward = 0.9 * clamp01((45 - strike.angle) / 30)

  // A tilted plane through the old rim, so craters on slopes stay on the slope.
  const RING = 64
  let mean = 0
  let tiltE = 0
  let tiltN = 0
  const [sin0, cos0] = [Math.sin(strike.lat), Math.cos(strike.lat)]
  for (let i = 0; i < RING; i++) {
    const a = (i / RING) * 2 * Math.PI
    const lat = Math.asin(sin0 * Math.cos(radius) + cos0 * Math.sin(radius) * Math.cos(a))
    const lon =
      strike.lon +
      Math.atan2(Math.sin(a) * Math.sin(radius) * cos0, Math.cos(radius) - sin0 * Math.sin(lat))
    const h = heightAt(lon, lat)
    mean += h / RING
    tiltE += (2 * h * Math.sin(a)) / RING
    tiltN += (2 * h * Math.cos(a)) / RING
  }

  return {
    crater,
    /** Farthest changed point from the centre, in radians. */
    reach: Math.min(Math.PI, radius * DEBRIS_REACH * Math.sqrt(stretch)),
    /** New height for a place this many radians east and north of the centre. */
    apply(east: number, north: number, old: number): number {
      const x = radii(east, north)
      if (x < 1) {
        const plane = mean + (tiltE * east + tiltN * north) / radius
        // Old hills are wiped out in the middle and fade back in at the rim.
        return plane + (old - plane) * x ** 6 + bowl(crater, x)
      }
      if (x >= DEBRIS_REACH) return old
      const side = 1 + forward * smooth(1, 1.6, x) * ((east * goE + north * goN) / Math.sqrt(east * east + north * north))
      const fade = 1 - smooth(DEBRIS_REACH * 0.7, DEBRIS_REACH, x)
      return old + debrisDepth(crater.transient, (x * crater.diameter) / 2) * side * fade
    },
  }
}
