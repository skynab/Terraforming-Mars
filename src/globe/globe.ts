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
import { MARS_RADIUS_M, type Heightmap } from '../data/heightmap.ts'
import { GlobeControls } from './controls.ts'
import { DEG, eastAt, northAt, pickTerrain, surfaceRadius, toLonLat, toUnit } from './geo.ts'
import { CHUNK_CELLS, MAX_CHUNKS, selectChunks } from './quadtree.ts'
import { terrainFragment, terrainVertex } from './shaders.ts'

export interface Reading {
  lonDeg: number
  latDeg: number
  elevation: number
}

/** Draws the planet. Knows nothing about React or the control panel. */
export class Globe {
  readonly controls: GlobeControls
  onReading: (reading: Reading | null) => void = () => {}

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
  private map: Heightmap | null = null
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
      },
    })
    this.geometry.setAttribute('aChunk', this.chunkAttribute)
    const mesh = new Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)

    this.controls = new GlobeControls(canvas, this.camera, this.invalidate)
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

  setHeightmap(map: Heightmap) {
    const u = this.material.uniforms
    u.uHeights.value?.dispose()
    const texture = new DataTexture(
      map.data as Int16Array<ArrayBuffer>,
      map.width,
      map.height,
      RedIntegerFormat,
      ShortType,
    )
    texture.internalFormat = 'R16I'
    texture.minFilter = texture.magFilter = NearestFilter
    texture.unpackAlignment = 2
    texture.needsUpdate = true
    u.uHeights.value = texture
    u.uGrid.value.set(map.width, map.height)
    this.map = map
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

  dispose() {
    cancelAnimationFrame(this.frame)
    this.abort.abort()
    this.resize.disconnect()
    this.controls.dispose()
    this.material.uniforms.uHeights.value?.dispose()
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
    this.camera.fov = (2 * Math.atan(Math.tan(20 * DEG) * Math.max(1, h / w))) / DEG
    this.invalidate()
  }

  private render = (time: number) => {
    this.frame = 0
    const gap = time - this.lastTime
    this.lastTime = time
    const map = this.map
    if (!map) return
    const { pose } = this.controls
    const target = surfaceRadius(map, pose.lon, pose.lat, this.exaggeration)
    const moving = this.controls.step(Math.min(gap, 50) / 1000, target)
    this.keepAboveGround(map)
    this.updateView(map)
    this.renderer.render(this.scene, this.camera)
    this.updateReading(map)
    if (moving) {
      this.adaptDetail(gap)
      this.invalidate()
    }
  }

  private keepAboveGround(map: Heightmap) {
    const p = this.camera.position
    const { lon, lat } = toLonLat(p)
    const floor = surfaceRadius(map, lon, lat, this.exaggeration) + 0.004
    if (p.length() < floor) p.setLength(floor)
  }

  private updateView(map: Heightmap) {
    const { camera, controls } = this
    const minRadius = 1 + (map.min * this.exaggeration) / MARS_RADIUS_M
    const maxRadius = 1 + (map.max * this.exaggeration) / MARS_RADIUS_M
    const centreDistance = camera.position.length()
    camera.near = Math.max(0.001, (centreDistance - maxRadius) * 0.5)
    camera.far = centreDistance + maxRadius
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    // Light comes from the upper left of north, the usual map convention.
    const { lon, lat } = controls.pose
    this.material.uniforms.uSun.value
      .copy(toUnit(lon, lat))
      .addScaledVector(northAt(lon, lat), 0.6)
      .addScaledVector(eastAt(lon), -0.8)
      .normalize()

    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    this.geometry.instanceCount = selectChunks(
      {
        camera: camera.position,
        frustum,
        pixelsPerRadian: this.canvas.clientHeight / (2 * Math.tan((camera.fov * DEG) / 2)),
        maxCellPixels: this.maxCellPixels,
        minRadius,
        maxRadius,
      },
      this.chunks,
    )
    this.chunkAttribute.needsUpdate = true
  }

  private updateReading(map: Heightmap) {
    if (!this.pointer) return
    const x = (this.pointer.x / this.canvas.clientWidth) * 2 - 1
    const y = 1 - (this.pointer.y / this.canvas.clientHeight) * 2
    const dir = new Vector3(x, y, 0.5).unproject(this.camera).sub(this.camera.position).normalize()
    const hit = pickTerrain(this.camera.position, dir, map, this.exaggeration)
    this.onReading(
      hit && {
        lonDeg: hit.lon / DEG,
        latDeg: hit.lat / DEG,
        elevation: map.sample(hit.lon, hit.lat),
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
