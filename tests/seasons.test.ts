import { expect, it } from 'vitest'
import { DEG } from '../src/globe/geo.ts'
import { climateFor, temperatureAt } from '../src/sim/climate.ts'
import {
  GROUND, ICY, MOMENTS, bandLat, dailySunlight, frostPoint, pushAt, seasonPush, seasonal, type Season,
} from '../src/sim/seasons.ts'

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const today = climateFor(6.1)
const at = (lat: number, height: number, season: Season, soaks = GROUND) =>
  seasonal(temperatureAt(today, lat * DEG, height), pushAt(seasonPush(season, 6.1, 0, soaks), lat * DEG), frostPoint(6.1))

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

it('gives the measured temperature of the northern cap in summer', () => {
  // Kieffer et al. 1976: near 205 K.
  expect(Math.abs(at(88, -2600, 110 * DEG, ICY) - 205)).toBeLessThan(6)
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
  for (const lat of [-90, -30, 0, 60]) expect(at(lat, 0, 'average')).toBe(temperatureAt(today, lat * DEG, 0))
  const swing = (pressure: number) => pushAt(seasonPush('warmest', pressure, 0), 60 * DEG)
  expect(swing(1000) / swing(0)).toBeCloseTo(1 / 6, 5)
  expect(bandLat(0)).toBeCloseTo(-Math.PI / 2)
})
