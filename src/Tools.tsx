import type { ReactNode } from 'react'
import * as format from './format.ts'
import { DEG } from './globe/geo.ts'
import type { Aim } from './globe/globe.ts'
import { MAX_GAS, gasMass, mirrorArea, mirrorMass, skyColor, temperatureAt } from './sim/climate.ts'
import { LEAST_REACH, MAX_COLONIES, NEEDED, REACH, type ColonyFacts } from './sim/colony.ts'
import { craterFor, type Impact, type Material } from './sim/crater.ts'
import { EARTH_FIELD, LOSS_TODAY, type MagneticField } from './sim/magnetic.ts'
import { CLEAR, MOST_DUST } from './sim/dust.ts'
import type { LakeInfo } from './sim/planet.ts'
import type { RiverFacts } from './sim/rivers.ts'
import { SOIL_CO2, seasonTemperature, yearsToLose, type Controls, type World } from './sim/world.ts'

/** Lowest sea slider position, just below where the sea starts to fill. */
export const DRY_LEVEL = -6300

/** What the panel controls. Slider positions that need no conversion to use. */
export type Settings = Omit<Controls, 'sea'> & { seaLevel: number; meltwaterOnly: boolean }

export const DEFAULTS: Settings = {
  mode: 'sandbox',
  field: { method: 'none', strength: EARTH_FIELD, shieldTesla: 1, tilt: 10, toward: 0, flipped: false },
  pressure: 6.1,
  soilCO2: 0,
  years: 0,
  season: null,
  sunlight: 0,
  gas: 0,
  melt: 0,
  seaLevel: DRY_LEVEL,
  meltwaterOnly: false,
  freeze: false,
  plants: 0,
  lichen: false,
  rain: 0,
  dust: CLEAR,
  strikes: [],
  colonies: [],
  moisture: 0.3,
  reach: REACH,
  watering: false,
}

export const DEFAULT_IMPACT: Impact = { material: 'rock', size: 10_000, speed: 10_000, angle: 45, from: 270 }

export function toControls({ seaLevel, meltwaterOnly, ...rest }: Settings): Controls {
  return { ...rest, sea: meltwaterOnly ? 'meltwater' : seaLevel }
}

// Sliders whose useful values span many sizes move in equal ratios.
const logScale = (min: number, max: number) => ({
  to: (v: number) => (v <= 0 ? 0 : 1 + (99 * Math.log(v / min)) / Math.log(max / min)),
  from: (p: number) => (p <= 0 ? 0 : min * (max / min) ** ((p - 1) / 99)),
})
const FIELD = logScale(10, 60_000)
const YEARS = logScale(1, 4e9)
const PRESSURE = logScale(6.1, 3000)
const RAIN = logScale(10, 1000)
const GAS = logScale(0.001, MAX_GAS)
const METEOR = logScale(2000, 100_000)
const tidy = (v: number) => Number(v.toPrecision(2))

function Slider(props: {
  label: string
  value: number
  shown: string
  min: number
  max: number
  step?: number
  disabled?: boolean
  onChange: (value: number) => void
}) {
  return (
    <label className="slider">
      <span>{props.label}</span>
      <output>{props.shown}</output>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        disabled={props.disabled}
        value={props.value}
        aria-valuetext={props.shown}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  )
}

