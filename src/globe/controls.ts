import { PerspectiveCamera, Vector3 } from 'three'
import { DEG, clamp, wrapLon } from './geo.ts'
import { frameAt, place } from './surface.ts'

export interface Pose {
  /** Point looked at: longitude and latitude, or tile coordinates in a region. */
  x: number
  y: number
  /** Distance from that point, in Mars radii. */
  distance: number
  /** 0 looks straight down. */
  tilt: number
  /** Clockwise from north. */
  heading: number
}

export interface Limits {
  /** Whether x is a longitude that wraps around. */
  wrap: boolean
  maxX: number
  maxY: number
  minDistance: number
  maxDistance: number
}

const MAX_TILT = 75 * DEG

/** Map-style controls: drag to move, wheel or pinch to zoom, right-drag to tilt. */
export class MapControls {
  pose: Pose = { x: -100 * DEG, y: 8 * DEG, distance: 3.2, tilt: 0, heading: 0 }
  goal: Pose = { ...this.pose }
  limits: Limits = { wrap: true, maxX: Infinity, maxY: 1, minDistance: 0.03, maxDistance: 6 }
  /** Curvature of the current surface, which affects how far a drag moves. */
  curve = 1
  /** Off while the user is drawing an area. */
  enabled = true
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
      if (!this.enabled) return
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

  zoom(factor: number) {
    this.moveTo({ distance: this.goal.distance * factor })
  }

  /** Glides to a new view. Anything left out stays as it is. */
  moveTo(change: Partial<Pose>) {
    const g = { ...this.goal, ...change }
    const { wrap, maxX, maxY, minDistance, maxDistance } = this.limits
    this.goal = {
      x: wrap ? wrapLon(g.x) : clamp(g.x, -maxX, maxX),
      y: clamp(g.y, -maxY, maxY),
      distance: clamp(g.distance, minDistance, maxDistance),
      tilt: clamp(g.tilt, 0, MAX_TILT),
      heading: wrapLon(g.heading),
    }
    this.wake()
  }

  /** Switches to a new view at once. */
  jumpTo(pose: Pose) {
    this.moveTo(pose)
    this.pose = { ...this.goal }
  }

  /** Moves toward the goal; returns true while still moving. */
  step(seconds: number, instant: boolean): boolean {
    const p = this.pose
    const g = this.goal
    const k = instant ? 1 : 1 - Math.exp(-seconds * 9)
    const dx = this.limits.wrap ? wrapLon(g.x - p.x) : g.x - p.x
    const dHeading = wrapLon(g.heading - p.heading)
    const logZoom = Math.log(g.distance / p.distance)
    const moving =
      Math.abs(dx) + Math.abs(g.y - p.y) > p.distance * 1e-4 ||
      Math.abs(logZoom) + Math.abs(g.tilt - p.tilt) + Math.abs(dHeading) > 1e-3
    if (!moving) {
      this.pose = { ...g }
      return false
    }
    p.x = this.limits.wrap ? wrapLon(p.x + dx * k) : p.x + dx * k
    p.y += (g.y - p.y) * k
    p.distance *= Math.exp(logZoom * k)
    p.tilt += (g.tilt - p.tilt) * k
    p.heading = wrapLon(p.heading + dHeading * k)
    return true
  }

  /** Points the camera at a surface point. */
  aim(curve: number, u: number, v: number, height: number) {
    const { distance, tilt, heading } = this.pose
    const { east, north, up } = frameAt(curve, u, v)
    const forward = north.multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading))
    const target = place(curve, u, v, height)
    this.camera.position
      .copy(target)
      .addScaledVector(up, distance * Math.cos(tilt))
      .addScaledVector(forward, -distance * Math.sin(tilt))
    this.camera.up = new Vector3()
      .addScaledVector(forward, Math.cos(tilt))
      .addScaledVector(up, Math.sin(tilt))
    this.camera.lookAt(target)
  }

  dispose() {
    this.abort.abort()
  }

  private pan(dx: number, dy: number) {
    const { distance, heading, x, y } = this.goal
    // Distance on the surface that one screen pixel covers at the target point.
    const perPixel = (2 * Math.tan((this.camera.fov * DEG) / 2) * distance) / this.el.clientHeight
    const k = this.curve === 1 ? Math.min(perPixel, 0.006) : perPixel
    const right = -dx * k
    const ahead = dy * k
    const east = right * Math.cos(heading) + ahead * Math.sin(heading)
    const north = -right * Math.sin(heading) + ahead * Math.cos(heading)
    this.moveTo({ x: x + east / Math.max(Math.cos(y * this.curve), 0.15), y: y + north })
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
        this.moveTo({ tilt: this.goal.tilt - dy * 0.005, heading: this.goal.heading + dx * 0.005 })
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
