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
import { MARS_RADIUS_M } from '../data/heightmap.ts'
import { fromTile, type LonLat } from '../globe/geo.ts'
import { apart, around, asIfWarmer, drynessAt, gardenOf, type Colonies, type ColonyFacts } from './colony.ts'
import type { Strike } from './crater.ts'
import { CLEAR, NO_SHIFT, stormFor, type Storm } from './dust.ts'
import { NORTH_BASIN } from './flood.ts'
import { MARS_AREA_KM2, type Outcome, type Planet, type Water } from './planet.ts'
import { BANDS, GROUND, ICY, MOMENTS, frostLines, frostPoint, frostYear, nearestMoment, pushAt, seasonPush, seasonal, withAir, yearFor, type Year } from './seasons.ts'
import type { RiverFacts } from './rivers.ts'
import { NO_SNOW, dryOut, mostEvaporation, refill, type Body, type Snow, type Spot, type Weather } from './vapor.ts'

/** Dry ice at the south pole holds about as much CO2 as the air does today. */
export const POLAR_CO2 = 6
/** Further CO2 in soil and rock, for about 20 mbar of known reserves in all. */
export const SOIL_CO2 = 14
/** Lowest air pressure for normal plant growth, about 10 kPa. */
export const PLANT_PRESSURE = 100
/** Thinnest snow that counts as cover, in metres of ice. */
export const THIN_SNOW = 0.1
/** The warmest month must reach this for plants, as at the cold edge of Earth's tundra. */
export const PLANT_TEMPERATURE = FREEZING

/**
 * Yearly average that lichen needs, -25 °C. Our estimate: lichens grow in
 * Antarctica's Dry Valleys, which average about -20 °C.
 */
export const LICHEN_TEMPERATURE = FREEZING - 25

const SECONDS_PER_YEAR = 3.15576e7

export interface Controls extends Warming {
  /** Realistic links the controls and limits them to what Mars has. */
  mode: 'sandbox' | 'realistic'
  field: MagneticField
  /** Time of year to show, as degrees around the Sun from the start of northern spring. Null shows the yearly average. */
  season: number | null
  /** Sandbox: air pressure in millibar. */
  pressure: number
  /** Realistic: CO2 driven out of soil and rock, in millibar. */
  soilCO2: number
  /** Realistic: years since the changes were made. */
  years: number
  /** Dust in the air, as optical depth. CLEAR is an ordinary day. */
  dust: number
  /** Share of polar ice melted, 0 to 1. */
  melt: number
  /** Sandbox: sea level in metres, or 'meltwater'. */
  sea: number | 'meltwater'
  /** Sandbox: water colder than freezing is drawn as ice. Realistic always does this. */
  freeze: boolean
  /** Sandbox: share of dry land with plants, 0 to 1. */
  plants: number
  /** Sandbox: the plants are lichen, which puts up with dry air but not with great cold. */
  lichen: boolean
  /** Sandbox: rain that runs off the land, in millimetres a year. */
  rain: number
  /** Meteor strikes, oldest first. */
  strikes: readonly Strike[]
  colonies: readonly LonLat[]
  /** Share of the moisture that colonies draw out of the air around them, 0 to 1. */
  moisture: number
  /** Metres over which the air recovers around a colony. */
  reach: number
  /** Sandbox: colonies put the water on the land around them. */
  watering: boolean
}

