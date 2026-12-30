# Terraforming Mars: plan

A 3D map of Mars that runs in any modern web browser. It uses real elevation data and lets people test different ways of terraforming the planet. The globe can unroll into a flat map, and any region can be opened as a flat 3D tile.

## Main choices

| Area | Choice | Why |
|---|---|---|
| Rendering | Three.js with custom shaders on WebGL 2 | Craters and water need terrain that can change live. |
| App | TypeScript, Vite, React for the control panel | The simulation stays separate from the interface, so it can be tested alone. |
| Hosting | Static site, such as GitHub Pages | No server or accounts. Scenarios are saved in the URL. |
| Elevation | USGS MOLA map, 463 m per pixel | Covers all of Mars, with heights relative to the areoid, Mars's equivalent of sea level. |

## How it works

1. **Data:** `npm run data` shrinks the 2.1 GB source file to a detailed map (4.6 km per pixel) and a small one that loads first.
2. **Terrain:** Final height is the original elevation plus an edit layer. Craters write to the edit layer, so undo and reset are easy.
3. **Flat view:** The globe unrolls smoothly into a flat map. A region is a square tile in its own projection, so it is not stretched, even at the poles.
4. **Simulation:** One state object feeds a chain of small modules: magnetic field → atmosphere → temperature → ice → water → vegetation. A new tool is a new module plus its controls.

## Controls

| Control | Effect |
|---|---|
| Magnetic field | Restores a global field. Slows atmosphere loss and lowers surface radiation. See below. |
| Atmosphere | Sets pressure, which changes temperature, haze, sky color and whether liquid water is stable. |
| Polar melt | Shrinks the caps and releases water. CO2 release comes with the atmosphere in phase 4. |
| Sea level | Fills terrain below the chosen height. Shows water volume and percent of surface covered. |
| Vegetation | Grows where temperature, pressure, moisture, radiation and elevation allow. |
| Meteor | Click to strike. Size, speed and angle set the crater's shape, rim and debris. |
| Later ideas | Orbital mirrors, greenhouse gases, dust storms, rivers, colony sites. |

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

- **Atmosphere loss:** today's rate is about [100 grams per second](https://www.nasa.gov/news-release/nasa-mission-reveals-speed-of-solar-wind-stripping-martian-atmosphere). At that rate, losing the present atmosphere (about 2.5 × 10^16 kg) would take roughly 8 billion years. A field therefore protects air over geological time but does **not** create air. The timeline must run to millions of years for the effect to show.
- **Radiation:** a field deflects part of the incoming radiation. A thicker atmosphere also blocks it, so the two are combined.

**To settle when building it:** how strongly each field strength reduces loss and radiation. The numbers need published sources, and anything estimated gets labeled.

## Phases

1. **Globe (built):** data script, 3D terrain, move and zoom, elevation on hover. *Done when Olympus Mons and Hellas Basin show the right heights.*
2. **Flat views (built):** globe-to-map transition and region view. *Done when a point keeps its coordinates in every view.*
3. **Water and ice (built):** sea level, polar melt, volume readouts. *Done when filled volume matches an independent calculation.*
4. **Magnetic field, air and life:** magnetic field, atmosphere, temperature, vegetation, the two modes, and a timeline. *Done when poles land at the chosen coordinates and atmosphere loss matches a hand calculation with the field on and off.*
5. **Craters:** strike tool, undo and reset. Water refills the new terrain.
6. **Finish:** presets, shareable links, sharper tiles, touch polish, and testing in Chrome, Firefox, Safari and Edge.

Phases 1–3 make a usable first release.

## Risks

- **Slower devices:** detail adjusts automatically, and the first view uses only the small map.
- **Limited resources:** a [2018 study](https://lasp.colorado.edu/maven/files/2018/08/Inventory-of-CO2-available-for-terraforming-Mars.pdf) found too little CO2 left on Mars to thicken the atmosphere substantially. Realistic mode must reflect that.
- **Isolated basins:** a simple sea level fills every low spot, even those cut off from the ocean. Connected flooding can come later.
- **Distortion:** the flat map stretches the poles. Regions do not, so polar places open as regions from the flat map.
- **Data terms:** USGS lists use constraints as "None", but no explicit license was found. Check its policy before launch and keep the credit on the page.
