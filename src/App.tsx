import { useEffect, useRef, useState } from 'react'
import { loadManifest, loadPlanet } from './sim/loadPlanet.ts'
import { DEG } from './globe/geo.ts'
import { Globe, type Reading, type ViewState } from './globe/globe.ts'
import { ELEVATION_STOPS } from './globe/shaders.ts'
import { LANDMARKS } from './landmarks.ts'
import type { Outcome, Planet } from './sim/planet.ts'

const DATA = `${import.meta.env.BASE_URL}data/`

const degrees = (v: number, pos: string, neg: string) =>
  `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`

/** Lowest slider position, just below the deepest point on Mars. */
const DRY_LEVEL = -8200

const cubicKm = (v: number) =>
  v >= 1e6 ? `${(v / 1e6).toFixed(v < 1e7 ? 2 : 1)} million km³` : `${Math.round(v).toLocaleString('en-US')} km³`

const percent = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`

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
  const [view, setView] = useState<ViewState>({ kind: 'globe', selecting: false, region: null })
  const [exaggeration, setExaggeration] = useState(5)
  const [elevationColors, setElevationColors] = useState(false)

  const [planet, setPlanet] = useState<Planet | null>(null)
  const [melt, setMelt] = useState(0)
  const [meltwaterOnly, setMeltwaterOnly] = useState(false)
  const [seaLevel, setSeaLevel] = useState(DRY_LEVEL)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  useEffect(() => {
    if (!planet) return
    setOutcome(planet.apply({ melt: melt / 100, sea: meltwaterOnly ? 'meltwater' : seaLevel }))
    globe.current?.refreshPlanet()
  }, [planet, melt, meltwaterOnly, seaLevel])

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
    g.onView = setView
    const load = async () => {
      const { levels } = await loadManifest(DATA)
      const usable = levels.filter((l) => l.width <= g.maxTextureSize)
      for (const [i, level] of usable.entries()) {
        const next = await loadPlanet(DATA, level)
        if (cancelled) return
        g.setPlanet(next)
        setPlanet(next)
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

  useEffect(() => {
    if (!view.selecting) return
    const cancel = (e: KeyboardEvent) => e.key === 'Escape' && globe.current?.setSelecting(false)
    addEventListener('keydown', cancel)
    return () => removeEventListener('keydown', cancel)
  }, [view.selecting])

  const views = [
    { kind: 'globe', label: 'Globe', open: () => globe.current?.showPlanet(false) },
    { kind: 'map', label: 'Flat map', open: () => globe.current?.showPlanet(true) },
    { kind: 'region', label: 'Region', open: () => globe.current?.openRegionHere() },
  ] as const
  const loaded = status === 'ready' || status === 'sharpening'

  return (
    <>
      <canvas
        className={view.selecting ? 'selecting' : ''}
        ref={canvas}
        tabIndex={0}
        aria-label="3D map of Mars. Arrow keys move, plus and minus zoom."
      />
      <section className="panel" aria-label="Map controls">
        <h1>Terraforming Mars</h1>

        <div className="views" role="group" aria-label="View">
          {views.map((v) => (
            <button
              key={v.kind}
              aria-pressed={view.kind === v.kind}
              disabled={!loaded}
              onClick={v.open}
            >
              {v.label}
            </button>
          ))}
        </div>
        {view.region ? (
          <p className="note">
            {Math.round(view.region.widthKm).toLocaleString('en-US')} km wide, centered on{' '}
            {degrees(view.region.latDeg, 'N', 'S')}, {degrees(view.region.lonDeg, 'E', 'W')}
          </p>
        ) : (
          <button
            aria-pressed={view.selecting}
            disabled={!loaded}
            onClick={() => globe.current?.setSelecting(!view.selecting)}
          >
            {view.selecting ? 'Cancel drawing' : 'Draw a region'}
          </button>
        )}

        <select
          aria-label="Go to a place"
          disabled={!loaded}
          value=""
          onChange={(e) => {
            const l = LANDMARKS[Number(e.target.value)]
            globe.current?.flyTo({ lon: l.lon * DEG, lat: l.lat * DEG }, l.distance)
          }}
        >
          <option value="" disabled>
            Go to a place…
          </option>
          {LANDMARKS.map((l, i) => (
            <option key={l.name} value={i}>
              {l.name}
            </option>
          ))}
        </select>

        <fieldset className="water" disabled={!loaded}>
          <legend>Water and ice</legend>
          <label className="slider">
            <span>Polar ice melted</span>
            <output>{melt}%</output>
            <input
              type="range"
              min={0}
              max={100}
              value={melt}
              onChange={(e) => setMelt(Number(e.target.value))}
            />
          </label>
          <label className="slider">
            <span>Sea level</span>
            <output>{outcome && outcome.waterKm3 > 0 ? metres(outcome.seaLevel) : 'Dry'}</output>
            <input
              type="range"
              min={DRY_LEVEL}
              max={4000}
              step={10}
              disabled={meltwaterOnly}
              value={meltwaterOnly ? Math.max(DRY_LEVEL, outcome?.seaLevel ?? DRY_LEVEL) : seaLevel}
              onChange={(e) => setSeaLevel(Number(e.target.value))}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={meltwaterOnly}
              onChange={(e) => setMeltwaterOnly(e.target.checked)}
            />
            Use only water from the ice
          </label>
          {outcome && (
            <dl>
              <dt>Mars under water</dt>
              <dd>{percent(outcome.coverage)}</dd>
              <dt>Water in the sea</dt>
              <dd>{cubicKm(outcome.waterKm3)}</dd>
              <dt>If spread evenly</dt>
              <dd>{outcome.evenDepth.toFixed(outcome.evenDepth < 100 ? 1 : 0)} m deep</dd>
              <dt>Deepest point</dt>
              <dd>{metres(outcome.deepest)}</dd>
              <dt>Melted from ice</dt>
              <dd>{cubicKm(outcome.meltwaterKm3)}</dd>
            </dl>
          )}
          <p className="note">
            Assumes water stays liquid. Today it would freeze or boil away. Ice depth is estimated.
          </p>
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
          ) : view.selecting ? (
            'Press at the center of an area and drag outward'
          ) : reading ? (
            <>
              <strong>{metres(reading.elevation)}</strong>
              {reading.depth > 0 && <span>{metres(reading.depth)} under water</span>}
              {reading.depth === 0 && reading.ice >= 5 && <span>{metres(reading.ice)} of ice</span>}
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
