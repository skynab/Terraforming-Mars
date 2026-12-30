import {
  BufferAttribute,
  Color,
  DataTexture,
  Frustum,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  NearestFilter,
  PerspectiveCamera,
  RawShaderMaterial,
  RedIntegerFormat,
  Scene,
  ShortType,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { MARS_RADIUS_M } from '../data/heightmap.ts'
import type { Planet } from '../sim/planet.ts'
import { MapControls, type Limits, type Pose } from './controls.ts'
import { DEG, clamp, toTile, type LonLat } from './geo.ts'
import { CHUNK_CELLS, MAX_CHUNKS, selectChunks } from './quadtree.ts'
import { terrainFragment, terrainVertex } from './shaders.ts'
import {
  PlanetSurface,
  RegionSurface,
  frameAt,
  locate,
  pickTerrain,
  terrainHeight,
  type Surface,
} from './surface.ts'

export type ViewKind = 'globe' | 'map' | 'region'

export interface ViewState {
  kind: ViewKind
  /** True while the user is drawing an area to open. */
  selecting: boolean
  region: { lonDeg: number; latDeg: number; widthKm: number } | null
}

/** Half the side length allowed for a region, in Mars radii. */
const MIN_REGION = 0.02
const MAX_REGION = 0.7
/** Stands in for "no sea", because shaders cannot rely on infinity. */
const DRY = -1e6
const UNROLL_SECONDS = 1.3
const HALF_FOV = Math.tan(20 * DEG)

export interface Reading {
  lonDeg: number
  latDeg: number
  /** Height of the ground, or of the ice on it. */
  elevation: number
  /** Water above the ground, in metres. */
  depth: number
  /** Ice thickness, in metres. */
  ice: number
}

/** Draws the planet. Knows nothing about React or the control panel. */
export class Globe {
  readonly controls: MapControls
  onReading: (reading: Reading | null) => void = () => {}
  onView: (view: ViewState) => void = () => {}

  private readonly canvas: HTMLCanvasElement
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(40, 1, 0.01, 20)
  private readonly geometry = chunkGeometry()
  private readonly chunks = new Float32Array(MAX_CHUNKS * 4)
  private readonly chunkAttribute = new InstancedBufferAttribute(this.chunks, 4)
  private readonly material: RawShaderMaterial
  private readonly resize: ResizeObserver
  private readonly abort = new AbortController()
  private map: Planet | null = null
  private readonly whole = new PlanetSurface()
  private region: RegionSurface | null = null
  /** Lowest real elevation in the open region, in metres. */
  private regionFloor = 0
  /** Planet view to return to when the region closes. */
  private planetPose: Pose | null = null
  private flat = false
  /** 0 is a globe, 1 is fully unrolled. */
  private unroll = 0
  private selecting = false
  private selectionCentre: LonLat | null = null
  private exaggeration = 5
  private pointer: { x: number; y: number } | null = null
  private frame = 0
  private lastTime = 0
  private slowFrames = 0
  private maxCellPixels = 5

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.renderer = new WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setClearColor(new Color('#0d0b0a'))
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: terrainVertex,
      fragmentShader: terrainFragment,
      uniforms: {
        uHeights: { value: null },
        uGrid: { value: new Vector2(1, 1) },
        uExaggeration: { value: this.exaggeration },
        uRadiusM: { value: MARS_RADIUS_M },
        uSun: { value: new Vector3(1, 0, 0) },
        uElevationColors: { value: 0 },
        uCurve: { value: 1 },
        uCentre: { value: new Vector2() },
        uRegion: { value: 0 },
        uBase: { value: 0 },
        uSelection: { value: new Vector3() },
        uIce: { value: null },
        uIceRows: { value: 0 },
        uIceLoss: { value: new Vector2() },
        uSea: { value: DRY },
      },
    })
    this.geometry.setAttribute('aChunk', this.chunkAttribute)
    const mesh = new Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)

    this.controls = new MapControls(canvas, this.camera, this.invalidate)
    this.resize = new ResizeObserver(this.onResize)
    this.resize.observe(canvas)
    const signal = this.abort.signal
    const track = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect()
      this.pointer = { x: e.clientX - box.left, y: e.clientY - box.top }
      this.invalidate()
    }
    canvas.addEventListener('pointermove', track, { signal })
    canvas.addEventListener('pointerdown', track, { signal })
    canvas.addEventListener('pointerdown', this.startSelection, { signal })
    canvas.addEventListener('pointermove', this.dragSelection, { signal })
    canvas.addEventListener('pointerup', this.finishSelection, { signal })
    canvas.addEventListener('pointercancel', () => this.setSelecting(false), { signal })
    canvas.addEventListener(
      'pointerleave',
      (e) => {
        // A finger always "leaves" when lifted; keep its last reading on screen.
        if (e.pointerType === 'touch') return
        this.pointer = null
        this.onReading(null)
      },
      { signal },
    )
  }

  get maxTextureSize() {
    return this.renderer.capabilities.maxTextureSize
  }

  setPlanet(planet: Planet) {
    const u = this.material.uniforms
    u.uHeights.value?.dispose()
    u.uIce.value?.dispose()
    const { data, width, height } = planet.base
    u.uHeights.value = gridTexture(data, width, height)
    u.uIce.value = gridTexture(planet.ice, width, planet.iceRows * 2)
    u.uIceRows.value = planet.iceRows
    u.uGrid.value.set(width, height)
    this.map = planet
    this.refreshPlanet()
  }

  /** Call after the planet's ice or sea has changed. */
  refreshPlanet() {
    if (!this.map) return
    const u = this.material.uniforms
    u.uIceLoss.value.fromArray(this.map.loss)
    u.uSea.value = Math.max(DRY, this.map.seaLevel)
    this.invalidate()
  }

  setExaggeration(value: number) {
    this.exaggeration = value
    this.material.uniforms.uExaggeration.value = value
    this.invalidate()
  }

  setElevationColors(on: boolean) {
    this.material.uniforms.uElevationColors.value = on ? 1 : 0
    this.invalidate()
  }

  get viewKind(): ViewKind {
    return this.region ? 'region' : this.flat ? 'map' : 'globe'
  }

  private get surface(): Surface {
    return this.region ?? this.whole
  }

  /** Shows the whole planet as a globe or as a flat map. */
  showPlanet(flat: boolean) {
    const changed = this.flat !== flat
    this.flat = flat
    this.selecting = false
    this.closeRegion()
    this.updateLimits()
    if (changed) {
      const { distance } = this.controls.goal
      // From far away, show everything. Close up, stay on the same place.
      const whole = flat ? distance > 1.8 : distance > 3.2
      this.controls.moveTo({
        tilt: 0,
        heading: 0,
        ...(whole && (flat ? { y: 0, distance: Infinity } : { distance: 3.2 })),
      })
    }
    this.changed()
  }

  /** Opens a square area as a flat tile. */
  openRegion(centre: LonLat, half: number) {
    if (!this.map) return
    this.planetPose ??= { ...this.controls.goal }
    const region = new RegionSurface(centre, clamp(half, MIN_REGION, MAX_REGION))
    this.region = region
    this.regionFloor = Infinity
    const N = 128
    for (let i = 0; i <= N * (N + 2); i++) {
      const u = (((i % (N + 1)) / N) * 2 - 1) * region.half
      const v = ((Math.floor(i / (N + 1)) / N) * 2 - 1) * region.half
      const { lon, lat } = region.toLonLat(u, v)
      this.regionFloor = Math.min(this.regionFloor, this.map.bed(lon, lat))
    }
    this.selecting = false
    this.updateLimits()
    const distance = region.half * 4
    this.controls.jumpTo({ x: 0, y: 0, distance, tilt: 0, heading: 0 })
    this.controls.moveTo({ tilt: 50 * DEG })
    this.changed()
  }

  /** Opens the area in the middle of the screen. */
  openRegionHere() {
    if (this.region) return
    const { x, y, distance } = this.controls.goal
    this.openRegion({ lon: x, lat: y }, distance * 0.25)
  }

  setSelecting(on: boolean) {
    this.selecting = on && !this.region
    this.changed()
  }

  flyTo(place: LonLat, distance: number) {
    // The flat map smears the poles, so polar places open as a region instead.
    if (this.flat && Math.abs(place.lat) > 75 * DEG) {
      this.openRegion(place, distance * 0.35)
      return
    }
    this.showPlanet(this.flat)
    this.controls.moveTo({ x: place.lon, y: place.lat, distance, tilt: 0, heading: 0 })
  }

  private closeRegion() {
    if (!this.region) return
    this.region = null
    this.updateLimits()
    if (this.planetPose) this.controls.jumpTo(this.planetPose)
    this.planetPose = null
  }

  private changed() {
    const { region } = this
    this.controls.enabled = !this.selecting
    this.selectionCentre = null
    this.material.uniforms.uSelection.value.z = 0
    this.onView({
      kind: this.viewKind,
      selecting: this.selecting,
      region: region && {
        lonDeg: region.centre.lon / DEG,
        latDeg: region.centre.lat / DEG,
        widthKm: (region.half * 2 * MARS_RADIUS_M) / 1000,
      },
    })
    this.invalidate()
  }

  private updateLimits() {
    const aspect = this.camera.aspect
    // Distance at which the whole flat map fits on screen.
    const fit =
      1.05 *
      Math.max(
        Math.PI / (HALF_FOV * Math.max(aspect, 1)),
        Math.PI / 2 / (HALF_FOV * Math.max(1, 1 / aspect)),
      )
    const half = this.region?.half
    const limits: Limits = half
      ? { wrap: false, maxX: half, maxY: half, minDistance: Math.min(0.03, half), maxDistance: half * 10 }
      : {
          wrap: true,
          maxX: Infinity,
          maxY: 89.5 * DEG,
          minDistance: 0.03,
          maxDistance: this.flat ? fit : 6,
        }
    this.controls.limits = limits
  }

  private startSelection = (e: PointerEvent) => {
    if (!this.selecting) return
    this.canvas.setPointerCapture(e.pointerId)
    this.selectionCentre = this.pick()
  }

  private selectionHalf() {
    const at = this.selectionCentre && this.pick()
    if (!at) return null
    const { u, v } = toTile(this.selectionCentre!, at)
    return Math.max(Math.abs(u), Math.abs(v))
  }

  private dragSelection = () => {
    const half = this.selectionHalf()
    if (half === null) return
    const { lon, lat } = this.selectionCentre!
    this.material.uniforms.uSelection.value.set(lon, lat, clamp(half, MIN_REGION, MAX_REGION))
    this.invalidate()
  }

  private finishSelection = () => {
    const centre = this.selectionCentre
    if (!centre) return
    const drawn: number = this.material.uniforms.uSelection.value.z
    const half = this.selectionHalf() ?? drawn
    // A plain tap opens an area sized to the current zoom.
    const tapped = half < this.controls.pose.distance * 0.01
    this.openRegion(centre, tapped ? this.controls.pose.distance * 0.25 : half)
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.abort.abort()
    this.resize.disconnect()
    this.controls.dispose()
    this.material.uniforms.uHeights.value?.dispose()
    this.material.uniforms.uIce.value?.dispose()
    this.geometry.dispose()
    this.material.dispose()
    this.renderer.dispose()
  }

  /** Draws only when something changed, which saves battery. */
  private invalidate = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.render)
  }

  private onResize = () => {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    // Keep the whole planet in view on tall, narrow screens.
    this.camera.fov = (2 * Math.atan(HALF_FOV * Math.max(1, h / w))) / DEG
    this.updateLimits()
    this.controls.moveTo({})
    this.invalidate()
  }

  private render = (time: number) => {
    this.frame = 0
    const gap = time - this.lastTime
    this.lastTime = time
    const map = this.map
    if (!map) return
    const seconds = Math.min(gap, 50) / 1000
    const instant = matchMedia('(prefers-reduced-motion: reduce)').matches
    const unrolling = this.stepUnroll(seconds, instant)
    const moving = this.controls.step(seconds, instant) || unrolling
    this.aimCamera(map)
    this.updateView(map)
    this.renderer.render(this.scene, this.camera)
    this.updateReading(map)
    if (moving) {
      this.adaptDetail(gap)
      this.invalidate()
    }
  }

  private stepUnroll(seconds: number, instant: boolean): boolean {
    const goal = this.flat ? 1 : 0
    const step = instant || this.region ? 1 : seconds / UNROLL_SECONDS
    this.unroll += clamp(goal - this.unroll, -step, step)
    const t = this.unroll
    const curve = 1 - t * t * (3 - 2 * t)
    this.whole.curve = curve < 1e-3 ? 0 : curve
    this.controls.curve = this.surface.curve
    return this.unroll !== goal
  }

  private aimCamera(map: Planet) {
    const { surface, controls, exaggeration } = this
    const { x, y, distance } = controls.pose
    let at = { u: x, v: y }
    if (!this.region) {
      // Keep the camera near the middle of the map, so its edge stays far away.
      // Moving in whole grid cells stops the terrain from shimmering. When the
      // map's edge is in view it has to move smoothly instead.
      const cell = Math.PI / CHUNK_CELLS
      const smooth = this.whole.curve < 1 && distance > 1
      this.whole.centreLon = smooth ? x : Math.round(x / cell) * cell
      at = this.whole.fromLonLat({ lon: x, lat: y })
    }
    controls.aim(surface.curve, at.u, at.v, terrainHeight(surface, map, exaggeration, at.u, at.v))

    // Never let the camera go underground.
    const p = this.camera.position
    const { u, v, h } = locate(surface.curve, p)
    if (!surface.contains(u, v)) return
    const floor = terrainHeight(surface, map, exaggeration, u, v) + 0.004
    if (h < floor) p.addScaledVector(frameAt(surface.curve, u, v).up, floor - h)
  }

  private updateView(map: Planet) {
    const { camera, controls, surface, region } = this
    const scale = this.exaggeration / MARS_RADIUS_M
    const low = map.min * scale
    const high = map.max * scale
    camera.near = Math.max(0.001, (locate(surface.curve, camera.position).h - high) * 0.5)
    camera.far = camera.position.length() + 5
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    const u = this.material.uniforms
    u.uCurve.value = surface.curve
    u.uRegion.value = region?.half ?? 0
    if (region) {
      u.uCentre.value.set(region.centre.lon, region.centre.lat)
      u.uBase.value = this.regionFloor * scale - region.half * 0.12
    } else u.uCentre.value.set(this.whole.centreLon, 0)

    // Light comes from the upper left of north, the usual map convention.
    const at = region ? { u: 0, v: 0 } : surface.fromLonLat({ lon: controls.pose.x, lat: controls.pose.y })
    const { east, north, up } = frameAt(surface.curve, at.u, at.v)
    u.uSun.value.copy(up).addScaledVector(north, 0.6).addScaledVector(east, -0.8).normalize()

    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    this.geometry.instanceCount = selectChunks(
      {
        surface,
        camera: camera.position,
        frustum,
        pixelsPerRadian: this.canvas.clientHeight / (2 * Math.tan((camera.fov * DEG) / 2)),
        maxCellPixels: this.maxCellPixels,
        dataCell: Math.PI / map.base.height,
        low,
        high,
      },
      this.chunks,
    )
    this.chunkAttribute.needsUpdate = true
  }

  /** Place under the pointer, or null if it points at space. */
  private pick(): LonLat | null {
    if (!this.pointer || !this.map) return null
    const x = (this.pointer.x / this.canvas.clientWidth) * 2 - 1
    const y = 1 - (this.pointer.y / this.canvas.clientHeight) * 2
    const { camera, surface } = this
    const dir = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize()
    const hit = pickTerrain(surface, camera.position, dir, this.map, this.exaggeration)
    return hit && surface.toLonLat(hit.u, hit.v)
  }

  private updateReading(map: Planet) {
    if (!this.pointer) return
    const hit = this.pick()
    this.onReading(
      hit && {
        lonDeg: hit.lon / DEG,
        latDeg: hit.lat / DEG,
        elevation: map.ground(hit.lon, hit.lat),
        depth: Math.max(0, map.seaLevel - map.ground(hit.lon, hit.lat)),
        ice: map.iceLeft(hit.lon, hit.lat),
      },
    )
  }

  /** On slow devices, trades sharpness for smooth movement. */
  private adaptDetail(gap: number) {
    if (gap > 250) return // first frame after a pause
    this.slowFrames = gap > 40 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1)
    if (this.slowFrames < 20 || this.maxCellPixels >= 20) return
    this.slowFrames = 0
    this.maxCellPixels *= 2
    this.renderer.setPixelRatio(1)
  }
}

function gridTexture(data: Int16Array, width: number, height: number) {
  const texture = new DataTexture(
    data as Int16Array<ArrayBuffer>,
    width,
    height,
    RedIntegerFormat,
    ShortType,
  )
  texture.internalFormat = 'R16I'
  texture.minFilter = texture.magFilter = NearestFilter
  texture.unpackAlignment = 2
  texture.needsUpdate = true
  return texture
}

/** A square grid with a skirt around its edge, reused for every chunk. */
function chunkGeometry() {
  const n = CHUNK_CELLS
  const side = n + 3
  const positions = new Float32Array(side * side * 3)
  let k = 0
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const x = Math.min(n, Math.max(0, i - 1))
      const y = Math.min(n, Math.max(0, j - 1))
      const skirt = i === 0 || j === 0 || i === side - 1 || j === side - 1
      positions.set([x / n, y / n, skirt ? 1 : 0], k)
      k += 3
    }
  }
  const index: number[] = []
  for (let j = 0; j < side - 1; j++) {
    for (let i = 0; i < side - 1; i++) {
      const a = j * side + i
      index.push(a, a + 1, a + side, a + 1, a + side + 1, a + side)
    }
  }
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(index)
  return geometry
}
