import { expect, it } from 'vitest'
import { DEG } from '../src/globe/geo.ts'
import { climateFor, skyColor, temperatureAt } from '../src/sim/climate.ts'
import { CLEAR, MOST_DUST, dustyDay, stormFor, sunlightLeft } from '../src/sim/dust.ts'
import { bandLat, dailySunlight, pushAt, seasonPush, seasonal, sunlightAt } from '../src/sim/seasons.ts'

const today = climateFor(6.1)

function storm(lat: number, ls: number, height: number, dust: number, clear: number) {
  const push = pushAt(seasonPush(ls * DEG, 6.1, 0), lat * DEG)
  const average = seasonal(temperatureAt(today, lat * DEG, height), push, today.mean)
  const day = dustyDay(average, lat * DEG, ls * DEG, today, 6.1, dust, clear)
  return { average, ...day, high: day.dusty.high - day.clear.high, low: day.dusty.low - day.clear.low, mean: day.dusty.mean - day.clear.mean }
}

it('gives the same sunlight by the hour as by the day', () => {
  for (const lat of [-60, 0, 35]) {
    let sum = 0
    for (let i = 0; i < 2000; i++) sum += sunlightAt(lat * DEG, 250 * DEG, ((i + 0.5) / 2000 - 0.5) * 2 * Math.PI)
    expect(sum / 2000 / dailySunlight(lat * DEG, 250 * DEG)).toBeCloseTo(1, 2)
  }
})

it('changes nothing on an ordinary day', () => {
  const s = storm(0, 90, 0, CLEAR, CLEAR)
  expect(sunlightLeft(CLEAR)).toBe(1)
  expect(s.clear.mean).toBeCloseTo(s.average, 0)
  expect(Math.abs(s.mean)).toBeLessThan(0.2)
  expect(skyColor(6.1, 0)).toEqual(skyColor(6.1))
})

// Changes in daily highs and lows, from Viking hourly air temperatures.
it.each([
  ['Viking 1, first storm of 1977', 22.3, 212, -3600, 2.6, 1, -17, 8],
  ['Viking 1, second storm of 1977', 22.3, 279, -3600, 3, 1.2, -18, 8],
  ['Viking 2, second storm of 1977', 47.6, 284, -4500, 2, 1, -3, 7],
])('is close to %s', (_, lat, ls, height, dust, clear, high, low) => {
  const s = storm(lat, ls, height, dust, clear)
  expect(Math.abs(s.high - high)).toBeLessThan(6)
  expect(Math.abs(s.low - low)).toBeLessThan(6)
  expect(Math.abs(s.mean)).toBeLessThan(6)
})

it('lets less sunlight through as the dust thickens', () => {
  let last = 1
  for (let dust = CLEAR + 0.5; dust <= MOST_DUST; dust += 0.5) {
    const left = sunlightLeft(dust)
    expect(left).toBeLessThan(last)
    expect(left).toBeGreaterThan(0.1)
    last = left
  }
})

it('matters less to the average under thick air, which already holds heat', () => {
  const size = (pressure: number) =>
    Math.max(...stormFor(8.5, null, climateFor(pressure), pressure).shift.map(Math.abs))
  expect(size(1000)).toBeLessThan(size(6.1))
})

it('covers the whole planet without jumps', () => {
  const { shift } = stormFor(8.5, 270 * DEG, today, 6.1)
  shift.forEach((s, i) => {
    expect(Number.isFinite(s)).toBe(true)
    if (i) expect(Math.abs(s - shift[i - 1]), `${bandLat(i) / DEG}`).toBeLessThan(8)
  })
})
