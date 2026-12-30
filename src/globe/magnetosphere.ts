import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  TorusGeometry,
  Vector3,
} from 'three'
import { bubbleRadius, magneticPoles, type MagneticField } from '../sim/magnetic.ts'
import type { LonLat } from './geo.ts'

/** Unit vector from the planet's centre, with longitude 0 facing +Z. */
export function direction({ lon, lat }: LonLat): Vector3 {
  return new Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon))
}

/** Points along one dipole field line, as (distance from axis, along axis). */
export function fieldLine(reach: number, steps = 48): [number, number][] {
  // r = reach × sin²(angle from the axis), between the two surface crossings.
  const first = Math.asin(Math.sqrt(1 / reach))
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = first + ((Math.PI - 2 * first) * i) / steps
    const r = reach * Math.sin(a) ** 2
    return [r * Math.sin(a), r * Math.cos(a)]
  })
}

/** Real bubbles reach over 10 radii. Squeezed here so they fit on screen. */
const drawnRadius = (real: number) => (real <= 1.1 ? 1.1 : 1.1 + 1.2 * Math.log10(real / 1.1))

function segments(lines: Vector3[][], withProgress: boolean) {
  const positions: number[] = []
  const progress: number[] = []
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      positions.push(...line[i - 1].toArray(), ...line[i].toArray())
      progress.push(line[i - 1].x, line[i].x)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  if (withProgress) g.setAttribute('along', new BufferAttribute(new Float32Array(progress), 1))
  return g
}

/** Field lines and solar wind around the globe. A diagram, not to scale. */
export class Magnetosphere {
  /** Fixed to the scene, centred on the planet. */
  readonly group = new Group()
  /** Turns with the planet. */
  private readonly spinning = new Group()
  private readonly lines = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ color: new Color('#8fc7ff'), transparent: true, opacity: 0.55 }),
  )
  private readonly windMaterial = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      attribute float along;
      varying float vAlong;
      void main() {
        vAlong = along;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      varying float vAlong;
      void main() {
        // Bright dashes that drift away from the Sun.
        float dash = fract(vAlong * 1.2 - uTime);
        float edge = 1.0 - smoothstep(3.0, 4.5, abs(vAlong));
        gl_FragColor = vec4(1.0, 0.78, 0.4, (0.12 + 0.6 * dash * dash) * edge);
      }`,
  })
  private readonly wind = new LineSegments(new BufferGeometry(), this.windMaterial)
  private readonly magnet = new Mesh(
    new TorusGeometry(0.16, 0.035, 12, 32),
    new MeshBasicMaterial({ color: new Color('#8fc7ff') }),
  )

  constructor() {
    this.group.position.set(0, 0, -1)
    this.spinning.add(this.lines)
    this.group.add(this.spinning, this.wind, this.magnet)
    this.magnet.rotation.y = Math.PI / 2
    for (const o of [this.lines, this.wind]) o.frustumCulled = false
    this.group.visible = false
  }

  setField(field: MagneticField) {
    const core = field.method === 'core'
    const shield = field.method === 'shield' && field.shieldTesla > 0
    const real = core ? bubbleRadius(field.strength) : 0
    const bubble = drawnRadius(real)

    this.lines.geometry.dispose()
    const arcs: Vector3[][] = []
    if (real > 1.1) {
      const axis = direction(magneticPoles({ ...field, flipped: false }).north)
      const side = new Vector3(0.3, 0.2, 1).cross(axis).normalize()
      const other = axis.clone().cross(side)
      for (const share of [0.35, 0.65, 0.95]) {
        const points = fieldLine(1 + (bubble - 1) * share)
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2
          const out = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a))
          arcs.push(points.map(([w, h]) => out.clone().multiplyScalar(w).addScaledVector(axis, h)))
        }
      }
    }
    this.lines.geometry = segments(arcs, false)

    // Solar wind flows from left to right around whatever stands in its way.
    const centre = shield ? -1.8 : 0
    const radius = shield ? 0.2 + 1.15 * Math.min(1, field.shieldTesla) : bubble
    this.magnet.visible = shield
    this.magnet.position.x = centre
    const streams: Vector3[][] = []
    for (const start of [0.15, 0.5, 0.9, 1.4, 1.9]) {
      for (let k = 0; k < 10; k++) {
        const a = ((k + start) / 10) * Math.PI * 2
        const line: Vector3[] = []
        let widest = 0
        for (let x = -4.5; x <= 4.5; x += 0.075) {
          let w = streamWidth(start, x - centre, radius)
          // Behind the obstacle the wind leaves a long sheltered tail.
          if (x > centre) w = Math.max(w, widest)
          widest = Math.max(widest, w)
          // Wind that hits the planet stops there.
          if (Math.hypot(x, w) < 1) break
          line.push(new Vector3(x, w * Math.cos(a), w * Math.sin(a)))
        }
        streams.push(line)
      }
    }
    this.wind.geometry.dispose()
    this.wind.geometry = segments(streams, true)
  }

  update(centreLon: number, seconds: number) {
    this.spinning.rotation.y = -centreLon
    this.windMaterial.uniforms.uTime.value = (seconds * 0.35) % 1
  }

  dispose() {
    for (const o of [this.lines, this.wind, this.magnet]) {
      o.geometry.dispose()
      o.material.dispose()
    }
  }
}

/** Distance from the axis of a flow line around a ball (ideal fluid flow). */
function streamWidth(start: number, x: number, radius: number): number {
  let lo = start
  let hi = start + radius * 1.5
  for (let i = 0; i < 30; i++) {
    const w = (lo + hi) / 2
    const r = Math.hypot(x, w)
    const flow = r <= radius ? 0 : w * w * (1 - (radius / r) ** 3)
    if (flow < start * start) lo = w
    else hi = w
  }
  return hi
}
