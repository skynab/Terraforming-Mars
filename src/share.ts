import { DEFAULTS, DRY_LEVEL, type Settings } from './Tools.tsx'
import { DEG } from './globe/geo.ts'
import type { ColorMode, SavedView } from './globe/globe.ts'
import type { Material, Strike } from './sim/crater.ts'
import { LEAST_REACH, MAX_COLONIES, REACH } from './sim/colony.ts'
import { CLEAR, MOST_DUST } from './sim/dust.ts'
import { MAX_GAS } from './sim/climate.ts'
import { SOIL_CO2 } from './sim/world.ts'

/** Everything a link restores. */
export interface Shared {
  settings: Settings
  exaggeration: number
  colorMode: ColorMode
  showField: boolean
  /** Null means the normal starting view. */
  view: SavedView | null
}

/** Keeps links short and replaying them quick. */
export const MAX_STRIKES = 50
export const DEFAULT_EXAGGERATION = 5

const MATERIALS: Material[] = ['ice', 'rock', 'iron']
const COLORS: ColorMode[] = ['natural', 'elevation', 'temperature']
const VIEWS = ['globe', 'map', 'region'] as const
const METHODS = ['none', 'core', 'shield'] as const

const round = (v: number, digits: number) => String(Number(v.toFixed(digits)))

/** Turns the state into text for the address bar. Leaves out anything unchanged. */
export function encode({ settings: s, exaggeration, colorMode, showField, view }: Shared): string {
  const out: string[] = []
  const add = (key: string, value: string | number, normal?: string | number) => {
    if (value !== normal) out.push(`${key}=${value}`)
  }
  add('mode', s.mode, DEFAULTS.mode)
  add('melt', round(s.melt, 2), '0')
  add('sea', s.seaLevel, DEFAULTS.seaLevel)
  add('icewater', s.meltwaterOnly ? 1 : 0, 0)
  add('rain', s.rain, 0)
  add('dust', s.dust, DEFAULTS.dust)
  add('air', s.pressure, DEFAULTS.pressure)
  add('co2', s.soilCO2, 0)
  add('years', s.years, 0)
  if (s.season !== null) add('season', s.season)
  add('sun', round(s.sunlight, 2), '0')
  add('gas', s.gas, 0)
  add('plants', round(s.plants, 2), '0')
  add('lichen', s.lichen ? 1 : 0, 0)
  add('field', s.field.method, 'none')
  add('nt', s.field.strength, DEFAULTS.field.strength)
  add('tesla', s.field.shieldTesla, DEFAULTS.field.shieldTesla)
  add('tilt', s.field.tilt, DEFAULTS.field.tilt)
  add('toward', s.field.toward, DEFAULTS.field.toward)
  add('flip', s.field.flipped ? 1 : 0, 0)
  const hits = s.strikes.map((k) =>
    [
      round(k.lon / DEG, 3), round(k.lat / DEG, 3), k.size, k.speed, k.angle, k.from,
      MATERIALS.indexOf(k.material), round(k.melt, 2),
    ].join(','),
  )
  add('hits', hits.join('_'), '')
  add('colonies', s.colonies.map(({ lon, lat }) => `${round(lon / DEG, 2)},${round(lat / DEG, 2)}`).join('_'), '')
  add('moisture', round(s.moisture, 2), String(DEFAULTS.moisture))
  add('reach', s.reach / 1000, DEFAULTS.reach / 1000)
  add('watering', s.watering ? 1 : 0, 0)
  add('freeze', s.freeze ? 1 : 0, 0)
  add('height', exaggeration, DEFAULT_EXAGGERATION)
  add('colors', colorMode, 'natural')
  add('showfield', showField ? 1 : 0, 0)
  if (view) {
    const { x, y, distance, tilt, heading } = view.pose
    add('view', [view.kind, ...[x, y, distance, tilt, heading].map((v) => round(v, 4))].join(','))
    if (view.region) {
      const { centre, half } = view.region
      add('region', [centre.lon, centre.lat, half].map((v) => round(v, 4)).join(','))
    }
  }
  return out.join('&')
}

