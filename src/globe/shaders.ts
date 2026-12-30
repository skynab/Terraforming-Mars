const common = /* glsl */ `
precision highp float;
precision highp int;
precision highp isampler2D;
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

// Must match Planet.ground() and iceLeft() so readings agree with the picture.
vec2 groundAt(vec2 ll) {
  vec2 p = vec2(ll.x / (2.0 * PI) + 0.5, 0.5 - ll.y / PI) * uGrid - 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  return mix(
    mix(texel(i), texel(i + ivec2(1, 0)), f.x),
    mix(texel(i + ivec2(0, 1)), texel(i + ivec2(1, 1)), f.x), f.y);
}
`

export const terrainVertex = /* glsl */ `
${common}
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform float uBase;    // underside of a region tile
in vec3 position; // xy: place in chunk 0..1, z: 1 on the skirt
in vec4 aChunk;   // west, south, size, level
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
  vPlane = aChunk.xy + position.xy * aChunk.z;
  float h = max(groundAt(lonLatOf(vPlane)).x, uSea) * uExaggeration / uRadiusM;
  vWall = 0.0;
  if (position.z > 0.5) {
    if (uRegion > 0.0 && max(abs(vPlane.x), abs(vPlane.y)) > uRegion * 0.99999) {
      // The outer edge of a tile gets solid side walls.
      h = uBase;
      vWall = 1.0;
    } else {
      // Skirts hang below chunk edges and hide gaps between detail levels.
      h -= aChunk.z * 0.02;
    }
  }
  vPosition = place(vPlane, h);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPosition, 1.0);
}
`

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
uniform vec3 uSun;
uniform float uElevationColors;
uniform vec3 cameraPosition;
uniform vec3 uSelection; // longitude, latitude, half size of the area being drawn
in vec2 vPlane;
in vec3 vPosition;
in float vWall;
out vec4 outColor;

${ramp('elevationColor', ELEVATION_STOPS)}
${ramp('surfaceColor', SURFACE_STOPS)}

const vec3 ICE = vec3(0.86, 0.89, 0.92);

vec3 waterColor(float depth) {
  vec3 shelf = mix(vec3(0.24, 0.52, 0.55), vec3(0.09, 0.30, 0.45), clamp(depth / 600.0, 0.0, 1.0));
  return mix(shelf, vec3(0.03, 0.12, 0.27), clamp((depth - 600.0) / 4000.0, 0.0, 1.0));
}

void main() {
  if (vWall > 1e-4) {
    vec3 side = normalize(cross(dFdx(vPosition), dFdy(vPosition)));
    // Cut through a region: water over ice over rock.
    vec2 edge = groundAt(lonLatOf(vPlane));
    float level = vPosition.z * uRadiusM / uExaggeration;
    vec3 layer = level > edge.x ? waterColor(edge.x < uSea ? uSea - level : 0.0)
      : level > edge.x - edge.y ? ICE * 0.8 : vec3(0.36, 0.22, 0.16);
    outColor = vec4(layer * (0.45 + 0.5 * max(dot(side, uSun), 0.0)), 1.0);
    return;
  }
  vec2 ll = lonLatOf(vPlane);
  vec2 ground = groundAt(ll);
  float h = ground.x;
  // Measure slope over at least one data cell, and at least one screen pixel.
  float d = max(PI / uGrid.y, fwidth(vPlane.y));
  // Away from the equator, a step of longitude covers less ground.
  float dx = uRegion > 0.0 ? d : d / max(cos(vPlane.y), 0.01);
  float rise = groundAt(lonLatOf(vPlane + vec2(dx, 0.0))).x - groundAt(lonLatOf(vPlane - vec2(dx, 0.0))).x;
  float climb = groundAt(lonLatOf(vPlane + vec2(0.0, d))).x - groundAt(lonLatOf(vPlane - vec2(0.0, d))).x;
  vec2 slope = vec2(rise, climb) / (2.0 * d * uRadiusM);

  // Copy of frameAt() in surface.ts.
  float a = vPlane.x * uCurve, b = vPlane.y * uCurve;
  vec3 east = vec3(cos(a), 0.0, -sin(a));
  vec3 up = vec3(cos(b) * sin(a), sin(b), cos(b) * cos(a));
  vec3 north = cross(up, east);
  // Real slopes are gentle, so shading is always strengthened a little.
  vec2 s = slope * max(uExaggeration, 6.0);
  vec3 n = normalize(up - east * s.x - north * s.y);

  vec3 color = mix(surfaceColor(h), elevationColor(h), uElevationColors);
  color = mix(color, ICE, smoothstep(5.0, 60.0, ground.y) * (1.0 - 0.6 * uElevationColors));
  color *= 0.22 + max(dot(n, uSun), 0.0);

  // Water gets a flat surface with a soft glint, and a smooth shoreline.
  float depth = uSea - h;
  float wet = clamp(depth / max(fwidth(h), 0.01) + 0.5, 0.0, 1.0);
  if (wet > 0.0) {
    vec3 halfway = normalize(uSun + normalize(cameraPosition - vPosition));
    float glint = 0.12 * pow(max(dot(up, halfway), 0.0), 60.0);
    vec3 water = waterColor(max(depth, 0.0)) * (0.3 + 0.9 * max(dot(up, uSun), 0.0)) + glint;
    color = mix(color, water, wet);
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
