import { useEffect, useRef, useState } from 'react'
import { Credits } from './Credits.tsx'
import { Faq } from './Faq.tsx'
import { DEFAULTS, DEFAULT_IMPACT, SeasonSlider, Tools, toControls, type Settings } from './Tools.tsx'
import { degrees, metres, flow, percent } from './format.ts'
import { DEG } from './globe/geo.ts'
import { Globe, type ColorMode, type Reading, type ViewState } from './globe/globe.ts'
import { ELEVATION_STOPS, TEMPERATURE_STOPS } from './globe/shaders.ts'
import { LANDMARKS } from './landmarks.ts'
import { PRESETS, type Preset } from './presets.ts'
import { MAX_STRIKES, decode, encode, type Shared } from './share.ts'
import { MAX_COLONIES, edgeOf } from './sim/colony.ts'
import { craterFor } from './sim/crater.ts'
import type { Result } from './sim/engine.ts'
import { loadManifest } from './sim/loadPlanet.ts'
import { Simulation } from './sim/simulation.ts'
import { THIN_SNOW, type World } from './sim/world.ts'

const DATA = `${import.meta.env.BASE_URL}data/`

type Stops = [number, number, number, number][]

/** How far along a legend a value falls, as a CSS percentage. */
const along = (stops: Stops, value: number) => {
  const lo = stops[0][0]
  const hi = stops[stops.length - 1][0]
  return `${(((value - lo) / (hi - lo)) * 100).toFixed(1)}%`
}
const gradient = (stops: Stops) => {
  const parts = stops.map(([v, r, g, b]) => `rgb(${r} ${g} ${b}) ${along(stops, v)}`)
  return `linear-gradient(to right, ${parts.join(', ')})`
}
const LEGENDS = {
  elevation: { background: gradient(ELEVATION_STOPS), low: '−8 km', high: '21 km', zero: null },
  temperature: {
    background: gradient(TEMPERATURE_STOPS),
    low: '−140 °C',
    high: '50 °C',
    zero: along(TEMPERATURE_STOPS, 0),
  },
}

/** Touch screens have no pointer to hover with. */
const TOUCH = matchMedia('(pointer: coarse)').matches
const PHONE = '(max-width: 640px)'

