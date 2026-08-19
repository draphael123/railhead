/**
 * Turning a placed baseboard into something you can look at.
 *
 * The single most important decision in this file is that the boards have
 * *edges*. A continuous landscape that happens to be generated in chunks is
 * just a landscape; a landscape with visible plywood sides standing proud of a
 * tabletop is a model of a landscape, and that difference is the entire
 * presentation of the game. So every section gets a skirt dropped from its rim
 * down to a base, in a flat pale wood that reads as cut ply, and the seam
 * between two boards stays visible even though the terrain across it is
 * mathematically continuous.
 *
 * Colour is per-vertex and comes from height, slope and a little noise. There
 * are no textures anywhere in here: painted plaster and flocking do not have
 * fine detail at this scale, and vertex colour on a dense mesh reads more like
 * a model than any texture would.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  DoubleSide,
} from 'three'
import { PATCH, PATCH_SPACING, SEA_LEVEL, SECTION, type Placed } from '../terrain/table'
import { fbm } from '../terrain/noise'

/** How far the plywood skirt hangs below the lowest ground on a board. */
export const SKIRT = 22

/* ------------------------------------------------------------- the palette */

const GRASS = new Color('#7d9455')
const GRASS_DRY = new Color('#9aa55e')
const UPLAND = new Color('#6f7f4d')
const ROCK = new Color('#8c8579')
const SCREE = new Color('#a09a8d')
const SAND = new Color('#c2b189')
const RIVERBED = new Color('#6b7360')
const PLY = new Color('#c9a878')
const PLY_DARK = new Color('#a8875c')

const scratch = new Color()

/**
 * The colour of the ground at a point.
 *
 * Slope does most of the work: flat ground is pasture, anything steep enough
 * that you could not walk it is bare rock. That single rule is what makes the
 * ridges read as rock and the valleys as farmland without any authored data.
 */
function groundColour(height: number, slope: number, n: number, out: Color): Color {
  if (height <= SEA_LEVEL + 0.6) return out.copy(RIVERBED).lerp(SAND, n * 0.5)
  if (height < SEA_LEVEL + 2.4) return out.copy(SAND).lerp(GRASS, (height - SEA_LEVEL) / 3)

  const rock = Math.min(1, Math.max(0, (slope - 0.32) / 0.34))
  const dry = Math.min(1, Math.max(0, (height - 26) / 34))

  out.copy(GRASS).lerp(GRASS_DRY, n * 0.55)
  out.lerp(UPLAND, dry * 0.7)
  out.lerp(rock > 0.6 ? SCREE : ROCK, rock)
  // A touch of variation so large flat areas do not read as plastic.
  const v = 0.94 + n * 0.12
  return out.setRGB(out.r * v, out.g * v, out.b * v)
}

/* ---------------------------------------------------------------- the mesh */

export interface BoardMesh {
  group: Group
  /** Kept so the board can be lifted and dropped when it is placed. */
  surface: Mesh
  skirt: Mesh
}

/**
 * Build the terrain surface and its plywood skirt for one placed board.
 *
 * The surface is a full-resolution grid — 129² vertices, about 33 000
 * triangles. That is more than a top-down game would ever need, and it is here
 * because you can get down to eye level in the cab, where a coarser mesh shows
 * its facets in every cutting wall.
 */
export function buildBoard(placed: Placed): BoardMesh {
  const n = PATCH
  const { patch, col, row } = placed
  const originX = col * SECTION
  const originZ = row * SECTION

  /* --- the ground ---------------------------------------------------- */
  const count = n * n
  const positions = new Float32Array(count * 3)
  const colours = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)

  const at = (i: number, j: number) =>
    patch[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))]

  let lowest = Infinity
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      const h = patch[k]
      lowest = Math.min(lowest, h)

      positions[k * 3] = i * PATCH_SPACING
      positions[k * 3 + 1] = h
      positions[k * 3 + 2] = j * PATCH_SPACING

      // Central differences give a smooth normal without a second pass.
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * PATCH_SPACING)
      const dz = (at(i, j + 1) - at(i, j - 1)) / (2 * PATCH_SPACING)
      const len = Math.hypot(dx, 1, dz)
      normals[k * 3] = -dx / len
      normals[k * 3 + 1] = 1 / len
      normals[k * 3 + 2] = -dz / len

      const noise = fbm(i * 0.11, j * 0.11, placed.spec.seed + 5, 3)
      groundColour(h, Math.hypot(dx, dz), noise, scratch)
      colours[k * 3] = scratch.r
      colours[k * 3 + 1] = scratch.g
      colours[k * 3 + 2] = scratch.b
    }
  }

  const indices = new Uint32Array((n - 1) * (n - 1) * 6)
  let w = 0
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i
      const b = a + 1
      const c = a + n
      const d = c + 1
      indices[w++] = a
      indices[w++] = c
      indices[w++] = b
      indices[w++] = b
      indices[w++] = c
      indices[w++] = d
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('color', new BufferAttribute(colours, 3))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.computeBoundingSphere()

  const surface = new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0 }),
  )
  surface.castShadow = true
  surface.receiveShadow = true

  /* --- the plywood sides --------------------------------------------- */
  const base = lowest - SKIRT
  const skirt = buildSkirt(patch, base)

  const group = new Group()
  group.add(surface, skirt)
  group.position.set(originX, 0, originZ)
  return { group, surface, skirt }
}

/**
 * A wall dropped from all four rims of the board down to a flat base, plus a
 * cap across the bottom so the model is solid when you look at the table from
 * a low angle.
 */
function buildSkirt(patch: Float32Array, base: number): Mesh {
  const n = PATCH
  const s = PATCH_SPACING
  const positions: number[] = []
  const colours: number[] = []
  const indices: number[] = []

  const push = (x: number, y: number, z: number, top: boolean) => {
    positions.push(x, y, z)
    // A darker band at the bottom edge gives the ply a machined look and stops
    // the sides reading as one flat slab of colour.
    const c = top ? PLY : PLY_DARK
    colours.push(c.r, c.g, c.b)
    return positions.length / 3 - 1
  }

  /** One rim, walked in order, dropped to the base. */
  const wall = (pick: (t: number) => { x: number; z: number; h: number }, flip: boolean) => {
    const start = positions.length / 3
    for (let i = 0; i < n; i++) {
      const { x, z, h } = pick(i)
      push(x, h, z, true)
      push(x, base, z, false)
    }
    for (let i = 0; i < n - 1; i++) {
      const a = start + i * 2
      const b = a + 1
      const c = a + 2
      const d = a + 3
      if (flip) indices.push(a, b, c, b, d, c)
      else indices.push(a, c, b, b, c, d)
    }
  }

  wall((i) => ({ x: i * s, z: 0, h: patch[i] }), true)
  wall((i) => ({ x: i * s, z: (n - 1) * s, h: patch[(n - 1) * n + i] }), false)
  wall((j) => ({ x: 0, z: j * s, h: patch[j * n] }), false)
  wall((j) => ({ x: (n - 1) * s, z: j * s, h: patch[j * n + (n - 1)] }), true)

  // the base cap
  const c0 = push(0, base, 0, false)
  const c1 = push((n - 1) * s, base, 0, false)
  const c2 = push((n - 1) * s, base, (n - 1) * s, false)
  const c3 = push(0, base, (n - 1) * s, false)
  indices.push(c0, c1, c2, c0, c2, c3)

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()

  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0,
      side: DoubleSide,
    }),
  )
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}
