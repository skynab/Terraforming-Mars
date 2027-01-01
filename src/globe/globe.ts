import {
  BackSide,
  BufferAttribute,
  Color,
  DataTexture,
  Frustum,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  PerspectiveCamera,
  RawShaderMaterial,
  RedFormat,
  RedIntegerFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  ShortType,
  UnsignedByteType,
  UnsignedShortType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three'
import { MARS_RADIUS_M, type DetailEntry, type HeightField } from '../data/heightmap.ts'
import { skyColor, temperatureAt } from '../sim/climate.ts'
import { MAX_COLONIES, REACH, asIfWarmer, drynessAt, edgeOf } from '../sim/colony.ts'
import { NO_SHIFT } from '../sim/dust.ts'
import { auroraAngle, magneticPoles, type MagneticField } from '../sim/magnetic.ts'
import { BANDS, ICY, frostLog } from '../sim/seasons.ts'
import type { MarsMap } from '../sim/map.ts'
import { sizeSteps } from '../sim/rivers.ts'
import { THIN_SNOW, type World } from '../sim/world.ts'
import { MapControls, START, type Limits, type Pose } from './controls.ts'
import { DetailTiles, emptyTiles } from './detail.ts'
import { DEG, clamp, toTile, type LonLat } from './geo.ts'
import { Magnetosphere, direction } from './magnetosphere.ts'
import { CHUNK_CELLS, MAX_CHUNKS, selectChunks } from './quadtree.ts'
import { RIVERS_FROM, RIVER_ZOOMS, airFragment, airVertex, terrainFragment, terrainVertex } from './shaders.ts'
import {
  PlanetSurface,
  RegionSurface,
  frameAt,
  locate,
  pickTerrain,
  place,
  terrainHeight,
  type Surface,
} from './surface.ts'

export type ViewKind = 'globe' | 'map' | 'region'

export type ColorMode = 'natural' | 'elevation' | 'temperature'

type Label = [text: string, title: string, className: string, at: LonLat]

/** Things that a click can place. */
export type Aim = 'strike' | 'colony'

export interface ViewState {
  kind: ViewKind
  /** True while the user is drawing an area to open. */
  selecting: boolean
  /** What clicks on the map do, if anything. */
  aiming: Aim | null
  region: { lonDeg: number; latDeg: number; widthKm: number } | null
}

/** A view that can be stored in a link and restored later. */
export interface SavedView {
  kind: ViewKind
  pose: Pose
  region: { centre: LonLat; half: number } | null
}

/** Half the side length allowed for a region, in Mars radii. */
const MIN_REGION = 0.02
const MAX_REGION = 0.7
/** Stands in for "no sea", because shaders cannot rely on infinity. */
const DRY = -1e6
/** Stands in for infinity in the other direction. */
const HUGE = 1e6
/** Top of the drawn air, in Mars radii. */
const AIR_TOP = 1.05
const UNROLL_SECONDS = 1.3
const BLAST_SECONDS = 2.2
/** A press that moves less than this many pixels is a click, not a drag. */
const CLICK_SLOP = 6
const HALF_FOV = Math.tan(20 * DEG)

/** Extra height that close-up tiles may add or remove, in metres. */
const DETAIL_ROOM = 1500
const DETAIL_CHECK_MS = 200

export interface Reading {
  lonDeg: number
  latDeg: number
  /** Height of the ground, or of the ice on it. */
  elevation: number
  /** Water above the ground, in metres. */
  depth: number
  /** Ice thickness, in metres. */
  ice: number
  /** Flow of the river here, in cubic metres a second. */
  river: number
  /** Thickness of water that fell as snow, in metres of ice. */
  snow: number
  /** Share of the air's moisture that colonies have taken, 0 to 1. */
  dryness: number
}

/** Draws the planet. Knows nothing about React or the control panel. */
export class Globe {
  readonly controls: MapControls
  onReading: (reading: Reading | null) => void = () => {}
  onView: (view: ViewState) => void = () => {}
  onStrike: (at: LonLat) => void = () => {}
  onColony: (at: LonLat) => void = () => {}
  /** Called when the view has stopped moving. */
  onSettle: () => void = () => {}

  private readonly canvas: HTMLCanvasElement
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(40, 1, 0.01, 20)
  private readonly geometry = chunkGeometry()
  private readonly chunks = new Float32Array(MAX_CHUNKS * 4)
  private readonly chunkAttribute = new InstancedBufferAttribute(this.chunks, 4)
  private readonly material: RawShaderMaterial
  private readonly air = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: airVertex,
    fragmentShader: airFragment,
    uniforms: { uColor: { value: new Color() }, uStrength: { value: 0 }, uTop: { value: AIR_TOP } },
    side: BackSide,
    transparent: true,
    depthWrite: false,
  })
  private readonly airMesh = new Mesh(new SphereGeometry(AIR_TOP, 96, 64), this.air)
  private readonly magnetosphere = new Magnetosphere()
  private readonly labels: { element: HTMLElement; at: LonLat }[] = []
  private readonly labelLayer: HTMLElement
  private showField = false
  private readonly resize: ResizeObserver
  private readonly abort = new AbortController()
  private map: MarsMap | null = null
  private world: World | null = null
  private detail: DetailTiles | null = null
  private readonly noTiles = emptyTiles()
  private detailChecked = 0
  /** Pixels covered by the panel and footer. */
  private insets = { left: 0, top: 0, bottom: 0 }
  /** What is drawn: the simulated planet plus any close-up detail. */
  private readonly terrain: HeightField = ((globe: Globe) => ({
    get min() {
      return (globe.map?.min ?? 0) - (globe.detail ? DETAIL_ROOM : 0)
    },
    get max() {
      return (globe.map?.max ?? 0) + (globe.detail ? DETAIL_ROOM : 0)
    },
    sample: (lon: number, lat: number) =>
      Math.max(globe.map?.waterAt(lon, lat) ?? 0, globe.groundAt(lon, lat)),
  }))(this)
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
  private aiming: Aim | null = null
  /** Radius of the crater the next strike would make, in Mars radii. */
  private aimRadius = 0
  /** Radius of the ring around a colony, in Mars radii. */
  private colonyRing = 0
  private press: { x: number; y: number } | null = null
  private blastStart: number | null = null
  private terrainVersion = -1
  private reachVersion = -1
  private lakesVersion = -1
  private riversVersion = -1
  /** Whether the whole lake texture has been drawn with, so it can be changed in parts. */
  private lakesDrawn = false
  private exaggeration = 5
  private pointer: { x: number; y: number } | null = null
  private frame = 0
  private lastTime = 0
  private slowFrames = 0
  private maxCellPixels = 5

  constructor(canvas: HTMLCanvasElement, labelLayer: HTMLElement) {
    this.canvas = canvas
    this.labelLayer = labelLayer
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
        uColorMode: { value: 0 },
        uClimate: { value: new Vector4() },
        uBefore: { value: new Vector4() },
        uSnowOn: { value: false },
        uSnow: { value: new Float32Array(BANDS * 2) },
        uPush: { value: new Float32Array(BANDS) },
        uWarmest: { value: new Float32Array(BANDS) },
        uFrostLog: { value: 1 },
        uPlanet: { value: 0 },
        uFrostLine: { value: new Float32Array(BANDS * 2) },
        uFreezes: { value: false },
        uPlants: { value: new Vector2(HUGE, HUGE) },
        uAurora: { value: new Vector4() },
        uHaze: { value: new Vector4() },
        uDust: { value: 0 },
        uStorm: { value: new Float32Array(BANDS) },
        uCurve: { value: 1 },
        uCentre: { value: new Vector2() },
        uRegion: { value: 0 },
        uBase: { value: 0 },
        uSelection: { value: new Vector3() },
        uAim: { value: new Vector3() },
        uColonies: { value: 0 },
        uColony: { value: new Float32Array(MAX_COLONIES * 3) },
        uDraw: { value: new Vector3() },
        uGarden: { value: new Vector3() },
        uLichen: { value: false },
        uBlast: { value: new Vector4() },
        uIce: { value: null },
        uIceRows: { value: 0 },
        uIceLoss: { value: new Vector2() },
        uSea: { value: DRY },
        uReach: { value: null },
        uLakes: { value: null },
        uLakesOn: { value: false },
        uRiversOn: { value: false },
        uRivers: { value: null },
        uRiverSizes: { value: null },
        uRiverLeast: { value: new Float32Array(RIVER_ZOOMS) },
        uDetail: { value: false },
        uTileGrid: { value: new Vector2(1, 1) },
        uTileSize: { value: 1 },
        uTileIndex: { value: this.noTiles.index },
        uTiles: { value: this.noTiles.tiles },
      },
    })
    this.geometry.setAttribute('aChunk', this.chunkAttribute)
    const mesh = new Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.airMesh.position.set(0, 0, -1)
    this.scene.add(mesh, this.airMesh, this.magnetosphere.group)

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
      'pointerdown',
      (e) => {
        // A second finger means a pinch, which must not fire.
        const plain = e.isPrimary && e.button === 0 && !e.shiftKey && !e.ctrlKey
        this.press = plain ? { x: e.clientX, y: e.clientY } : null
      },
      { signal },
    )
    canvas.addEventListener(
      'pointerup',
      (e) => {
        const from = this.press
        this.press = null
        if (!this.aiming || !from) return
        if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < CLICK_SLOP) this.act(this.pick())
      },
      { signal },
    )
    canvas.addEventListener(
      'keydown',
      (e) => {
        if (this.aiming && e.key === 'Enter' && !e.repeat) this.act(this.target())
      },
      { signal },
    )
    canvas.addEventListener(
      'pointerleave',
      (e) => {
        // A finger always "leaves" when lifted; keep its last reading on screen.
        if (e.pointerType === 'touch') return
        this.pointer = null
        this.onReading(null)
        this.invalidate()
      },
      { signal },
    )
  }

  get maxTextureSize() {
    return this.renderer.capabilities.maxTextureSize
  }

  setPlanet(planet: MarsMap) {
    const u = this.material.uniforms
    u.uHeights.value?.dispose()
    u.uIce.value?.dispose()
    u.uReach.value?.dispose()
    u.uLakes.value?.dispose()
    const { data, width, height } = planet.base
    u.uHeights.value = gridTexture(data, width, height)
    u.uIce.value = gridTexture(planet.ice, width, planet.iceRows * 2)
    u.uReach.value = gridTexture(planet.reach, width, height)
    u.uLakes.value = gridTexture(planet.lakes, width, height)
    u.uIceRows.value = planet.iceRows
    u.uGrid.value.set(width, height)
    this.map = planet
    this.terrainVersion = planet.version
    this.reachVersion = planet.reachVersion
    this.lakesVersion = planet.lakesVersion
    this.lakesDrawn = false
    this.riversVersion = -1
    this.detail?.setStrikes(planet.strikes)
    this.measureRegion()
    this.refreshPlanet()
  }

  /** Starts loading close-up tiles. They only fit the largest map. */
  setDetail(entry: DetailEntry, base: string) {
    const u = this.material.uniforms
    this.detail = new DetailTiles(entry, base, this.invalidate)
    u.uTileGrid.value.set(entry.width, entry.height)
    u.uTileSize.value = entry.tile
    u.uTileIndex.value = this.detail.index
    u.uTiles.value = this.detail.tiles
    this.detail.setStrikes(this.map?.strikes ?? [])
    this.invalidate()
  }

  /** Height of the ground or ice, with close-up detail where it is loaded. */
  private groundAt(lon: number, lat: number) {
    return (this.map?.ground(lon, lat) ?? 0) + (this.detail?.sample(lon, lat) ?? 0)
  }

  /** Tells the map which part of the screen the panel leaves free. */
  setInsets(insets: { left: number; top: number; bottom: number }) {
    this.insets = insets
    this.onResize()
  }

  private openArea() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    const { left, top, bottom } = this.insets
    return { width: Math.max(w - left, 1), height: Math.max(h - top - bottom, 1) }
  }

  /** Whether there is a map on screen yet. */
  get ready() {
    return this.map !== null
  }

  /** Whether the view differs from the one the site opens with. */
  get viewChanged() {
    const { goal } = this.controls
    return (
      this.viewKind !== 'globe' ||
      (Object.keys(START) as (keyof Pose)[]).some((k) => Math.abs(goal[k] - START[k]) > 1e-3)
    )
  }

  get isTurned() {
    const { heading, tilt } = this.controls.goal
    return Math.abs(heading) > 0.02 || (!this.region && tilt > 0.02)
  }

  getView(): SavedView {
    const { region, controls } = this
    return {
      kind: this.viewKind,
      pose: { ...controls.goal },
      region: region && { centre: region.centre, half: region.half },
    }
  }

  restoreView({ kind, pose, region }: SavedView) {
    this.region = null
    this.planetPose = null
    if (region) {
      this.planetPose = { x: region.centre.lon, y: region.centre.lat, distance: 1.5, tilt: 0, heading: 0 }
      this.openRegion(region.centre, region.half)
    } else {
      this.flat = kind === 'map'
      this.unroll = this.flat ? 1 : 0
      this.selecting = false
      this.updateLimits()
    }
    this.controls.jumpTo(pose)
    this.changed()
  }

  /** Turns the map so that north is up again. */
  resetHeading() {
    this.controls.moveTo({ heading: 0, tilt: this.region ? 50 * DEG : 0 })
  }

  /** Call after the planet's ice or sea has changed. */
  private refreshPlanet() {
    if (!this.map) return
    const u = this.material.uniforms
    if (this.terrainVersion !== this.map.version) {
      this.terrainVersion = this.map.version
      u.uHeights.value.needsUpdate = true
      u.uIce.value.needsUpdate = true
      this.detail?.setStrikes(this.map.strikes)
      this.measureRegion()
    }
    if (this.reachVersion !== this.map.reachVersion) {
      this.reachVersion = this.map.reachVersion
      u.uReach.value.needsUpdate = true
    }
    if (this.lakesVersion !== this.map.lakesVersion) {
      this.lakesVersion = this.map.lakesVersion
      const [from, to] = this.map.takeLakeChanges()
      // Only the rows that changed, once the whole texture is there. Three.js
      // takes one row at a time, and counts four numbers for each cell.
      if (this.lakesDrawn) {
        const { width } = this.map.base
        for (let row = Math.floor(from / width); row * width < to; row++) {
          u.uLakes.value.addUpdateRange(row * width * 4, width * 4)
        }
      }
      u.uLakes.value.needsUpdate = true
    }
    if (this.riversVersion !== this.map.riversVersion) {
      this.riversVersion = this.map.riversVersion
      this.showRivers(this.map)
    }
    u.uLakesOn.value = this.map.lakesOn
    u.uIceLoss.value.fromArray(this.map.loss)
    u.uSea.value = Math.max(DRY, this.map.seaLevel)
    this.invalidate()
  }

  private showRivers({ rivers, base }: MarsMap) {
    const u = this.material.uniforms
    u.uRiversOn.value = rivers !== null
    if (!rivers) {
      // Something has to be there, even when nothing is drawn from it.
      u.uRivers.value?.dispose()
      u.uRiverSizes.value?.dispose()
      u.uRivers.value = riverTexture(new Uint16Array(1), 1, 1)
      u.uRiverSizes.value = sizeTexture(new Uint8Array(1), 1, 1)
      return
    }
    const [width, height] = [base.width / 2, base.height / 2]
    // The arrays are new each time. Textures of the same size only change what they point to.
    if (u.uRivers.value?.image.width !== width) {
      u.uRivers.value?.dispose()
      u.uRiverSizes.value?.dispose()
      u.uRivers.value = riverTexture(rivers.cells, width, height)
      u.uRiverSizes.value = sizeTexture(rivers.sizes, width, height)
    } else {
      u.uRivers.value.image.data = rivers.cells
      u.uRivers.value.needsUpdate = true
      setSizes(u.uRiverSizes.value, rivers.sizes, width, height)
    }
    // From afar only the largest rivers are shown, so that they stay apart.
    u.uRiverLeast.value.set(
      Array.from({ length: RIVER_ZOOMS }, (_, k) => {
        const crowded = 0.03 * 2 ** (k - RIVERS_FROM)
        let size = 1
        while (size < 31 && rivers.facts.shares[size] > crowded) size++
        return size
      }),
    )
  }

  /** Shows the result of a simulation run. */
  setWorld(world: World, field: MagneticField) {
    const u = this.material.uniforms
    const { climate, pressure, plants } = world
    u.uClimate.value.set(climate.equator, climate.pole, climate.sunlight, climate.greenhouse)
    this.world = world
    const { before } = world
    u.uBefore.value.set(before.equator, before.pole, before.sunlight, before.greenhouse)
    // The snow line is softened by a degree to each side.
    const line = world.snow.edges(THIN_SNOW)
    u.uSnowOn.value = world.snow.km3 > 0
    u.uSnow.value.set([...line].flatMap((t) => [t - 1, t + 1]))
    u.uPush.value.set(world.push)
    u.uWarmest.value.set(world.warmest)
    u.uFrostLog.value = frostLog(world.pressure)
    u.uPlanet.value = climate.mean
    u.uFrostLine.value.set([...world.frostLines].flatMap((t, band) => [t, world.frostSlopes[band]]))
    u.uFreezes.value = world.freezes
    u.uPlants.value.set(
      clamp(plants.minTemperature, -HUGE, HUGE),
      clamp(plants.maxHeight, -HUGE, HUGE),
    )
    // Drawn thickness only roughly follows pressure, to keep the ground visible.
    const thickness = Math.min(1, Math.sqrt(pressure / 1000))
    const { storm } = world
    const dust = storm?.dust ?? 0
    const sky = skyColor(pressure, dust)
    u.uHaze.value.set(...sky, thickness * 0.14)
    u.uDust.value = dust
    u.uStorm.value.set(storm?.shift ?? NO_SHIFT)
    this.air.uniforms.uColor.value.setRGB(...sky)
    this.air.uniforms.uStrength.value = pressure > 0 ? Math.min(1, 0.25 + 0.75 * thickness + dust * 0.05) : 0

    const poles = magneticPoles(field)
    const hasPoles = field.method === 'core' && field.strength > 0
    const axis = direction(poles.north)
    u.uAurora.value.set(axis.x, axis.y, axis.z, hasPoles && pressure > 0.1 ? auroraAngle(field.strength) : 0)
    this.magnetosphere.setField(field)
    const { colonies } = world
    u.uColonies.value = colonies?.sites.length ?? 0
    u.uColony.value.set(colonies?.sites.flatMap((site) => [...direction(site)]) ?? [])
    const reach = colonies?.reach ?? REACH
    u.uDraw.value.set(colonies?.draw ?? 0, colonies ? edgeOf(colonies.draw, reach) / MARS_RADIUS_M : 0, reach / MARS_RADIUS_M)
    u.uGarden.value.set(world.garden.minTemperature, clamp(world.garden.maxHeight, -HUGE, HUGE), (colonies?.garden ?? 0) / MARS_RADIUS_M)
    u.uLichen.value = plants.lichen
    this.setLabels([
      ...(colonies?.sites ?? []).map((at, i): Label => ['', `Colony ${i + 1}`, 'colony', at]),
      ...(hasPoles
        ? ([
            ['N', 'Magnetic north pole', 'pole north', poles.north],
            ['S', 'Magnetic south pole', 'pole south', poles.south],
            ['', 'Geographic north pole', 'pole', { lon: 0, lat: Math.PI / 2 }],
            ['', 'Geographic south pole', 'pole', { lon: 0, lat: -Math.PI / 2 }],
          ] as Label[])
        : []),
    ])
    this.refreshPlanet()
  }

  private setLabels(labels: Label[]) {
    this.labelLayer.replaceChildren()
    this.labels.length = 0
    for (const [text, title, className, at] of labels) {
      const element = document.createElement('div')
      element.className = className
      element.textContent = text
      element.title = title
      element.setAttribute('role', 'img')
      element.setAttribute('aria-label', title)
      this.labelLayer.append(element)
      this.labels.push({ element, at })
    }
  }

  /** Shows field lines and the solar wind around the globe. */
  setShowField(on: boolean) {
    this.showField = on
    if (on && this.viewKind === 'globe') {
      this.controls.moveTo({ distance: Math.max(5, this.controls.goal.distance) })
    }
    this.invalidate()
  }

  setExaggeration(value: number) {
    this.exaggeration = value
    this.material.uniforms.uExaggeration.value = value
    this.invalidate()
  }

  setColorMode(mode: ColorMode) {
    this.material.uniforms.uColorMode.value = ['natural', 'elevation', 'temperature'].indexOf(mode)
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
    this.measureRegion()
    this.selecting = false
    this.updateLimits()
    const distance = region.half * 4
    this.controls.jumpTo({ x: 0, y: 0, distance, tilt: 0, heading: 0 })
    this.controls.moveTo({ tilt: 50 * DEG })
    this.changed()
  }

  /** Finds how deep the open region's side walls must go. */
  private measureRegion() {
    const { region, map } = this
    if (!region || !map) return
    this.regionFloor = Infinity
    const N = 128
    for (let i = 0; i <= N * (N + 2); i++) {
      const u = (((i % (N + 1)) / N) * 2 - 1) * region.half
      const v = ((Math.floor(i / (N + 1)) / N) * 2 - 1) * region.half
      const { lon, lat } = region.toLonLat(u, v)
      this.regionFloor = Math.min(this.regionFloor, map.bed(lon, lat))
    }
  }

  /** Opens the area in the middle of the screen. */
  openRegionHere() {
    if (this.region) return
    const { x, y, distance } = this.controls.goal
    this.openRegion({ lon: x, lat: y }, distance * 0.25)
  }

  setSelecting(on: boolean) {
    this.selecting = on && !this.region
    if (on) this.aiming = null
    this.changed()
  }

  /** While set, a click places something and a ring shows how far it reaches. */
  setAiming(aim: Aim | null) {
    this.aiming = aim
    if (aim) this.selecting = false
    this.changed()
  }

  setAimRadius(metres: number) {
    this.aimRadius = metres / MARS_RADIUS_M
    this.invalidate()
  }

  /** Place the next strike would hit: under the pointer, or mid-screen without one. */
  private target(): LonLat | null {
    if (this.pointer) return this.pick()
    const { x, y } = this.controls.pose
    return this.region ? this.region.toLonLat(x, y) : { lon: x, lat: y }
  }

  setColonyRing(metres: number) {
    this.colonyRing = metres / MARS_RADIUS_M
    this.invalidate()
  }

  private act(at: LonLat | null) {
    if (!at || !this.map) return
    if (this.aiming === 'colony') {
      if (this.map.waterAt(at.lon, at.lat) <= this.map.ground(at.lon, at.lat)) this.onColony(at)
      return
    }
    this.material.uniforms.uBlast.value.set(at.lon, at.lat, this.aimRadius, 0)
    this.blastStart = performance.now()
    this.onStrike(at)
    this.invalidate()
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
      aiming: this.aiming,
      region: region && {
        lonDeg: region.centre.lon / DEG,
        latDeg: region.centre.lat / DEG,
        widthKm: (region.half * 2 * MARS_RADIUS_M) / 1000,
      },
    })
    this.invalidate()
  }

  private updateLimits() {
    // Distance at which the whole flat map fits in the open part of the screen.
    const { width, height } = this.openArea()
    const short = Math.min(width, height)
    const fit = (1.05 / HALF_FOV) * Math.max((Math.PI * short) / width, ((Math.PI / 2) * short) / height)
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
    this.material.uniforms.uReach.value?.dispose()
    this.material.uniforms.uLakes.value?.dispose()
    this.detail?.dispose()
    this.noTiles.index.dispose()
    this.noTiles.tiles.dispose()
    this.magnetosphere.dispose()
    this.airMesh.geometry.dispose()
    this.air.dispose()
    this.labelLayer.replaceChildren()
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
    // Fit the planet in the open part of the screen, and centre it there.
    const open = this.openArea()
    const { left, top, bottom } = this.insets
    this.camera.fov = (2 * Math.atan((HALF_FOV * h) / Math.min(open.width, open.height))) / DEG
    this.camera.setViewOffset(w, h, -left / 2, (bottom - top) / 2, w, h)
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
    this.aimCamera()
    this.updateView(map)
    if (!moving || time - this.detailChecked > DETAIL_CHECK_MS) {
      this.detailChecked = time
      this.chooseTiles(map)
    }
    const fieldShown = this.magnetosphere.group.visible
    this.magnetosphere.update(this.whole.centreLon, instant ? 0 : time / 1000)
    const under = this.pick()
    const aim = this.aiming ? (this.pointer ? under : this.target()) : null
    if (aim) this.material.uniforms.uAim.value.set(aim.lon, aim.lat, Math.max(1e-6, this.aiming === 'colony' ? this.colonyRing : this.aimRadius))
    else this.material.uniforms.uAim.value.z = 0
    const blasting = this.stepBlast(instant)
    this.renderer.render(this.scene, this.camera)
    this.lakesDrawn = this.map !== null
    this.placeLabels()
    this.updateReading(map, under)
    if (moving) this.adaptDetail(gap)
    else this.onSettle()
    if (moving || blasting || (fieldShown && !instant)) this.invalidate()
  }

  private stepBlast(instant: boolean): boolean {
    if (this.blastStart === null) return false
    const age = (performance.now() - this.blastStart) / 1000 / BLAST_SECONDS
    const over = instant || age >= 1
    if (over) this.blastStart = null
    const blast = this.material.uniforms.uBlast.value
    if (over) blast.z = 0
    blast.w = Math.min(age, 1)
    return !over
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

  private aimCamera() {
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
    controls.aim(surface.curve, at.u, at.v, terrainHeight(surface, this.terrain, exaggeration, at.u, at.v))

    // Never let the camera go underground.
    const p = this.camera.position
    const { u, v, h } = locate(surface.curve, p)
    if (!surface.contains(u, v)) return
    const floor = terrainHeight(surface, this.terrain, exaggeration, u, v) + 0.004
    if (h < floor) p.addScaledVector(frameAt(surface.curve, u, v).up, floor - h)
  }

  /** Moves the pole markers to where the poles are on screen. */
  private placeLabels() {
    const { surface, camera, canvas } = this
    for (const { element, at } of this.labels) {
      const { u, v } = surface.fromLonLat(at)
      const p = place(surface.curve, u, v, terrainHeight(surface, this.terrain, this.exaggeration, u, v))
      const { up } = frameAt(surface.curve, u, v)
      const facing = up.dot(camera.position.clone().sub(p)) > 0
      // Slightly loose, because rounding can put a pole just past the map's edge.
      const inside = surface.contains(u * (1 - 1e-9), v * (1 - 1e-9))
      p.project(camera)
      const shown = facing && inside && Math.abs(p.x) < 1 && Math.abs(p.y) < 1
      element.hidden = !shown
      const x = ((p.x + 1) / 2) * canvas.clientWidth
      const y = ((1 - p.y) / 2) * canvas.clientHeight
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    }
  }

  private updateView(map: MarsMap) {
    const { camera, controls, surface, region } = this
    const scale = this.exaggeration / MARS_RADIUS_M
    const low = this.terrain.min * scale
    const high = this.terrain.max * scale
    camera.near = Math.max(0.001, (locate(surface.curve, camera.position).h - high) * 0.5)
    const isGlobe = surface.curve === 1
    this.airMesh.visible = isGlobe
    this.magnetosphere.group.visible = isGlobe && this.showField
    // Field lines come closer to the camera than the ground does.
    if (this.magnetosphere.group.visible) camera.near = Math.min(camera.near, 0.02)
    camera.far = camera.position.length() + 6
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
        dataCell: Math.PI / (this.detail?.entry.height ?? map.base.height),
        low,
        high,
      },
      this.chunks,
    )
    this.chunkAttribute.needsUpdate = true
  }

  /** Requests close-up tiles wherever the main map is too coarse for the view. */
  private chooseTiles(map: MarsMap) {
    const { detail, surface, chunks } = this
    if (!detail) return
    const middle = surface.fromLonLat(
      this.region
        ? this.region.toLonLat(this.controls.pose.x, this.controls.pose.y)
        : { lon: this.controls.pose.x, lat: this.controls.pose.y },
    )
    const nearest = new Map<number, number>()
    for (let i = 0; i < this.geometry.instanceCount; i++) {
      const [west, south, width, height] = chunks.subarray(i * 4, i * 4 + 4)
      if (height / CHUNK_CELLS > (1.2 * Math.PI) / map.base.height) continue
      // Look often enough to meet every tile. In a region they lie askew, and
      // are narrow near the poles.
      const { lat } = surface.toLonLat(west + width / 2, south + height / 2)
      const askew = Math.abs(lat) > 70 * DEG ? 8 : 2
      const across = this.region ? askew : Math.max(2, Math.ceil((width * detail.cols) / (2 * Math.PI)))
      const along = this.region ? askew : 2
      for (let k = 0; k < (across + 1) * (along + 1); k++) {
        const u = west + (width * (k % (across + 1))) / across
        const v = south + (height * Math.floor(k / (across + 1))) / along
        const key = detail.keyAt(surface.toLonLat(u, v))
        const away = Math.hypot(u - middle.u, v - middle.v)
        if (away < (nearest.get(key) ?? Infinity)) nearest.set(key, away)
      }
    }
    detail.want([...nearest].sort((a, b) => a[1] - b[1]).map(([key]) => key))
    this.material.uniforms.uDetail.value = detail.count > 0
  }

  /** Place under the pointer, or null if it points at space. */
  private pick(): LonLat | null {
    if (!this.pointer || !this.map) return null
    const x = (this.pointer.x / this.canvas.clientWidth) * 2 - 1
    const y = 1 - (this.pointer.y / this.canvas.clientHeight) * 2
    const { camera, surface } = this
    const dir = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize()
    const hit = pickTerrain(surface, camera.position, dir, this.terrain, this.exaggeration)
    return hit && surface.toLonLat(hit.u, hit.v)
  }

  private updateReading(map: MarsMap, hit: LonLat | null) {
    if (!this.pointer) return
    const { world } = this
    const dryness = hit && world?.colonies ? drynessAt(world.colonies, hit) : 0
    this.onReading(
      hit && {
        snow: world?.snow.at(hit.lat, asIfWarmer(temperatureAt(world.before, hit.lat, map.sample(hit.lon, hit.lat), ICY), dryness)) ?? 0,
        dryness,
        lonDeg: hit.lon / DEG,
        latDeg: hit.lat / DEG,
        elevation: this.groundAt(hit.lon, hit.lat),
        depth: Math.max(0, map.waterAt(hit.lon, hit.lat) - this.groundAt(hit.lon, hit.lat)),
        ice: map.iceLeft(hit.lon, hit.lat),
        river: map.riverAt(hit.lon, hit.lat),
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

function riverTexture(cells: Uint16Array, width: number, height: number) {
  const texture = new DataTexture(cells as Uint16Array<ArrayBuffer>, width, height, RedIntegerFormat, UnsignedShortType)
  texture.internalFormat = 'R16UI'
  texture.minFilter = texture.magFilter = NearestFilter
  texture.unpackAlignment = 2
  texture.needsUpdate = true
  return texture
}

function sizeTexture(sizes: Uint8Array, width: number, height: number) {
  const texture = new DataTexture(null, width, height, RedFormat, UnsignedByteType)
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.wrapS = RepeatWrapping
  texture.generateMipmaps = false
  texture.unpackAlignment = 1
  setSizes(texture, sizes, width, height)
  return texture
}

function setSizes(texture: DataTexture, sizes: Uint8Array, width: number, height: number) {
  texture.mipmaps = sizeSteps(width, height).map(({ width, height, start }) => ({
    data: sizes.subarray(start, start + width * height) as Uint8Array<ArrayBuffer>,
    width,
    height,
  }))
  texture.needsUpdate = true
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