/** Reads a link. Bad or missing values fall back to normal, never to an error. */
export function decode(text: string): Shared {
  const params = new URLSearchParams(text.replace(/^#/, ''))
  const parse = (raw: string | null | undefined, normal: number, lo: number, hi: number) => {
    const v = raw ? Number(raw) : NaN
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : normal
  }
  const number = (key: string, normal: number, lo: number, hi: number) =>
    parse(params.get(key), normal, lo, hi)
  const choice = <T extends string>(raw: string | null | undefined, options: readonly T[], normal: T) =>
    options.find((o) => o === raw) ?? normal
  const flag = (key: string) => params.get(key) === '1'
  const f = DEFAULTS.field

  const strikes = (params.get('hits') ?? '')
    .split('_')
    .filter(Boolean)
    .slice(0, MAX_STRIKES)
    .flatMap((hit): Strike[] => {
      const p = hit.split(',')
      if (p.length !== 8 || p.some((v) => v === '' || !Number.isFinite(Number(v)))) return []
      return [
        {
          lon: parse(p[0], 0, -180, 180) * DEG,
          lat: parse(p[1], 0, -90, 90) * DEG,
          size: parse(p[2], 0, 2000, 100_000),
          speed: parse(p[3], 0, 5000, 40_000),
          angle: Math.round(parse(p[4], 0, 5, 90)),
          from: Math.round(parse(p[5], 0, 0, 315) / 45) * 45,
          material: MATERIALS[Math.round(parse(p[6], 1, 0, 2))],
          melt: parse(p[7], 0, 0, 1),
        },
      ]
    })

  const colonies = (params.get('colonies') ?? '')
    .split('_')
    .filter(Boolean)
    .slice(0, MAX_COLONIES)
    .flatMap((site) => {
      const p = site.split(',')
      if (p.length !== 2 || p.some((v) => v === '' || !Number.isFinite(Number(v)))) return []
      return [{ lon: parse(p[0], 0, -180, 180) * DEG, lat: parse(p[1], 0, -90, 90) * DEG }]
    })

  const viewParts = params.get('view')?.split(',')
  const regionParts = params.get('region')?.split(',')
  let view: SavedView | null = null
  if (viewParts?.length === 6) {
    const kind = choice(viewParts[0], VIEWS, 'globe')
    const [x, y, distance, tilt, heading] = viewParts.slice(1)
    const region =
      kind === 'region' && regionParts?.length === 3
        ? {
            centre: {
              lon: parse(regionParts[0], 0, -Math.PI, Math.PI),
              lat: parse(regionParts[1], 0, -Math.PI / 2, Math.PI / 2),
            },
            half: parse(regionParts[2], 0.1, 0, 1),
          }
        : null
    view = {
      kind: kind === 'region' && !region ? 'globe' : kind,
      region,
      // The map controls apply their own limits to the rest.
      pose: {
        x: parse(x, 0, -Math.PI, Math.PI),
        y: parse(y, 0, -Math.PI / 2, Math.PI / 2),
        distance: parse(distance, 3.2, 0.001, 100),
        tilt: parse(tilt, 0, 0, Math.PI / 2),
        heading: parse(heading, 0, -Math.PI, Math.PI),
      },
    }
  }

  return {
    settings: {
      mode: choice(params.get('mode'), ['sandbox', 'realistic'] as const, DEFAULTS.mode),
      melt: number('melt', 0, 0, 1),
      seaLevel: number('sea', DEFAULTS.seaLevel, DRY_LEVEL, 4000),
      meltwaterOnly: flag('icewater'),
      rain: number('rain', 0, 0, 1000),
      dust: number('dust', CLEAR, CLEAR, MOST_DUST),
      pressure: number('air', DEFAULTS.pressure, 6.1, 3000),
      soilCO2: number('co2', 0, 0, SOIL_CO2),
      years: number('years', 0, 0, 4e9),
      season: params.get('season') ? (Math.round(number('season', 0, 0, 345) / 15) * 15) : null,
      sunlight: number('sun', 0, 0, 1),
      gas: number('gas', 0, 0, MAX_GAS),
      plants: number('plants', 0, 0, 1),
      lichen: flag('lichen'),
      field: {
        method: choice(params.get('field'), METHODS, 'none'),
        strength: number('nt', f.strength, 0, 60_000),
        shieldTesla: number('tesla', f.shieldTesla, 0, 2),
        tilt: number('tilt', f.tilt, 0, 90),
        toward: number('toward', f.toward, -180, 180),
        flipped: flag('flip'),
      },
      strikes,
      colonies,
      moisture: number('moisture', DEFAULTS.moisture, 0, 1),
      reach: number('reach', DEFAULTS.reach / 1000, LEAST_REACH / 1000, REACH / 1000) * 1000,
      watering: flag('watering'),
      freeze: flag('freeze'),
    },
    exaggeration: Math.round(number('height', DEFAULT_EXAGGERATION, 1, 20)),
    colorMode: choice(params.get('colors'), COLORS, 'natural'),
    showField: flag('showfield'),
    view,
  }
}
