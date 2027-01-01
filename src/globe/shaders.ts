import { LAPSE, SCALE_HEIGHT } from '../sim/climate.ts'
import { DRYING, MAX_COLONIES } from '../sim/colony.ts'
import { STEPS } from '../sim/rivers.ts'
import { BANDS, CARRIED, FROST_SLOPE, GROUND, ICY, STEFAN, SWINGS, YEARLY } from '../sim/seasons.ts'

/** Which rivers to show is set for this many sizes of map cell on screen, each twice the last. */
export const RIVER_ZOOMS = 8
/** The first is for cells 2 to the power of minus this wide, in pixels. */
export const RIVERS_FROM = 3

const common = /* glsl */ `
precision highp float;
precision highp int;
precision highp isampler2D;
precision highp isampler2DArray;
#define PI 3.141592653589793

uniform isampler2D uHeights;
uniform vec2 uGrid;
uniform float uExaggeration;
uniform float uRadiusM;
uniform float uCurve;   // 1 globe, 0 flat
uniform vec2 uCentre;   // longitude and latitude of the middle
uniform float uRegion;  // half the tile size, or 0 for the whole planet
uniform isampler2D uIce; // thickness: northern rows, then southern rows
uniform int uIceRows;
uniform vec2 uIceLoss;   // metres melted off the northern and southern caps
uniform float uSea;      // sea level in metres
uniform isampler2D uReach; // how high the sea must be to reach each cell
uniform isampler2D uLakes; // height of the lake on each cell, or -32768
uniform bool uLakesOn;
uniform bool uDetail;    // whether any close-up tiles are loaded
uniform vec2 uTileGrid;  // size of the whole close-up grid
uniform int uTileSize;
uniform isampler2D uTileIndex;  // layer of each tile, or -1
uniform isampler2DArray uTiles; // height difference from uHeights

// Copies of toTile() and fromTile() in geo.ts.
vec2 toTile(vec2 centre, vec2 ll) {
  float d = ll.x - centre.x;
  float x = cos(ll.y) * cos(d), e = cos(ll.y) * sin(d), z = sin(ll.y);
  float n = z * cos(centre.y) - x * sin(centre.y);
  float w = x * cos(centre.y) + z * sin(centre.y);
  float s = length(vec2(e, n));
  return vec2(e, n) * (s < 1e-7 ? 1.0 : atan(s, w) / s);
}

vec2 fromTile(vec2 centre, vec2 p) {
  float c = length(p);
  vec2 q = p * (c < 1e-7 ? 1.0 : sin(c) / c);
  float x = cos(c) * cos(centre.y) - q.y * sin(centre.y);
  float z = cos(c) * sin(centre.y) + q.y * cos(centre.y);
  return vec2(centre.x + atan(q.x, x), atan(z, length(vec2(x, q.x))));
}

vec2 lonLatOf(vec2 plane) {
  return uRegion > 0.0 ? fromTile(uCentre, plane) : vec2(plane.x + uCentre.x, plane.y);
}

// Height with melted ice removed (x), and thickness of the ice left (y).
vec2 texel(ivec2 p) {
  ivec2 g = ivec2(uGrid);
  p.x = (p.x + 2 * g.x) % g.x;
  p.y = clamp(p.y, 0, g.y - 1);
  float h = float(texelFetch(uHeights, p, 0).r);
  int south = p.y - (g.y - uIceRows);
  if (p.y >= uIceRows && south < 0) return vec2(h, 0.0);
  int row = south < 0 ? p.y : uIceRows + south;
  float ice = float(texelFetch(uIce, ivec2(p.x, row), 0).r);
  float melted = min(ice, south < 0 ? uIceLoss.x : uIceLoss.y);
  return vec2(h - melted, ice - melted);
}

// Only the height from texel(), without looking up ice that has not melted.
float heightTexel(ivec2 p) {
  ivec2 g = ivec2(uGrid);
  p = ivec2((p.x + 2 * g.x) % g.x, clamp(p.y, 0, g.y - 1));
  float h = float(texelFetch(uHeights, p, 0).r);
  int south = p.y - (g.y - uIceRows);
  float loss = p.y < uIceRows ? uIceLoss.x : south >= 0 ? uIceLoss.y : 0.0;
  if (loss > 0.0) {
    int row = south < 0 ? p.y : uIceRows + south;
    h -= min(float(texelFetch(uIce, ivec2(p.x, row), 0).r), loss);
  }
  return h;
}

int tileLayer(ivec2 i) {
  return texelFetch(uTileIndex, i / uTileSize, 0).r;
}

// Position in the close-up grid.
vec2 tilePosition(vec2 ll) {
  vec2 p = vec2(ll.x / (2.0 * PI) + 0.5, 0.5 - ll.y / PI) * uTileGrid - 0.5;
  return vec2(mod(p.x, uTileGrid.x), clamp(p.y, 0.0, uTileGrid.y - 1.0));
}

// Same as DetailTiles.sample().
float closeUp(vec2 ll) {
  if (!uDetail) return 0.0;
  vec2 p = tilePosition(ll);
  ivec2 i = min(ivec2(floor(p)), ivec2(uTileGrid) - 1);
  int layer = tileLayer(i);
  if (layer < 0) return 0.0;
  vec2 f = p - vec2(i);
  ivec3 q = ivec3(i % uTileSize, layer);
  return mix(
    mix(float(texelFetch(uTiles, q, 0).r), float(texelFetch(uTiles, q + ivec3(1, 0, 0), 0).r), f.x),
    mix(float(texelFetch(uTiles, q + ivec3(0, 1, 0), 0).r), float(texelFetch(uTiles, q + ivec3(1, 1, 0), 0).r), f.x),
    f.y);
}

// Must match Planet.ground() and iceLeft() so readings agree with the picture.
vec2 groundAt(vec2 ll) {
  vec2 p = vec2(ll.x / (2.0 * PI) + 0.5, 0.5 - ll.y / PI) * uGrid - 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  vec2 ground = mix(
    mix(texel(i), texel(i + ivec2(1, 0)), f.x),
    mix(texel(i + ivec2(0, 1)), texel(i + ivec2(1, 1)), f.x), f.y);
  return vec2(ground.x + closeUp(ll), ground.y);
}

// Same as groundAt().x, with less work.
float heightAt(vec2 ll) {
  vec2 p = vec2(ll.x / (2.0 * PI) + 0.5, 0.5 - ll.y / PI) * uGrid - 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  return mix(
    mix(heightTexel(i), heightTexel(i + ivec2(1, 0)), f.x),
    mix(heightTexel(i + ivec2(0, 1)), heightTexel(i + ivec2(1, 1)), f.x), f.y) + closeUp(ll);
}

ivec2 wrapped(ivec2 p) {
  ivec2 g = ivec2(uGrid);
  return ivec2((p.x + 2 * g.x) % g.x, clamp(p.y, 0, g.y - 1));
}

// Height of the sea or lake here, or far below the ground where no water reaches.
// Must match Planet.waterAt().
float waterAt(vec2 ll) {
  if (uSea <= -1e5 && !uLakesOn) return -1e5;
  ivec2 i = ivec2(floor(vec2(ll.x / (2.0 * PI) + 0.5, 0.5 - ll.y / PI) * uGrid - 0.5));
  ivec2 a = wrapped(i), b = wrapped(i + ivec2(1, 0)), c = wrapped(i + ivec2(0, 1)), d = wrapped(i + 1);
  int lowest = min(
    min(texelFetch(uReach, a, 0).r, texelFetch(uReach, b, 0).r),
    min(texelFetch(uReach, c, 0).r, texelFetch(uReach, d, 0).r));
  if (float(lowest) < uSea) return uSea;
  if (!uLakesOn) return -1e5;
  int lake = max(
    max(texelFetch(uLakes, a, 0).r, texelFetch(uLakes, b, 0).r),
    max(texelFetch(uLakes, c, 0).r, texelFetch(uLakes, d, 0).r));
  return lake == -32768 ? -1e5 : float(lake);
}
`

