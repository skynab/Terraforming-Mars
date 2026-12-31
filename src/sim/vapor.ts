/**
 * Slow loss of water to the air, and its return as snow. Water leaves any
 * surface that is damper than the air above it, and settles wherever the ground
 * is colder than the air's dew point. The air itself holds next to nothing, so
 * whatever evaporates in a step falls again in the same step.
 */
import { FREEZING } from './climate.ts'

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
/** Width of the temperature classes, in kelvin. */
const CLASS = 0.5
const CLASSES = 1000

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
const mostEvaporation = (sunlight: number) => ((USABLE * SUNLIGHT * (1 + sunlight)) / LATENT) * TO_METRES

/** Metres of water a year that a surface loses to perfectly dry air. */
export const evaporation = (t: number, sunlight = 0) =>
  Math.min(carried(dampness(t)), mostEvaporation(sunlight))

/** A lake or sea that can lose water from the top. */
export interface Body {
  /** Temperatures of its surface, and the share of its area at each. */
  surface: { temperature: number; share: number }[]
  areaKm2(): number
  /** Takes off this many metres of water, and returns how much that was in km³. */
  lower(metres: number): number
}

export interface Snow {
  km3: number
  /** Thickness in metres, as ice, on ground of a given temperature. */
  at(temperature: number): number
  /** Coldest ground without snow this deep, or 0 if there is none. */
  edge(metres: number): number
}

export const NO_SNOW: Snow = { km3: 0, at: () => 0, edge: () => 0 }

const classOf = (t: number) => Math.min(CLASSES - 1, Math.max(0, Math.floor(t / CLASS)))

/** Moments at which the water is worked out again: always the same, so moving the time slider is smooth. */
export function* steps(years: number): Generator<number> {
  let now = 0
  for (let k = 0; now < years; k++) {
    const next = Math.min(years, 10 ** (k / 10))
    yield next - now
    now = next
  }
}

/**
 * Moves water from the bodies to the coldest ground for some years.
 * `ground` lists equal areas of the planet by their temperature.
 */
export function dryOut(bodies: Body[], ground: number[], areaKm2: number, sunlight: number, years: number): Snow {
  const land = new Float64Array(CLASSES)
  for (const t of ground) land[classOf(t)] += areaKm2
  const depth = new Float64Array(CLASSES) // metres of water, not yet as ice
  const wet = new Float64Array(CLASSES)
  const damp = Float64Array.from({ length: CLASSES }, (_, k) => dampness((k + 0.5) * CLASS))
  const middle = (k: number) => (k + 0.5) * CLASS
  const max = (MAX_SNOW * ICE_DENSITY) / 1000
  const used: number[] = []
  let waters = bodies.map((body) => {
    const shares = new Map<number, number>()
    for (const { temperature, share } of body.surface) {
      const k = classOf(temperature)
      shares.set(k, (shares.get(k) ?? 0) + share)
      wet[k] = 1
    }
    return { body, area: 0, shares: [...shares] }
  })
  for (let k = 0; k < CLASSES; k++) if (land[k] > 0 || wet[k] > 0) used.push(k)
  const catches = (k: number) => land[k] > 0 && middle(k) < FREEZING && depth[k] < max
  const most = mostEvaporation(sunlight)
  const rate = (k: number, vapor: number) => Math.min(carried(damp[k] - vapor), most)

  let snow = 0
  for (const dt of steps(years)) {
    wet.fill(0)
    for (const w of waters) {
      w.area = w.body.areaKm2()
      // Snow on a frozen lake has to go before the lake does.
      for (const [k, share] of w.shares) if (depth[k] === 0) wet[k] += w.area * share
    }
    waters = waters.filter((w) => w.area > 0)
    // The dampness at which as much falls as evaporates.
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
    const vapor = (lo + hi) / 2

    let km3 = 0
    for (const { body, shares } of waters) {
      let metres = 0
      for (const [k, share] of shares) if (depth[k] === 0) metres += Math.max(0, rate(k, vapor)) * share
      if (metres > 0) km3 += body.lower(metres * dt)
    }
    for (const k of used) {
      if (depth[k] === 0) continue
      const lost = Math.min(depth[k], Math.max(0, rate(k, vapor)) * dt)
      depth[k] -= lost
      km3 += (lost / 1000) * land[k]
    }

    // Share it out over the cold ground, and again if some of that is full.
    while (km3 > 1e-9) {
      let total = 0
      for (const k of used) if (catches(k)) total += Math.max(0, -rate(k, vapor)) * land[k]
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
        if (!catches(k)) continue
        const next = depth[k] + Math.max(0, -rate(k, vapor)) * each
        depth[k] = Math.min(next, max)
        km3 += ((next - depth[k]) / 1000) * land[k]
      }
    }
  }
  for (const k of used) snow += (depth[k] / 1000) * land[k]

  // Classes with no ground of their own take the thickness of the next warmer one.
  const thick = new Float64Array(CLASSES)
  for (let k = CLASSES - 2; k >= 0; k--) thick[k] = land[k] > 0 ? (depth[k] * 1000) / ICE_DENSITY : thick[k + 1]
  return {
    km3: snow,
    at: (t) => {
      const x = Math.min(CLASSES - 2, Math.max(0, t / CLASS - 0.5))
      const k = Math.floor(x)
      return thick[k] + (thick[k + 1] - thick[k]) * (x - k)
    },
    edge: (metres) => {
      let k = CLASSES - 1
      while (k >= 0 && thick[k] < metres) k--
      return (k + 1) * CLASS
    },
  }
}
