/**
 * How far each season moves temperatures from their yearly average. Ground that
 * gets more sunlight than usual warms until it gives off that much more heat.
 * Mars's thin air and dry ground hold little heat, so there is almost no delay.
 */
import { DEG } from '../globe/geo.ts'

const TILT = 25.19 * DEG
const ECCENTRICITY = 0.0934
/** Season at which Mars is nearest the Sun: late southern spring. */
const NEAREST = 251 * DEG
/** Sunlight at Mars's average distance, in W/m². */
const SUN = 590
const STEFAN = 5.670374e-8

/** Share of sunlight that bare ground, and old ice, soak up. Kieffer et al. 1976 measured 43% reflected by the northern cap. */
export const GROUND = 0.75
export const ICY = 0.57

/** Latitudes from pole to pole at which seasons are worked out. */
export const BANDS = 37
export const bandLat = (band: number) => ((band / (BANDS - 1)) * 180 - 90) * DEG

/** Average sunlight over a day in W/m², at a season given as the Sun's position in radians. */
export function dailySunlight(lat: number, season: number): number {
  const sunLat = Math.asin(Math.sin(TILT) * Math.sin(season))
  const distance = (1 - ECCENTRICITY ** 2) / (1 + ECCENTRICITY * Math.cos(season - NEAREST))
  const x = -Math.tan(lat) * Math.tan(sunLat)
  const halfDay = x >= 1 ? 0 : x <= -1 ? Math.PI : Math.acos(x)
  const height =
    halfDay * Math.sin(lat) * Math.sin(sunLat) + Math.cos(lat) * Math.cos(sunLat) * Math.sin(halfDay)
  return ((SUN / distance ** 2) * height) / Math.PI
}

/** Seasons at evenly spaced moments of the year. Mars moves faster when near the Sun. */
export const MOMENTS: readonly number[] = Array.from({ length: 24 }, (_, i) => {
  const mean = ((i + 0.5) / 24) * 2 * Math.PI
  let e = mean
  for (let k = 0; k < 20; k++) e = mean + ECCENTRICITY * Math.sin(e)
  const k = Math.sqrt((1 + ECCENTRICITY) / (1 - ECCENTRICITY))
  return (2 * Math.atan(k * Math.tan(e / 2)) + NEAREST + 2 * Math.PI) % (2 * Math.PI)
})

/** Extra sunlight compared with the yearly average, in W/m², for each band. */
const extraAt = (season: number) =>
  Float64Array.from({ length: BANDS }, (_, b) => dailySunlight(bandLat(b), season) - YEARLY[b])
const YEARLY = Float64Array.from(
  { length: BANDS },
  (_, b) => MOMENTS.reduce((sum, s) => sum + dailySunlight(bandLat(b), s), 0) / MOMENTS.length,
)
/** For each moment of the year, the extra sunlight in each band. */
const EXTRA = MOMENTS.map(extraAt)
/** The sunniest twelfth of the year. */
const SUNNIEST = Float64Array.from({ length: BANDS }, (_, b) => {
  const [a, c] = EXTRA.map((e) => e[b]).sort((x, y) => y - x)
  return (a + c) / 2
})

export type Season = number | 'average' | 'warmest'

/** Temperature at which CO2 freezes out of the air, in kelvin. Pressure in millibar. */
export const frostPoint = (pressure: number) => 3182.48 / (23.3494 - Math.log(Math.max(pressure, 1e-3)))

/**
 * Seasonal push on temperatures in each band, in K⁴: add it to the fourth power
 * of the yearly average. Thick air evens out seasons as much as it evens out
 * the gap between equator and poles.
 */
export function seasonPush(season: Season, pressure: number, sunlight: number, soaks = GROUND): Float64Array {
  const extra = season === 'average' ? null : season === 'warmest' ? SUNNIEST : extraAt(season)
  const strength = (soaks * (1 + sunlight)) / STEFAN / (1 + (5 * pressure) / 1000)
  return Float64Array.from({ length: BANDS }, (_, b) => (extra ? extra[b] * strength : 0))
}

/** The push at each of MOMENTS. */
export const yearOfPushes = (pressure: number, sunlight: number, soaks: number) =>
  MOMENTS.map((season) => seasonPush(season, pressure, sunlight, soaks))

/** Push at a latitude, between its bands. */
export function pushAt(push: Float64Array, lat: number): number {
  const x = Math.min(1, Math.max(0, lat / Math.PI + 0.5)) * (BANDS - 1)
  const b = Math.min(BANDS - 2, Math.floor(x))
  return push[b] + (push[b + 1] - push[b]) * (x - b)
}

/** Temperature in a season from the yearly average. CO2 frost stops it from falling further. The shader has a copy. */
export const seasonal = (average: number, push: number, frost: number) =>
  push === 0 ? average : Math.max(frost, Math.max(0, average ** 4 + push) ** 0.25)
