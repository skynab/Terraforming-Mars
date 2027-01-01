import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../src/Tools.tsx'
import { DEG } from '../src/globe/geo.ts'
import { PRESETS } from '../src/presets.ts'
import { MAX_STRIKES, decode, encode, type Shared } from '../src/share.ts'

const plain: Shared = { settings: DEFAULTS, exaggeration: 5, colorMode: 'natural', showField: false, view: null }
const busy: Shared = {
  settings: {
    mode: 'realistic', melt: 0.37, seaLevel: -2510, meltwaterOnly: true, pressure: 640, soilCO2: 7.5,
    season: 105, years: 2.1e9, sunlight: 0.35, gas: 0.047, plants: 0.62, rain: 160, dust: 4.5, moisture: 0.65, reach: 120_000, watering: true, freeze: true, lichen: true,
    field: { method: 'core', strength: 4500, shieldTesla: 0.4, tilt: 33, toward: -120, flipped: true },
    strikes: [
      { lon: -100.123 * DEG, lat: 45.678 * DEG, size: 21_000, speed: 12_000, angle: 35, from: 225, material: 'iron', melt: 0.25 },
      { lon: 12 * DEG, lat: -89 * DEG, size: 2000, speed: 5000, angle: 90, from: 0, material: 'ice', melt: 0 },
    ],
    colonies: [{ lon: -20.25 * DEG, lat: 8.5 * DEG }, { lon: 170 * DEG, lat: -61.75 * DEG }],
  },
  exaggeration: 12, colorMode: 'temperature', showField: true,
  view: {
    kind: 'region', region: { centre: { lon: 1.2345, lat: -0.5 }, half: 0.25 },
    pose: { x: 0.1, y: -0.05, distance: 0.8, tilt: 0.7, heading: -1.1 },
  },
}

describe('links', () => {
  it('are empty for Mars as it is', () => {
    expect(encode(plain)).toBe('')
    expect(decode('')).toEqual(plain)
  })
  it('restore everything', () => {
    const back = decode(`#${encode(busy)}`)
    back.settings.strikes.forEach((s, i) => {
      expect(s.lon).toBeCloseTo(busy.settings.strikes[i].lon, 9)
      expect(s.lat).toBeCloseTo(busy.settings.strikes[i].lat, 9)
    })
    const rough = (s: Shared) => ({ ...s, settings: { ...s.settings, colonies: [], strikes: s.settings.strikes.map(({ lon, lat, ...r }) => r) } })
    back.settings.colonies.forEach((site, i) => {
      expect(site.lon).toBeCloseTo(busy.settings.colonies[i].lon, 9)
      expect(site.lat).toBeCloseTo(busy.settings.colonies[i].lat, 9)
    })
    expect(back.settings.colonies).toHaveLength(2)
    expect(rough(back)).toEqual(rough(busy))
    // Saving again must not drift, or the address would keep changing.
    expect(encode(back)).toBe(encode(busy))
  })
  it('use only characters that survive being pasted', () => {
    expect(encode(busy)).toMatch(/^[\w.,=&-]+$/)
  })
  it('survive nonsense and out-of-range values', () => {
    const bad = decode('#melt=9&sea=abc&air=-5&nt=1e99&sun=7&gas=-2&field=zzz&mode=&colors=%00&height=NaN&view=map,x,,1,2&hits=1,2_a,b,c,d,e,f,g,h_,,,,,,,_0,0,9e9,1,1,1e5,7,3&region=1&colonies=1,2_x,3_4_500,-500&moisture=8')
    expect(bad.settings.melt).toBe(1)
    expect(bad.settings.seaLevel).toBe(DEFAULTS.seaLevel)
    expect(bad.settings.pressure).toBe(6.1)
    expect(bad.settings.field.strength).toBe(60_000)
    expect(bad.settings.sunlight).toBe(1)
    expect(bad.settings.gas).toBe(0)
    expect(bad.settings.field.method).toBe('none')
    expect(bad.exaggeration).toBe(5)
    expect(bad.view).toBeNull()
    expect(bad.settings.moisture).toBe(1)
    expect(bad.settings.colonies).toEqual([{ lon: 1 * DEG, lat: 2 * DEG }, { lon: 180 * DEG, lat: -90 * DEG }])
    expect(bad.settings.strikes).toEqual([
      { lon: 0, lat: 0, size: 100_000, speed: 5000, angle: 5, from: 315, material: 'iron', melt: 1 },
    ])
  })
  it('limit the number of strikes', () => {
    const hits = Array(500).fill('0,0,2000,5000,45,0,1,0').join('_')
    expect(decode(`hits=${hits}`).settings.strikes).toHaveLength(MAX_STRIKES)
  })
  it('restore every scenario', () => {
    for (const { settings } of PRESETS) {
      const state = { ...plain, settings: { ...DEFAULTS, ...settings } }
      expect(encode(decode(encode(state)))).toBe(encode(state))
      expect(decode(encode(state)).settings.strikes).toHaveLength(state.settings.strikes.length)
    }
  })
})