export interface World {
  water: Outcome
  /** Average over the year, like everything that builds on it unless it says otherwise. */
  pressure: number
  /** In the season shown. Falls while CO2 is frozen at the poles. */
  pressureNow: number
  /** Lowest and highest pressure of the year. */
  pressureRange: [low: number, high: number]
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
  /** Water that evaporated and fell again as snow. Its depth goes by the yearly average in `before`. */
  snow: Snow
  /** Null when nothing flows. Lags behind the rest, because it takes a second or so to work out. */
  rivers: RiverFacts | null
  /** Null without colonies. */
  colonies: ColonyFacts | null
  /** Null on an ordinary day. */
  storm: Storm | null
  /** Seasonal push on temperature in each band of latitude: for the time shown, and for the warmest month. */
  push: Float64Array
  warmest: Float64Array
  /** Temperature at which CO2 freezes. */
  frost: number
  /** For each band: ground at height zero with a colder yearly average has CO2 frost on it in the season shown. */
  frostLines: Float64Array
  /** How much those change for each metre of height, because CO2 freezes sooner in the thicker air of deep basins. */
  frostSlopes: Float64Array
  /** Weight of all that frost, in kilograms. 0 when no season is shown. */
  frostMass: number
  /** Climate when the changes were made, before any air was lost. */
  before: Climate
  /** Share of the planet with at least THIN_SNOW, 0 to 1. */
  snowCover: number
  /** Whether cold water is drawn as ice. */
  freezes: boolean
  plants: {
    /** Plants grow where the warmest month (Sandbox: the average) is warmer than this, below maxHeight. */
    minTemperature: number
    maxHeight: number
    /** Share of the whole planet. */
    coverage: number
    /** What rules plants out. Empty when they can grow. */
    missing: string[]
    lichen: boolean
  }
  /** Watered land is green where it is warmer than this, and below maxHeight. */
  garden: { minTemperature: number; maxHeight: number }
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
function weather(planet: Planet, c: Controls, climate: Climate, pressure: number, { seaLevel, sea, lakes }: Water): Weather {
  const { ground, reach } = spotsOf(planet, c.melt)
  const warmth = (lat: number, height: number) => temperatureAt(climate, lat, height, ICY)
  const bodies: Body[] = lakes.map((lake) => ({
    surface: [{ lat: lake.lat, temperature: warmth(lake.lat, lake.level), share: 1 }],
    areaKm2: () => lake.areaKm2(),
    lower: (metres) => lake.lower(metres),
  }))
  if (sea) {
    const under = SPOTS.filter((_, i) => ground[i] < seaLevel && reach[i] < seaLevel)
    const spots = under.length ? under : [NORTH_BASIN]
    bodies.push({
      surface: spots.map(({ lat }) => ({ lat, temperature: warmth(lat, seaLevel), share: 1 / spots.length })),
      areaKm2: () => sea.areaKm2(),
      lower: (metres) => sea.lower(metres),
    })
  }
  const land = SPOTS.map(({ lat }, i) => ({ lat, temperature: warmth(lat, ground[i]) }))
  return dryOut(bodies, land, MARS_AREA_KM2 / SPOTS.length, { pressure, sunlight: c.sunlight, mean: climate.mean }, c.years)
}

/**
 * Water in the air when it has settled between all the water and ice there is
 * now and the coldest ground, in kg/m³.
 */
function vaporNow(climate: Climate, pressure: number, sunlight: number, ground: Float32Array, wet: (i: number) => number | null) {
  const land: Spot[] = []
  const surface: Body['surface'] = []
  SPOTS.forEach(({ lat }, i) => {
    const level = wet(i)
    const spot = { lat, temperature: temperatureAt(climate, lat, level ?? ground[i], ICY) }
    if (level === null) land.push(spot)
    else surface.push({ ...spot, share: 1 })
  })
  if (!surface.length) return 0
  for (const spot of surface) spot.share = 1 / surface.length
  const each = MARS_AREA_KM2 / SPOTS.length
  const body = { surface, areaKm2: () => surface.length * each, lower: () => 0 }
  return dryOut([body], land, each, { pressure, sunlight, mean: climate.mean }, 0).vapor
}

const NO_FROST = { frostLines: new Float64Array(BANDS), frostSlopes: new Float64Array(BANDS) }

/** Straight lines through the frost lines of low and high ground. */
function frostByHeight(season: number, year: Year, pressure: number) {
  const [low, high] = [-4000, 4000].map((height) => frostLines(season, withAir(year, pressureAt(pressure, height))))
  return {
    frostLines: low.map((t, band) => (t + high[band]) / 2),
    frostSlopes: low.map((t, band) => (high[band] - t) / 8000),
  }
}

/**
 * The CO2 that freezes and thaws through the year, for the whole planet at each
 * of MOMENTS: the frost in kilograms, and the pressure of the air that is left.
 * Works in strips of latitude at their average height.
 */
function frostAndAir(ground: Float32Array, climate: Climate, year: Year, pressure: number) {
  // The places are in order from north to south, and each stands for the same area.
  const STRIP = 200
  const each = (STRIP * MARS_AREA_KM2 * 1e6) / SPOTS.length
  const frost = new Float64Array(MOMENTS.length)
  for (let i = 0; i < SPOTS.length; i += STRIP) {
    const { lat } = SPOTS[i + STRIP / 2]
    const height = ground.subarray(i, i + STRIP).reduce((a, b) => a + b) / STRIP
    const here = frostYear(temperatureAt(climate, lat, height), lat, withAir(year, pressureAt(pressure, height)))
    here.forEach((kg, k) => (frost[k] += kg * each))
  }
  const mean = frost.reduce((a, b) => a + b) / frost.length
  // Thin air can run out of CO2 before the cold does.
  const most = Math.max(...frost) - mean
  const share = most > 0 ? Math.min(1, airMass(pressure) / most) : 1
  return {
    frost: frost.map((kg) => kg * share),
    air: frost.map((kg) => Math.max(0, pressure - pressureOf((kg - mean) * share))),
  }
}

/** Pressure left after losing air at a steady rate for some years. */
export const pressureAfter = (start: number, lossRate: number, years: number) =>
  Math.max(0, start - pressureOf(lossRate * years * SECONDS_PER_YEAR))

/** Years until all of an atmosphere is gone at a steady rate. */
export const yearsToLose = (pressure: number, lossRate: number) =>
  airMass(pressure) / lossRate / SECONDS_PER_YEAR

/** Temperature at zero height in the season shown. */
export const seasonTemperature = (w: World, lat: number) =>
  temperatureAt(w.climate, lat, 0) < pushAt(w.frostLines, lat)
    ? w.frost
    : seasonal(temperatureAt(w.climate, lat, 0), pushAt(w.push, lat), w.climate.mean) + pushAt(w.storm?.shift ?? NO_SHIFT, lat)

let lastStorm: { key: string; storm: Storm } | null = null

/** The storm takes some work, and most changes leave it as it was. */
function stormOf(c: Controls, climate: Climate, pressure: number): Storm | null {
  if (c.dust <= CLEAR) return null
  const key = [c.dust, c.season, c.sunlight, c.gas, pressure].join()
  if (lastStorm?.key !== key) lastStorm = { key, storm: stormFor(c.dust, c.season === null ? null : (c.season * Math.PI) / 180, climate, pressure) }
  return lastStorm.storm
}

/** Dry land within a distance of any site that passes a test, in km². */
function gardenArea(planet: Planet, sites: readonly LonLat[], radius: number, grows: (lat: number, height: number) => boolean): number {
  const STEPS = 20
  const angle = radius / MARS_RADIUS_M
  const cell = ((2 * radius) / STEPS / 1000) ** 2
  let km2 = 0
  sites.forEach((site, i) => {
    for (let a = 0; a < STEPS; a++)
      for (let b = 0; b < STEPS; b++) {
        const [x, y] = [a, b].map((k) => ((k + 0.5) / STEPS) * 2 - 1)
        if (x * x + y * y > 1) continue
        const at = fromTile(site, x * angle, y * angle)
        // Land near two colonies counts once, for the first.
        if (sites.some((other, j) => j < i && apart(other, at) < angle)) continue
        const height = planet.ground(at.lon, at.lat)
        if (planet.waterAt(at.lon, at.lat) <= height && grows(at.lat, height)) km2 += cell
      }
  })
  return km2
}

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
  let weathered: Weather | null = null
  const water = planet.apply({
    melt: c.melt,
    sea: realistic ? 'meltwater' : c.sea,
    dry: realistic ? (water) => (weathered = weather(planet, c, before, firstPressure, water)) : undefined,
  })
  const { snow, runoff, loss } = (weathered as Weather | null) ?? { snow: NO_SNOW, runoff: null, loss: null }
  const dry = c.colonies.filter(({ lon, lat }) => planet.waterAt(lon, lat) <= planet.ground(lon, lat))
  const colonies: Colonies | null = dry.length && c.moisture > 0 ? { sites: dry, draw: c.moisture, reach: c.reach } : null
  if (realistic) {
    const flows = runoff?.some((metres) => metres > 0)
    planet.setRain(flows ? { climate: before, runoff: runoff!, loss: loss! } : null, [c.soilCO2, c.sunlight, c.gas, c.melt, c.years, runoff?.reduce((a, b) => a + b)].join(), colonies)
  } else {
    const lost = mostEvaporation(c.sunlight)
    planet.setRain(c.rain > 0 ? { runoff: c.rain / 1000, loss: lost } : null, [c.rain, lost].join(), colonies)
  }
  const { ground, ice, reach } = spotsOf(planet, c.melt)
  const lake = lakesAt(planet)
  const dryness = SPOTS.map((spot) => (colonies ? drynessAt(colonies, spot) : 0))
  const snowy = SPOTS.map(({ lat }, i) => snow.at(lat, asIfWarmer(temperatureAt(before, lat, ground[i], ICY), dryness[i])) >= THIN_SNOW)

