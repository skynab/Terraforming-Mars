import { PerspectiveCamera, Vector3 } from 'three'
import { DEG, eastAt, northAt, toUnit, wrapLon } from './geo.ts'

export interface Pose {
  /** Point on the surface the camera looks at. */
  lon: number
  lat: number
  /** Distance from that point, in Mars radii. */
  distance: number
  /** 0 looks straight down. */
  tilt: number
  /** Clockwise from north. */
  heading: number
}

const MIN_DISTANCE = 0.03
const MAX_DISTANCE = 6
const MAX_LAT = 89.5 * DEG
const MAX_TILT = 75 * DEG

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Map-style controls: drag to move, wheel or pinch to zoom, right-drag to tilt. */
export class GlobeControls {
  readonly pose: Pose = { lon: -100 * DEG, lat: 8 * DEG, distance: 3.2, tilt: 0, heading: 0 }
  private goal: Pose = { ...this.pose }
  private pointers = new Map<number, { x: number; y: number }>()
  private readonly el: HTMLElement
  private readonly camera: PerspectiveCamera
  private readonly wake: () => void
  private readonly abort = new AbortController()

  constructor(el: HTMLElement, camera: PerspectiveCamera, wake: () => void) {
    this.el = el
    this.camera = camera
    this.wake = wake
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
    ) => el.addEventListener(type, fn, { signal: this.abort.signal, passive: false })

    on('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId)
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    on('pointermove', (e) => this.onMove(e))
    const release = (e: PointerEvent) => this.pointers.delete(e.pointerId)
    on('pointerup', release)
    on('pointercancel', release)
    on('contextmenu', (e) => e.preventDefault())
    on('wheel', (e) => {
      e.preventDefault()
      const px = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY
      this.zoom(Math.exp(clamp(px, -300, 300) * 0.0015))
    })
    on('keydown', (e) => this.onKey(e))
  }

  get dragging() {
    return this.pointers.size > 0
  }

  flyTo(lon: number, lat: number, distance: number) {
    this.setGoal({ lon, lat, distance, tilt: 0, heading: 0 })
  }

  zoom(factor: number) {
    this.setGoal({ distance: this.goal.distance * factor })
  }

  /** Moves toward the goal; returns true while still moving. */
  step(seconds: number, targetRadius: number): boolean {
    const p = this.pose
    const g = this.goal
    const k = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-seconds * 9)
    const dLon = wrapLon(g.lon - p.lon)
    const dHeading = wrapLon(g.heading - p.heading)
    const logZoom = Math.log(g.distance / p.distance)
    const moving =
      Math.abs(dLon) + Math.abs(g.lat - p.lat) > p.distance * 1e-4 ||
      Math.abs(logZoom) + Math.abs(g.tilt - p.tilt) + Math.abs(dHeading) > 1e-3
    if (moving) {
      p.lon = wrapLon(p.lon + dLon * k)
      p.lat += (g.lat - p.lat) * k
      p.distance *= Math.exp(logZoom * k)
      p.tilt += (g.tilt - p.tilt) * k
      p.heading = wrapLon(p.heading + dHeading * k)
    } else {
      Object.assign(p, g)
    }
    this.placeCamera(targetRadius)
    return moving
  }

  dispose() {
    this.abort.abort()
  }

  private placeCamera(targetRadius: number) {
    const { lon, lat, distance, tilt, heading } = this.pose
    const up = toUnit(lon, lat)
    const forward = northAt(lon, lat)
      .multiplyScalar(Math.cos(heading))
      .addScaledVector(eastAt(lon), Math.sin(heading))
    const target = up.clone().multiplyScalar(targetRadius)
    this.camera.position
      .copy(target)
      .addScaledVector(up, distance * Math.cos(tilt))
      .addScaledVector(forward, -distance * Math.sin(tilt))
    this.camera.up = new Vector3()
      .addScaledVector(forward, Math.cos(tilt))
      .addScaledVector(up, Math.sin(tilt))
    this.camera.lookAt(target)
  }

  private setGoal(change: Partial<Pose>) {
    const g = { ...this.goal, ...change }
    this.goal = {
      lon: wrapLon(g.lon),
      lat: clamp(g.lat, -MAX_LAT, MAX_LAT),
      distance: clamp(g.distance, MIN_DISTANCE, MAX_DISTANCE),
      tilt: clamp(g.tilt, 0, MAX_TILT),
      heading: wrapLon(g.heading),
    }
    this.wake()
  }

  private pan(dx: number, dy: number) {
    const { distance, heading, lat, lon } = this.goal
    // Angle on the surface that one screen pixel covers at the target point.
    const perPixel = (2 * Math.tan((this.camera.fov * DEG) / 2) * distance) / this.el.clientHeight
    const k = Math.min(perPixel, 0.006)
    const right = -dx * k
    const ahead = dy * k
    const east = right * Math.cos(heading) + ahead * Math.sin(heading)
    const north = -right * Math.sin(heading) + ahead * Math.cos(heading)
    this.setGoal({ lon: lon + east / Math.max(Math.cos(lat), 0.15), lat: lat + north })
  }

  private onMove(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId)
    if (!prev) return
    const next = { x: e.clientX, y: e.clientY }
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    if (this.pointers.size === 1) {
      const turning = (e.buttons & 2) !== 0 || e.ctrlKey || e.shiftKey
      if (turning) {
        this.setGoal({ tilt: this.goal.tilt - dy * 0.005, heading: this.goal.heading + dx * 0.005 })
      } else this.pan(dx, dy)
    } else if (this.pointers.size === 2) {
      const other = [...this.pointers].find(([id]) => id !== e.pointerId)![1]
      const before = Math.hypot(prev.x - other.x, prev.y - other.y)
      const after = Math.hypot(next.x - other.x, next.y - other.y)
      if (before > 0 && after > 0) this.zoom(before / after)
      this.pan(dx / 2, dy / 2)
    }
    this.pointers.set(e.pointerId, next)
  }

  private onKey(e: KeyboardEvent) {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    const step = 60
    const actions: Record<string, () => void> = {
      ArrowLeft: () => this.pan(step, 0),
      ArrowRight: () => this.pan(-step, 0),
      ArrowUp: () => this.pan(0, step),
      ArrowDown: () => this.pan(0, -step),
      '+': () => this.zoom(0.8),
      '=': () => this.zoom(0.8),
      '-': () => this.zoom(1.25),
    }
    const action = actions[e.key]
    if (!action) return
    e.preventDefault()
    action()
  }
}
