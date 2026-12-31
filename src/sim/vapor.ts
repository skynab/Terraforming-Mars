/**
 * Slow loss of water to the air, and its return as snow. Water leaves any
 * surface that is damper than the air above it, and settles wherever the ground
 * is colder than the air's dew point. The air itself holds next to nothing, so
 * whatever evaporates in a step falls again in the same step.
 */
import { FREEZING } from './climate.ts'
import { BANDS, ICY, MOMENTS, bandLat, yearFor, yearOf, type Year } from './seasons.ts'

const SECONDS_PER_YEAR = 3.15576e7
/** Specific gas constant of water vapor, J/(kg K). */
const VAPOR = 461.5
/** Typical wind at the height of a lander's mast, in m/s. */
const WIND = 4
/** Share of that wind that carries vapor away, for smooth ground (1 mm rough). */
const EXCHANGE = 0.003
/** Average sunlight on Mars, and the heat it takes to evaporate a kilogram. */
const SUNLIGHT = 147
const LATENT = 2.8e6
/** At most this share of the sunlight goes into evaporation. */
const USABLE = 0.5
/** Kilograms in a cubic metre of ice. */
const ICE_DENSITY = 917
/** Snow stops piling up here, because thick ice flows away. About as thick as today's caps. */
export const MAX_SNOW = 3000
/** Metres of water a year that melt for each degree above freezing: heat gained against the heat to melt ice. */
const MELTING = 0.43
/** The planet is sorted into bands of latitude and classes this many kelvin wide. */
const CLASS = 1
const HOTTEST = 450
const CLASSES = BANDS * HOTTEST

/** Vapor pressure over ice, or over water above freezing, in pascals (Murphy & Koop 2005; Clausius-Clapeyron). */
export const vaporPressure = (t: number) =>
  t < FREEZING
    ? Math.exp(9.550426 - 5723.265 / t + 3.53068 * Math.log(t) - 0.00728332 * t)
    : 611.7 * Math.exp(19.83 * (1 - 273.16 / t))

const dampness = (t: number) => vaporPressure(t) / (VAPOR * t)

const TO_METRES = SECONDS_PER_YEAR / 1000
/** Metres of water a year from a difference in dampness, in kg/m³. */
const carried = (difference: number) => EXCHANGE * WIND * difference * TO_METRES
/** The most that sunlight can evaporate, in metres a year. */
export const mostEvaporation = (sunlight: number) => ((USABLE * SUNLIGHT * (1 + sunlight)) / LATENT) * TO_METRES

/** Metres of water a year that dried air takes back up, when this much vapor (kg/m³) is missing from it. */
export const refill = (missing: number, sunlight: number) => Math.min(carried(missing), mostEvaporation(sunlight))

/** Metres of water a year that a surface loses to perfectly dry air. */
export const evaporation = (t: number, sunlight = 0) =>
  Math.min(carried(dampness(t)), mostEvaporation(sunlight))

/** A place with its yearly average temperature when covered in ice, in kelvin. */
export interface Spot {
  lat: number
  temperature: number
}

/**
 * What a year does to ice or water at a place: the average dampness at its
 * surface in kg/m³, and the metres of water that would melt. Ice never gets
 * warmer than freezing. Open water holds its heat, so it stays at its average.
 */
export function yearAt({ lat, temperature }: Spot, year: Year) {
  if (temperature > FREEZING) return { damp: dampness(temperature), melt: Infinity }
  let damp = 0
  let melt = 0
  for (const t of yearOf(temperature, lat, year)) {
    damp += dampness(Math.min(t, FREEZING - 1e-6)) / MOMENTS.length
    melt += (Math.max(0, t - FREEZING) * MELTING) / MOMENTS.length
  }
  return { damp, melt }
}

/** A lake or sea that can lose water from the top. */
export interface Body {
  /** Places on its surface, and the share of its area that each stands for. */
  surface: (Spot & { share: number })[]
  areaKm2(): number
  /** Takes off this many metres of water, and returns how much that was in km³. */
  lower(metres: number): number
}