  const season = c.season === null ? 'average' : (c.season * Math.PI) / 180
  const push = seasonPush(season, pressure, c.sunlight)
  const year = yearFor(pressure, c.sunlight, climate.mean, GROUND)
  const warmest = seasonPush('warmest', pressure, c.sunlight)
  const frost = frostPoint(pressure)
  const cycle = frostAndAir(ground, climate, year, pressure)
  const now = typeof season === 'string' ? null : nearestMoment(season)
  const pressureNow = now === null ? pressure : cycle.air[now]
  const states = { frozen: 0, liquid: 0, boiling: 0 }
  const land: number[] = []
  const lakeStates = { ...states }
  const inSeason = (push: Float64Array, lat: number, height: number) =>
    seasonal(temperatureAt(climate, lat, height), pushAt(push, lat), climate.mean)
  let everLiquid = false
  const stateAt = (lat: number, level: number) => {
    everLiquid ||= waterState(inSeason(warmest, lat, level), pressureAt(pressure, level)) === 'liquid'
    return waterState(inSeason(push, lat, level), pressureAt(pressureNow, level))
  }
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

  const warmth = (i: number) =>
    realistic ? inSeason(warmest, SPOTS[i].lat, ground[i]) : temperatureAt(climate, SPOTS[i].lat, ground[i])
  const lichen = !realistic && c.lichen
  let minTemperature = PLANT_TEMPERATURE
  let maxHeight = Infinity
  const missing: string[] = []
  if (realistic) {
    maxHeight = pressure > 0 ? SCALE_HEIGHT * Math.log(pressure / PLANT_PRESSURE) : -Infinity
    if (!land.some((i) => warmth(i) > PLANT_TEMPERATURE)) missing.push('a warm enough summer')
    if (!land.some((i) => ground[i] < maxHeight)) missing.push('air pressure')
    if (!everLiquid) missing.push('liquid water')
    if (missing.length) minTemperature = Infinity
  } else {
    // Fill the warmest, lowest land first until the chosen share is covered.
    const sorted = Float32Array.from(land, warmth).sort()
    const covered = Math.round(sorted.length * c.plants)
    minTemperature = covered === 0 ? Infinity : (sorted[sorted.length - covered - 1] ?? 0)
    if (lichen) minTemperature = Math.max(minTemperature, LICHEN_TEMPERATURE)
  }
  // Plants thin out as the air dries. Lichen does not.
  const growing = land.reduce((sum, i) => sum + (warmth(i) > minTemperature && ground[i] < maxHeight ? (lichen ? 1 : 1 - dryness[i]) : 0), 0)

