import type { Settings } from './Tools.tsx'
import { DEG } from './globe/geo.ts'
import type { ColorMode } from './globe/globe.ts'

export interface Preset {
  name: string
  note: string
  settings: Partial<Settings>
  colorMode?: ColorMode
  showField?: boolean
}

const core = { method: 'core', shieldTesla: 1, tilt: 10, toward: 0, flipped: false } as const

/** Starting points. Anything not listed goes back to Mars as it is today. */
export const PRESETS: Preset[] = [
  { name: 'Mars today', note: 'Mars as it is now: cold, dry and almost airless.', settings: {} },
  {
    name: 'Use everything Mars has',
    note: 'All the polar ice melted and all known CO2 released. It is still far too cold and thin.',
    settings: { mode: 'realistic', melt: 1, soilCO2: 14 },
  },
  {
    name: 'Lakes that do not last',
    note: 'All the ice melted, with strong warming, 300 years on. Lakes are drying out and falling as snow on the coldest ground. Try the time slider.',
    settings: { mode: 'realistic', melt: 1, soilCO2: 14, sunlight: 0.7, gas: 1, years: 300 },
  },
  {
    name: 'Lakes kept alive by summer',
    note: 'The most warming on offer, a million years on. Most snow now melts each summer and runs back into the lakes, so they last.',
    settings: { mode: 'realistic', melt: 1, soilCO2: 14, sunlight: 1, gas: 1, years: 1e6 },
  },
  {
    name: 'Northern winter',
    note: 'Mars today in northern winter. Frost of frozen CO2 covers the north. Move the season slider to watch it change poles.',
    settings: { season: 270 },
  },
  {
    name: 'Global dust storm',
    note: 'Dust as thick as the Curiosity rover measured in the storm of 2018. Afternoons turn cold and nights turn mild. Move the dust slider to clear the air.',
    settings: { dust: 8.5, season: 195 },
  },
  {
    name: 'Ancient ocean',
    note: 'A sea at about −3,790 m, one proposed shoreline of an ancient northern ocean.',
    settings: { seaLevel: -3790, pressure: 1000 },
  },
  {
    name: 'Rivers of ancient Mars',
    note: 'Rain on the ancient ocean’s world, about as much as its old lake beds suggest. Many rivers follow valleys that are really there. Zoom in to see the smaller ones.',
    settings: { seaLevel: -3790, pressure: 1000, rain: 160 },
  },
  {
    name: 'Thirsty colonies',
    note: 'Six colonies on a green, rainy Mars draw most of the moisture from the air around them. Open Colonies and move the slider to watch the land recover.',
    settings: {
      seaLevel: -3790, pressure: 2000, rain: 160, plants: 0.7, moisture: 0.8,
      colonies: [[-60, 12], [-38, -8], [-20, 8], [12, -14], [35, 12], [-75, -28]].map(([lon, lat]) => ({ lon: lon * DEG, lat: lat * DEG })),
    },
  },
  {
    name: 'Restarted core',
    note: 'An Earth-strength magnetic field turns the solar wind aside.',
    settings: { field: { ...core, strength: 30_000 } },
    showField: true,
  },
  {
    name: 'Weak field, thinner air',
    note: 'A 50 nT field for 2 billion years. A field this weak speeds up the loss of air.',
    settings: { mode: 'realistic', field: { ...core, strength: 50 }, years: 2e9 },
  },
  {
    name: 'Green Mars',
    note: 'An imagined future with thick air, a wide sea and plants. Mars lacks the known CO2 for this.',
    settings: { field: { ...core, strength: 30_000 }, pressure: 2500, melt: 0.4, seaLevel: -2000, plants: 0.6 },
  },
  {
    name: 'Giant impact',
    note: 'A 60 km asteroid hits the shore of a northern sea. Its rim keeps the water out until the sea rises above it.',
    settings: {
      seaLevel: -3790,
      pressure: 1000,
      strikes: [
        { material: 'rock', size: 60_000, speed: 10_000, angle: 60, from: 270, lon: -45 * DEG, lat: 22 * DEG, melt: 0 },
      ],
    },
  },
]