export interface Snow {
  km3: number
  /** Thickness in metres for each class of ground: all that snowOf() needs. */
  thick: Float64Array
  /** Thickness in metres, as ice, on ground with this yearly average. */
  at(lat: number, temperature: number): number
  /**
   * The snow line in each band, as a yearly average: colder ground has snow this
   * deep. It is safe to draw a line between bands. 0 where there is no snow nearby.
   */
  edges(metres: number): Float64Array
}


/** The class of ground that a place belongs to. */
export const classOf = ({ lat, temperature }: Spot) =>
  Math.round((lat / Math.PI + 0.5) * (BANDS - 1)) * HOTTEST +
  Math.min(HOTTEST - 1, Math.max(0, Math.floor(temperature / CLASS)))

export const snowOf = (km3: number, thick: Float64Array): Snow => ({
  km3,
  thick,
  at: (lat, temperature) => thick[classOf({ lat, temperature })],
  edges: (metres) => {
    const lines = Float64Array.from({ length: BANDS }, (_, band) => {
      let k = HOTTEST - 1
      while (k >= 0 && thick[band * HOTTEST + k] < metres) k--
      return (k + 1) * CLASS
    })
    // A bare band next to a snowy one carries the line on, so it can be drawn between them.
    return lines.map((line, band) => line || Math.max(lines[band - 1] ?? 0, lines[band + 1] ?? 0))
  },
})

export const NO_SNOW = snowOf(0, new Float64Array(CLASSES))

/** Moments at which the water is worked out again: always the same, so moving the time slider is smooth. */
export function* steps(years: number): Generator<number> {
  let now = 0
  for (let k = 0; now < years; k++) {
    const next = Math.min(years, 10 ** (k / 10))
    yield next - now
    now = next
  }
}

/** The state of the air at the end, for every class of ground. In metres of water a year. */
export interface Weather {
  snow: Snow
  /** Snow that falls and melts again within the year. */
  runoff: Float64Array
  /** What open water would lose. */
  loss: Float64Array
  /** Water in the air near the ground, in kg/m³. */
  vapor: number
}

/**
 * Moves water from the bodies to the coldest ground for some years. Snow that
 * melts in summer runs back to the water it came from, so only snow that lasts
 * takes water away. `ground` lists places that each stand for an equal area.
 */
