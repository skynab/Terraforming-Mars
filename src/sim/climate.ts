/**
 * Simplified climate of Mars. Temperatures are yearly averages in kelvin and
 * pressures are in millibar unless a name says otherwise.
 *
 * Temperature formulas: Zubrin & McKay 1993, "Technological Requirements for
 * Terraforming Mars", equations 1-4, for a CO2 atmosphere.
 */
import { MARS_AREA_KM2 } from './planet.ts'
import { GROUND, STEFAN, SWINGS, YEARLY, pushAt } from './seasons.ts'

export const FREEZING = 273.15
export const PRESSURE_TODAY = 6.1
/** Average cooling with height, kelvin per metre. */
export const LAPSE = 0.0025
/** Height over which the air thins by a factor of e, in metres. */
export const SCALE_HEIGHT = 11_000

const GRAVITY = 3.72
const BLACK_BODY = 213.5
const POLE_GAP = 75

export interface Climate {
  mean: number
  pole: number
  equator: number
  /** Extra sunlight, as a share of what Mars gets today. */
  sunlight: number
  /** Part of the average that comes from the air holding heat in, in kelvin. */
  greenhouse: number
}

/** Ways to heat the planet from outside or by trapping more heat. */
export interface Warming {
  /** Extra sunlight from orbital mirrors, as a share of what Mars gets today. */
  sunlight: number
  /** Artificial greenhouse gas (C3F8) in the air: its partial pressure in pascals. */
  gas: number
}

/** The published results for C3F8 stop here, in pascals. */
export const MAX_GAS = 1

/**
 * Warming by C3F8 in kelvin. Marinova et al. 2005 give 0.56 K at 0.001 Pa and
 * 33.5 K at 1 Pa for Mars today. Our estimate: a power law through both points,
 * and the same warming in thicker air.
 */
export const gasWarming = (gas: number) => 33.5 * gas ** (Math.log10(33.5 / 0.56) / 3)

export function climateFor(pressure: number, { sunlight, gas }: Warming = { sunlight: 0, gas: 0 }): Climate {
  const bar = pressure / 1000
  const sun = 1 + sunlight
  const greenhouse = 20 * (1 + sun) * Math.sqrt(bar) + gasWarming(gas)
  const mean = BLACK_BODY * sun ** 0.25 + greenhouse
  return { mean, pole: mean - POLE_GAP / (1 + 5 * bar), equator: 1.1 * mean, sunlight, greenhouse }
}

/**
 * Yearly average at a place. The published formula makes the poles colder than
 * their own sunlight would keep them, so that sunlight sets a lower limit. The
 * air's warming is added to it, and fades with height as the air thins.
 * `soaks` is the share of sunlight the surface takes in. The shader has a copy.
 */
export function temperatureAt(climate: Climate, lat: number, height: number, soaks = GROUND): number {
  const { equator, pole, sunlight, greenhouse } = climate
  const formula = equator - (equator - pole) * Math.abs(Math.sin(lat)) ** 1.5 - LAPSE * height
  const alone = ((SWINGS * soaks * (1 + sunlight) * pushAt(YEARLY, lat)) / STEFAN) ** 0.25
  return Math.max(formula, alone + greenhouse * Math.min(1, Math.exp(-height / SCALE_HEIGHT)))
}

export const pressureAt = (pressure: number, height: number) =>
  pressure * Math.exp(-height / SCALE_HEIGHT)

export type WaterState = 'frozen' | 'liquid' | 'boiling'

export function waterState(temperature: number, pressure: number): WaterState {
  if (temperature < FREEZING) return 'frozen'
  // Clausius-Clapeyron: pressure at which water boils at this temperature.
  const boiling = 6.117 * Math.exp(19.83 * (1 - 273.16 / temperature))
  return pressure > boiling ? 'liquid' : 'boiling'
}

/** Mass of an atmosphere in kilograms, and the reverse. */
export const airMass = (pressure: number) => (pressure * 100 * MARS_AREA_KM2 * 1e6) / GRAVITY
export const pressureOf = (mass: number) => (mass * GRAVITY) / (MARS_AREA_KM2 * 1e6) / 100

/** Mass of C3F8 in the air, in kilograms. Its molecules weigh 188 to CO2's 44. */
export const gasMass = (gas: number) => airMass(gas / 100) * (188.02 / 44.01)

const MARS_RADIUS_KM = Math.sqrt(MARS_AREA_KM2 / (4 * Math.PI))
/** Least mirror area in square kilometres: facing the Sun, with nothing lost. */
export const mirrorArea = (sunlight: number) => sunlight * Math.PI * MARS_RADIUS_KM ** 2
/** Mirror mass in kilograms, for the 4 tonnes per km² sail in Zubrin & McKay 1993. */
export const mirrorMass = (sunlight: number) => mirrorArea(sunlight) * 4000

/** Mass of air above each square centimetre of ground, in grams. */
export const airColumn = (pressure: number) => ((pressure * 100) / GRAVITY) * 0.1

const DOSE_TODAY = 0.64 * 365.25
const DOSE_EARTH = 0.3
const EARTH_COLUMN = 1033

/**
 * Yearly cosmic ray dose on the ground in millisieverts, without a magnetic
 * field. Our estimate: an exponential drawn through two known points, Mars today
 * (Curiosity, 0.64 mSv per day) and the average on Earth (UN, 0.3 mSv per year).
 */
export function cosmicDose(pressure: number): number {
  const today = airColumn(PRESSURE_TODAY)
  const perGram = Math.log(DOSE_TODAY / DOSE_EARTH) / (EARTH_COLUMN - today)
  return DOSE_TODAY * Math.exp(-perGram * (airColumn(pressure) - today))
}

/** Daytime sky as red, green, blue from 0 to 1: dusty tan, then blue. */
export function skyColor(pressure: number, dust = 0): [number, number, number] {
  const t = Math.min(1, Math.max(0, Math.log10(Math.max(pressure, 1) / 20) / 1.4))
  const thin = [0.76, 0.6, 0.43]
  const thick = [0.38, 0.62, 0.92]
  // Dust turns any sky brown.
  const brown = [0.74, 0.5, 0.3]
  const dusty = 1 - Math.exp(-dust / 1.5)
  return thin.map((c, i) => c + (thick[i] - c) * t).map((c, i) => c + (brown[i] - c) * dusty) as [number, number, number]
}