export const terrainVertex = /* glsl */ `
${common}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform float uBase;    // underside of a region tile
in vec3 position; // xy: place in chunk 0..1, z: 1 on the skirt
in vec4 aChunk;   // west, south, width, height
out vec2 vPlane;
out vec3 vPosition;
out float vWall;

// Copy of place() in surface.ts.
vec3 place(vec2 p, float h) {
  if (uCurve == 0.0) return vec3(p, h);
  float a = p.x * uCurve, b = p.y * uCurve;
  float r = 1.0 / uCurve + h;
  float sa = sin(a * 0.5), sb = sin(b * 0.5);
  float sag = 2.0 * (sb * sb + cos(b) * sa * sa) / uCurve;
  return vec3(r * cos(b) * sin(a), r * sin(b), h * cos(b) * cos(a) - sag);
}

void main() {
  vPlane = aChunk.xy + position.xy * aChunk.zw;
  vec2 ll = lonLatOf(vPlane);
  float h = max(heightAt(ll), waterAt(ll)) * uExaggeration / uRadiusM;
  vWall = 0.0;
  if (position.z > 0.5) {
    if (uRegion > 0.0 && max(abs(vPlane.x), abs(vPlane.y)) > uRegion * 0.99999) {
      // The outer edge of a tile gets solid side walls.
      h = uBase;
      vWall = 1.0;
    } else {
      // Skirts hang below chunk edges and hide gaps between detail levels.
      h -= aChunk.w * 0.02;
    }
  }
  vPosition = place(vPlane, h);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPosition, 1.0);
}
`

