import type { Strike } from './crater.ts'
import type { MagneticField } from './magnetic.ts'
import type { MarsMap } from './map.ts'
import type { Planet } from './planet.ts'
import type { Rivers } from './rivers.ts'
import { snowOf } from './vapor.ts'
import { simulate, type Controls, type World } from './world.ts'

export interface Result {
  world: World
  /** The field it was worked out for. */
  field: MagneticField
}

/** What one run changed, in a form that can be sent between threads. */
export interface Update {
  world: Omit<World, 'snow'> & { snow: { km3: number; thick: Float64Array } }
  field: MagneticField
  seaLevel: number
  lakesOn: boolean
  loss: [number, number]
  terrain: { heights: Int16Array; min: number; max: number; ice: Int16Array; strikes: readonly Strike[] } | null
  reach: Int16Array | null
  lakes: { from: number; levels: Int16Array } | null
  /** Left out when they are the same as before. */
  rivers?: Rivers | null
}

/** Runs the simulation, and reports only the parts of the map that changed. */
export class Engine {
  readonly planet: Planet
  private version: number
  private reachVersion = -1
  private riversVersion = 0

  constructor(planet: Planet) {
    this.planet = planet
    this.version = planet.version
  }

  run(controls: Controls): Update {
    const { planet } = this
    const { snow, ...world } = simulate(planet, controls)
    const { base, ice, strikes, seaLevel, lakesOn, loss } = planet
    const newTerrain = planet.version !== this.version
    const newReach = planet.reachVersion !== this.reachVersion
    const newRivers = planet.riversVersion !== this.riversVersion
    this.riversVersion = planet.riversVersion
    this.version = planet.version
    this.reachVersion = planet.reachVersion
    const [from, to] = planet.takeLakeChanges()
    return {
      world: { ...world, snow: { km3: snow.km3, thick: snow.thick } },
      field: controls.field,
      seaLevel,
      lakesOn,
      loss: [...loss],
      terrain: newTerrain ? { heights: base.data.slice(), min: base.min, max: base.max, ice: ice.slice(), strikes } : null,
      reach: newReach ? planet.reach.slice() : null,
      lakes: from < to ? { from, levels: planet.lakes.slice(from, to) } : null,
      // The planet has no more use for the arrays, only for the facts.
      ...(newRivers && { rivers: planet.rivers }),
    }
  }
}

/** The large copies in an update, which can be handed over without copying them again. */
export const partsOf = ({ terrain, reach, lakes, rivers }: Update) =>
  [terrain?.heights, terrain?.ice, reach, lakes?.levels, rivers?.cells, rivers?.sizes].flatMap((part) => (part ? [part.buffer as ArrayBuffer] : []))

/** Brings the page's map in step with the simulation. */
export function applyUpdate(map: MarsMap, { world, field, seaLevel, lakesOn, loss, terrain, reach, lakes, rivers }: Update): Result {
  map.seaLevel = seaLevel
  map.lakesOn = lakesOn
  map.loss[0] = loss[0]
  map.loss[1] = loss[1]
  if (terrain) {
    map.base.data.set(terrain.heights)
    map.base.min = terrain.min
    map.base.max = terrain.max
    map.ice.set(terrain.ice)
    map.strikes = terrain.strikes
    map.version++
  }
  if (reach) {
    map.reach.set(reach)
    map.reachVersion++
  }
  if (lakes) {
    map.lakes.set(lakes.levels, lakes.from)
    map.touchLakes([lakes.from, lakes.from + lakes.levels.length])
  }
  if (rivers !== undefined) {
    map.rivers = rivers
    map.riversVersion++
  }
  return { world: { ...world, snow: snowOf(world.snow.km3, world.snow.thick) }, field }
}
