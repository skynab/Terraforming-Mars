import {
  FREEZING,
  PRESSURE_TODAY,
  SCALE_HEIGHT,
  airMass,
  climateFor,
  cosmicDose,
  pressureAt,
  pressureOf,
  temperatureAt,
  waterState,
  type Climate,
  type Warming,
  type WaterState,
} from './climate.ts'
import { LOSS_TODAY, cosmicRayShare, lossFactor, type MagneticField } from './magnetic.ts'
import type { Strike } from './crater.ts'
import { NORTH_BASIN } from './flood.ts'
import { MARS_AREA_KM2, type Outcome, type Planet, type Water } from './planet.ts'
import { NO_SNOW, dryOut, type Body, type Snow } from './vapor.ts'

/** Dry ice at the south pole holds about as much CO2 as the air does today. */
export const POLAR_CO2 = 6
/** Further CO2 in soil and rock, for about 20 mbar of known reserves in all. */
export const SOIL_CO2 = 14
/** Lowest air pressure for normal plant growth, about 10 kPa. */
export const PLANT_PRESSURE = 100
/** Thinnest snow that counts as cover, in metres of ice. */
export const THIN_SNOW = 0.1
/** Coldest yearly average for plants: roughly Arctic tundra. */
export const PLANT_TEMPERATURE = FREEZING - 10

const SECONDS_PER_YEAR = 3.15576e7

export interface Controls extends Warming {
  /** Realistic links the controls and limits them to what Mars has. */
  mode: 'sandbox' | 'realistic'
  field: MagneticField
  /** Sandbox: air pressure in millibar. */
  pressure: number
  /** Realistic: CO2 driven out of soil and rock, in millibar. */
  soilCO2: number
  /** Realistic: years since the changes were made. */
  years: number
  /** Share of polar ice melted, 0 to 1. */
  melt: number
  /** Sandbox: sea level in metres, or 'meltwater'. */
  sea: number | 'meltwater'
  /** Sandbox: share of dry land with plants, 0 to 1. */
  plants: number
  /** Meteor strikes, oldest first. */
  strikes: readonly Strike[]
}

export interface World {
  water: Outcome
  pressure: number
  climate: Climate
  /** Kelvin added to the average by each warming tool. */
  warming: { mirrors: number; gas: number }
  /** Air lost to space, in kilograms per second. */
  lossRate: number
  /** Cosmic ray dose at the surface, millisieverts per year. */
  dose: number
  /** State of most of the sea, or null when there is none. */
  seaState: WaterState | null
  /** Share of the lake area that is liquid, 0 to 1. */
  liquidLakes: number
  /** Water that evaporated and fell again as snow. Its depth goes by the temperature in `before`. */
  snow: Snow
  /** Climate when the changes were made, before any air was lost. */
  before: Climate
  /** Share of the planet with at least THIN_SNOW, 0 to 1. */
  snowCover: number
  /** Whether cold water is drawn as ice. */
  freezes: boolean
  plants: {
    /** Plants grow where it is warmer than this and lower than maxHeight. */
    minTemperature: number
    maxHeight: number
    /** Share of the whole planet. */
    coverage: number
    /** What rules plants out. Empty when they can grow. */
    missing: string[]
  }
}

/** Evenly spread places, used to measure plant cover and the state of the sea. */
const SPOTS = Array.from({ length: 12_000 }, (_, i, n = 12_000) => ({
  lat: Math.asin(1 - (2 * (i + 0.5)) / n),
  lon: ((i * 2.399963229728653) % (2 * Math.PI)) - Math.PI,
}))

const spotCache = new WeakMap<
  Planet,
  { melt: number; version: number; reachVersion: number; ground: Float32Array; ice: Float32Array; reach: Float32Array }
>()

function spotsOf(planet: Planet, melt: number) {
  const cached = spotCache.get(planet)
  if (cached?.melt === melt && cached.version === planet.version && cached.reachVersion === planet.reachVersion) return cached
  const fresh = {
    melt,
    version: planet.version,
    reachVersion: planet.reachVersion,
    ground: Float32Array.from(SPOTS, (s) => planet.ground(s.lon, s.lat)),
    ice: Float32Array.from(SPOTS, (s) => planet.iceLeft(s.lon, s.lat)),
    reach: Float32Array.from(SPOTS, (s) => planet.reachAt(s.lon, s.lat)),
  }
  spotCache.set(planet, fresh)
  return fresh
}

const lakeCache = new WeakMap<Planet, { version: number; lake: Float32Array }>()

function lakesAt(planet: Planet) {
  const cached = lakeCache.get(planet)
  if (cached?.version === planet.lakesVersion) return cached.lake
  const lake = Float32Array.from(SPOTS, (s) => planet.lakeAt(s.lon, s.lat))
  lakeCache.set(planet, { version: planet.lakesVersion, lake })
  return lake
}