/** What a scenario shows, with a button for what it assumes. */
function About({ scenario }: { scenario: Preset }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="about">
      <p className="note" role="status">
        <strong>{scenario.name}.</strong> {scenario.note}
      </p>
      <button
        className="info"
        aria-label="What this scenario assumes"
        title="What this scenario assumes"
        aria-expanded={open}
        aria-controls="assumes"
        onClick={() => setOpen(!open)}
      >
        i
      </button>
      <div className="note" id="assumes" hidden={!open}>
        <strong>What this assumes</strong>
        <ul>
          {scenario.assumes.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}

type Status = 'loading' | 'sharpening' | 'ready' | 'error'

export function App() {
  const [linked] = useState(() => decode(location.hash))
  const panel = useRef<HTMLElement>(null)
  const footer = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const globe = useRef<Globe | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [reading, setReading] = useState<Reading | null>(null)
  const [view, setView] = useState<ViewState>({ kind: 'globe', selecting: false, aiming: null, region: null })
  const [exaggeration, setExaggeration] = useState(linked.exaggeration)
  const [colorMode, setColorMode] = useState(linked.colorMode)
  const [showField, setShowField] = useState(linked.showField)
  const [simulation, setSimulation] = useState<Simulation | null>(null)
  const [settings, setSettings] = useState(linked.settings)
  const [impact, setImpact] = useState(DEFAULT_IMPACT)
  const [panelOpen, setPanelOpen] = useState(true)
  const [turned, setTurned] = useState(false)
  const [scenario, setScenario] = useState<Preset | null>(null)
  const [copied, setCopied] = useState('')
  const [world, setWorld] = useState<World | null>(null)

  // The answer arrives a moment later, through onResult.
  useEffect(() => simulation?.run(toControls(settings)), [simulation, settings])

  // Keep the address bar in step, so copying it or reloading keeps everything.
  const latest = useRef<Omit<Shared, 'view'>>(linked)
  latest.current = { settings, exaggeration, colorMode, showField }
  const saveTimer = useRef(0)
  const saveLink = () => {
    clearTimeout(saveTimer.current)
    saveTimer.current = 0
    const view = globe.current?.viewChanged ? globe.current.getView() : null
    const text = encode({ ...latest.current, view })
    if (text !== location.hash.slice(1)) {
      history.replaceState(null, '', text ? `#${text}` : location.pathname + location.search)
    }
  }
  const saveSoon = () => {
    // Browsers limit how often the address may change.
    if (!saveTimer.current && globe.current?.ready) saveTimer.current = window.setTimeout(saveLink, 500)
  }
  useEffect(saveSoon, [settings, exaggeration, colorMode, showField])

  // Opening another link in the same tab, or going back after a scenario.
  useEffect(() => {
    const open = () => {
      clearTimeout(saveTimer.current)
      saveTimer.current = 0
      const next = decode(location.hash)
      setSettings(next.settings)
      setExaggeration(next.exaggeration)
      setColorMode(next.colorMode)
      setShowField(next.showField)
      setScenario(null)
      if (next.view) globe.current?.restoreView(next.view)
    }
    addEventListener('hashchange', open)
    return () => {
      removeEventListener('hashchange', open)
      clearTimeout(saveTimer.current)
    }
  }, [])

  // Centre the planet in the space the panel leaves free.
  useEffect(() => {
    const measure = () => {
      const p = panel.current!
      const [reading, sources] = footer.current!.children as HTMLCollectionOf<HTMLElement>
      const phone = matchMedia(PHONE).matches
      globe.current?.setInsets({
        left: phone || !panelOpen ? 0 : p.offsetLeft + p.offsetWidth,
        top: phone ? p.offsetHeight : 0,
        // Leaves out how tall the reading is now. Otherwise a longer reading would move
        // the map, which changes the reading, and the two could flip back and forth.
        bottom: 16 + sources.offsetHeight + (phone ? parseFloat(getComputedStyle(reading).minHeight) : 0),
      })
    }
    const watch = new ResizeObserver(measure)
    watch.observe(panel.current!)
    watch.observe(footer.current!)
    addEventListener('resize', measure)
    return () => {
      watch.disconnect()
      removeEventListener('resize', measure)
    }
  }, [panelOpen])

  const changeSettings = (change: Partial<Settings>) => {
    setScenario(null)
    setSettings((s) => ({ ...s, ...change }))
  }

  const applyPreset = (preset: Preset) => {
    // Leaves a step in the history, so Back returns to what was here before.
    saveLink()
    history.pushState(null, '', location.href)
    setSettings({ ...DEFAULTS, ...preset.settings })
    setColorMode(preset.colorMode ?? 'natural')
    setShowField(preset.showField ?? false)
    setScenario(preset)
    globe.current?.showPlanet(view.kind === 'map' && !preset.showField)
  }

  const copyLink = async () => {
    saveLink()
    try {
      await navigator.clipboard.writeText(location.href)
      setCopied('Link copied')
    } catch {
      setCopied('Copy the address bar instead')
    }
    setTimeout(() => setCopied(''), 2500)
  }

  useEffect(() => {
    let cancelled = false
    const running = new Set<Simulation>()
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
    g.onSettle = () => {
      setTurned(g.isTurned)
      saveSoon()
    }
    const fail = (e: unknown) => {
      if (cancelled) return
      setError(e instanceof Error ? e.message : String(e))
      setStatus('error')
    }
    const show = ({ world, field }: Result) => {
      setWorld(world)
      g.setWorld(world, field)
    }
    const load = async () => {
      const { levels, detail } = await loadManifest(DATA)
      const usable = levels.filter((l) => l.width <= g.maxTextureSize)
      const runs: { simulation: Simulation; first: Promise<Result> }[] = []
      const start = (i: number) => {
        if (cancelled || i >= usable.length) return
        const simulation = new Simulation(DATA, usable[i], toControls(latest.current.settings))
        running.add(simulation)
        // Fetch the next map once this one has arrived, while it is worked out.
        simulation.onMap = () => start(i + 1)
        const first = new Promise<Result>((resolve, reject) => {
          simulation.onResult = resolve
          simulation.onError = reject
        })
        first.catch(() => {}) // Dealt with when it is awaited.
        runs[i] = { simulation, first }
      }
      let shown: Simulation | null = null
      start(0)
      for (const i of usable.keys()) {
        const { simulation: next } = runs[i]
        // Swap maps once the new one is worked out, so nothing flickers.
        const first = await runs[i].first
        if (cancelled) return
        shown?.dispose()
        shown = next
        g.setPlanet(next.map)
        if (i === 0 && linked.view) g.restoreView(linked.view)
        show(first)
        next.onResult = show
        next.onError = fail
        setSimulation(next)
        setStatus(i < usable.length - 1 ? 'sharpening' : 'ready')
      }
      if (detail && usable.length === levels.length) g.setDetail(detail, DATA)
    }
    load().catch(fail)
    return () => {
      cancelled = true
      for (const simulation of running) simulation.dispose()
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
      setSettings((s) =>
        s.strikes.length >= MAX_STRIKES
          ? s
          : { ...s, strikes: [...s.strikes, { ...impact, ...at, melt: s.melt }] },
      )
  }, [impact])

  useEffect(() => {
    const g = globe.current
    if (!g) return
    g.setColonyRing(edgeOf(settings.moisture, settings.reach))
    g.onColony = (at) =>
      setSettings((s) => (s.colonies.length >= MAX_COLONIES ? s : { ...s, colonies: [...s.colonies, at] }))
  }, [settings.moisture, settings.reach])

  const settled = settings.colonies.length >= MAX_COLONIES
  const full = settings.strikes.length >= MAX_STRIKES
  useEffect(() => {
    if (full && view.aiming === 'strike') globe.current?.setAiming(null)
    if (settled && view.aiming === 'colony') globe.current?.setAiming(null)
  }, [full, settled, view.aiming])

  useEffect(() => {
    if (!view.selecting && !view.aiming) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      globe.current?.setSelecting(false)
      globe.current?.setAiming(null)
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
      <section className={panelOpen ? 'panel' : 'panel closed'} aria-label="Map controls" ref={panel}>
        <header>
          <h1>Terraforming Mars</h1>
          <button aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)}>
            {panelOpen ? 'Hide' : 'Controls'}
          </button>
        </header>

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

        <select
          aria-label="Try a scenario"
          disabled={!loaded}
          value=""
          onChange={(e) => applyPreset(PRESETS[Number(e.target.value)])}
        >
          <option value="" disabled>
            Try a scenario…
          </option>
          {PRESETS.map((p, i) => (
            <option key={p.name} value={i}>
              {p.name}
            </option>
          ))}
        </select>
        {scenario && <About key={scenario.name} scenario={scenario} />}

        <div className="views" role="group" aria-label="Mode">
          {(['sandbox', 'realistic'] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={settings.mode === mode}
              disabled={!loaded}
              onClick={() => {
                if (mode !== settings.mode) setScenario(null)
                setSettings((s) => ({ ...s, mode }))
              }}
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
          full={full}
          aiming={view.aiming}
          onImpact={setImpact}
          onAim={(aim) => globe.current?.setAiming(aim)}
          onChange={changeSettings}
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
            {legend.zero && (
              <span className="zero" style={{ left: legend.zero }}>
                0 °C
              </span>
            )}
            <span>{legend.high}</span>
          </div>
        )}
        {/* The same control as at the top of the panel, which is far from the map it changes here. */}
        {colorMode === 'temperature' && (
          <SeasonSlider season={settings.season} disabled={!loaded} onChange={changeSettings} />
        )}
        <button onClick={copyLink}>{copied || 'Copy link to this Mars'}</button>
      </section>

      <div className="zoom">
        {turned && (
          <button aria-label="Point north up" title="Point north up" onClick={() => globe.current?.resetHeading()}>
            N↑
          </button>
        )}
        <button aria-label="Zoom in" onClick={() => globe.current?.controls.zoom(0.6)}>
          +
        </button>
        <button aria-label="Zoom out" onClick={() => globe.current?.controls.zoom(1 / 0.6)}>
          −
        </button>
      </div>

      <footer ref={footer}>
        <div className="reading">
          {status === 'error' ? (
            <span role="alert">{error}</span>
          ) : status === 'loading' ? (
            'Loading Mars…'
          ) : view.selecting ? (
            'Press at the center of an area and drag outward'
          ) : view.aiming && !reading ? (
            view.aiming === 'colony' ? (
              TOUCH ? 'Tap dry land to place a colony' : 'Click dry land to place a colony, or press Enter to use the center of the view'
            ) : TOUCH ? (
              'Tap to strike'
            ) : (
              'Click to strike, or press Enter to hit the center of the view'
            )
          ) : reading ? (
            <>
              <strong>{metres(reading.elevation)}</strong>
              {reading.depth > 0 && <span>{metres(reading.depth)} under water</span>}
              {reading.depth === 0 && reading.river > 0 && <span>River, about {flow(reading.river)}</span>}
              {reading.snow >= THIN_SNOW && <span>{metres(Math.max(1, reading.snow))} of new snow</span>}
              {reading.depth === 0 && reading.ice >= 5 && <span>{metres(reading.ice)} of ice</span>}
              {reading.dryness >= 0.01 && <span>Air {percent(reading.dryness)} drier</span>}
              <span>{degrees(reading.latDeg, 'N', 'S')}</span>
              <span>{degrees(reading.lonDeg, 'E', 'W')}</span>
            </>
          ) : (
            `${TOUCH ? 'Tap' : 'Point at'} the surface to read its elevation`
          )}
          {status === 'sharpening' && <span>Loading detail…</span>}
        </div>
        <div className="sources">
          <a href="https://astrogeology.usgs.gov/search/map/mars_mgs_mola_dem_463m">
            Elevation: NASA MOLA / USGS
          </a>
          <Faq />
          <Credits />
        </div>
      </footer>
    </>
  )
}
