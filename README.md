# Terraforming-Mars
Interactive web map for terraforming mars.

See [PLAN.md](PLAN.md) for the design and phases. Phases 1 and 2 (globe, flat map and regions) are built.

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
- **Views:** Globe, Flat map, or Region, which opens the middle of the screen as a flat 3D tile. *Draw a region* lets you choose the area: press at its center and drag outward.

## Other commands

- `npm test` runs the tests, including checks against published landing-site elevations.
- `npm run build` makes the static site in `dist/`.
- `npm run data` rebuilds `public/data/`. Only needed to change the map resolution. First download the 2.1 GB [USGS source file](https://astrogeology.usgs.gov/search/map/mars_mgs_mola_dem_463m) into `data/raw/`.

Elevation data: NASA Mars Global Surveyor MOLA, via USGS Astrogeology.
