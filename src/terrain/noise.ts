/**
 * Deterministic value noise. Everything in the diorama that looks organic —
 * the relief inside a board, the scatter of trees, the wobble on a corner
 * height — comes from here, and all of it is a pure function of its inputs so
 * that a table rebuilds identically from the same seeds.
 */

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export const smooth = (t: number) => t * t * (3 - 2 * t)
export const clamp01 = (t: number) => Math.max(0, Math.min(1, t))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** A stable pseudo-random number in [0,1) from any three integers. */
export const rand = hash2

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const a = hash2(xi, yi, seed)
  const b = hash2(xi + 1, yi, seed)
  const c = hash2(xi, yi + 1, seed)
  const d = hash2(xi + 1, yi + 1, seed)
  const u = smooth(xf)
  const v = smooth(yf)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** Layered noise: broad shapes with finer detail laid over them. */
export function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let total = 0
  let amplitude = 1
  let frequency = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    total += valueNoise(x * frequency, y * frequency, seed + i * 1013) * amplitude
    norm += amplitude
    amplitude *= 0.5
    frequency *= 2.03
  }
  return total / norm
}

/** A small deterministic generator, for dealing hands and laying out towns. */
export function makeRng(seed: number) {
  let s = (seed | 0) || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0
    return ((s >>> 8) & 0xffffff) / 0x1000000
  }
}
