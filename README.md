# Terraforming-Mars
Interactive web map for terraforming mars.

See [PLAN.md](PLAN.md) for the design and phases. All six phases are built.

## Run it

Needs Node 22.18 or newer.

```
npm install
npm run dev
```

Then open http://localhost:5173.

- **Move:** drag, or arrow keys
- **Zoom:** wheel, pinch, or + and −
- **Tilt and turn:** right-drag, or Shift + drag
- **Touch:** one finger moves, two fingers pinch to zoom or twist to turn, and sliding two fingers up or down tilts. *N↑* points north up again.
- **Scenarios:** ready-made starting points. The *i* button lists what each one assumes. The browser's Back button returns to what you had.
- **Links:** the address bar always holds the current settings, craters and view. *Copy link to this Mars* shares them.
- **Views:** Globe, Flat map, or Region, which opens the middle of the screen as a flat 3D tile. *Draw region* lets you choose the area: press at its center and drag outward.
- **Water and ice:** melt the polar caps and set the sea level, or tick *Use only water from the ice* to see how far that water goes. The sea starts near the north pole and only reaches basins it can flow into. Water from the southern ice gathers in lakes of its own. Move *Season* to see frost, freezing and air pressure change through the year. In Sandbox, tick *Freeze cold water* to draw water below 0 °C as ice. *Rain that runs off* makes rivers. *Dust in the air*, under Air and temperature, starts a dust storm. In Realistic mode, move *Time passed* to watch water dry up and fall as snow on the coldest ground.
- **Magnetic field:** restart the core or add an orbital shield, move the magnetic poles, and show the field lines and solar wind.
- **Colonies:** place up to 32 on dry land. *Moisture drawn from the air* sets how much water they pull from their surroundings, which thins plants, new snow and rivers nearby. They can also water the land around them.
- **Air and plants:** change the air pressure and plant cover, switch to hardy lichen, and color the map by temperature, with *Season* beside the scale to move through the year.
- **Warming:** add sunlight with orbital mirrors, or an artificial greenhouse gas, and see how much of each it takes.
- **Meteor strikes:** press *Aim at Mars*, then click. Dragging still moves the map. Enter strikes the center of the view, and Escape stops aiming.
- **Questions:** *FAQ*, at the bottom of the site, answers a few, with one tab about the map and one about Mars.
- **Modes:** *Sandbox* has no limits. *Realistic* uses only the water and CO2 Mars is known to have, and adds a timeline.

The climate model is simplified. PLAN.md lists which numbers are published and which are estimates.

## Publish it

`.github/workflows/pages.yml` tests, builds and publishes the site to GitHub Pages on every push to `dev`.

One-time setup: in the repository on GitHub, open **Settings > Pages** and set **Source** to **GitHub Actions**. The site then appears at `https://<owner>.github.io/<repository>/`.

## Other commands

- `npm test` runs the tests, including checks against published landing-site elevations.
- `npm run build` makes the static site in `dist/`.
- `npm run data` rebuilds `public/data/`. Only needed to change the map resolution. First download the 2.1 GB [USGS source file](https://astrogeology.usgs.gov/search/map/mars_mgs_mola_dem_463m) into `data/raw/`.

## Licenses

The code is under the BSD 3-Clause license in [LICENSE](LICENSE). The site includes React and three.js, and shader noise after Inigo Quilez, all under the MIT License. The build puts their notices in `dist/licenses/`, and *Credits* at the bottom of the site lists the libraries and tools.

Elevation data: NASA Mars Global Surveyor MOLA, via USGS Astrogeology, which lists it as CC0 (public domain).

Ice thickness is an estimate made from the terrain (see `scripts/build-ice.ts`), scaled to radar volumes: 821,000 km³ in the north ([Putzig et al. 2009](https://repository.si.edu/bitstream/handle/10088/8400/200915.pdf)) and 1.6 million km³ in the south ([Plaut et al. 2007](https://sci.esa.int/web/mars-express/-/41029-plaut-j-et-al-2007)).
