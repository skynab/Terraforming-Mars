/**
 * Colonies that draw moisture out of the air. The air is driest at the colony.
 * Farther away the ground, ice and wind dampen it again, so the effect fades.
 */
import { MARS_RADIUS_M } from '../data/heightmap.ts'
import { fromTile, type LonLat } from '../globe/geo.ts'

export interface Colonies {
  sites: readonly LonLat[]
  /** Share of the air's moisture that is gone at each colony, 0 to 1. */
  draw: number
  /** Metres over which the air recovers. REACH if left out. */
  reach?: number
}

/**
 * Metres over which the air recovers. Damp air about 1 km deep trades its
 * moisture with the ground over about this distance (1 km / EXCHANGE).
 */
export const REACH = 300_000
/** Shortest reach on offer, in metres. */
export const LEAST_REACH = 50_000
/** The shader has room for this many. */
export const MAX_COLONIES = 12
/** Some moisture always gets past, so that nothing below divides by zero. */
const LEAST_LEFT = 0.05
/** How fast frost points fall as air dries, in kelvin: heat to turn ice to vapor, over the gas constant. */
export const DRYING = 5723

/** Land is watered out to this share of the reach. Our choice. */
const WATERED = 0.8
/** Radius of the watered land around each colony, in metres. */
export const gardenOf = (reach: number) => WATERED * reach

/** Share of the moisture missing from the air at a place, 0 to 1. */
export function drynessAt({ sites, draw, reach = REACH }: Colonies, { lon, lat }: LonLat): number {
  const angle = reach / MARS_RADIUS_M
  let left = 1
  for (const site of sites) {
    const north = lat - site.lat
    if (Math.abs(north) > 3 * angle) continue
    // Straight-line distance squared, which is close enough to the real one this near.
    const far = 4 * (Math.sin(north / 2) ** 2 + Math.cos(lat) * Math.cos(site.lat) * Math.sin((lon - site.lon) / 2) ** 2)
    left *= 1 - draw * Math.exp(-far / angle ** 2)
  }
  return 1 - left
}

/**
 * Snow settles where the ground is colder than the frost point of the air. In
 * drier air that point is lower, which is the same as warmer ground.
 */
export const asIfWarmer = (temperature: number, dryness: number) =>
  dryness === 0 ? temperature : temperature - (temperature ** 2 / DRYING) * Math.log(Math.max(LEAST_LEFT, 1 - dryness))

/** Distance at which the air around one colony is still a tenth drier, in metres. */
export const edgeOf = (draw: number, reach = REACH) => (draw <= 0.1 ? 0 : reach * Math.sqrt(Math.log(draw / 0.1)))

/** Straight-line distance between two places, in planet radii. */
export const apart = (a: LonLat, b: LonLat) =>
  2 * Math.sqrt(Math.sin((a.lat - b.lat) / 2) ** 2 + Math.cos(a.lat) * Math.cos(b.lat) * Math.sin((a.lon - b.lon) / 2) ** 2)

const RINGS = 24
const AROUND = 24

/** Adds up something that depends on dryness over all the land around the colonies, in units times m². */
export function around(colonies: Colonies, amount: (dryness: number) => number): number {
  const { draw, reach = REACH } = colonies
  const angle = reach / MARS_RADIUS_M
  let sum = 0
  colonies.sites.forEach((site, i) => {
    for (let ring = 0; ring < RINGS; ring++) {
      const r = ((ring + 0.5) / RINGS) * 3 * angle
      const area = ((2 * Math.PI * Math.sin(r) * 3 * angle) / RINGS / AROUND) * MARS_RADIUS_M ** 2
      for (let k = 0; k < AROUND; k++) {
        const turn = (k / AROUND) * 2 * Math.PI
        const at = fromTile(site, r * Math.cos(turn), r * Math.sin(turn))
        // Where colonies overlap, each counts only its share.
        const own = drynessAt({ sites: [site], draw, reach }, at)
        const all = colonies.sites.reduce((total, _, j) => total + (j === i ? own : drynessAt({ sites: [colonies.sites[j]], draw, reach }, at)), 0)
        if (all > 0) sum += (amount(drynessAt(colonies, at)) * area * own) / all
      }
    }
  })
  return sum
}

export interface ColonyFacts extends Colonies {
  /** Colonies that are under water, which collect nothing. They are not in `sites`. */
  drowned: number
  /** Water in a cubic metre of air away from the colonies, in kilograms. */
  vapor: number
  /** The most water that the air could give them all together, in kilograms a day. */
  perDay: number
  /** Radius of the watered land around each one, in metres. 0 when they keep the water. */
  garden: number
  /** Watered land warm and low enough to be green, in km². */
  gardenKm2: number
}

/** Litres a person needs in a day, the most of the 50 to 100 that the UN gives. */
export const NEEDED = 100
