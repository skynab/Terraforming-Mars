import { DEG, wrapLon, type LonLat } from '../globe/geo.ts'

/** Earth's field at its equator, in nanotesla. */
export const EARTH_FIELD = 30_000
/**
 * Gas Mars loses today, in kilograms per second: the middle of the 2-3 kg/s of
 * hydrogen and oxygen that NASA's MAVEN mission found (Jakosky et al. 2018).
 */
export const LOSS_TODAY = 2.5

export interface MagneticField {
  /** 'core' is a restarted dynamo, 'shield' a magnet between Mars and the Sun. */
  method: 'none' | 'core' | 'shield'
  /** Core field at the magnetic equator, in nanotesla. */
  strength: number
  /** Strength of the orbital magnet, in tesla. */
  shieldTesla: number
  /** Angle between the magnetic and geographic axes, in degrees. */
  tilt: number
  /** Longitude the axis leans toward, in degrees east. */
  toward: number
  /** Swaps the north and south magnetic poles. */
  flipped: boolean
}

/** Where the two magnetic poles meet the surface. */
export function magneticPoles(field: MagneticField): { north: LonLat; south: LonLat } {
  const lon = wrapLon(field.toward * DEG)
  const lat = (90 - field.tilt) * DEG
  const a = { lon, lat }
  const b = { lon: wrapLon(lon + Math.PI), lat: -lat }
  return field.flipped ? { north: b, south: a } : { north: a, south: b }
}

/**
 * Distance to the edge of the magnetic bubble on the Sun's side, in Mars radii.
 * Egan et al. 2019, equation 6, with a normal solar wind pressure of 1 nPa.
 */
export function bubbleRadius(strength: number): number {
  const tesla = strength * 1e-9
  return ((2 * tesla ** 2) / (4e-7 * Math.PI * 1e-9)) ** (1 / 6)
}

/** Angle from the magnetic pole to the ring of auroras (Egan et al., eq. 7). */
export const auroraAngle = (strength: number) =>
  Math.asin(Math.sqrt(1 / Math.max(1.05, bubbleRadius(strength))))

const PEAK_FIELD = 50
const PEAK_FACTOR = 3

/**
 * How many times faster or slower than today Mars loses air.
 *
 * Core field: simulations by Egan et al. 2019 for 0-150 nT. A weak field speeds
 * escape up, about 3 times at 50 nT; beyond that it falls as B^-0.67. Using
 * that slope up to Earth-like fields is our extrapolation.
 * The simulations cover charged particles only, about 0.1 kg/s today. Applying
 * the factor to the whole loss is our simplification.
 * Shield: our assumption that it stops up to 90% of the loss at 1 tesla. No
 * published figure was found.
 */
export function lossFactor(field: MagneticField): number {
  if (field.method === 'shield') return 1 - 0.9 * Math.min(1, field.shieldTesla)
  if (field.method === 'none') return 1
  const b = field.strength
  if (b <= PEAK_FIELD) return 1 + ((PEAK_FACTOR - 1) * b) / PEAK_FIELD
  return PEAK_FACTOR * (b / PEAK_FIELD) ** -0.67
}

/**
 * Share of cosmic rays that still reach the air, averaged over the planet.
 * A particle needs a minimum rigidity to get in (Störmer cutoff, scaled from
 * Earth). The Dorman function then gives the share above it. Its constants are
 * typical textbook values for sea level on Earth, so under thin air this is a cautious estimate.
 * An orbital shield is too far away to stop cosmic rays from other directions.
 */
export function cosmicRayShare(field: MagneticField): number {
  if (field.method !== 'core' || field.strength <= 0) return 1
  const atEquator = 14.9 * (field.strength / EARTH_FIELD) * (3390 / 6371)
  const N = 90
  let sum = 0
  for (let i = 0; i < N; i++) {
    // Equal steps in sin(latitude) are equal areas.
    const s = (i + 0.5) / N
    const cutoff = atEquator * (1 - s * s) ** 2
    sum += cutoff < 1e-6 ? 1 : 1 - Math.exp(-10 * cutoff ** -0.9)
  }
  return sum / N
}
