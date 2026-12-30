const common = /* glsl */ `
precision highp float;
precision highp int;
precision highp isampler2D;
#define PI 3.141592653589793

uniform isampler2D uHeights;
uniform vec2 uGrid;
uniform float uExaggeration;
uniform float uRadiusM;

float texel(ivec2 p) {
  ivec2 g = ivec2(uGrid);
  p.x = (p.x + g.x) % g.x;
  p.y = clamp(p.y, 0, g.y - 1);
  return float(texelFetch(uHeights, p, 0).r);
}

// Must match Heightmap.sample() so hover readings agree with the picture.
float heightAt(vec2 ll) {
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
in vec3 position; // xy: place in chunk 0..1, z: 1 on the skirt
in vec4 aChunk;   // west, south, size, level
out vec2 vLonLat;

void main() {
  vLonLat = aChunk.xy + position.xy * aChunk.z;
  float r = 1.0 + heightAt(vLonLat) * uExaggeration / uRadiusM;
  // Skirts hang below chunk edges and hide gaps between detail levels.
  r -= position.z * aChunk.z * 0.02;
  float c = cos(vLonLat.y);
  vec3 p = r * vec3(c * cos(vLonLat.x), sin(vLonLat.y), -c * sin(vLonLat.x));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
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
in vec2 vLonLat;
out vec4 outColor;

${ramp('elevationColor', ELEVATION_STOPS)}
${ramp('surfaceColor', SURFACE_STOPS)}

void main() {
  float lon = vLonLat.x, lat = vLonLat.y;
  float c = max(cos(lat), 0.01);
  // Measure slope over at least one data cell, and at least one screen pixel.
  float d = max(PI / uGrid.y, fwidth(lat));
  float dLon = d / c;
  float dE = heightAt(vec2(lon + dLon, lat)) - heightAt(vec2(lon - dLon, lat));
  float dN = heightAt(vec2(lon, lat + d)) - heightAt(vec2(lon, lat - d));
  vec2 slope = vec2(dE, dN) / (2.0 * d * uRadiusM);

  vec3 up = vec3(cos(lat) * cos(lon), sin(lat), -cos(lat) * sin(lon));
  vec3 east = vec3(-sin(lon), 0.0, -cos(lon));
  vec3 north = cross(up, east);
  // Real slopes are gentle, so shading is always strengthened a little.
  vec2 s = slope * max(uExaggeration, 6.0);
  vec3 n = normalize(up - east * s.x - north * s.y);

  float h = heightAt(vLonLat);
  vec3 color = mix(surfaceColor(h), elevationColor(h), uElevationColors);
  float light = 0.22 + 1.0 * max(dot(n, uSun), 0.0);
  outColor = vec4(color * light, 1.0);
}
`
