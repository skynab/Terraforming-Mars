import { inflate, inflateHeightmap, type HeightmapEntry } from '../data/heightmap.ts'
import { inBackground, riversInBackground } from './background.ts'
import { Engine, partsOf, type Update } from './engine.ts'
import { download } from './loadPlanet.ts'
import { Planet } from './planet.ts'
import type { Controls } from './world.ts'

export type ToSimulation = { load: HeightmapEntry; base: string } | { controls: Controls }
export type FromSimulation =
  | { heights: Int16Array; ice: Int16Array; min: number; max: number }
  | { update: Update; asked: boolean }
  | { failed: string }

const send = (message: FromSimulation, transfer: Transferable[] = []) => postMessage(message, { transfer })

// Runs the whole simulation away from the page, so the map and sliders stay smooth.
let engine: Engine | null = null
let latest: Controls | null = null

function report(asked: boolean) {
  if (!engine || !latest) return
  const update = engine.run(latest)
  send({ update, asked }, partsOf(update))
}

async function load(base: string, entry: HeightmapEntry) {
  const [map, thickness] = await download(base, entry)
  const [heights, ice] = await Promise.all([inflateHeightmap(map, entry), inflate(thickness, entry.width)])
  const [forPage, iceForPage] = [heights.data.slice(), ice.slice()]
  // The page can get ready while the water is worked out here.
  send(
    { heights: forPage, ice: iceForPage, min: heights.min, max: heights.max },
    [forPage.buffer as ArrayBuffer, iceForPage.buffer as ArrayBuffer],
  )
  const planet = new Planet(heights, ice)
  planet.solveLater = inBackground
  planet.riversLater = riversInBackground
  planet.onFlooded = () => report(false)
  engine = new Engine(planet)
  report(true)
}

onmessage = ({ data }: MessageEvent<ToSimulation>) => {
  if ('load' in data) {
    load(data.base, data.load).catch((e: unknown) => send({ failed: e instanceof Error ? e.message : String(e) }))
  } else {
    latest = data.controls
    report(true)
  }
}