/** Time of year, in steps of 15 degrees around the Sun, after a first stop for the yearly average. */
export function SeasonSlider(props: {
  season: number | null
  disabled?: boolean
  onChange: (change: { season: number | null }) => void
}) {
  const { season } = props
  return (
    <Slider
      label="Season"
      shown={format.season(season)}
      min={0}
      max={24}
      disabled={props.disabled}
      value={season === null ? 0 : Math.round(season / 15) + 1}
      onChange={(v) => props.onChange({ season: v === 0 ? null : (v - 1) * 15 })}
    />
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl>
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Tool(props: { title: string; open?: boolean; disabled: boolean; children: ReactNode }) {
  return (
    <details name="tools" open={props.open}>
      <summary>{props.title}</summary>
      <fieldset className="tool" disabled={props.disabled}>
        {props.children}
      </fieldset>
    </details>
  )
}

const METHODS: [MagneticField['method'], string][] = [
  ['none', 'None (Mars today)'],
  ['core', 'Restart the core (speculative)'],
  ['shield', 'Orbital shield'],
]

const MATERIALS: [Material, string][] = [
  ['ice', 'Ice (comet)'],
  ['rock', 'Rock'],
  ['iron', 'Iron'],
]
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
/** Craters narrower than this cover only a few cells of the elevation map. */
const CLEAR_CRATER = 20_000

const riverRows = ({ runoffKm3, reaches, largest }: RiverFacts): [string, string][] => [
  ['Runoff in a year', format.cubicKm(runoffKm3)],
  ['Reaches the sea or a lake', format.percent(reaches)],
  ...(largest
    ? ([
        ['Largest river', format.flow(largest.flow)],
        ['Where it is largest', format.place(largest.lat / DEG, largest.lon / DEG)],
      ] as [string, string][])
    : []),
]

const colonyRows = ({ sites, drowned, vapor, perDay, garden, gardenKm2 }: ColonyFacts): [string, string][] => [
  ['Colonies', String(sites.length + drowned)],
  ...(drowned ? ([['Under water', String(drowned)]] as [string, string][]) : []),
  ['Water in the air', format.dampness(vapor)],
  ['Water a day, at most', format.tonnes(perDay)],
  ['Enough water for', format.people(perDay / NEEDED)],
  ...(garden
    ? ([
        ['Green land around them', format.squareKm(gardenKm2)],
        ...(gardenKm2 ? [['Water on it a day, at most', `${(perDay / gardenKm2 / 1e6).toPrecision(2)} mm`]] : []),
      ] as [string, string][])
    : []),
]

const SEA_STATES = { frozen: 'Frozen', liquid: 'Liquid', boiling: 'Boils away' }

const lakeRows = (km3: number, lake: LakeInfo, liquid: number): [string, string][] => [
  ['Water in lakes', format.cubicKm(km3)],
  ['Largest lake', format.place(lake.lat / DEG, lake.lon / DEG)],
  ['Lake area that is liquid', format.percent(liquid)],
]

export function Tools(props: {
  settings: Settings
  world: World | null
  disabled: boolean
  showField: boolean
  impact: Impact
  aiming: Aim | null
  /** True once no more strikes can be added. */
  full: boolean
  onImpact: (impact: Impact) => void
  onAim: (aim: Aim | null) => void
  onChange: (change: Partial<Settings>) => void
  onShowField: (on: boolean) => void
}) {
  const { settings: s, world: w, disabled, onChange, impact } = props
  const setImpact = (change: Partial<Impact>) => props.onImpact({ ...impact, ...change })
  const crater = craterFor(impact)
  const { field } = s
  const setField = (change: Partial<MagneticField>) => onChange({ field: { ...field, ...change } })
  const realistic = s.mode === 'realistic'
  const factor = w ? w.lossRate / LOSS_TODAY : 1

  return (
    <div className="tools">
      <fieldset className="tool" disabled={disabled}>
        <SeasonSlider season={s.season} onChange={onChange} />
        {s.season !== null && <p className="note">Pale frost near the winter pole is frozen CO2 from the air.</p>}
      </fieldset>
      {realistic && (
        <fieldset className="tool" disabled={disabled}>
          <Slider
            label="Time passed"
            shown={format.years(s.years)}
            min={0}
            max={100}
            step={0.5}
            value={YEARS.to(s.years)}
            onChange={(v) => onChange({ years: tidy(YEARS.from(v)) })}
          />
          <p className="note">Over time, water dries up and falls as snow, and air is lost to space.</p>
        </fieldset>
      )}
      <Tool title="Water and ice" open disabled={disabled}>
        <Slider
          label="Polar ice melted"
          shown={`${Math.round(s.melt * 100)}%`}
          min={0}
          max={100}
          value={Math.round(s.melt * 100)}
          onChange={(v) => onChange({ melt: v / 100 })}
        />
        {!realistic && (
          <>
            <Slider
              label="Sea level"
              shown={w && w.water.waterKm3 > 0 ? format.metres(w.water.seaLevel) : 'Dry'}
              min={DRY_LEVEL}
              max={4000}
              step={10}
              disabled={s.meltwaterOnly}
              value={
                s.meltwaterOnly ? Math.max(DRY_LEVEL, w?.water.seaLevel ?? DRY_LEVEL) : s.seaLevel
              }
              onChange={(v) => onChange({ seaLevel: v })}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={s.meltwaterOnly}
                onChange={(e) => onChange({ meltwaterOnly: e.target.checked })}
              />
              Use only water from the ice
            </label>
            <label className="check">
              <input type="checkbox" checked={s.freeze} onChange={(e) => onChange({ freeze: e.target.checked })} />
              Freeze cold water
            </label>
            <Slider
              label="Rain that runs off"
              shown={s.rain === 0 ? 'None' : `${s.rain} mm a year`}
              min={0}
              max={100}
              step={0.5}
              value={RAIN.to(s.rain)}
              onChange={(v) => onChange({ rain: tidy(RAIN.from(v)) })}
            />
          </>
        )}
        {w && (
          <Facts
            rows={[
              ['Mars under water', format.percent(w.water.coverage)],
              ['Dry basins below sea level', format.percent(w.water.cutOff)],
              ['Water in the sea', format.cubicKm(w.water.waterKm3 - w.water.lakesKm3)],
              ...(w.water.largestLake ? lakeRows(w.water.lakesKm3, w.water.largestLake, w.liquidLakes) : []),
              ...(w.snow.km3 >= 1
                ? ([
                    ['Fallen as snow', format.cubicKm(w.snow.km3)],
                    ['Mars under new snow', format.percent(w.snowCover)],
                  ] as [string, string][])
                : []),
              ...(w.rivers ? riverRows(w.rivers) : []),
              ['If spread evenly', `${w.water.evenDepth.toFixed(w.water.evenDepth < 100 ? 1 : 0)} m deep`],
              ['Deepest point', format.metres(w.water.deepest)],
              [w.freezes ? 'State of the sea' : 'In reality it would be', w.seaState ? SEA_STATES[w.seaState] : 'No sea'],
            ]}
          />
        )}
        <p className="note">
          The sea starts near the north pole and spreads only where water can flow.
          {(realistic || s.meltwaterOnly) && ' Water from the southern ice runs downhill into lakes.'} Ice depth is
          estimated from the terrain.
        </p>
        {w?.rivers && (
          <p className="note">
            Rivers {realistic ? 'carry snow that melts in summer' : 'show where this rain would run, however cold it is'}.
            They are drawn wider than life, and end in hollows where all their water dries up.
          </p>
        )}
      </Tool>

      <Tool title="Magnetic field" disabled={disabled}>
        <div className="choices" role="radiogroup" aria-label="Source of the magnetic field">
          {METHODS.map(([method, label]) => (
            <label className="check" key={method}>
              <input
                type="radio"
                name="method"
                checked={field.method === method}
                onChange={() => setField({ method })}
              />
              {label}
            </label>
          ))}
        </div>
        {field.method === 'core' && (
          <>
            <Slider
              label="Strength"
              shown={format.nanotesla(field.strength)}
              min={0}
              max={100}
              value={FIELD.to(field.strength)}
              step={0.5}
              onChange={(v) => setField({ strength: tidy(FIELD.from(v)) })}
            />
            <Slider
              label="Pole tilt from north"
              shown={`${field.tilt}°`}
              min={0}
              max={90}
              value={field.tilt}
              onChange={(tilt) => setField({ tilt })}
            />
            <Slider
              label="Tilt toward longitude"
              shown={`${Math.abs(field.toward)}°${field.toward === 0 ? '' : field.toward > 0 ? ' E' : ' W'}`}
              min={-180}
              max={180}
              value={field.toward}
              onChange={(toward) => setField({ toward })}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={field.flipped}
                onChange={(e) => setField({ flipped: e.target.checked })}
              />
              Swap north and south
            </label>
          </>
        )}
        {field.method === 'shield' && (
          <Slider
            label="Magnet strength"
            shown={`${field.shieldTesla.toFixed(1)} tesla`}
            min={0}
            max={2}
            step={0.1}
            value={field.shieldTesla}
            onChange={(shieldTesla) => setField({ shieldTesla })}
          />
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={props.showField}
            onChange={(e) => props.onShowField(e.target.checked)}
          />
          Show field and solar wind (globe)
        </label>
        {w && (
          <Facts
            rows={[
              ...(field.method === 'core'
                ? [['Share of Earth’s field', format.percent(field.strength / EARTH_FIELD)] as [string, string]]
                : []),
              ['Air lost to space', format.lossRate(w.lossRate)],
              ['Loss compared with today', `${factor < 0.1 ? factor.toFixed(2) : factor.toFixed(1)}×`],
              ['Surface radiation', format.dose(w.dose)],
            ]}
          />
        )}
        <p className="note">
          {field.method === 'core' && factor > 1
            ? 'A weak field makes Mars lose air faster. It starts to protect at around 260 nT.'
            : field.method === 'shield'
              ? 'We assume the shield stops up to 90% of the loss. It cannot block cosmic rays.'
              : 'A field protects air but does not create it. Air blocks more radiation than a field does.'}
        </p>
      </Tool>

      <Tool title="Air and temperature" disabled={disabled}>
        {realistic ? (
          <Slider
            label="CO2 from soil and rock"
            shown={format.millibar(s.soilCO2)}
            min={0}
            max={SOIL_CO2}
            step={0.5}
            value={s.soilCO2}
            onChange={(soilCO2) => onChange({ soilCO2 })}
          />
        ) : (
          <Slider
            label="Air pressure"
            shown={format.millibar(s.pressure)}
            min={1}
            max={100}
            step={0.5}
            value={PRESSURE.to(s.pressure)}
            onChange={(v) => onChange({ pressure: v <= 1 ? 6.1 : tidy(PRESSURE.from(v)) })}
          />
        )}
        <Slider
          label="Dust in the air"
          shown={format.dust(s.dust)}
          min={CLEAR}
          max={MOST_DUST}
          step={0.5}
          value={s.dust}
          onChange={(dust) => onChange({ dust })}
        />
        {w && (
          <Facts
            rows={[
              ['Pressure (Earth: 1,013)', format.millibar(w.pressure)],
              ...((s.season === null ? [] : [['Pressure now', format.millibar(w.pressureNow)]]) as [string, string][]),
              ['Through the year', format.millibars(...w.pressureRange)],
              ['Average temperature', format.celsius(w.climate.mean)],
              ...(s.season === null && !w.storm
                ? [
                    ['Equator', format.celsius(w.climate.equator)],
                    ['Poles', format.celsius(temperatureAt(w.climate, Math.PI / 2, 0))],
                  ]
                : [
                    ['Equator now', format.celsius(seasonTemperature(w, 0))],
                    ['North pole now', format.celsius(seasonTemperature(w, Math.PI / 2))],
                    ['South pole now', format.celsius(seasonTemperature(w, -Math.PI / 2))],
                    ...(s.season === null ? [] : [['CO2 frost', format.tonnes(w.frostMass)]]),
                  ]) as [string, string][],
              ...((w.storm
                ? [
                    ['Sunlight at the ground', `${format.percent(w.storm.sunlight)} of usual`],
                    ['Equator, afternoon', format.change(w.storm.clear.high, w.storm.dusty.high)],
                    ['Equator, before dawn', format.change(w.storm.clear.low, w.storm.dusty.low)],
                  ]
                : []) as [string, string][]),
              [
                'Time to lose this air',
                w.pressure > 0 ? format.years(yearsToLose(w.pressure, w.lossRate)) : 'Gone',
              ],
              [
                'Sky',
                <span
                  className="swatch"
                  role="img"
                  aria-label={w.storm ? 'Dusty brown' : w.pressure > 100 ? 'Bluish' : 'Dusty tan'}
                  style={{ background: `rgb(${skyColor(w.pressure, w.storm ? s.dust : 0).map((c) => c * 255).join(' ')})` }}
                />,
              ],
            ]}
          />
        )}
        <p className="note">
          {realistic
            ? 'Known CO2 on Mars adds up to about 20 mbar. Melting the polar ice releases 6 of them.'
            : 'For CO2 air, from a simplified model. Temperatures are at zero height.'}
        </p>
      </Tool>

      <Tool title="Warming" disabled={disabled}>
        <Slider
          label="Sunlight from orbital mirrors"
          shown={s.sunlight === 0 ? 'None' : `+${Math.round(s.sunlight * 100)}%`}
          min={0}
          max={100}
          value={Math.round(s.sunlight * 100)}
          onChange={(v) => onChange({ sunlight: v / 100 })}
        />
        <Slider
          label="Greenhouse gas (C3F8)"
          shown={format.pascals(s.gas)}
          min={0}
          max={100}
          value={GAS.to(s.gas)}
          onChange={(v) => onChange({ gas: tidy(GAS.from(v)) })}
        />
        {w && (
          <Facts
            rows={[
              ['Warming from mirrors', format.warmer(w.warming.mirrors)],
              ['Warming from gas', format.warmer(w.warming.gas)],
              ['Average temperature', format.celsius(w.climate.mean)],
              ['Mirrors needed', format.squareKm(mirrorArea(s.sunlight))],
              ['Weight of mirrors', format.tonnes(mirrorMass(s.sunlight))],
              ['Weight of gas', format.tonnes(gasMass(s.gas))],
            ]}
          />
        )}
        <p className="note">
          {realistic
            ? 'Nobody has built anything on this scale. We assume mirrors and gas are kept up for as long as time passes.'
            : 'Mirrors light the whole planet evenly. The gas is one of the strongest known for warming Mars.'}
        </p>
      </Tool>

      <Tool title="Plants" disabled={disabled}>
        {!realistic && (
          <Slider
            label="Dry land covered"
            shown={`${Math.round(s.plants * 100)}%`}
            min={0}
            max={100}
            value={Math.round(s.plants * 100)}
            onChange={(v) => onChange({ plants: v / 100 })}
          />
        )}
        {!realistic && (
          <label className="check">
            <input type="checkbox" checked={s.lichen} onChange={(e) => onChange({ lichen: e.target.checked })} />
            Hardy lichen
          </label>
        )}
        {w && <Facts rows={[['Mars covered by plants', format.percent(w.plants.coverage)]]} />}
        <p className="note">
          {!realistic && s.lichen
            ? 'Lichen puts up with dry air, but not with a yearly average below −25 °C.'
            : !realistic
            ? 'Plants fill the warmest, lowest land first, even where they could not really live.'
            : w && w.plants.missing.length > 0
              ? `Nothing can grow yet. Missing: ${w.plants.missing.join(', ')}.`
              : 'Plants grow where the warmest month is above freezing and the air is thick enough.'}
        </p>
      </Tool>

      <Tool title="Colonies" disabled={disabled}>
        <button
          aria-pressed={props.aiming === 'colony'}
          disabled={s.colonies.length >= MAX_COLONIES}
          onClick={() => props.onAim(props.aiming === 'colony' ? null : 'colony')}
        >
          {props.aiming === 'colony' ? 'Stop placing' : 'Place colonies'}
        </button>
        <Slider
          label="Moisture drawn from the air"
          shown={`${Math.round(s.moisture * 100)}%`}
          min={0}
          max={100}
          value={Math.round(s.moisture * 100)}
          onChange={(v) => onChange({ moisture: v / 100 })}
        />
        <Slider
          label="How far that reaches"
          shown={format.km(s.reach)}
          min={LEAST_REACH / 1000}
          max={REACH / 1000}
          step={10}
          value={s.reach / 1000}
          onChange={(v) => onChange({ reach: v * 1000 })}
        />
        {!realistic && (
          <label className="check">
            <input type="checkbox" checked={s.watering} onChange={(e) => onChange({ watering: e.target.checked })} />
            Water the land around them
          </label>
        )}
        {w?.colonies && <Facts rows={colonyRows(w.colonies)} />}
        <div className="pair">
          <button
            disabled={!s.colonies.length}
            onClick={() => onChange({ colonies: s.colonies.slice(0, -1) })}
          >
            Undo last
          </button>
          <button disabled={!s.colonies.length} onClick={() => onChange({ colonies: [] })}>
            Remove all
          </button>
        </div>
        <p className="note">
          {s.colonies.length >= MAX_COLONIES
            ? 'That is the most colonies allowed. Undo some to add more.'
            : !realistic && s.watering
              ? 'Watered land turns green where the yearly average is above freezing and the air is above 100 mbar.'
              : 'Air dries out around each colony, inside the ring. Plants and new snow thin there, and rivers shrink.'}
        </p>
      </Tool>

      <Tool title="Meteor strikes" disabled={disabled}>
        <button
          aria-pressed={props.aiming === 'strike'}
          disabled={props.full}
          onClick={() => props.onAim(props.aiming === 'strike' ? null : 'strike')}
        >
          {props.aiming === 'strike' ? 'Stop aiming' : 'Aim at Mars'}
        </button>
        <Slider
          label="Meteor size"
          shown={format.km(impact.size)}
          min={1}
          max={100}
          value={METEOR.to(impact.size)}
          step={0.5}
          onChange={(v) => setImpact({ size: tidy(METEOR.from(v)) })}
        />
        <Slider
          label="Speed"
          shown={`${impact.speed / 1000} km/s`}
          min={5}
          max={40}
          value={impact.speed / 1000}
          onChange={(v) => setImpact({ speed: v * 1000 })}
        />
        <Slider
          label="Angle"
          shown={impact.angle === 90 ? 'Straight down' : `${impact.angle}°`}
          min={5}
          max={90}
          step={5}
          value={impact.angle}
          onChange={(angle) => setImpact({ angle })}
        />
        <Slider
          label="Comes from the"
          shown={COMPASS[impact.from / 45]}
          min={0}
          max={315}
          step={45}
          disabled={impact.angle === 90}
          value={impact.from}
          onChange={(from) => setImpact({ from })}
        />
        <select
          aria-label="Meteor material"
          value={impact.material}
          onChange={(e) => setImpact({ material: e.target.value as Material })}
        >
          {MATERIALS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <Facts
          rows={[
            ['Crater width', format.km(crater.diameter)],
            ['Rim to floor', format.metres(crater.depth)],
            ['Energy (TNT)', format.megatons(crater.energy)],
            ['Strikes so far', s.strikes.length],
          ]}
        />
        <div className="pair">
          <button
            disabled={!s.strikes.length}
            onClick={() => onChange({ strikes: s.strikes.slice(0, -1) })}
          >
            Undo last
          </button>
          <button disabled={!s.strikes.length} onClick={() => onChange({ strikes: [] })}>
            Remove all
          </button>
        </div>
        <p className="note">
          {props.full
            ? 'That is the most strikes allowed. Undo some to add more.'
            : crater.diameter < CLEAR_CRATER
            ? 'This crater is close to the finest detail the map can show, so it may look blocky.'
            : 'Only the ground, ice and sea react. Dust, heat and gas from the impact are left out.'}
        </p>
      </Tool>
    </div>
  )
}
