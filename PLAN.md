# Terraforming Mars: plan

A 3D map of Mars that runs in any modern web browser. It uses real elevation data and lets people test different ways of terraforming the planet. The globe can unroll into a flat map, and any region can be opened as a flat 3D tile.

## Main choices

| Area | Choice | Why |
|---|---|---|
| Rendering | Three.js with custom shaders on WebGL 2 | Craters and water need terrain that can change live. |
| App | TypeScript, Vite, React for the control panel | The simulation stays separate from the interface, so it can be tested alone. |
| Hosting | Static site on GitHub Pages | No server or accounts. Scenarios are saved in the URL. |
| Elevation | USGS MOLA map, 463 m per pixel | Covers all of Mars, with heights relative to the areoid, Mars's equivalent of sea level. |

## How it works

1. **Data:** `npm run data` shrinks the 2.1 GB source file to a detailed map (4.6 km per pixel), a small one that loads first, and 648 close-up tiles (2.3 km per pixel, 36 MB in all) that load only where you zoom in. Water, ice and climate always use the detailed map, so results do not depend on which tiles have loaded.
2. **Terrain:** Craters change the elevation and ice maps directly. Strikes are kept as an ordered list, and each remembers the map rows it replaced, so undo and reset restore the exact original.
3. **Flat view:** The globe unrolls smoothly into a flat map. A region is a square tile in its own projection, so it is not stretched, even at the poles.
4. **Simulation:** One state object feeds a chain of small modules: magnetic field → atmosphere → temperature → ice → water → vegetation. A new tool is a new module plus its controls. The chain runs on a background thread and sends the page only the parts of the map that changed, so sliders and the map stay smooth. If a browser refuses the thread, the page runs it instead.

## Controls

| Control | Effect |
|---|---|
| Magnetic field | Restores a global field. A strong one slows atmosphere loss; a weak one speeds it up. See below. |
| Atmosphere | Sets pressure, which changes temperature, haze, sky color and whether liquid water is stable. |
| Polar melt | Shrinks the caps and releases water and CO2. |
| Sea level | Fills terrain below the chosen height, but only where the sea can flow. Shows water volume and percent of surface covered. Sandbox draws it as open water unless *Freeze cold water* is ticked; Realistic always freezes it. |
| Rain | Makes rivers that run downhill, fill hollows and reach the sea or dry up. In Realistic mode, melting snow does this instead. |
| Vegetation | Grows where temperature, pressure, water and elevation allow. Cosmic radiation is shown but does not limit plants, which tolerate far more than Mars has. |
| Meteor | Click to strike. Size, speed and angle set the crater's shape, rim and debris. |
| Warming | Orbital mirrors add sunlight, and an artificial greenhouse gas traps heat. Both work in both modes and change only temperature and what depends on it. |
| Dust | Fills the air with dust, which dims sunlight, hides the ground and changes the temperature shown. See below. |
| Colonies | Click dry land to place up to 32. Sliders set how much moisture they draw from the air and how far that reaches. In Sandbox they can water the land around them. See below. |

**Two modes:** in *Sandbox*, every slider is independent. In *Realistic*, controls affect each other and are limited by known resources. The climate model is simplified, and the site should say so.

## Restarting the magnetic field

Mars's core dynamo appears to have shut down between 3.7 and 4.2 billion years ago ([MAVEN results](https://www.cbsnews.com/news/solar-wind-stripping-away-martian-atmosphere-nasa-says)). Without a global field, the solar wind reaches the upper atmosphere and strips gas away.

**Controls**