  const garden = { minTemperature: PLANT_TEMPERATURE, maxHeight: SCALE_HEIGHT * Math.log(pressure / PLANT_PRESSURE) }
  const gardenRadius = !realistic && c.watering && colonies ? gardenOf(c.reach) : 0
  const gardenKm2 = gardenRadius ? gardenArea(planet, dry, gardenRadius, (lat, height) => temperatureAt(climate, lat, height) > garden.minTemperature && height < garden.maxHeight) : 0

  let vapor = 0
  let perDay = 0
  if (c.colonies.length) {
    vapor = vaporNow(climate, pressure, c.sunlight, ground, (i) =>
      ground[i] < water.seaLevel && reach[i] < water.seaLevel ? water.seaLevel
      : planet.lakesOn && ground[i] < lake[i] ? lake[i]
      : ice[i] >= 5 || snowy[i] ? ground[i] : null)
    if (colonies) {
      const metres = around(colonies, (missing) => refill(vapor * missing, c.sunlight))
      perDay = (metres * 1000) / 365.25
    }
  }

  return {
    water,
    pressure,
    pressureNow,
    pressureRange: [Math.min(...cycle.air), Math.max(...cycle.air)],
    climate,
    warming,
    lossRate,
    dose,
    seaState,
    liquidLakes: inLakes === 0 ? 0 : lakeStates.liquid / inLakes,
    snow,
    rivers: planet.rivers?.facts ?? null,
    colonies: c.colonies.length ? { sites: dry, draw: c.moisture, reach: c.reach, drowned: c.colonies.length - dry.length, vapor, perDay, garden: gardenRadius, gardenKm2 } : null,
    storm: stormOf(c, climate, pressure),
    push,
    warmest: realistic ? warmest : seasonPush('average', pressure, 0),
    frost,
    ...(typeof season === 'string' ? NO_FROST : frostByHeight(season, year, pressure)),
    frostMass: now === null ? 0 : cycle.frost[now],
    before,
    snowCover: snowy.filter(Boolean).length / SPOTS.length,
    freezes: realistic || c.freeze,
    plants: { minTemperature, maxHeight, coverage: growing / SPOTS.length, missing, lichen },
    garden,
  }
}
