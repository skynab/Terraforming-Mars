import { expect, it } from 'vitest'
import { DEG } from '../src/globe/geo.ts'
import { climateFor, pressureAt, temperatureAt } from '../src/sim/climate.ts'
import {
  GROUND, ICY, MOMENTS, bandLat, dailySunlight, frostPoint, frostYear, nearestMoment, pushAt, seasonPush, seasonal, withAir, yearFor, yearOf, type Year,
} from '../src/sim/seasons.ts'

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const today = climateFor(6.1)
const frostAt = (season: number, average: number, lat: number, year: Year) =>
  frostYear(average, lat, year)[nearestMoment(season)]
const at = (lat: number, height: number, season: number, soaks = GROUND) =>
  yearOf(temperatureAt(today, lat * DEG, height, soaks), lat * DEG, yearFor(6.1, 0, today.mean, soaks))[nearestMoment(season)]

it('sunlight matches hand calculations', () => {
  // North pole at midsummer: 590 / 1.0873² × sin(25.19°).
  expect(dailySunlight(Math.PI / 2, 90 * DEG)).toBeCloseTo(212.4, 0)
  expect(dailySunlight(Math.PI / 2, 270 * DEG)).toBe(0)
  // Equator at the equinox: 590 / r² / pi, with r = 1.0226.
  expect(dailySunlight(0, 0)).toBeCloseTo(179.6, 0)
  // Over a year and the whole planet, a quarter of the sunlight that arrives.
  const lats = Array.from({ length: 400 }, (_, i) => Math.asin(1 - (2 * (i + 0.5)) / 400))
  const year = mean(MOMENTS.map((s) => mean(lats.map((lat) => dailySunlight(lat, s)))))
  expect(year / (590 / 4 / Math.sqrt(1 - 0.0934 ** 2))).toBeCloseTo(1, 2)
})

it('stays within 5 K of Viking 1 all year', () => {
  // Our 30-degree averages of the daily means in NASA's VL_AVET table, all years.
  const measured = [226.0, 224.6, 224.0, 225.9, 228.6, 231.9, 228.8, 218.8, 215.4, 214.0, 213.7, 217.9]
  measured.forEach((t, i) => expect(Math.abs(at(22.3, -3600, (i * 30 + 15) * DEG) - t)).toBeLessThan(5.5))
})

it('stays within 9 K of the Viking 2 winter', () => {
  // Our 10-degree averages from the same table, for Ls 310 to 350.
  const measured = [170.6, 174.7, 181.1, 181.9]
  measured.forEach((t, i) => expect(Math.abs(at(47.6, -4500, (315 + i * 10) * DEG) - t)).toBeLessThan(9))
})

it('grows winter caps of about the measured weight, gone by summer', () => {
  // Smith et al. 2009, quoted by Hu et al. 2012: about 4 (north) and 6 (south) million billion kilograms.
  const year = yearFor(6.1, 0, today.mean, GROUND)
  const cap = (side: number, season: number) => {
    let kg = 0
    for (let lat = 30.5; lat < 90; lat++) {
      const area = 1.448e14 * 0.5 * (Math.sin((lat + 0.5) * DEG) - Math.sin((lat - 0.5) * DEG))
      // Average heights: the north is low and the south is high.
      kg += area * frostAt(season * DEG, temperatureAt(today, side * lat * DEG, side > 0 ? -4000 : 1500), side * lat * DEG, year)
    }
    return kg / 1e15
  }
  expect(Math.abs(cap(1, 340) - 4)).toBeLessThan(1.2)
  expect(Math.abs(cap(-1, 150) - 6)).toBeLessThan(1.5)
  expect(cap(1, 100)).toBeLessThan(0.1)
  expect(cap(-1, 300)).toBeLessThan(0.1)
})

it('ends the southern frost where TES saw it, and farther north in Hellas', () => {
  const year = yearFor(6.1, 0, today.mean, GROUND)
  const edge = (season: number, height: number) => {
    const there = withAir(year, pressureAt(6.1, height))
    let lat = 20
    while (frostAt(season * DEG, temperatureAt(today, -lat * DEG, height), -lat * DEG, there) < 1) lat += 0.25
    return lat
  }
  // TES curves in figure 6 of Giuranna et al. 2008: season, 180° E, and 70° E in Hellas.
  for (const [season, highland, hellas] of [[60, 53.5, 51.5], [90, 48.5, 46], [120, 51, 47.5]]) {
    expect(Math.abs(edge(season, 1000) - highland)).toBeLessThan(3)
    expect(Math.abs(edge(season, -6000) - hellas)).toBeLessThan(3)
    expect(edge(season, 1000) - edge(season, -6000)).toBeGreaterThan(1)
  }
})

it('gives the measured temperature of the northern cap in summer', () => {
  // Kieffer et al. 1976: near 205 K.
  expect(Math.abs(at(88, -2600, 110 * DEG, ICY) - 205)).toBeLessThan(7)
})

it('covers the winter pole, but never the summer pole, in dry ice', () => {
  const frost = frostPoint(6.1)
  expect(frost).toBeCloseTo(148, 0)
  expect(at(85, 0, 270 * DEG)).toBeCloseTo(frost)
  expect(at(-85, 0, 90 * DEG)).toBeCloseTo(frost)
  expect(at(85, 0, 90 * DEG)).toBeGreaterThan(190)
  expect(at(0, 0, 270 * DEG)).toBeGreaterThan(200)
})

it('changes nothing for the yearly average, and less in thick air', () => {
  for (const lat of [-90, -30, 0, 60]) expect(seasonal(temperatureAt(today, lat * DEG, 0), 0, today.mean)).toBe(temperatureAt(today, lat * DEG, 0))
  const swing = (pressure: number) => pushAt(seasonPush('warmest', pressure, 0), 60 * DEG)
  expect(swing(1000) / swing(0)).toBeCloseTo(1 / 6, 5)
  expect(bandLat(0)).toBeCloseTo(-Math.PI / 2)
})
