import { Heightmap, type HeightmapEntry } from '../data/heightmap.ts'
import { Engine, applyUpdate, type Result } from './engine.ts'
import { download, inflatePlanet } from './loadPlanet.ts'
import { MarsMap } from './map.ts'
import type { FromSimulation, ToSimulation } from './sim.worker.ts'
import type { Controls } from './world.ts'

/**
 * The simulation as the page sees it. It runs in the background, one update at
 * a time. Changes made in the meantime are skipped, except for the latest.
 */
export class Simulation {
  /** Ready before the first result. */
  map!: MarsMap
  /** The map has arrived, though nothing is worked out yet. */
  onMap: () => void = () => {}
  onResult: (result: Result) => void = () => {}
  onError: (error: Error) => void = () => {}
  private readonly base: string
  private readonly entry: HeightmapEntry
  private worker: Worker | null = null
  /** Runs on the page instead when the browser refuses a background thread. */
  private engine: Engine | null = null
  private busy = true
  private waiting = false
  private stopped = false
  private latest: Controls

  constructor(base: string, entry: HeightmapEntry, controls: Controls) {
    // The background thread has an address of its own, so it needs the full one.
    this.base = new URL(base, location.href).href
    this.entry = entry
    this.latest = controls
    try {
      this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      void this.runHere()
      return
    }
    this.worker.onmessage = ({ data }: MessageEvent<FromSimulation>) => this.receive(data)
    this.worker.onerror = (e) => {
      this.worker?.terminate()
      if (this.map) this.onError(new Error(e.message || 'The simulation stopped'))
      else void this.runHere()
    }
    this.tell({ controls })
    this.tell({ load: entry, base: this.base })
  }

  run(controls: Controls) {
    this.latest = controls
    if (this.engine) this.onResult(applyUpdate(this.map, this.engine.run(controls)))
    else if (this.busy) this.waiting = true
    else this.send()
  }

  dispose() {
    this.stopped = true
    this.worker?.terminate()
  }

  private receive(data: FromSimulation) {
    if ('failed' in data) this.onError(new Error(data.failed))
    else if ('heights' in data) {
      const { heights, ice, min, max } = data
      this.map = new MarsMap(new Heightmap(heights, this.entry.width, this.entry.height, { min, max }), ice)
      this.onMap()
    } else {
      const result = applyUpdate(this.map, data.update)
      if (data.asked) this.busy = false
      if (this.waiting && !this.busy) this.send()
      this.onResult(result)
    }
  }

  private send() {
    this.waiting = false
    this.busy = true
    this.tell({ controls: this.latest })
  }

  private tell(message: ToSimulation) {
    this.worker?.postMessage(message)
  }

  private async runHere() {
    try {
      const [map, ice] = await download(this.base, this.entry)
      const planet = await inflatePlanet(map, ice, this.entry)
      if (this.stopped) return
      const { data, width, height, min, max } = planet.base
      this.map = new MarsMap(new Heightmap(data.slice(), width, height, { min, max }), planet.ice.slice())
      this.engine = new Engine(planet)
      this.onMap()
      this.run(this.latest)
    } catch (e) {
      this.onError(e instanceof Error ? e : new Error(String(e)))
    }
  }
}