export function dryOut(
  bodies: Body[],
  ground: Spot[],
  areaKm2: number,
  { pressure, sunlight, mean }: { pressure: number; sunlight: number; mean: number },
  years: number,
): Weather {
  const land = new Float64Array(CLASSES)
  for (const spot of ground) land[classOf(spot)] += areaKm2
  const depth = new Float64Array(CLASSES) // metres of water, not yet as ice
  const wet = new Float64Array(CLASSES)
  const damp = new Float64Array(CLASSES)
  const melt = new Float64Array(CLASSES)
  const max = (MAX_SNOW * ICE_DENSITY) / 1000
  const used: number[] = []
  let waters = bodies.map((body) => {
    const shares = new Map<number, number>()
    for (const spot of body.surface) {
      const k = classOf(spot)
      shares.set(k, (shares.get(k) ?? 0) + spot.share)
      wet[k] = 1
    }
    return { body, area: 0, shares: [...shares] }
  })
  for (let k = 0; k < CLASSES; k++) if (land[k] > 0 || wet[k] > 0) used.push(k)
  const year = yearFor(pressure, sunlight, mean, ICY)
  for (const k of used) {
    const spot = { lat: bandLat(Math.floor(k / HOTTEST)), temperature: ((k % HOTTEST) + 0.5) * CLASS }
    ;({ damp: damp[k], melt: melt[k] } = yearAt(spot, year))
  }
  used.sort((a, b) => damp[a] - damp[b])
  const catches = (k: number) => land[k] > 0 && melt[k] < Infinity && depth[k] < max
  const most = mostEvaporation(sunlight)
  const rate = (k: number, vapor: number) => Math.min(carried(damp[k] - vapor), most)
  /** Snow that falls in a year and is still there at the end of it, in metres of water. */
  const lasts = (k: number, vapor: number) => (catches(k) ? Math.max(0, -rate(k, vapor) - melt[k]) : 0)

  /** Finds the dampness of the air at which as much falls as evaporates. */
  const settle = (dt: number) => {
    wet.fill(0)
    for (const w of waters) {
      w.area = w.body.areaKm2()
      // Snow on a frozen lake has to go before the lake does.
      for (const [k, share] of w.shares) if (depth[k] === 0) wet[k] += w.area * share
    }
    waters = waters.filter((w) => w.area > 0)
    let lo = 0
    let hi = 0
    for (const k of used) if (wet[k] > 0 || depth[k] > 0) hi = Math.max(hi, damp[k])
    // Bare ground damper than any water stays bare, so it can be left out.
    const active = used.filter((k) => wet[k] > 0 || depth[k] > 0 || (damp[k] < hi && catches(k)))
    for (let i = 0; i < 34; i++) {
      const vapor = (lo + hi) / 2
      let gain = 0
      for (const k of active) {
        const r = rate(k, vapor)
        if (r > 0) gain += r * wet[k] + Math.min(r, depth[k] / dt) * land[k]
        else if (catches(k)) gain += r * land[k]
      }
      if (gain > 0) lo = vapor
      else hi = vapor
    }
    return { vapor: (lo + hi) / 2, active }
  }

  let snow = 0
  for (const dt of steps(years)) {
    const { vapor, active } = settle(dt)
    let falling = 0
    let lasting = 0
    for (const k of active) {
      if (catches(k)) falling += Math.max(0, -rate(k, vapor)) * land[k]
      lasting += lasts(k, vapor) * land[k]
    }
    // Where nothing lasts, everything that evaporates runs back.
    if (lasting === 0) break
    const kept = lasting / falling

    let km3 = 0
    for (const { body, shares } of waters) {
      let metres = 0
      for (const [k, share] of shares) if (depth[k] === 0) metres += Math.max(0, rate(k, vapor)) * share
      if (metres > 0) km3 += body.lower(metres * kept * dt)
    }
    for (const k of used) {
      if (depth[k] === 0) continue
      const lost = Math.min(depth[k], Math.max(0, rate(k, vapor) + melt[k]) * dt)
      depth[k] -= lost
      km3 += (lost / 1000) * land[k]
    }

    // Share it out over the cold ground, and again if some of that is full.
    while (km3 > 1e-9) {
      let total = 0
      for (const k of used) total += lasts(k, vapor) * land[k]
      if (total === 0) {
        // The cold ground is full, so ice flows out onto the next coldest.
        const k = used.find(catches) ?? used.find((k) => land[k] > 0)!
        const room = catches(k) ? ((max - depth[k]) / 1000) * land[k] : Infinity
        depth[k] += (Math.min(km3, room) * 1000) / land[k]
        km3 -= Math.min(km3, room)
        continue
      }
      const each = (km3 * 1000) / total
      km3 = 0
      for (const k of used) {
        if (lasts(k, vapor) === 0) continue
        const next = depth[k] + lasts(k, vapor) * each
        depth[k] = Math.min(next, max)
        km3 += ((next - depth[k]) / 1000) * land[k]
      }
    }
  }
  for (const k of used) snow += (depth[k] / 1000) * land[k]

  // Classes with no ground of their own take the values of the next warmer one.
  const thick = new Float64Array(CLASSES)
  const runoff = new Float64Array(CLASSES)
  const loss = new Float64Array(CLASSES)
  const { vapor } = settle(1)
  for (let k = CLASSES - 1; k >= 0; k--) {
    if (land[k] > 0) {
      thick[k] = (depth[k] * 1000) / ICE_DENSITY
      const r = rate(k, vapor)
      loss[k] = Math.max(0, r)
      if (catches(k)) runoff[k] = Math.min(Math.max(0, -r), melt[k])
    } else if ((k + 1) % HOTTEST !== 0) {
      thick[k] = thick[k + 1]
      runoff[k] = runoff[k + 1]
      loss[k] = loss[k + 1]
    }
  }
  return { snow: snowOf(snow, thick), runoff, loss, vapor }
}