/** Lets the water evaporate and snow out for some years, and lowers the sea and lakes to match. */
function weather(planet: Planet, c: Controls, climate: Climate, { seaLevel, sea, lakes }: Water): Snow {
  const { ground, reach } = spotsOf(planet, c.melt)
  const warmth = (lat: number, height: number) => temperatureAt(climate, lat, height)
  const bodies: Body[] = lakes.map((lake) => ({
    surface: [{ temperature: warmth(lake.lat, lake.level), share: 1 }],
    areaKm2: () => lake.areaKm2(),
    lower: (metres) => lake.lower(metres),
  }))
  if (sea) {
    const under = SPOTS.filter((_, i) => ground[i] < seaLevel && reach[i] < seaLevel)
    const spots = under.length ? under : [NORTH_BASIN]
    bodies.push({
      surface: spots.map(({ lat }) => ({ temperature: warmth(lat, seaLevel), share: 1 / spots.length })),
      areaKm2: () => sea.areaKm2(),
      lower: (metres) => sea.lower(metres),
    })
  }
  const land = SPOTS.map(({ lat }, i) => warmth(lat, ground[i]))
  return dryOut(bodies, land, MARS_AREA_KM2 / SPOTS.length, c.sunlight, c.years)
}

/** Pressure left after losing air at a steady rate for some years. */
export const pressureAfter = (start: number, lossRate: number, years: number) =>
  Math.max(0, start - pressureOf(lossRate * years * SECONDS_PER_YEAR))

/** Years until all of an atmosphere is gone at a steady rate. */
export const yearsToLose = (pressure: number, lossRate: number) =>
  airMass(pressure) / lossRate / SECONDS_PER_YEAR

/** Runs every module in order: field, air, temperature, ice, water, plants. */
export function simulate(planet: Planet, c: Controls): World {
  const realistic = c.mode === 'realistic'
  const lossRate = LOSS_TODAY * lossFactor(c.field)
  const firstPressure = realistic ? PRESSURE_TODAY + POLAR_CO2 * c.melt + c.soilCO2 : c.pressure
  const pressure = realistic ? pressureAfter(firstPressure, lossRate, c.years) : c.pressure
  const climate = climateFor(pressure, c)
  const mirrorsOnly = climateFor(pressure, { sunlight: c.sunlight, gas: 0 }).mean
  const warming = {
    mirrors: mirrorsOnly - climateFor(pressure).mean,
    gas: climate.mean - mirrorsOnly,
  }
  const dose = cosmicDose(pressure) * cosmicRayShare(c.field)
  planet.setStrikes(c.strikes)
  const before = climateFor(firstPressure, c)
  let snow = NO_SNOW
  const water = planet.apply({
    melt: c.melt,
    sea: realistic ? 'meltwater' : c.sea,
    dry: realistic && c.years > 0 ? (water) => (snow = weather(planet, c, before, water)) : undefined,
  })
  const { ground, ice, reach } = spotsOf(planet, c.melt)
  const lake = lakesAt(planet)
  const snowy = SPOTS.map(({ lat }, i) => snow.at(temperatureAt(before, lat, ground[i])) >= THIN_SNOW)

  const states = { frozen: 0, liquid: 0, boiling: 0 }
  const land: number[] = []
  const lakeStates = { ...states }
  const stateAt = (lat: number, level: number) =>
    waterState(temperatureAt(climate, lat, level), pressureAt(pressure, level))
  SPOTS.forEach(({ lat }, i) => {
    if (ground[i] < water.seaLevel && reach[i] < water.seaLevel) states[stateAt(lat, water.seaLevel)]++
    else if (planet.lakesOn && ground[i] < lake[i]) lakeStates[stateAt(lat, lake[i])]++
    else if (ice[i] < 5 && !snowy[i]) land.push(i)
  })
  // Lakes too small to hold one of the places are judged by the largest.
  let inLakes = lakeStates.frozen + lakeStates.liquid + lakeStates.boiling
  if (inLakes === 0 && water.largestLake) {
    inLakes = 1
    lakeStates[stateAt(water.largestLake.lat, water.largestLake.level)]++
  }
  const wet = states.frozen + states.liquid + states.boiling
  const seaState =
    wet === 0
      ? null
      : (Object.keys(states) as WaterState[]).reduce((a, b) => (states[b] > states[a] ? b : a))

  const warmth = (i: number) => temperatureAt(climate, SPOTS[i].lat, ground[i])
  let minTemperature = PLANT_TEMPERATURE
  let maxHeight = Infinity
  const missing: string[] = []
  if (realistic) {
    maxHeight = pressure > 0 ? SCALE_HEIGHT * Math.log(pressure / PLANT_PRESSURE) : -Infinity
    if (!land.some((i) => warmth(i) > PLANT_TEMPERATURE)) missing.push('warmth')
    if (!land.some((i) => ground[i] < maxHeight)) missing.push('air pressure')
    if (states.liquid + lakeStates.liquid === 0) missing.push('liquid water')
    if (missing.length) minTemperature = Infinity
  } else {
    // Fill the warmest, lowest land first until the chosen share is covered.
    const sorted = Float32Array.from(land, warmth).sort()
    const covered = Math.round(sorted.length * c.plants)
    minTemperature = covered === 0 ? Infinity : (sorted[sorted.length - covered - 1] ?? 0)
  }
  const growing = land.filter((i) => warmth(i) > minTemperature && ground[i] < maxHeight).length

  return {
    water,
    pressure,
    climate,
    warming,
    lossRate,
    dose,
    seaState,
    liquidLakes: inLakes === 0 ? 0 : lakeStates.liquid / inLakes,
    snow,
    before,
    snowCover: snowy.filter(Boolean).length / SPOTS.length,
    freezes: realistic,
    plants: { minTemperature, maxHeight, coverage: growing / SPOTS.length, missing },
  }
}
