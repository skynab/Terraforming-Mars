export const degrees = (v: number, pos: string, neg: string) =>
  `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`

const minus = (text: string) => text.replace('-', '−')
const grouped = (v: number, digits = 0) =>
  v.toLocaleString('en-US', { maximumFractionDigits: digits })

export const metres = (v: number) => `${minus(grouped(Math.round(v)))} m`

export const cubicKm = (v: number) =>
  v >= 1e6 ? `${(v / 1e6).toFixed(v < 1e7 ? 2 : 1)} million km³` : `${grouped(Math.round(v))} km³`

/** Water carried by a river. */
export const flow = (v: number) => `${grouped(Number(v.toPrecision(2)))} m³/s`

export const percent = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`

export const celsius = (kelvin: number) => `${minus((Math.round(kelvin - 273.15) || 0).toFixed(0))} °C`

/** Before and after, such as 14 → −25 °C. */
export const change = (from: number, to: number) => `${celsius(from).replace(' °C', '')} → ${celsius(to)}`

/** Dust as optical depth, with a rough name. */
export const dust = (v: number) =>
  v < 1 ? 'Normal' : `${v < 2 ? 'Hazy' : v < 4 ? 'Storm' : 'Severe storm'} (${v.toFixed(1)})`

export const millibar = (v: number) => `${v < 100 ? v.toFixed(1) : grouped(v)} mbar`

export const millibars = (low: number, high: number) => {
  const [from, to] = [millibar(low), millibar(high)]
  return from === to ? 'No change' : `${from.replace(' mbar', '')} to ${to}`
}

export const nanotesla = (v: number) => `${grouped(v)} nT`

export function years(v: number): string {
  if (v === 0) return 'Now'
  if (v === 1) return '1 year'
  if (v >= 1e12) return 'over a trillion years'
  if (v >= 1e9) return `${grouped(v / 1e9, 1)} billion years`
  if (v >= 1e6) return `${grouped(v / 1e6, v < 1e7 ? 1 : 0)} million years`
  return `${grouped(v)} years`
}

export const dose = (v: number) =>
  v >= 1 ? `${grouped(v, v < 10 ? 1 : 0)} mSv/year` : v >= 0.01 ? `${v.toFixed(2)} mSv/year` : 'under 0.01 mSv/year'

export const lossRate = (kgPerSecond: number) => {
  if (kgPerSecond >= 1) return `${grouped(kgPerSecond, 1)} kg/s`
  const g = kgPerSecond * 1000
  return `${grouped(g, g < 10 ? 1 : 0)} g/s`
}

export const km = (m: number) => `${grouped(m / 1000, m < 10_000 ? 1 : 0)} km`

/** Energy as megatons of TNT. */
export function megatons(joules: number): string {
  const mt = joules / 4.184e15
  if (mt >= 1e9) return `${grouped(mt / 1e9, 1)} billion Mt`
  if (mt >= 1e6) return `${grouped(mt / 1e6, 1)} million Mt`
  return `${grouped(Number(mt.toPrecision(3)))} Mt`
}

/** Warming in kelvin, which is the same size of step as a degree Celsius. */
export const warmer = (kelvin: number) => `+${kelvin.toFixed(1)} °C`

export const pascals = (v: number) => (v === 0 ? 'None' : `${Number(v.toPrecision(2))} Pa`)

export const squareKm = (v: number) =>
  v >= 1e6 ? `${grouped(v / 1e6, 1)} million km²` : `${grouped(v)} km²`

export function tonnes(kg: number): string {
  const t = kg / 1000
  if (t >= 1e9) return `${grouped(t / 1e9, t >= 1e11 ? 0 : 1)} billion tonnes`
  if (t >= 1e6) return `${grouped(t / 1e6, 1)} million tonnes`
  return `${grouped(t)} tonnes`
}

/** Water in a cubic metre of air, given in kilograms. */
export const dampness = (v: number) =>
  v >= 1e-3 ? `${(v * 1e3).toFixed(1)} g/m³` : `${Number((v * 1e6).toPrecision(2))} mg/m³`

export function people(v: number): string {
  if (v < 1) return 'Nobody'
  const n = Number(v.toPrecision(2))
  if (n >= 1e9) return `${grouped(n / 1e9, 1)} billion people`
  if (n >= 1e6) return `${grouped(n / 1e6, 1)} million people`
  return `${grouped(n)} people`
}

/** A rough place, such as 33° S, 62° E. */
export const place = (lat: number, lon: number) =>
  `${Math.abs(lat).toFixed(0)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(0)}° ${lon >= 0 ? 'E' : 'W'}`

/** Time of year from the Sun's position in degrees. */
export function season(degrees: number | null): string {
  if (degrees === null) return 'Yearly average'
  const part = ['Early', 'Mid', 'Late'][Math.floor((degrees % 90) / 30)]
  return `${part} northern ${['spring', 'summer', 'fall', 'winter'][Math.floor(degrees / 90) % 4]}`
}
