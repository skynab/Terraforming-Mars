/**
 * How far each season moves temperatures from their yearly average. Ground that
 * gets more sunlight than usual warms until it gives off that much more heat.
 * Mars's thin air and dry ground hold little heat, so there is almost no delay,
 * except where CO2 frost has to evaporate first.
 */
import { DEG } from '../globe/geo.ts'

const TILT = 25.19 * DEG
const ECCENTRICITY = 0.0934
/** Season at which Mars is nearest the Sun: late southern spring. */
const NEAREST = 251 * DEG
/** Sunlight at Mars's average distance, in W/m². */
const SUN = 590
export const STEFAN = 5.670374e-8
/**
 * Heat the air carries to colder places, in W/m² for each kelvin below the
 * planet's average. Chosen with SWINGS to match the weight of the winter caps and
 * the Viking 2 winter.
 */
export const CARRIED = 0.28
/**
 * Ground that swings between hot days and cold nights gives off more heat than
 * steady ground of the same average temperature, so it needs only this share of
 * its sunlight to stay at that average.
 */
export const SWINGS = 0.8
/** Heat to evaporate a kilogram of CO2 frost, in joules. */
const FROST_HEAT = 5.9e5
const MARS_YEAR = 5.935e7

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

/** Sunlight at an hour of the day in W/m². Hours are angles in radians, with noon at 0. */
export function sunlightAt(lat: number, season: number, hour: number): number {
  const sunLat = Math.asin(Math.sin(TILT) * Math.sin(season))
  const distance = (1 - ECCENTRICITY ** 2) / (1 + ECCENTRICITY * Math.cos(season - NEAREST))
  return (SUN / distance ** 2) * Math.max(0, Math.sin(lat) * Math.sin(sunLat) + Math.cos(lat) * Math.cos(sunLat) * Math.cos(hour))
}

/** Seasons at evenly spaced moments of the year. Mars moves faster when near the Sun. */
export const MOMENTS: readonly number[] = Array.from({ length: 48 }, (_, i) => {
  const mean = ((i + 0.5) / 48) * 2 * Math.PI
  let e = mean
  for (let k = 0; k < 20; k++) e = mean + ECCENTRICITY * Math.sin(e)
  const k = Math.sqrt((1 + ECCENTRICITY) / (1 - ECCENTRICITY))
  return (2 * Math.atan(k * Math.tan(e / 2)) + NEAREST + 2 * Math.PI) % (2 * Math.PI)
})

/** Extra sunlight compared with the yearly average, in W/m², for each band. */
const extraAt = (season: number) =>
  Float64Array.from({ length: BANDS }, (_, b) => dailySunlight(bandLat(b), season) - YEARLY[b])
/** Yearly average sunlight in each band, in W/m². */
export const YEARLY = Float64Array.from(
  { length: BANDS },
  (_, b) => MOMENTS.reduce((sum, s) => sum + dailySunlight(bandLat(b), s), 0) / MOMENTS.length,
)
/** For each moment of the year, the extra sunlight in each band. */
const EXTRA = MOMENTS.map(extraAt)
/** The sunniest twelfth of the year. */
const SUNNIEST = Float64Array.from({ length: BANDS }, (_, b) => {
  const sunniest = EXTRA.map((e) => e[b]).sort((x, y) => y - x).slice(0, 4)
  return sunniest.reduce((x, y) => x + y) / 4
})

export type Season = number | 'average' | 'warmest'

/** Temperature at which CO2 freezes out of the air, in kelvin. Pressure in millibar. */
export const frostPoint = (pressure: number) => FROST_SLOPE / frostLog(pressure)
export const FROST_SLOPE = 3182.48
/** Rises by one for each scale height that the ground is higher. */
export const frostLog = (pressure: number) => 23.3494 - Math.log(Math.max(pressure, 1e-3))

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