/** Temperature colours for the legend: [°C, r, g, b]. */
export const TEMPERATURE_STOPS: [number, number, number, number][] = [
  [-140, 60, 30, 110],
  [-90, 50, 90, 180],
  [-40, 120, 180, 215],
  [0, 240, 240, 235],
  [15, 245, 190, 90],
  [50, 190, 50, 40],
]

/** Elevation colours, shared with the legend: [metres, r, g, b]. */
export const ELEVATION_STOPS: [number, number, number, number][] = [
  [-8000, 48, 42, 110],
  [-5000, 45, 100, 175],
  [-2500, 70, 165, 170],
  [0, 150, 195, 110],
  [2500, 235, 205, 95],
  [6000, 215, 120, 60],
  [12000, 150, 70, 60],
  [21000, 250, 245, 240],
]

const SURFACE_STOPS: [number, number, number, number][] = [
  [-8000, 92, 50, 36],
  [-4000, 138, 78, 50],
  [0, 176, 104, 64],
  [4000, 198, 130, 86],
  [21000, 226, 184, 146],
]

const ramp = (name: string, stops: [number, number, number, number][]) => {
  const rgb = ([, r, g, b]: number[]) => `vec3(${[r, g, b].map((v) => (v / 255).toFixed(4)).join(', ')})`
  const lines = stops.slice(1).map((s, i) => {
    const from = stops[i][0].toFixed(1)
    return `  c = mix(c, ${rgb(s)}, clamp((h - (${from})) / ${(s[0] - stops[i][0]).toFixed(1)}, 0.0, 1.0));`
  })
  return `vec3 ${name}(float h) {\n  vec3 c = ${rgb(stops[0])};\n${lines.join('\n')}\n  return c;\n}`
}

