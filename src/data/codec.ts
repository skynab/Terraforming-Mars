/**
 * Compact heightmap encoding shared by the build script and the browser.
 * Each row is delta-encoded, then the low and high bytes are stored as separate
 * planes. Both steps make the later gzip pass much more effective.
 */
export function encodeHeights(heights: Int16Array, width: number): Uint8Array {
  const n = heights.length
  const out = new Uint8Array(n * 2)
  for (let i = 0; i < n; i++) {
    const delta = i % width === 0 ? heights[i] : heights[i] - heights[i - 1]
    out[i] = delta & 0xff
    out[n + i] = (delta >> 8) & 0xff
  }
  return out
}

export function decodeHeights(bytes: Uint8Array, width: number): Int16Array {
  const n = bytes.length / 2
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    const delta = bytes[i] | (bytes[n + i] << 8)
    // Int16Array assignment wraps, which undoes any overflow in the delta.
    out[i] = i % width === 0 ? delta : out[i - 1] + delta
  }
  return out
}
