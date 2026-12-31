/**
 * Dust storms. Dust keeps sunlight from the ground by day, and sends heat back
 * down day and night. So afternoons get colder and nights warmer, while the
 * average changes little. Storms last weeks or months, which is too short to
 * matter to ice, seas or plants.
 */
import { DEG } from '../globe/geo.ts'
import { PRESSURE_TODAY, climateFor, temperatureAt, type Climate } from './climate.ts'
import { BANDS, GROUND, STEFAN, bandLat, pushAt, seasonPush, seasonal, sunlightAt } from './seasons.ts'

/** Dust is measured by optical depth. This much is in the air on an ordinary day. */
export const CLEAR = 0.5
/** About the most ever measured, by the Opportunity rover in 2018. */
export const MOST_DUST = 11

/** Share of the light that a grain scatters rather than soaks up, and how far forward it goes. */
const SCATTERED = 0.97
const FORWARD = 0.7
/** Dust is about half as opaque to heat from the ground as to sunlight. */
const TO_HEAT = 0.5
/** Dust is a little colder than the ground and the rest of the planet: chosen to fit measured storms. */
const COOLER = 0.95
const LOCAL = 0.7

/** How well the ground holds heat, in J/(m² K s^½): typical for the Viking landing sites. */
const INERTIA = 250
const SOL = 88_775
/** Heat the air takes from the ground for each kelvin between them, in W/m², at 6.1 mbar. */
const TOUCH = 0.14

/** Share of the sunlight that gets through, counting what is scattered (two-stream formula). */
function through(dust: number) {
  const u = Math.sqrt((1 - SCATTERED * FORWARD) / (1 - SCATTERED))
  const x = Math.sqrt(3 * (1 - SCATTERED) * (1 - SCATTERED * FORWARD)) * dust
  return (4 * u) / ((u + 1) ** 2 * Math.exp(x) - (u - 1) ** 2 * Math.exp(-x))
}
/** Sunlight reaching the ground, compared with an ordinary day. */
export const sunlightLeft = (dust: number) => through(dust) / through(CLEAR)

/** Share of the heat from the ground that dust catches and gives off itself. */
const catches = (dust: number) => 1 - Math.exp(-1.66 * TO_HEAT * dust)

export interface Day {
  mean: number
  /** Just before dawn, and in the early afternoon. */
  low: number
  high: number
}

const STEPS = 48
const LAYERS = 10

/** Layers of ground, thicker with depth, and how heat moves between them. */
const HEAT_CAPACITY = 1.2e6
const CONDUCTS = INERTIA ** 2 / HEAT_CAPACITY
const DEPTHS = Float64Array.from(
  { length: LAYERS },
  (_, i) => Math.sqrt(((CONDUCTS / HEAT_CAPACITY) * SOL) / Math.PI) * 0.14 * 1.5 ** i,
)

/**
 * Repeats a day until it settles. `target` is the average the ground must keep,
 * and the answer then says how much other heat that takes. Otherwise that heat
 * is given, and the ground finds its own average.
 */
function settle(sun: Float64Array, touch: number, start: number, heat: number, target: number | null): Day & { heat: number } {
  const dt = SOL / STEPS
  const t = new Float64Array(LAYERS).fill(start)
  const b = new Float64Array(LAYERS)
  const r = new Float64Array(LAYERS)
  const links = new Float64Array(LAYERS + 1)
  for (let j = 1; j < LAYERS; j++) links[j] = (2 * CONDUCTS) / (DEPTHS[j] + DEPTHS[j - 1])
  let mean = start
  let low = 0
  let high = 0
  for (let day = 0; day < 40; day++) {
    let sum = 0
    let net = 0
    low = Infinity
    high = -Infinity
    for (let i = 0; i < STEPS; i++) {
      const gain = sun[i] + heat
      const now = t[0]
      const cube = STEFAN * now * now * now
      for (let j = 0; j < LAYERS; j++) {
        const holds = (HEAT_CAPACITY * DEPTHS[j]) / dt
        b[j] = holds + links[j] + links[j + 1]
        r[j] = holds * t[j]
      }
      b[0] += 4 * cube + touch
      r[0] += gain + 3 * cube * now + touch * mean
      for (let j = 1; j < LAYERS; j++) {
        const m = links[j] / b[j - 1]
        b[j] -= m * links[j]
        r[j] += m * r[j - 1]
      }
      t[LAYERS - 1] = r[LAYERS - 1] / b[LAYERS - 1]
      for (let j = LAYERS - 2; j >= 0; j--) t[j] = (r[j] + links[j + 1] * t[j + 1]) / b[j]
      sum += t[0]
      low = Math.min(low, t[0])
      high = Math.max(high, t[0])
      net += gain - STEFAN * t[0] ** 4
    }
    mean = sum / STEPS
    const slope = 4 * STEFAN * mean ** 3
    // Move the whole column toward balance at once, because the deep ground is slow.
    const spare = net / STEPS
    const off = target === null ? spare / slope : target - mean
    if (day > 5 && Math.abs(off) < 0.03 && Math.abs(spare / slope) < 0.03) break
    if (target !== null) heat -= spare
    for (let j = 0; j < LAYERS; j++) t[j] += off
    mean += off
  }
  return { mean, low, high, heat }
}