export const terrainFragment = /* glsl */ `
${common}
#define BANDS ${BANDS}
const float YEARLY[BANDS] = float[](${[...YEARLY].map((v) => v.toFixed(3)).join(', ')});
const float STEFAN = ${STEFAN};
const float CARRIED = ${CARRIED.toFixed(3)};
uniform vec3 uSun;
uniform int uColorMode;    // 0 natural, 1 elevation, 2 temperature
uniform vec4 uClimate;     // equator and pole temperature, extra sunlight, warming by the air
uniform vec4 uBefore;      // the same, before any air was lost
uniform bool uSnowOn;
uniform vec2 uSnow[BANDS]; // by latitude: ground colder than x is under snow, warmer than y is clear
uniform float uPush[BANDS];    // season shown, as in seasons.ts
uniform float uWarmest[BANDS]; // warmest month, for plants
uniform float uFrostLog;   // for the temperature at which CO2 freezes, as frostLog() in seasons.ts
uniform float uPlanet;     // average temperature of the planet
uniform vec2 uFrostLine[BANDS]; // ground with a colder yearly average is under CO2 frost: at height zero, and the change per metre
uniform bool uFreezes;
uniform vec2 uPlants;      // coldest temperature and greatest height for plants
uniform vec4 uAurora;      // magnetic axis, angle from it to the auroras (0 = none)
uniform vec4 uHaze;        // sky colour, thickness
uniform float uDust;       // optical depth of a dust storm, or 0
uniform float uStorm[BANDS]; // how much a storm warms bare ground
uniform vec3 cameraPosition;
uniform bool uRiversOn;
uniform highp usampler2D uRivers; // half as many cells as uHeights: see pack() in rivers.ts
uniform sampler2D uRiverSizes;    // sizes from 0 to 31, with the largest nearby in each coarser step
uniform float uRiverLeast[${RIVER_ZOOMS}]; // smallest size to show, by how large a cell is on screen
uniform int uColonies;
uniform vec3 uColony[${MAX_COLONIES}]; // direction of each colony from the centre of the planet
uniform vec3 uDraw;      // share of the moisture they take, the radius of the ring around them, and how far they reach
uniform vec3 uGarden;    // watered land: coldest temperature, greatest height, and radius (0 = none)
uniform bool uLichen;
uniform vec3 uAim;       // longitude, latitude, crater radius while aiming (0 = off)
uniform vec4 uBlast;     // longitude, latitude, crater radius, age 0..1 (radius 0 = none)
uniform vec3 uSelection; // longitude, latitude, half size of the area being drawn
in vec2 vPlane;
in vec3 vPosition;
in float vWall;
out vec4 outColor;

${ramp('elevationColor', ELEVATION_STOPS)}
${ramp('surfaceColor', SURFACE_STOPS)}
${ramp('temperatureColor', TEMPERATURE_STOPS)}

// Copy of temperatureAt() in climate.ts.
float temperatureAt(vec4 climate, float sunny, float soaks, float lat, float height) {
  float formula = climate.x - (climate.x - climate.y) * pow(abs(sin(lat)), 1.5) - ${LAPSE} * height;
  float alone = sqrt(sqrt(${SWINGS} * soaks * (1.0 + climate.z) * sunny / STEFAN));
  return max(formula, alone + climate.w * min(1.0, exp(-height / ${SCALE_HEIGHT.toFixed(1)})));
}

// Copies of pushAt() and seasonal() in seasons.ts.
float seasonal(float average, float push) {
  if (push == 0.0) return average;
  float square = average * average;
  float heat = STEFAN * max(0.0, square * square + push) + CARRIED * uPlanet;
  float t = sqrt(sqrt(heat / STEFAN));
  for (int i = 0; i < 3; i++) {
    float slope = STEFAN * t * t * t;
    t -= (slope * t + CARRIED * t - heat) / (4.0 * slope + CARRIED);
  }
  return t;
}

// Value noise after Inigo Quilez, MIT License: see licenses/noise.txt.
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

const vec3 ICE = vec3(0.86, 0.89, 0.92);
const vec3 SNOW = vec3(0.93, 0.95, 0.97);

vec3 waterColor(float depth) {
  vec3 shelf = mix(vec3(0.24, 0.52, 0.55), vec3(0.09, 0.30, 0.45), clamp(depth / 600.0, 0.0, 1.0));
  return mix(shelf, vec3(0.03, 0.12, 0.27), clamp((depth - 600.0) / 4000.0, 0.0, 1.0));
}

const ivec2 STEPS[8] = ivec2[](${STEPS.map(([x, y]) => `ivec2(${x}, ${y})`).join(', ')});

int riverCell(ivec2 q, ivec2 grid) {
  return int(texelFetch(uRivers, ivec2((q.x + grid.x) % grid.x, clamp(q.y, 0, grid.y - 1)), 0).r);
}

// The lowest part of a cell, which is where its river runs.
vec2 lowSpot(ivec2 q, int river) {
  return vec2(q) + 0.25 + 0.5 * vec2(river & 1, (river >> 1) & 1);
}

// How much of this pixel, whose size is given in radians, is river.
float riverAt(vec2 ll, float pixel) {
  ivec2 grid = ivec2(uGrid) / 2;
  vec2 uv = vec2(ll.x / (2.0 * PI) + 0.5, 0.5 - ll.y / PI);
  float cell = PI / float(grid.y) / pixel; // pixels in a cell
  float zoom = clamp(log2(cell) + ${RIVERS_FROM}.0, 0.0, ${RIVER_ZOOMS - 1}.0);
  int z = min(int(zoom), ${RIVER_ZOOMS - 2});
  float least = mix(uRiverLeast[z], uRiverLeast[z + 1], zoom - float(z));
  float close = smoothstep(2.0, 4.0, cell);
  float far = 0.0;
  if (close < 1.0) {
    float size = textureLod(uRiverSizes, uv, max(0.0, -log2(cell))).r * 255.0;
    far = smoothstep(least - 1.0, least + 3.0, size) * 0.8;
  }
  if (close <= 0.0) return far;
  // This covers at least two cells to every side, so most places without a river end here.
  if (textureLod(uRiverSizes, uv, 2.0).r == 0.0) return far * (1.0 - close);
  vec2 p = uv * vec2(grid);
  // Curves can reach a little beyond the next cell, so look two cells away on the nearer side.
  ivec2 at = ivec2(floor(p - 0.5)) - 1;
  // A cell is narrower than it is tall, away from the equator.
  vec2 shape = vec2(max(cos(ll.y), 0.01), 1.0) * cell;
  float near = 0.0;
  for (int k = 0; k < 16; k++) {
    ivec2 q = at + ivec2(k & 3, k >> 2);
    if (q.y < 0 || q.y >= grid.y) continue;
    int river = riverCell(q, grid);
    float size = float(river >> 5);
    if (size < 0.5 || size < least - 1.0) continue;
    // From halfway to the next cell to halfway to the one after, bending around the next.
    ivec2 r = q + STEPS[(river >> 2) & 7];
    float halfWidth = 0.5 + 0.06 * size + cell * 0.0001 * size * size;
    // The curve stays within 1.1 cells of the middle of the next cell.
    if (length(vec2(r) + 0.5 - p) > 1.15 + (halfWidth + 0.7) / shape.x) continue;
    int next = riverCell(r, grid);
    vec2 bend = (lowSpot(r, next) - p) * shape;
    vec2 from = ((lowSpot(q, river) - p) * shape + bend) * 0.5;
    vec2 to = bend;
    if (next >> 5 > 0) {
      ivec2 t = r + STEPS[(next >> 2) & 7];
      to = (bend + (lowSpot(t, riverCell(t, grid)) - p) * shape) * 0.5;
    }
    float away = 1e5;
    vec2 a = from;
    for (int part = 1; part <= 5; part++) {
      float f = float(part) * 0.2;
      vec2 b = mix(mix(from, bend, f), mix(bend, to, f), f);
      vec2 along = b - a;
      away = min(away, length(a + along * clamp(-dot(a, along) / max(dot(along, along), 1e-6), 0.0, 1.0)));
      a = b;
    }
    near = max(near, (1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.7, away)) * clamp(size - least + 1.0, 0.0, 1.0));
  }
  return mix(far, near, close);
}

void main() {
  if (vWall > 1e-4) {
    vec3 side = normalize(cross(dFdx(vPosition), dFdy(vPosition)));
    // Cut through a region: water over ice over rock.
    vec2 edge = groundAt(lonLatOf(vPlane));
    float sea = waterAt(lonLatOf(vPlane));
    float level = vPosition.z * uRadiusM / uExaggeration;
    vec3 layer = level > edge.x ? waterColor(edge.x < sea ? sea - level : 0.0)
      : level > edge.x - edge.y ? ICE * 0.8 : vec3(0.36, 0.22, 0.16);
    outColor = vec4(layer * (0.45 + 0.5 * max(dot(side, uSun), 0.0)), 1.0);
    return;
  }
  vec2 ll = lonLatOf(vPlane);
  vec2 ground = groundAt(ll);
  float h = ground.x;
  float sea = waterAt(ll);
  // Measure slope over at least one data cell, and at least one screen pixel.
  float pixel = fwidth(vPlane.y);
  float cell = PI / uGrid.y;
  if (uDetail && tileLayer(min(ivec2(tilePosition(ll)), ivec2(uTileGrid) - 1)) >= 0) cell = PI / uTileGrid.y;
  float d = max(cell, pixel);
  // Away from the equator, a step of longitude covers less ground.
  float dx = uRegion > 0.0 ? d : d / max(cos(vPlane.y), 0.01);
  float rise = heightAt(lonLatOf(vPlane + vec2(dx, 0.0))) - heightAt(lonLatOf(vPlane - vec2(dx, 0.0)));
  float climb = heightAt(lonLatOf(vPlane + vec2(0.0, d))) - heightAt(lonLatOf(vPlane - vec2(0.0, d)));
  vec2 slope = vec2(rise, climb) / (2.0 * d * uRadiusM);

  // Copy of frameAt() in surface.ts.
  float a = vPlane.x * uCurve, b = vPlane.y * uCurve;
  vec3 east = vec3(cos(a), 0.0, -sin(a));
  vec3 up = vec3(cos(b) * sin(a), sin(b), cos(b) * cos(a));
  vec3 north = cross(up, east);
  // Real slopes are gentle, so shading is always strengthened a little.
  vec2 s = slope * max(uExaggeration, 6.0);
  vec3 n = normalize(up - east * s.x - north * s.y);

  // Direction from the planet's centre, with longitude 0 facing +z.
  vec3 out3 = vec3(cos(ll.y) * sin(ll.x), sin(ll.y), cos(ll.y) * cos(ll.x));
  float band = clamp(ll.y / PI + 0.5, 0.0, 1.0) * float(BANDS - 1);
  int south = min(int(band), BANDS - 2);
  band -= float(south);
  float sunny = mix(YEARLY[south], YEARLY[south + 1], band);
  float average = temperatureAt(uClimate, sunny, ${GROUND}, ll.y, max(h, sea));
  // How far below the frost line this is, in degrees. No season has no frost.
  vec2 frostLine = mix(uFrostLine[south], uFrostLine[south + 1], band);
  float frosty = frostLine.x + frostLine.y * max(h, sea) - average;
  float temperature = frosty > 0.0 ? ${FROST_SLOPE} / (uFrostLog + max(h, sea) / ${SCALE_HEIGHT.toFixed(1)}) : seasonal(average, mix(uPush[south], uPush[south + 1], band));
  // Seas and lakes hold too much heat for a storm to change them.
  if (uDust > 0.0 && frosty <= 0.0 && h > sea) temperature += mix(uStorm[south], uStorm[south + 1], band);
  // Plants go by the warmest month. No need to work it out where none can grow.
  float summer = uPlants.x > 1e5 ? 0.0 : seasonal(average, mix(uWarmest[south], uWarmest[south + 1], band));
  // Copy of drynessAt() in colony.ts.
  float moist = 1.0;
  float ringed = 1e5;
  for (int k = 0; k < uColonies; k++) {
    vec3 apart = out3 - uColony[k];
    float far = dot(apart, apart);
    // Farther than this, the effect is under 0.02%.
    if (far < 9.0 * uDraw.z * uDraw.z) moist *= 1.0 - uDraw.x * exp(-far / (uDraw.z * uDraw.z));
    ringed = min(ringed, sqrt(far));
  }
  vec3 color = surfaceColor(h);
  if (uColorMode == 1) color = elevationColor(h);
  if (uColorMode == 2) color = temperatureColor(temperature - 273.15);
  // Skipped where no patch could be warm or low enough, because noise is slow.
  if (uColorMode == 0 && summer + 5.5 > uPlants.x && h - 500.0 < uPlants.y) {
    // Ragged edges and patchy greens, so plants do not look painted on.
    float patches = noise(out3 * 60.0) * 0.6 + noise(out3 * 240.0) * 0.4;
    float grows = smoothstep(-1.5, 1.5, summer + (patches - 0.5) * 8.0 - uPlants.x)
      * (1.0 - smoothstep(-200.0, 200.0, h + (patches - 0.5) * 600.0 - uPlants.y));
    vec3 green = mix(vec3(0.20, 0.33, 0.13), vec3(0.38, 0.46, 0.20), patches);
    if (uLichen) green = mix(vec3(0.33, 0.42, 0.22), vec3(0.52, 0.57, 0.33), patches);
    color = mix(color, green, grows * (uLichen ? 0.8 : 0.9 * moist));
  }
  if (uColorMode == 0 && ringed < uGarden.z * 1.2) {
    float patches = noise(out3 * 240.0) * 0.5 + noise(out3 * 900.0) * 0.5;
    float lush = (1.0 - smoothstep(0.8, 1.1, ringed / uGarden.z + (patches - 0.5) * 0.4))
      * smoothstep(-1.5, 1.5, average - uGarden.x) * (1.0 - smoothstep(-200.0, 200.0, h - uGarden.y));
    color = mix(color, mix(vec3(0.07, 0.25, 0.07), vec3(0.17, 0.40, 0.12), patches), lush * 0.95);
  }
  color = mix(color, ICE, smoothstep(5.0, 60.0, ground.y) * (uColorMode == 0 ? 1.0 : uColorMode == 1 ? 0.4 : 0.0));
  color *= 0.22 + max(dot(n, uSun), 0.0);

  if (uRiversOn && uColorMode != 2 && ground.y < 5.0) {
    float river = riverAt(ll, pixel);
    if (river > 0.0) {
      vec3 water = mix(vec3(0.13, 0.36, 0.50), vec3(0.66, 0.77, 0.84), uFreezes ? smoothstep(274.0, 272.0, temperature) : 0.0);
      color = mix(color, water * (0.3 + 0.9 * max(dot(up, uSun), 0.0)), river);
    }
  }

  // Water gets a flat surface with a soft glint, and a smooth shoreline.
  float depth = sea - h;
  float wet = clamp(depth / max(fwidth(h), 0.01) + 0.5, 0.0, 1.0);
  if (wet > 0.0) {
    vec3 halfway = normalize(uSun + normalize(cameraPosition - vPosition));
    float glint = 0.12 * pow(max(dot(up, halfway), 0.0), 60.0);
    float frozen = uFreezes ? smoothstep(274.0, 272.0, temperature) : 0.0;
    vec3 body = mix(waterColor(max(depth, 0.0)), vec3(0.66, 0.77, 0.84), frozen);
    if (uColorMode == 2) body = mix(body, temperatureColor(temperature - 273.15), 0.8);
    vec3 water = body * (0.3 + 0.9 * max(dot(up, uSun), 0.0)) + glint * (1.0 - frozen);
    color = mix(color, water, wet);
  }

  bool chilly = frosty > -1.0;
  if ((uSnowOn || chilly) && uColorMode != 2) {
    vec2 edge = mix(uSnow[south], uSnow[south + 1], band);
    float icy = !uSnowOn ? 0.0 : temperatureAt(uBefore, sunny, ${ICY}, ll.y, max(h, sea));
    // Copy of asIfWarmer() in colony.ts.
    if (moist < 1.0) icy -= icy * icy / ${DRYING.toFixed(1)} * log(max(moist, 0.05));
    float snow = !uSnowOn ? 0.0 : 1.0 - smoothstep(edge.x, edge.y, icy);
    // Dry-ice frost is thinner, so some of the ground shows through.
    if (chilly) snow = max(snow, 0.75 * smoothstep(-1.0, 1.0, frosty));
    vec3 light = SNOW * (0.22 + max(dot(normalize(mix(n, up, wet)), uSun), 0.0));
    color = mix(color, light, snow * (uColorMode == 0 ? 0.95 : 0.4));
  }

  if (uAurora.w > 0.0) {
    float fromPole = acos(min(abs(dot(out3, uAurora.xyz)), 1.0));
    float ring = exp(-pow((fromPole - uAurora.w) / 0.035, 2.0));
    float curtain = 0.45 + 0.75 * noise(out3 * vec3(26.0, 26.0, 26.0));
    color += vec3(0.16, 0.95, 0.48) * ring * curtain * 0.75;
  }

  // Air hides more of the ground where the view passes through it at a slant.
  vec3 toEye = normalize(cameraPosition - vPosition);
  color = mix(color, uHaze.rgb, 1.0 - exp(-uHaze.a / max(dot(up, toEye), 0.12)));
  if (uDust > 0.0 && uColorMode == 0) {
    // Billows, stretched along the winds. Drawn thinner than real dust, so the ground can still be made out.
    vec3 at = out3 * vec3(5.0, 11.0, 5.0);
    at += 1.5 * noise(at * 0.7 + 7.0);
    float billows = noise(at) * 0.55 + noise(at * 2.3) * 0.3 + noise(at * 5.1) * 0.15;
    float thick = uDust * 0.16 * (0.45 + 1.1 * billows);
    vec3 cloud = uHaze.rgb * (0.62 + 0.55 * billows) * (0.3 + 0.8 * max(dot(up, uSun), 0.0));
    color = mix(color, cloud, 1.0 - exp(-thick / max(dot(up, toEye), 0.25)));
  }

  if (uBlast.z > 0.0) {
    // Glowing crater that cools, and a dust ring racing outward.
    float x = length(toTile(uBlast.xy, ll)) / uBlast.z;
    float cool = 1.0 - uBlast.w;
    float heat = cool * cool * exp(-x * x * 0.9) * 1.6;
    color = mix(color, mix(vec3(0.95, 0.25, 0.05), vec3(1.0, 0.9, 0.7), cool), min(heat, 1.0));
    float front = 1.0 + 7.0 * (1.0 - cool * cool);
    color += vec3(0.55, 0.40, 0.28) * cool * exp(-pow((x - front) / 0.5, 2.0));
  }
  if (uColonies > 0 && uDraw.y > 0.0) {
    float line = 1.0 - smoothstep(0.7, 1.7, abs(ringed - uDraw.y) / max(pixel, 1e-7));
    color = mix(color, vec3(0.62, 0.86, 1.0), line * 0.7);
  }
  if (uAim.z > 0.0) {
    float away = length(toTile(uAim.xy, ll));
    float soft = max(fwidth(away), 1e-7);
    float ring = 1.0 - smoothstep(1.0, 2.0, abs(away - uAim.z) / soft);
    float dotMark = 1.0 - smoothstep(2.0, 3.0, away / soft);
    color = mix(color, vec3(1.0, 0.93, 0.8), max(ring, dotMark));
  }

  if (uSelection.z > 0.0) {
    vec2 q = abs(toTile(uSelection.xy, ll));
    float edge = max(q.x, q.y) - uSelection.z;
    float line = 1.0 - smoothstep(1.0, 2.0, abs(edge) / max(fwidth(edge), 1e-7));
    color = mix(edge > 0.0 ? color * 0.45 : color, vec3(1.0), line);
  }
  outColor = vec4(color, 1.0);
}
`

export const airVertex = /* glsl */ `
out vec3 vPosition;
void main() {
  vec4 p = modelMatrix * vec4(position, 1.0);
  vPosition = p.xyz;
  gl_Position = projectionMatrix * viewMatrix * p;
}
`

/** Glow of the air around the edge of the globe. */
export const airFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uTop;
in vec3 vPosition;
out vec4 outColor;
void main() {
  // How close the line of sight comes to the planet's centre at (0, 0, -1).
  vec3 dir = normalize(vPosition - cameraPosition);
  float closest = length(cross(vec3(0.0, 0.0, -1.0) - cameraPosition, dir));
  float a = clamp((uTop - closest) / (uTop - 1.0), 0.0, 1.0);
  outColor = vec4(uColor, a * a * uStrength);
}
`
