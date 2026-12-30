import { useEffect, useRef, useState } from 'react'
import { loadHeightmap, loadManifest } from './data/heightmap.ts'
import { DEG } from './globe/geo.ts'
import { Globe, type Reading } from './globe/globe.ts'
import { ELEVATION_STOPS } from './globe/shaders.ts'
import { LANDMARKS } from './landmarks.ts'

const DATA = `${import.meta.env.BASE_URL}data/`

const degrees = (v: number, pos: string, neg: string) =>
  `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`

const metres = (v: number) => `${Math.round(v).toLocaleString('en-US').replace('-', '−')} m`

const legendGradient = (() => {
  const lo = ELEVATION_STOPS[0][0]
  const hi = ELEVATION_STOPS[ELEVATION_STOPS.length - 1][0]
  const stops = ELEVATION_STOPS.map(
    ([h, r, g, b]) => `rgb(${r} ${g} ${b}) ${(((h - lo) / (hi - lo)) * 100).toFixed(1)}%`,
  )
  return `linear-gradient(to right, ${stops.join(', ')})`
})()

type Status = 'loading' | 'sharpening' | 'ready' | 'error'

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const globe = useRef<Globe | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [reading, setReading] = useState<Reading | null>(null)
  const [exaggeration, setExaggeration] = useState(5)
  const [elevationColors, setElevationColors] = useState(false)

  useEffect(() => {
    let cancelled = false
    let g: Globe
    try {
      g = new Globe(canvas.current!)
    } catch {
      setError('This browser could not start WebGL 2, which the 3D map needs.')
      setStatus('error')
      return
    }
    globe.current = g
    g.onReading = setReading
    const load = async () => {
      const { levels } = await loadManifest(DATA)
      const usable = levels.filter((l) => l.width <= g.maxTextureSize)
      for (const [i, level] of usable.entries()) {
        const map = await loadHeightmap(DATA, level)
        if (cancelled) return
        g.setHeightmap(map)
        setStatus(i < usable.length - 1 ? 'sharpening' : 'ready')
      }
    }
    load().catch((e: unknown) => {
      if (cancelled) return
      setError(e instanceof Error ? e.message : String(e))
      setStatus('error')
    })
    return () => {
      cancelled = true
      g.dispose()
    }
  }, [])

  useEffect(() => globe.current?.setExaggeration(exaggeration), [exaggeration])
  useEffect(() => globe.current?.setElevationColors(elevationColors), [elevationColors])

  return (
    <>
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="3D globe of Mars. Arrow keys move, plus and minus zoom."
      />
      <section className="panel" aria-label="Map controls">
        <h1>Terraforming Mars</h1>

        <fieldset>
          <legend>Go to</legend>
          <div className="places">
            {LANDMARKS.map((l) => (
              <button
                key={l.name}
                onClick={() => globe.current?.controls.flyTo(l.lon * DEG, l.lat * DEG, l.distance)}
              >
                {l.name}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="slider">
          <span>Height exaggeration</span>
          <output>{exaggeration}×</output>
          <input
            type="range"
            min={1}
            max={20}
            value={exaggeration}
            onChange={(e) => setExaggeration(Number(e.target.value))}
          />
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={elevationColors}
            onChange={(e) => setElevationColors(e.target.checked)}
          />
          Color by elevation
        </label>
        {elevationColors && (
          <div className="ramp">
            <div style={{ background: legendGradient }} />
            <span>−8 km</span>
            <span>21 km</span>
          </div>
        )}
      </section>

      <div className="zoom">
        <button aria-label="Zoom in" onClick={() => globe.current?.controls.zoom(0.6)}>
          +
        </button>
        <button aria-label="Zoom out" onClick={() => globe.current?.controls.zoom(1 / 0.6)}>
          −
        </button>
      </div>

      <footer>
        <div className="reading">
          {status === 'error' ? (
            <span role="alert">{error}</span>
          ) : status === 'loading' ? (
            'Loading Mars…'
          ) : reading ? (
            <>
              <strong>{metres(reading.elevation)}</strong>
              <span>{degrees(reading.latDeg, 'N', 'S')}</span>
              <span>{degrees(reading.lonDeg, 'E', 'W')}</span>
            </>
          ) : (
            'Point at the surface to read its elevation'
          )}
          {status === 'sharpening' && <span>Loading detail…</span>}
        </div>
        <a href="https://astrogeology.usgs.gov/search/map/mars_mgs_mola_dem_463m">
          Elevation: NASA MOLA / USGS
        </a>
      </footer>
    </>
  )
}
