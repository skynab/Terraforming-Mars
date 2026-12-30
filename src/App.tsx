import { useEffect, useRef, useState } from 'react'
import { DEFAULTS, DEFAULT_IMPACT, Tools, toControls, type Settings } from './Tools.tsx'
import { degrees, metres } from './format.ts'
import { DEG } from './globe/geo.ts'
import { Globe, type ColorMode, type Reading, type ViewState } from './globe/globe.ts'
import { ELEVATION_STOPS, TEMPERATURE_STOPS } from './globe/shaders.ts'
import { LANDMARKS } from './landmarks.ts'
import { craterFor } from './sim/crater.ts'
import { loadManifest, loadPlanet } from './sim/loadPlanet.ts'
import type { Planet } from './sim/planet.ts'
import { simulate, type World } from './sim/world.ts'

const DATA = `${import.meta.env.BASE_URL}data/`

const gradient = (stops: [number, number, number, number][]) => {
  const lo = stops[0][0]
  const hi = stops[stops.length - 1][0]
  const parts = stops.map(
    ([v, r, g, b]) => `rgb(${r} ${g} ${b}) ${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`,
  )
  return `linear-gradient(to right, ${parts.join(', ')})`
}
const LEGENDS = {
  elevation: { background: gradient(ELEVATION_STOPS), low: '−8 km', high: '21 km' },
  temperature: { background: gradient(TEMPERATURE_STOPS), low: '−140 °C', high: '50 °C' },
}

type Status = 'loading' | 'sharpening' | 'ready' | 'error'

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const globe = useRef<Globe | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [reading, setReading] = useState<Reading | null>(null)
  const [view, setView] = useState<ViewState>({ kind: 'globe', selecting: false, aiming: false, region: null })
  const [exaggeration, setExaggeration] = useState(5)
  const [colorMode, setColorMode] = useState<ColorMode>('natural')
  const [showField, setShowField] = useState(false)
  const [planet, setPlanet] = useState<Planet | null>(null)
  const [settings, setSettings] = useState<Settings>(DEFAULTS)
  const [impact, setImpact] = useState(DEFAULT_IMPACT)
  const [world, setWorld] = useState<World | null>(null)

  useEffect(() => {
    if (!planet) return
    const next = simulate(planet, toControls(settings))
    setWorld(next)
    globe.current?.setWorld(next, settings.field)
  }, [planet, settings])

  useEffect(() => {
    let cancelled = false
    let g: Globe
    try {
      g = new Globe(canvas.current!, labels.current!)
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
  useEffect(() => globe.current?.setColorMode(colorMode), [colorMode])
  useEffect(() => globe.current?.setShowField(showField), [showField])

  useEffect(() => {
    const g = globe.current
    if (!g) return
    g.setAimRadius(craterFor(impact).diameter / 2)
    g.onStrike = (at) =>
      setSettings((s) => ({ ...s, strikes: [...s.strikes, { ...impact, ...at, melt: s.melt }] }))
  }, [impact])

  useEffect(() => {
    if (!view.selecting && !view.aiming) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      globe.current?.setSelecting(false)
      globe.current?.setAiming(false)
    }
    addEventListener('keydown', cancel)
    return () => removeEventListener('keydown', cancel)
  }, [view.selecting, view.aiming])

  const views = [
    { kind: 'globe', label: 'Globe', open: () => globe.current?.showPlanet(false) },
    { kind: 'map', label: 'Flat map', open: () => globe.current?.showPlanet(true) },
    { kind: 'region', label: 'Region', open: () => globe.current?.openRegionHere() },
  ] as const
  const loaded = status === 'ready' || status === 'sharpening'
  const legend = colorMode === 'natural' ? null : LEGENDS[colorMode]

  return (
    <>
      <canvas
        className={view.selecting || view.aiming ? 'selecting' : ''}
        ref={canvas}
        tabIndex={0}
        aria-label="3D map of Mars. Arrow keys move, plus and minus zoom."
      />
      <div className="labels" ref={labels} />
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
        {view.region && (
          <p className="note">
            {Math.round(view.region.widthKm).toLocaleString('en-US')} km wide, centered on{' '}
            {degrees(view.region.latDeg, 'N', 'S')}, {degrees(view.region.lonDeg, 'E', 'W')}
          </p>
        )}
        <div className="pair">
          <button
            aria-pressed={view.selecting}
            disabled={!loaded || view.kind === 'region'}
            onClick={() => globe.current?.setSelecting(!view.selecting)}
          >
            {view.selecting ? 'Cancel' : 'Draw region'}
          </button>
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
              Go to…
            </option>
            {LANDMARKS.map((l, i) => (
              <option key={l.name} value={i}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <div className="views" role="group" aria-label="Mode">
          {(['sandbox', 'realistic'] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={settings.mode === mode}
              disabled={!loaded}
              onClick={() => setSettings((s) => ({ ...s, mode }))}
            >
              {mode === 'sandbox' ? 'Sandbox' : 'Realistic'}
            </button>
          ))}
        </div>
        <p className="note">
          {settings.mode === 'sandbox'
            ? 'Change anything freely, with no limits.'
            : 'Limited to what Mars has, and everything affects everything else.'}
        </p>

        <Tools
          settings={settings}
          world={world}
          disabled={!loaded}
          showField={showField}
          impact={impact}
          aiming={view.aiming}
          onImpact={setImpact}
          onAim={(on) => globe.current?.setAiming(on)}
          onChange={(change) => setSettings((s) => ({ ...s, ...change }))}
          onShowField={setShowField}
        />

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
        <select
          aria-label="Map colors"
          value={colorMode}
          onChange={(e) => setColorMode(e.target.value as ColorMode)}
        >
          <option value="natural">Natural colors</option>
          <option value="elevation">Color by elevation</option>
          <option value="temperature">Color by temperature</option>
        </select>
        {legend && (
          <div className="ramp">
            <div style={{ background: legend.background }} />
            <span>{legend.low}</span>
            <span>{legend.high}</span>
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
          ) : view.aiming && !reading ? (
            'Click to strike, or press Enter to hit the center of the view'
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
