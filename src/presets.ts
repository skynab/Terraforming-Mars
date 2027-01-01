import type { Settings } from './Tools.tsx'
import { DEG } from './globe/geo.ts'
import type { ColorMode } from './globe/globe.ts'

export interface Preset {
  name: string
  note: string
  /** What was assumed, estimated or left out. PLAN.md has the sources. */
  assumes: string[]
  settings: Partial<Settings>
  colorMode?: ColorMode
  showField?: boolean
}

const core = { method: 'core', shieldTesla: 1, tilt: 10, toward: 0, flipped: false } as const

/** Starting points. Anything not listed goes back to Mars as it is today. */
export const PRESETS: Preset[] = [
  {
    name: 'Mars today',
    note: 'Mars as it is now: cold, dry and almost airless.',
    assumes: [
      'Air: 6.1 mbar of CO2, the average over the year.',
      'Temperatures are yearly averages from a simplified model, without day and night or weather.',
      'The depth of the polar ice is our estimate from the terrain, scaled to volumes measured by radar.',
      'The air holds an ordinary amount of dust.',
    ],
    settings: {},
  },
  {
    name: 'Use everything Mars has',
    note: 'All the polar ice melted and all known CO2 released. It is still far too cold and thin.',
    assumes: [
      'All known CO2 comes to about 20 mbar: 6 at the south pole and 14 in soil and rock. The total is published, but the split is approximate.',
      'All the ice melts at once, and none of the water soaks into the ground.',
      'The ground under the southern ice is our estimate. It decides which way that water runs.',
      'No time has passed yet, so nothing has dried up.',
    ],
    settings: { mode: 'realistic', melt: 1, soilCO2: 14 },
  },
  {
    name: 'Lakes that do not last',
    note: 'All the ice melted, with strong warming, 300 years on. Lakes are drying out and falling as snow on the coldest ground. Try the time slider.',
    assumes: [
      'Mirrors add 70% more sunlight, and 1 Pa of the greenhouse gas C3F8 is kept up for all 300 years. Nobody has built anything on this scale.',
      'The gas is assumed to warm thicker air as much as it warms today’s thin air.',
      'Water dries up at a rate set by 4 m/s winds and our estimate for smooth ground, so the speed is rough.',
      'All the ice melted and all known CO2 was released at the start.',
      'Rain, clouds and water soaking into the ground are left out.',
    ],
    settings: { mode: 'realistic', melt: 1, soilCO2: 14, sunlight: 0.7, gas: 1, years: 300 },
  },
  {
    name: 'Lakes kept alive by summer',
    note: 'The most warming on offer, a million years on. Most snow now melts each summer and runs back into the lakes, so they last.',
    assumes: [
      'Mirrors double the sunlight, and 1 Pa of the greenhouse gas C3F8 is kept up for a million years. Nobody has built anything on this scale.',
      'Lakes last once there is about 80 to 100% more sunlight. Exactly where that point lies depends on our estimates.',
      'Snow that melts in summer runs back to the lakes and sea. Only snow that lasts all year takes water away.',
      'All the ice melted and all known CO2 was released at the start.',
      'Rain, clouds and water soaking into the ground are left out.',
    ],
    settings: { mode: 'realistic', melt: 1, soilCO2: 14, sunlight: 1, gas: 1, years: 1e6 },
  },
  {
    name: 'Northern winter',
    note: 'Mars today in northern winter. Frost of frozen CO2 covers the north. Move the season slider to watch it change poles.',
    assumes: [
      'The date is the northern winter solstice, with today’s air and sunlight.',
      'Two numbers in the model were chosen to fit measured frost weights and the Viking 2 winter.',
      'The northern frost comes out somewhat too heavy: 4,700 billion tonnes at its most, against about 4,000 measured.',
      'Winds and the daily cycle are left out.',
    ],
    settings: { season: 270 },
  },
  {
    name: 'Global dust storm',
    note: 'Dust as thick as the Curiosity rover measured in the storm of 2018. Afternoons turn cold and nights turn mild. Move the dust slider to clear the air.',
    assumes: [
      'The dust has an optical depth of 8.5 and is the same everywhere. Real storms vary from place to place.',
      'How cold the dust is was adjusted to fit two storms that the Viking landers measured in 1977.',
      'In dust this thick, the model probably cools the planet too much.',
      'Ice, frost and air pressure stay as they were, because storms last only weeks to months.',
      'The dust is drawn thinner than it would look, so that landmarks can be made out.',
    ],
    settings: { dust: 8.5, season: 195 },
  },
  {
    name: 'Ancient ocean',
    note: 'A sea at about −3,790 m, one proposed shoreline of an ancient northern ocean.',
    assumes: [
      'The shoreline is one of several that scientists have proposed, and is still debated.',
      'The ground is Mars as it is today, not as it was billions of years ago.',
      'The air pressure of 1,000 mbar, about the same as on Earth, is our choice.',
      'The sea holds about 13 million km³, around five times what the polar ice would give. Where the water came from is left open.',
      'The sea is drawn as open water, though the model says it would be frozen.',
    ],
    settings: { seaLevel: -3790, pressure: 1000 },
  },
  {
    name: 'Rivers of ancient Mars',
    note: 'Rain on the ancient ocean’s world, about as much as its old lake beds suggest. Many rivers follow valleys that are really there. Zoom in to see the smaller ones.',
    assumes: [
      'Rain that runs off is 160 mm a year on all land, however cold it is. That makes lakes lose about five times what runs off the same area, which is typical of old lake basins on Mars.',
      'Lakes in hollows lose 0.83 m of water a year to the air.',
      'The ground is Mars as it is today, so later craters block some old valleys.',
      'Rivers do not dig valleys or soak into the ground, and are drawn wider than life.',
      'The sea level and the 1,000 mbar of air are the same as in Ancient ocean.',
    ],
    settings: { seaLevel: -3790, pressure: 1000, rain: 160 },
  },
  {
    name: 'Thirsty colonies',
    note: 'Six colonies on a green, rainy Mars draw most of the moisture from the air around them. Open Colonies and move the slider to watch the land recover.',
    assumes: [
      'Each colony takes 80% of the moisture from the air around it. That would mean filtering air over hundreds of kilometres, while real designs are meant for small outposts.',
      'The air recovers over about 300 km. This is our estimate, not a measurement.',
      'Wind has no direction, and water that colonies use is not returned.',
      'The 2,000 mbar of air, the sea, the rain and the plants are all imagined. Mars lacks the known CO2 and water for them.',
      'Plants fill the warmest, lowest 70% of dry land, even where they could not really live.',
    ],
    settings: {
      seaLevel: -3790, pressure: 2000, rain: 160, plants: 0.7, moisture: 0.8,
      colonies: [[-60, 12], [-38, -8], [-20, 8], [12, -14], [35, 12], [-75, -28]].map(([lon, lat]) => ({ lon: lon * DEG, lat: lat * DEG })),
    },
  },
  {
    name: 'Comets and lichen',
    note: 'Comets brought air and a little water. Hardy lichen covers all but the coldest ground, and 24 grounded ships draw water from the air to keep the land around them green.',
    assumes: [
      'The 300 mbar of CO2 is imagined. It would take about 45,000 comets, each 10 km wide, if a tenth of each were CO2. The ten craters stand for the largest.',
      'Those comets would also bring enough water to cover Mars about 30 m deep. We assume most of it froze into the ground, leaving small seas that are iced over except along their warmest shores.',
      'The comets came long ago, were steered to hit at only 10 km/s, and the heat and dust have passed.',
      '1 Pa of the greenhouse gas C3F8 is kept up as well. The CO2 alone would leave Mars much colder.',
      'The lichen is engineered. It needs a yearly average above −25 °C, our estimate, and dry air does not slow it.',
      'Each ship takes 70% of the moisture from the air around it, which recovers over 200 km, and waters the land out to 160 km. Real machines would manage far less.',
      'Together the ships draw about a third of the most that the small seas could ever give off, so the supply would be tight.',
      'People could go without pressure suits but would still need oxygen masks. The lichen makes oxygen far too slowly to change that, and it uses up CO2 to do so.',
    ],
    settings: {
      seaLevel: -4700, pressure: 300, gas: 1, plants: 1, lichen: true, moisture: 0.7, reach: 200_000, watering: true, freeze: true,
      colonies: [
        [-52, 20], [-66, -9], [-28, 3], [-155, 2], [-140, -13], [90, 12], [137, -3], [160, 20],
        [33, -24], [24, 30], [-105, 20], [81, -30], [174, -26], [54, 6], [-6, -26], [123, 30],
        [9, 2], [-138, 30], [-12, 30], [-108, -10], [117, -26], [-39, -26], [-171, 30], [177, 0],
      ].map(([lon, lat]) => ({ lon: lon * DEG, lat: lat * DEG })),
      strikes: [
        [-35, 40, 30], [-78, 52, 40], [-140, 42, 35], [-165, -27, 30], [-95, -36, 45],
        [-20, -28, 25], [30, 25, 35], [110, 45, 40], [150, -40, 30], [55, -8, 25],
      ].map(([lon, lat, km]) => ({ material: 'ice', size: km * 1000, speed: 10_000, angle: 45, from: 90, lon: lon * DEG, lat: lat * DEG, melt: 0 })),
    },
  },
  {
    name: 'Restarted core',
    note: 'An Earth-strength magnetic field turns the solar wind aside.',
    assumes: [
      'No known technology can restart a planet’s core.',
      'The field is 30,000 nT at the magnetic equator, like Earth’s, and its axis leans 10° from the planet’s own.',
      'How well it protects the air is our extrapolation: the published simulations stop at 150 nT.',
      'The air is the same as today, because a field protects air but does not create it.',
    ],
    settings: { field: { ...core, strength: 30_000 } },
    showField: true,
  },
  {
    name: 'Weak field, thinner air',
    note: 'A 50 nT field for 80 million years. A field this weak speeds up the loss of air.',
    assumes: [
      'Published simulations found that air escapes about three times as fast with a 50 nT field.',
      'Mars loses 2.5 kg of gas per second today. We assume the field speeds up all of it, though the simulations cover only the charged part.',
      'Air is lost at the same rate for all 80 million years. In reality the Sun and the thinning air would change it.',
      'Only today’s 6.1 mbar of air is there to lose, and nothing adds more.',
      'No known technology can restart a planet’s core.',
    ],
    settings: { mode: 'realistic', field: { ...core, strength: 50 }, years: 8e7 },
  },
  {
    name: 'Green Mars',
    note: 'An imagined future with thick air, a wide sea and plants. Mars lacks the known CO2 for this.',
    assumes: [
      'The 2,500 mbar of air is imagined. All known CO2 on Mars comes to about 20 mbar.',
      'The sea holds about 80 million km³, more than 30 times what the polar ice would give.',
      'Plants fill the warmest, lowest 60% of dry land, even where they could not really live.',
      'The air is treated as CO2, which people could not breathe.',
      'The magnetic field is for show here: in Sandbox it does not change the air.',
    ],
    settings: { field: { ...core, strength: 30_000 }, pressure: 2500, melt: 0.4, seaLevel: -2000, plants: 0.6 },
  },
  {
    name: 'Giant impact',
    note: 'A 60 km asteroid hits the shore of a northern sea. Its rim keeps the water out until the sea rises above it.',
    assumes: [
      'The asteroid is rock, 60 km wide. It hits at 10 km/s and 60° from level, coming from the west.',
      'The crater’s size comes from published formulas with a wide margin of error. Its depth follows measured craters on Mars.',
      'Dust, heat, blast waves and gas are left out. A real impact this large would affect the whole planet.',
      'The sea flows around the new crater as if it had time to settle.',
      'The sea level and the 1,000 mbar of air are the same as in Ancient ocean.',
    ],
    settings: {
      seaLevel: -3790,
      pressure: 1000,
      strikes: [
        { material: 'rock', size: 60_000, speed: 10_000, angle: 60, from: 270, lon: -45 * DEG, lat: 22 * DEG, melt: 0 },
      ],
    },
  },
]