/**
 * Share of the ground's heat that gets past the air itself, compared with Mars
 * today. Thick air already holds much of it back, which leaves less for dust.
 */
const escapes = ({ mean, greenhouse }: Climate) => ((mean - greenhouse) / mean) ** 4
const ESCAPES_TODAY = escapes(climateFor(PRESSURE_TODAY))

/** An ordinary day and a dusty one, for ground whose average is known. Season in radians. */
export function dustyDay(
  average: number,
  lat: number,
  season: number,
  climate: Climate,
  pressure: number,
  dust: number,
  clear = CLEAR,
): { clear: Day; dusty: Day } {
  const sun = Float64Array.from({ length: STEPS }, (_, i) =>
    GROUND * (1 + climate.sunlight) * sunlightAt(lat, season, ((i + 0.5) / STEPS - 0.5) * 2 * Math.PI))
  const touch = (TOUCH * pressure) / 6.1
  const usual = settle(sun, touch, average, 0, average)
  const warmth = COOLER * (LOCAL * average + (1 - LOCAL) * climate.mean)
  const back = ((catches(dust) - catches(clear)) * STEFAN * warmth ** 4 * escapes(climate)) / ESCAPES_TODAY
  const left = through(dust) / through(clear)
  return { clear: usual, dusty: settle(sun.map((s) => s * left), touch, usual.mean, usual.heat + back, null) }
}

export interface Storm {
  dust: number
  /** Share of the usual sunlight that reaches the ground. */
  sunlight: number
  /** Change in the daily average of bare ground in each band, in kelvin. */
  shift: Float64Array
  /** At the equator, at height zero. */
  clear: Day
  dusty: Day
}

export const NO_SHIFT = new Float64Array(BANDS)
/** Every third band is worked out, and the rest lie between. */
const EVERY = 3

/** What a storm over the whole planet does in a season, or on average over four of them. */
export function stormFor(dust: number, season: number | null, climate: Climate, pressure: number): Storm {
  const seasons = season === null ? [0, 90, 180, 270].map((s) => s * DEG) : [season]
  const { mean: planet, sunlight } = climate
  const some = Array.from({ length: (BANDS - 1) / EVERY + 1 }, (_, i) => bandLat(i * EVERY))
  const sum = new Float64Array(some.length)
  const add = (a: Day, b: Day) => ({
    mean: a.mean + b.mean / seasons.length,
    low: a.low + b.low / seasons.length,
    high: a.high + b.high / seasons.length,
  })
  let clear: Day = { mean: 0, low: 0, high: 0 }
  let dusty = clear
  for (const s of seasons) {
    const push = seasonPush(s, pressure, sunlight)
    some.forEach((lat, i) => {
      const average = seasonal(temperatureAt(climate, lat, 0), pushAt(push, lat), planet)
      const day = dustyDay(average, lat, s, climate, pressure, dust)
      sum[i] += (day.dusty.mean - day.clear.mean) / seasons.length
      if (i !== (some.length - 1) / 2) return
      clear = add(clear, day.clear)
      dusty = add(dusty, day.dusty)
    })
  }
  const shift = Float64Array.from({ length: BANDS }, (_, b) => {
    const i = Math.min(some.length - 2, Math.floor(b / EVERY))
    return sum[i] + (sum[i + 1] - sum[i]) * (b / EVERY - i)
  })
  return { dust, sunlight: sunlightLeft(dust), shift, clear, dusty }
}