/** Push at a latitude, between its bands. */
export function pushAt(push: Float64Array, lat: number): number {
  const x = Math.min(1, Math.max(0, lat / Math.PI + 0.5)) * (BANDS - 1)
  const b = Math.min(BANDS - 2, Math.floor(x))
  return push[b] + (push[b + 1] - push[b]) * (x - b)
}

/**
 * Temperature in a season from the yearly average, before any frost. Places
 * colder than the planet's average get some heat from the air. The shader has a copy.
 */
export function seasonal(average: number, push: number, planet: number): number {
  if (push === 0) return average
  // Heat in = heat out: STEFAN t⁴ = sunlight + CARRIED (planet - t). Newton's method, from above.
  // Plain products, because powers are slow and this runs very often.
  const square = average * average
  const heat = STEFAN * Math.max(0, square * square + push) + CARRIED * planet
  let t = Math.sqrt(Math.sqrt(heat / STEFAN))
  for (let i = 0; i < 3; i++) {
    const slope = STEFAN * t * t * t
    t -= (slope * t + CARRIED * t - heat) / (4 * slope + CARRIED)
  }
  return t
}

/** What yearOf needs to know about a planet's year. */
export interface Year {
  /** The push at each of MOMENTS. */
  pushes: Float64Array[]
  /** The part of the push lost while the ground is under bright frost. */
  glare: Float64Array[]
  planet: number
  freezing: number
}

/** Frost reflects as much as old ice, so darker ground loses some sunlight under it. */
export function yearFor(pressure: number, sunlight: number, planet: number, soaks: number): Year {
  const lost = ((soaks - ICY) * (1 + sunlight)) / STEFAN
  return {
    pushes: MOMENTS.map((season) => seasonPush(season, pressure, sunlight, soaks)),
    glare: EXTRA.map((extra) => extra.map((e, b) => (e + YEARLY[b]) * lost)),
    planet,
    freezing: frostPoint(pressure),
  }
}

/**
 * CO2 frost on the ground at each of MOMENTS, in kg/m². Once the ground is as
 * cold as freezing CO2, frost forms and gives off just enough heat to stop it
 * from cooling further.
 */
export function frostYear(average: number, lat: number, { pushes, glare, planet, freezing }: Year): Float64Array {
  const perMoment = MARS_YEAR / pushes.length / FROST_HEAT
  const loss = STEFAN * (freezing ** 4 - average ** 4) + CARRIED * (freezing - planet)
  const year = new Float64Array(pushes.length)
  let frost = 0
  // The first round only finds out how much frost the year starts with.
  for (let round = 0; round < 2; round++) {
    for (let k = 0; k < pushes.length; k++) {
      const push = pushAt(pushes[k], lat) - (frost > 0 ? pushAt(glare[k], lat) : 0)
      frost = Math.max(0, frost + (loss - STEFAN * push) * perMoment)
      year[k] = frost
    }
  }
  return year
}

/** Temperature at each of MOMENTS at one place. In spring the ground stays cold until the frost is gone. */
export function yearOf(average: number, lat: number, year: Year): Float64Array {
  return frostYear(average, lat, year).map((frost, k) =>
    frost > 0 ? year.freezing : seasonal(average, pushAt(year.pushes[k], lat), year.planet))
}

/** The same year where the air has another pressure: thicker air freezes at a higher temperature. */
export const withAir = (year: Year, pressure: number): Year => ({ ...year, freezing: frostPoint(pressure) })

/** Which of MOMENTS is closest to a season. */
export const nearestMoment = (season: number) => {
  const away = MOMENTS.map((m) => 1 - Math.cos(m - season))
  return away.indexOf(Math.min(...away))
}

/** For each band, ground with a yearly average colder than this has CO2 frost on it in this season. */
export function frostLines(season: number, year: Year): Float64Array {
  const now = nearestMoment(season)
  return Float64Array.from({ length: BANDS }, (_, band) => {
    let lo = 50
    let hi = 350
    for (let k = 0; k < 13; k++) {
      const mid = (lo + hi) / 2
      if (frostYear(mid, bandLat(band), year)[now] > 1) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  })
}