- **Method:**
  - *Core restart:* the planet's own dynamo runs again. No known technology can do this, so it is labeled speculative.
  - *Orbital shield:* a magnetic dipole of about 1–2 tesla at the L1 point between Mars and the Sun. [Proposed in 2017](https://phys.org/news/2017-03-nasa-magnetic-shield-mars-atmosphere.pdf) by a team led by NASA's Jim Green.
- **Strength:** from none to Earth-like (about 0.5 gauss at the surface) and beyond.
- **Pole position:** tilt and direction of the magnetic axis, including a north–south flip. Core restart only.

**What people see**

- Magnetic poles marked on the globe, separate from the geographic poles.
- Field lines around the planet, with the solar wind flowing past. For the orbital shield, Mars sits in the shield's sheltered tail.
- Auroras in rings around the magnetic poles once there is a field and enough air.
- Readouts for field strength, atmosphere loss rate and surface radiation.

**What it changes in Realistic mode**

- **Atmosphere loss:** Mars loses [2 to 3 kg of hydrogen and oxygen per second](https://experts.arizona.edu/en/publications/loss-of-the-martian-atmosphere-to-space-present-day-loss-rates-de/) today, and we use 2.5. At that rate, losing the present atmosphere (about 2.4 × 10^16 kg) would take roughly 300 million years. The solar wind strips only about [100 grams per second](https://www.nasa.gov/news-release/nasa-mission-reveals-speed-of-solar-wind-stripping-martian-atmosphere) of this. Much of the rest is hydrogen that comes from water, so counting it all as air overstates how fast the air thins. A field therefore protects air over geological time but does **not** create air. The timeline must run to millions of years for the effect to show.
- **Radiation:** thicker air blocks far more cosmic radiation than a field does. An orbital shield does not block it at all, because cosmic rays come from every direction.

**How strong the effects are**

| Effect | Used in the simulation | Basis |
|---|---|---|
| Air loss, core field | Rises to 3× today's rate at 50 nT, then falls as strength^-0.67. Better than no field above about 260 nT. | [Simulations up to 150 nT](https://arxiv.org/abs/1907.02978). Stretching this to Earth-like fields (30,000 nT) is our extrapolation. So is applying it to the whole loss, since the simulations cover only charged particles. |
| Air loss, orbital shield | Up to 90% less at 1 tesla | Our assumption. No published figure found. |
| Radiation and air | Exponential between Mars today (0.64 mSv/day) and Earth (0.3 mSv/year) | Both ends are published. The curve between them is our estimate. |
| Radiation and field | About 9% less with an Earth-like field | Our estimate from standard cosmic ray formulas. |
| Temperature | 213.5 K + 40 × √(pressure in bar), colder toward the poles and with height | [Zubrin & McKay 1993](https://fermatslibrary.com/s/technological-requirements-for-terraforming-mars) |
| Orbital mirrors | Extra sunlight S raises the average to 213.5 K × S^0.25 + 20 × (1 + S) × √(pressure in bar), spread over the whole planet | Same paper, equation 1. Mirror weight uses its 4 tonnes per km². The area assumes perfect mirrors facing the Sun, so it is a minimum. |
| Greenhouse gas | C3F8: 0.56 K at 0.001 Pa, 33.5 K at 1 Pa | [Marinova et al. 2005](https://zenodo.org/record/895737), for today's thin air. The curve between the two points, and using it in thicker air, are our estimates. |
| CO2 available | About 20 mbar: 6 at the south pole, 14 in soil and rock | Total from [published estimates](https://arxiv.org/abs/2603.00402). The split is approximate. |
| Plants | At least 100 mbar and a warmest month above 0 °C, with liquid water at some time of year | Pressure from a [NASA review](https://ntrs.nasa.gov/citations/20050182975). Temperature is the usual cold limit of tundra on Earth. |
| Lichen (Sandbox) | A yearly average above −25 °C. Not thinned by dry air. | Our estimate. Some lichens [kept photosynthesizing](https://www-astro.physik.tu-berlin.de/Astrobiology/node/14) in a Mars chamber for 34 days, in sheltered conditions. That shows survival, not spreading over open ground. |

## Meteor strikes

| Part | Used in the simulation | Basis |
|---|---|---|
| Crater width | From meteor size, speed, density and angle, with Martian gravity | [Collins, Melosh & Marcus 2005](https://articles.adsabs.harvard.edu/pdf/2005M%26PS...40..817C), equations 21, 22 and 27. They give a wide range for the main constant (0.8 to 1.5). |
| Rim and debris | Thins with the cube of distance; drawn out to 6 crater radii | Same paper, equations 47 and 48. The cutoff is ours. |
| Depth, small craters | 0.14 × width^0.90 (km) | [Garvin & Frawley 1998](https://earthref.org/ERR/18294), who also put the change from simple to complex craters at 8 km |
| Depth, large craters | 0.323 × width^0.538 (km) | [Tornabene et al. 2018](https://ui.adsabs.harvard.edu/abs/2018Icar..299...68T), for the best-preserved craters |
| Flat floor, central peak, stretched shape, one-sided debris | Approximations | Ours, for looks |

- Digging removes ice before rock. Blasted ice counts as meltwater.
- Dust, heat, blast waves and gases from the impact are left out. So is slowing by the air, which barely affects meteors this large.
- Meteors smaller than 2 km are not offered, because their craters would cover only a few map cells.

## Connected flooding

The sea starts in the lowlands around the north polar cap, where that ice would drain, and spreads only where it can flow. For every map cell the simulation finds the lowest pass on the best route from there. The cell floods once the sea rises above that pass.

| Basin | Joins the sea at |
|---|---|
| Utopia | −4,342 m |
| Isidis | −3,506 m |
| Argyre | 154 m |
| Hellas, the deepest | 1,294 m |

- **Check:** a sea at −3,790 m holds 13 million km³. Published values for this ancient ocean are [14 million](https://earthref.org/ERR/18241/) and [12 million](https://escholarship.org/content/qt810840x9/qt810840x9.pdf). Filling every low spot gives 19 million.
- **Craters** stay dry until the sea rises over the lowest part of their rim.
- **Limits:** passes narrower than a map cell (4.6 km) can be missed. While a newly joined basin fills, it is drawn already full.
- **Speed:** the full calculation takes about a second, so it runs in the background after a strike or when ice melts. The water settles a moment later.

## Lakes

When only water from the ice is used, southern meltwater is followed downhill instead of being added to the northern sea. Each patch of southern ice sends its water down the steepest way. The water fills each hollow to its lowest outlet, spills into the next, and joins the sea only if it gets that far. Lakes that rise to meet each other become one.

| With all the southern ice melted | Water |
|---|---|
| Around the south pole, at about 63° S, 156° W | 753,000 km³ |
| Hellas | 544,000 km³ |
| Around 60° S, 134° E | 122,000 km³ |
| Reaching the northern sea | None |

- **Argyre** holds a lake at partial melts (82,000 km³ at 60%) but not at full melt, probably because the ground uncovered by the ice leads the water elsewhere.
- **Least certain part:** the ground under the southern ice is our estimate, and it decides which way the water runs.
- **Chosen sea level:** in Sandbox, setting the sea level by hand shows only the sea, without lakes.

## Seasons

Each latitude gets more or less sunlight than its yearly average as the year goes by, from Mars's tilt and its stretched orbit. The ground warms or cools until it gives off that much more or less heat, with some heat carried in by the air from warmer places. It cannot get colder than the point where CO2 freezes out of the air (about −125 °C today). Below that, frost builds up and is drawn around the winter pole. It reflects sunlight, and the ground stays cold in spring until it is gone. In deep basins the air is thicker, so CO2 freezes at a higher temperature and the frost reaches farther toward the equator.

| Check | Measured | Simulation |
|---|---|---|
| Viking 1 (22° N), daily averages through the year | 214 to 232 K ([NASA archive](https://atmos.nmsu.edu/PDS/data/vl_1002/data/vl_avet.dat), our 30° averages) | Within about 5 K all year |
| Viking 2 (48° N), winter | 171 to 182 K (same archive) | 174 to 190 K: 1 to 8 K too warm |
| Weight of the northern winter frost | [About 4,000 billion tonnes](https://ntrs.nasa.gov/api/citations/20140005989/downloads/20140005989.pdf), heaviest near the end of winter (Smith et al. 2009, from changes in gravity) | 4,700 billion tonnes, about a month early |
| Weight of the southern winter frost | About 6,000 billion tonnes (same study) | 5,600 billion tonnes, at the right time |
| Northern ice cap, summer | [Near 205 K](https://scilit.net/publications/e96128ea5a2c39775ae821e2a6833fa4) | 202 to 211 K |
| Southern frost at its largest | [48° S, or 46° S in Hellas](https://gemelli.colorado.edu/~lmontabone/Giuranna_et_al_2008.pdf) (TES, figure 6). A second instrument, PFS, put it near 40° S, and 30 to 38° S in deep basins. | 50° S, or 48° S in Hellas |
| Southern frost at the end of winter | 58° S, or 59° S in Hellas (TES) | 58° S, or 57° S in Hellas |
| Northern frost at its largest | About [50° N](https://ntrs.nasa.gov/api/citations/20140005989/downloads/20140005989.pdf) | 53° N |

**Air pressure follows the frost.** CO2 that freezes leaves the air, so the two always add up to the same amount. Today's Mars swings between 5.5 and 6.7 mbar around its average of 6.1. The swing shrinks as the air gets thicker, and stops once the poles are too warm for dry ice.

| Pressure, compared with the yearly average | Viking 1 and 2 ([NASA archive](https://atmos.nmsu.edu/PDS/data/vl_1001/data/vl_avep.dat), our 30° averages) | Simulation |
|---|---|---|
| Lowest, late southern winter | 13% below | 10% below |
| First peak, northern spring | 4% above | 9% above |
| Second dip, late northern winter | 1 to 2% above | 5 to 6% below |
| Highest | 12% above, around northern winter solstice | 11% above, but in northern autumn, 30 to 60° of season too early |

The simulation is off by 6 to 7% on average. Changing how frost forms did not fix this without spoiling the frost weights and edges. [Hourdin et al. 1993](https://ntrs.nasa.gov/citations/19940020411) found that winds and the height difference between the hemispheres also move the pressure at the landers. The simulation has no winds, so it leaves this out.

Two numbers were chosen to fit the frost weights and the Viking 2 winter, so those rows are not independent checks. The others are.

| Part | Used in the simulation | Basis |
|---|---|---|
| Heat carried by the air | 0.28 W/m² for each degree colder than the planet's average | Chosen to fit |
| Day and night | Ground needs only 80% of its sunlight to hold its average temperature | Hot days give off far more heat than cold nights save. The 80% was chosen to fit. |
| Frost | Reflects 43% of sunlight, and takes 590 kJ/kg to evaporate | Same as old ice; physical constant for CO2 |

The yearly average is never colder than each latitude's own sunlight would keep it. This warms the poles by about 30 °C compared with the published formula alone.

- **The Viking sensors** touched the ground and were not built for this, so they can be several degrees off themselves.
- **The two instruments disagree** by about 8° on the southern frost, mostly because of how each finds the edge. The simulation follows TES, which also fits the weight of the frost.
- **Not checked:** other landers, and anything about thicker air. We assume thick air evens out seasons as much as it evens out the gap between equator and poles.
- **Left out:** the daily cycle itself, and weather. Temperatures and the freezing point of CO2 use the yearly average pressure.

## Evaporation and snow

In Realistic mode, *Time passed* also moves water. Water leaves any surface that is damper than the air above it, and falls as snow wherever the ground is colder than the air's dew point. No water is lost on the way. Early on, snow covers a wide area, and later it gathers on the coldest ground. Rates are averaged over the seasons. Snow that melts in summer runs back to the lakes and sea, so only snow that lasts all year takes water away.

| Part | Used in the simulation | Basis |
|---|---|---|
| Vapor pressure | Standard formula over ice, and over water above freezing | Murphy & Koop 2005 |
| Rate | Difference in dampness × 4 m/s wind × 0.003 | Winds of [a few meters per second](https://ntrs.nasa.gov/citations/19760058641) at the Viking landers. The 0.003 is our estimate for smooth ground. |
| Snowmelt | 0.43 m of water a year for each degree the yearly average of summer warmth is above freezing | The heat that ground near freezing gains per degree, against the heat to melt ice. Ice reflects [43%](https://scilit.net/publications/e96128ea5a2c39775ae821e2a6833fa4) of sunlight. |
| Upper limit | Half of the sunlight goes into evaporation: about 0.8 m of water a year without mirrors | Our assumption |
| Thickest snow | 3 km, after which ice spreads to the next coldest ground | Our estimate, about as thick as today's caps |

Lakes and sea lose depth, not a share of their volume, so shallow water goes first. With all the ice melted and all known CO2 released:

| Warming | After 1,000 years | After 1 million years |
|---|---|---|
| None | 99% of the water is still in the sea and lakes | 23% |
| Full greenhouse gas | 79% | None |
| Gas and 70% more sunlight | 60% | None |
| Gas and doubled sunlight | Over 99% | 92%, and it stays there |

**A tipping point:** more warming dries the lakes faster, until summers are warm enough to melt nearly all the snow. In this model that happens at around 80 to 100% more sunlight on top of full greenhouse gas. Exactly where depends on our estimates.

- **The general idea is established:** climate models of early Mars also move ice to [cold high ground](https://arxiv.org/pdf/1207.3993).
- **Speeds are rough.** The model has no day and night, and evaporation is strongest around noon, so water could go faster.
- **Left out:** rain on ground that stays above freezing, clouds, snow raising the ground, and air growing colder as it thins. Ice that has not been melted with the slider stays where it is.

## Rivers

Water that runs off the land flows down the steepest way into hollows. Each hollow holds a lake that grows until it loses as much to the air as runs in. If the hollow is full before that, the rest spills over and flows on, until it reaches the sea, a lake or a hollow that can hold it.

| Where the water comes from | |
|---|---|
| Sandbox | *Rain that runs off* gives all land the same amount, however cold it is. Hollows lose 0.83 m of water a year, or more with mirrors. |
| Realistic | Snow that falls and melts again each summer, from the evaporation model above. Hollows lose what that model gives for their temperature. |

**Check against real valleys:** the simulation knows only the shape of the ground. With rain of 160 mm a year, lakes lose about 5 times what runs off the same area, which is the typical value [Matsubara et al. 2011](https://ui.adsabs.harvard.edu/abs/2011JGRE..116.4001M/abstract) found for old lake basins on Mars. We looked for rivers of at least 100 m³/s within 20 km of the centre of each [named valley](https://en.wikipedia.org/wiki/List_of_valles_on_Mars):

| Named valleys | With a river | Random places at the same latitudes |
|---|---|---|
| All 150 | 26% | 10% |
| 78 that are at least 200 km long | 35% | 10% |
| 27 that are at least 500 km long | 44% | 10% |

The river in Nirgal Vallis follows its bends, and Ma'adim Vallis drains into Gusev crater. Many named valleys were not made by rain, and craters have since cut many others off, so a perfect match is not expected.

- **Drawing:** rivers are drawn wider than life, and from afar only the largest are shown. The smallest carry 10 m³/s. In Realistic mode they are pale where the ground is frozen in the season shown, but their flow is always the yearly average.
- **Grid:** cells of 9 km, each at the height of its lowest part. The answer takes about a second, in the background.
- **Left out:** the lakes in hollows along the way are not drawn, and in Realistic mode their water is not taken from the sea. Rivers do not dig valleys, soak into the ground or dry up on the way.

## Dust storms

*Dust in the air* runs from an ordinary day (optical depth 0.5) to about the thickest ever measured, [10.8 at the Opportunity rover in June 2018](https://www.jpl.nasa.gov/news/opportunity-hunkers-down-during-dust-storm/). Dust blocks sunlight by day and sends heat back down day and night, so afternoons get colder and nights warmer. The average changes much less.

For each latitude, the site follows the ground through a day, with and without the dust, until both settle. The panel shows the afternoon and the hour before dawn at the equator. The map shows the change in the daily average.

**Check against Viking:** changes in the two big storms of 1977, in °C. The measured ones come from the landers' [hourly air temperatures](https://atmos.nmsu.edu/PDS/data/vl_1001/data/), compared by eye with the weeks before the storm (lander 1) or the next year (lander 2), so they are good to a few degrees. They are for air, and the simulated ones are for the ground.

| | Dust | Average | Afternoon | Before dawn |
|---|---|---|---|---|
| Viking 1, first storm: measured | 1.0 → 2.6 | −2 | −17 | +8 |
| Simulated | | +2 | −14 | +13 |
| Viking 1, second storm: measured | 1.2 → 3.0 | −1 | −18 | +8 |
| Simulated | | +1 | −15 | +11 |
| Viking 2, second storm: measured | 1.0 → 2.0 | +4 | −3 | +7 |
| Simulated | | +5 | −3 | +9 |

How cold the dust is was adjusted to fit these storms, so this shows that the model can match them, not that it would predict others. For the whole planet, [Streeter et al. 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC7375149) found the average warms most, by 3.9 °C, at optical depths of 3 to 4. Ours gives 4.4 °C between 60° S and 40° N at 3.5. Above about 6 ours cools too much: 13 °C at 11, where they found almost no change. Their average for the 2018 storm was 14 °C cooler by day and 13 °C warmer by night, and ours is stronger for both.

- **Only what is shown now:** storms last weeks to months. Ice, snow, seas, rivers, plants, frost and pressure stay as they were.
- **Drawing:** the dust is drawn thinner than it would look, so that the largest landmarks can still be made out.
- **Left out:** how storms start and spread, winds, and heating of the air above. The dust is the same everywhere.

## Colonies

Each colony takes a share of the moisture out of the air, set by *Moisture drawn from the air*. The air is driest at the colony and recovers with distance: at 300 km about a third of the effect is left. The ring marks where the air is still 10% drier. Colonies whose dry areas overlap share the same water.

| Around a colony | |
|---|---|
| Plants | Thin out by the same share as the moisture. |
| Rivers | In Sandbox, rain falls by that share. In Realistic mode, less snow falls and melts. |
| New snow | Drier air has a lower frost point, so only colder ground keeps its snow. |

**Water collected:** the most that ground, ice and wind could put back into the dried air, with the evaporation model above. The panel divides it by 100 litres a person a day, the most of the [50 to 100 the UN gives](https://www.un.org/global-issues/water), with no recycling. It says what the air holds, not what machines could catch: that would mean filtering air over hundreds of kilometres. [Real designs](https://en.wikipedia.org/wiki/WAVAR) are meant for small outposts.

**Check:** for Mars today, the model settles at 1.7 mg of water in each cubic metre of air. Spacecraft measure [10 to 20 micrometres](https://en.wikipedia.org/wiki/Atmosphere_of_Mars) of water over the whole planet, which is 1 to 2 mg/m³ if it is spread through the lowest 10 km.

**Watered land (Sandbox):** colonies can put the water on the land around them, out to 80% of their reach. It turns green where the yearly average is above 0 °C and the air is above 100 mbar. The panel shows how much water that leaves for each square metre, and does not stop the land from being green when it is too little. Shorter reaches, down to 50 km, stand for smaller machines.

- **Assumed, not measured:** the 300 km. It is roughly how far a layer of damp air 1 km deep travels before the ground has replaced its moisture.
- **Left out:** the old polar ice, the sea and lakes do not shrink, and the snow total does not fall. Water that colonies use is not returned, and wind has no direction.

## Phases

1. **Globe (built):** data script, 3D terrain, move and zoom, elevation on hover. *Done when Olympus Mons and Hellas Basin show the right heights.*
2. **Flat views (built):** globe-to-map transition and region view. *Done when a point keeps its coordinates in every view.*
3. **Water and ice (built):** sea level, polar melt, volume readouts. *Done when filled volume matches an independent calculation.*
4. **Magnetic field, air and life (built):** magnetic field, atmosphere, temperature, vegetation, the two modes, and a timeline. *Done when poles land at the chosen coordinates and atmosphere loss matches a hand calculation with the field on and off.*
5. **Craters (built):** strike tool, undo and reset. Water refills the new terrain.
6. **Finish (built):** scenarios, shareable links, sharper tiles, touch polish, and testing in Chrome, Firefox, Safari and Edge.

**Browser testing so far:** Chrome and Edge 159 and WebKit 27.2 (Safari's engine, on Windows and at iPhone size) run without errors. Firefox was checked by hand and looked fine. Still to test: Safari on a real Mac, and real phones.

Phases 1–3 make a usable first release.

## Risks

- **Slower devices:** detail adjusts automatically, and the first view uses only the small map. On Intel HD 630 graphics, close views over the poles run at about 20 frames per second, a little slower than the equator.
- **Limited resources:** a [2018 study](https://lasp.colorado.edu/maven/files/2018/08/Inventory-of-CO2-available-for-terraforming-Mars.pdf) found too little CO2 left on Mars to thicken the atmosphere substantially. Realistic mode must reflect that.
- **All at once:** meltwater is placed as if all the ice melted in one go, and only then starts to dry up. Slow melting and soaking into the ground are left out.
- **Distortion:** the flat map stretches the poles. Regions do not, so polar places open as regions from the flat map.
- **Data terms:** USGS lists the elevation map as CC0 (public domain) with no use constraints. Keep the credit on the page anyway.
