/**
 * The table: a diorama assembled from baseboard sections.
 *
 * The world is not generated and then revealed. It is *dealt*. You hold a hand
 * of baseboard sections — a river crossing, a shoulder of hill, a stretch of
 * open country — and you place them against what is already on the table.
 * Everything beyond the placed boards is bare tabletop.
 *
 * Two constraints shape this whole file, and they pull against each other:
 *
 *   1. Boards must be interchangeable, or there is no puzzle. A section has to
 *      be placeable in any slot whose neighbours it matches, which means its
 *      terrain cannot be baked at generation time — it has to be *fitted* to
 *      wherever it lands.
 *
 *   2. The ground must never move under track that already exists. The moment
 *      a player lays a line and then places a board that shifts the land under
 *      it, the game has broken its promise and the profiler's numbers become
 *      lies.
 *
 * Both are satisfied by freezing the boundary as it is determined. A section's
 * four corner heights are written into the table when it is placed; any later
 * neighbour adopts the frozen values rather than proposing its own. Each edge
 * curve is then built *from* its two corners, so two boards sharing an edge
 * derive an identical boundary without ever having to consult each other. The
 * interior is a Coons patch through those four curves, which interpolates the
 * boundary exactly — so the seam is continuous by construction rather than by
 * blending, and no amount of later placement can disturb it.
 */
import { fbm } from './noise'

/** Metres across one baseboard. About a metre and a half of real model. */
export const SECTION = 256
/** Samples per side of a section's patch, so 2 m between them. */
export const PATCH = 129
export const PATCH_SPACING = SECTION / (PATCH - 1)
/** Anything below this is water. */
export const SEA_LEVEL = 0

/* ------------------------------------------------------------------ bands */

/**
 * The three elevation bands a board can sit in.
 *
 * These are close together on purpose. A board is 256 m across, and a working
 * railway climbs about 2% — five metres in that distance. If the bands were a
 * realistic hill apart, no line could ever get from one to the next and the
 * placement puzzle would have no railway in it. So the *bands* are gentle and
 * the *features* inside them are dramatic: you climb gradually across the
 * table, and you go around the scenery.
 */
export const BANDS = { low: 3, mid: 17, high: 33 } as const
export type Band = keyof typeof BANDS

export const BAND_ORDER: Band[] = ['low', 'mid', 'high']
export const bandIndex = (b: Band) => BAND_ORDER.indexOf(b)

/** What runs across an edge. Two boards may only meet where these agree. */
export type Feature = 'plain' | 'river' | 'ridge'

/** Metres the river bed sits below the surrounding boundary. */
const RIVER_DEPTH = 14
/**
 * Metres the ridge stands above it.
 *
 * Nearly all the drama in the country comes from here rather than from the
 * bands or the interior noise, and that is deliberate. Relief spread evenly
 * over every board would have to stay gentle enough to lay track on, which
 * means gentle enough to look like nothing. Concentrating it into the boards
 * that are *supposed* to be obstacles buys a landscape with real shape in it
 * while leaving open country flat enough to be railway country.
 */
const RIDGE_HEIGHT = 46

export interface SectionSpec {
  id: string
  band: Band
  /** North, east, south, west — in that order, clockwise from the top. */
  edges: [Feature, Feature, Feature, Feature]
  seed: number
}

/** Rotate a section clockwise by `quarters`, which is how the player fits it. */
export function rotate(spec: SectionSpec, quarters: number): SectionSpec {
  const q = ((quarters % 4) + 4) % 4
  const e = spec.edges
  return { ...spec, edges: [e[(0 - q + 4) % 4], e[(1 - q + 4) % 4], e[(2 - q + 4) % 4], e[(3 - q + 4) % 4]] }
}

/* ------------------------------------------------------------- the table */

export interface Placed {
  spec: SectionSpec
  col: number
  row: number
  /** Heights, row-major PATCH², resolved against the table when placed. */
  patch: Float32Array
}

export interface Table {
  sections: Map<string, Placed>
  /** Frozen corner heights, keyed by lattice position. Never rewritten. */
  corners: Map<string, number>
  /** Frozen edge features, so a later neighbour must match what is there. */
  edges: Map<string, Feature>
}

export const key = (col: number, row: number) => `${col},${row}`
/** A horizontal edge sits above cell (col,row); a vertical edge to its left. */
const hEdgeKey = (col: number, row: number) => `h${col},${row}`
const vEdgeKey = (col: number, row: number) => `v${col},${row}`

export const emptyTable = (): Table => ({
  sections: new Map(),
  corners: new Map(),
  edges: new Map(),
})

/* -------------------------------------------------------------- placement */

export interface Fit {
  ok: boolean
  /** Why not, phrased for the player rather than the programmer. */
  reason?: string
  /** How well it sits: matching neighbours on more sides scores higher. */
  score: number
  /** Sides that touch an existing board and agree. */
  matched: number
  /** Sides that touch an existing board and do not. */
  clashed: number
  /**
   * The band this board will actually take, which is not always the one it
   * wants — see `clampBand`.
   */
  band: number
  /** True when the board had to be brought down to meet the ground beside it. */
  levelled: boolean
}

/**
 * The height a board will really sit at, given what it is being placed against.
 *
 * A board is only ever allowed one band of step away from the ground it
 * touches. Enforcing that as a *refusal* was a mistake that took a deadlocked
 * hand to notice: deal three highland boards beside a lowland coast and there
 * is no legal move anywhere on the table, and the run is simply over. So the
 * step is clamped instead of forbidden. A highland board laid against the
 * shore becomes upland — you get less climb than the card promised, which is a
 * disappointment rather than a dead end.
 */
function clampBand(table: Table, spec: SectionSpec, col: number, row: number) {
  const wanted = BANDS[spec.band]
  const step = BANDS.mid - BANDS.low
  let low = -Infinity
  let high = Infinity
  for (const k of cornerSlots(col, row)) {
    const frozen = table.corners.get(k)
    if (frozen === undefined) continue
    low = Math.max(low, frozen - step)
    high = Math.min(high, frozen + step)
  }
  if (!Number.isFinite(low) && !Number.isFinite(high)) return { band: wanted, levelled: false }
  const band = Math.max(low, Math.min(high, wanted))
  return { band, levelled: Math.abs(band - wanted) > 0.5 }
}

/**
 * Whether a section may go in a slot, and how good a fit it is.
 *
 * Anything touching the table may be placed. What varies is how well it sits:
 * an edge that meets its neighbour's feature counts, one that clashes does
 * not, and the score rewards satisfying several sides at once rather than
 * merely finding somewhere legal.
 *
 * A clashing edge is not a terrain problem. The frozen feature always wins
 * when the ground is built, so the seam stays continuous no matter what the
 * board advertised — you just do not get the river you were promised.
 */
export function fits(table: Table, spec: SectionSpec, col: number, row: number): Fit {
  const nothing = { score: 0, matched: 0, clashed: 0, band: BANDS[spec.band], levelled: false }
  if (table.sections.has(key(col, row))) {
    return { ok: false, reason: 'There is already a board there.', ...nothing }
  }
  if (table.sections.size > 0 && neighbours(table, col, row).length === 0) {
    return { ok: false, reason: 'Boards must join the ones already down.', ...nothing }
  }

  const sides = edgeSlots(col, row)
  let matched = 0
  let clashed = 0
  for (let i = 0; i < 4; i++) {
    const existing = table.edges.get(sides[i])
    if (existing === undefined) continue
    if (existing === spec.edges[i]) matched++
    else clashed++
  }

  const { band, levelled } = clampBand(table, spec, col, row)
  // Satisfying several sides at once is worth more than the sum of its parts;
  // that convexity is what makes a player fill pockets instead of sprawling,
  // and a compact country is one a railway can actually cross.
  const score = matched * matched + (levelled ? 0 : 1)
  return { ok: true, score, matched, clashed, band, levelled }
}

function neighbours(table: Table, col: number, row: number): Placed[] {
  const out: Placed[] = []
  for (const [dc, dr] of [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ]) {
    const n = table.sections.get(key(col + dc, row + dr))
    if (n) out.push(n)
  }
  return out
}

/** The four edge slots of a cell, in north-east-south-west order. */
const edgeSlots = (col: number, row: number) => [
  hEdgeKey(col, row),
  vEdgeKey(col + 1, row),
  hEdgeKey(col, row + 1),
  vEdgeKey(col, row),
]

/** The four corner slots of a cell, clockwise from north-west. */
const cornerSlots = (col: number, row: number) => [
  key(col, row),
  key(col + 1, row),
  key(col + 1, row + 1),
  key(col, row + 1),
]

/**
 * Put a board down, resolving and freezing whatever the table had not yet
 * decided, and build its patch to fit.
 */
export function place(table: Table, spec: SectionSpec, col: number, row: number): Table {
  const corners = new Map(table.corners)
  const edges = new Map(table.edges)

  // Take the band the slot will actually allow, not the one the card wanted.
  const mine = clampBand(table, spec, col, row).band
  const cs = cornerSlots(col, row)
  // Corners already decided by a neighbour win; the rest take this board's
  // band, nudged so the country does not read as a set of flat plateaux.
  const heights = cs.map((k, i) => {
    const frozen = corners.get(k)
    if (frozen !== undefined) return frozen
    const h = mine + (fbm(col * 3.7 + i * 1.3, row * 3.7 + i * 0.7, spec.seed, 2) - 0.5) * 7
    corners.set(k, h)
    return h
  })

  const sides = edgeSlots(col, row)
  spec.edges.forEach((f, i) => {
    if (!edges.has(sides[i])) edges.set(sides[i], f)
  })

  const patch = buildPatch(spec, heights as [number, number, number, number], [
    edges.get(sides[0])!,
    edges.get(sides[1])!,
    edges.get(sides[2])!,
    edges.get(sides[3])!,
  ])

  const sections = new Map(table.sections)
  sections.set(key(col, row), { spec, col, row, patch })
  return { sections, corners, edges }
}

/* ------------------------------------------------------------- the patch */

/**
 * The shape a feature cuts into an edge, as a function of position along it.
 * Zero at both ends, so it never disturbs the corners the neighbours share.
 */
function featureShape(feature: Feature, t: number): number {
  const bell = Math.sin(Math.PI * t) ** 2
  if (feature === 'river') return -RIVER_DEPTH * Math.exp(-((t - 0.5) ** 2) / (2 * 0.11 ** 2))
  if (feature === 'ridge') return RIDGE_HEIGHT * bell
  return 0
}

/**
 * One boundary curve: a straight ramp between the two frozen corners with the
 * edge's feature cut into it.
 *
 * Both boards sharing this edge run exactly this calculation from exactly the
 * same inputs, which is the entire reason the seams line up.
 */
function edgeCurve(a: number, b: number, feature: Feature, n: number): Float32Array {
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    out[i] = a + (b - a) * t + featureShape(feature, t)
  }
  return out
}

/**
 * A Coons patch through the four boundary curves, plus interior noise that
 * dies away to nothing at the edges.
 *
 * The Coons construction is the useful bit: it interpolates all four
 * boundaries *exactly*, so the patch meets its neighbours perfectly however
 * odd the interior turns out. That is what lets the terrain be dramatic in the
 * middle of a board and still be seamless at its rim.
 */
export function buildPatch(
  spec: SectionSpec,
  corners: [number, number, number, number],
  features: [Feature, Feature, Feature, Feature],
): Float32Array {
  const n = PATCH
  const [nw, ne, se, sw] = corners
  const north = edgeCurve(nw, ne, features[0], n)
  const east = edgeCurve(ne, se, features[1], n)
  const south = edgeCurve(sw, se, features[2], n)
  const west = edgeCurve(nw, sw, features[3], n)

  const out = new Float32Array(n * n)
  for (let j = 0; j < n; j++) {
    const v = j / (n - 1)
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1)

      // Coons: the two ruled surfaces, less the bilinear corner patch.
      const ruledU = (1 - v) * north[i] + v * south[i]
      const ruledV = (1 - u) * west[j] + u * east[j]
      const bilinear =
        (1 - u) * (1 - v) * nw + u * (1 - v) * ne + u * v * se + (1 - u) * v * sw
      let h = ruledU + ruledV - bilinear

      // Interior relief, faded out at the rim so the boundary stays exact.
      //
      // Amplitude up, frequency down. A big smooth landform reads as far more
      // dramatic than a small sharp one and is *gentler* underfoot, which is
      // the only way to get country worth looking at that a train can still
      // cross. Raising the frequency instead would turn every board into
      // corrugations no gradient could follow.
      const damp = Math.sin(Math.PI * u) ** 1.6 * Math.sin(Math.PI * v) ** 1.6
      const hills = fbm(u * 2.0 + spec.seed * 0.13, v * 2.0 + spec.seed * 0.29, spec.seed, 4)
      const fine = fbm(u * 8.5, v * 8.5, spec.seed + 61, 3)
      h += damp * ((hills - 0.5) * 26 + (fine - 0.5) * 5)

      out[j * n + i] = h
    }
  }
  return out
}

/* ----------------------------------------------------------- earthworks */

/**
 * Cut and fill the land to carry a line.
 *
 * Without this the profiler is charging for work that never happens. It prices
 * a cutting, the player pays for a cutting, and then the track is laid *inside
 * solid ground* — which is invisible from above and, the first time you drop
 * into the cab, puts the camera underneath the hill. Earthworks you are billed
 * for have to exist.
 *
 * This is the one thing allowed to move ground that is already on the table,
 * and the exception is principled: the promise was that *placing a board*
 * never disturbs what is already built, because the player cannot see it
 * coming. Digging a cutting is the player's own deliberate act, and them
 * seeing it happen is the entire point.
 *
 * Bridged and bored lengths are skipped. A viaduct stands over the ground
 * rather than filling it, and a tunnel leaves the hill above it alone.
 */
export function reshapeForLine(
  table: Table,
  points: Array<[number, number, number]>,
  skip: boolean[],
  halfWidth = 5,
  batter = 11,
): Set<string> {
  const touched = new Set<string>()
  const reach = halfWidth + batter

  for (let i = 0; i < points.length - 1; i++) {
    if (skip[i]) continue
    const a = points[i]
    const b = points[i + 1]
    const run = Math.hypot(b[0] - a[0], b[2] - a[2])
    const steps = Math.max(1, Math.ceil(run / 2))

    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const x = a[0] + (b[0] - a[0]) * t
      const z = a[2] + (b[2] - a[2]) * t
      const railY = a[1] + (b[1] - a[1]) * t

      // Every patch sample within reach of this point on the line.
      const minC = Math.floor((x - reach) / SECTION)
      const maxC = Math.floor((x + reach) / SECTION)
      const minR = Math.floor((z - reach) / SECTION)
      const maxR = Math.floor((z + reach) / SECTION)

      for (let c = minC; c <= maxC; c++) {
        for (let r = minR; r <= maxR; r++) {
          const placed = table.sections.get(key(c, r))
          if (!placed) continue

          const i0 = Math.max(0, Math.floor((x - reach - c * SECTION) / PATCH_SPACING))
          const i1 = Math.min(PATCH - 1, Math.ceil((x + reach - c * SECTION) / PATCH_SPACING))
          const j0 = Math.max(0, Math.floor((z - reach - r * SECTION) / PATCH_SPACING))
          const j1 = Math.min(PATCH - 1, Math.ceil((z + reach - r * SECTION) / PATCH_SPACING))

          for (let j = j0; j <= j1; j++) {
            for (let ii = i0; ii <= i1; ii++) {
              const px = c * SECTION + ii * PATCH_SPACING
              const pz = r * SECTION + j * PATCH_SPACING
              const d = Math.hypot(px - x, pz - z)
              if (d > reach) continue

              const index = j * PATCH + ii
              const ground = placed.patch[index]
              // Flat formation out to halfWidth, then batter back to the
              // hillside. Squared easing keeps the toe of the slope soft
              // rather than leaving a crease you can see from the table.
              const w = d <= halfWidth ? 1 : 1 - ((d - halfWidth) / batter) ** 2
              if (w <= 0) continue

              const wanted = railY - 0.55 // formation sits just under the rail
              const next = ground + (wanted - ground) * w
              // Only ever move ground *towards* the formation, so overlapping
              // passes of the same line cannot pump the land up and down.
              if (Math.abs(next - wanted) < Math.abs(ground - wanted)) {
                placed.patch[index] = next
                touched.add(key(c, r))
              }
            }
          }
        }
      }
    }
  }
  return touched
}

/* ------------------------------------------------------------- sampling */

/**
 * World coordinates put the origin at the north-west corner of cell (0,0), so
 * a cell's world extent is simply col·SECTION to (col+1)·SECTION.
 */
export const cellOf = (x: number, z: number) => ({
  col: Math.floor(x / SECTION),
  row: Math.floor(z / SECTION),
})

/** True where a board has actually been placed — elsewhere is bare table. */
export function hasGround(table: Table, x: number, z: number): boolean {
  const { col, row } = cellOf(x, z)
  return table.sections.has(key(col, row))
}

/**
 * Ground height anywhere on the table, interpolated.
 *
 * Keeps the same shape as the old single-region sampler on purpose: the
 * profiler and the physics were written against `heightAt(x, z)` and neither
 * of them should ever have to learn that the world is made of boards.
 */
export function heightAt(table: Table, x: number, z: number): number {
  const col = Math.floor(x / SECTION)
  const row = Math.floor(z / SECTION)
  const placed = table.sections.get(key(col, row))
  if (!placed) return SEA_LEVEL - 4

  const lx = (x - col * SECTION) / PATCH_SPACING
  const lz = (z - row * SECTION) / PATCH_SPACING
  const i = Math.max(0, Math.min(PATCH - 2, Math.floor(lx)))
  const j = Math.max(0, Math.min(PATCH - 2, Math.floor(lz)))
  const fx = Math.max(0, Math.min(1, lx - i))
  const fz = Math.max(0, Math.min(1, lz - j))

  const p = placed.patch
  const a = p[j * PATCH + i]
  const b = p[j * PATCH + i + 1]
  const c = p[(j + 1) * PATCH + i]
  const d = p[(j + 1) * PATCH + i + 1]
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz
}

export function slopeAt(table: Table, x: number, z: number): number {
  const d = PATCH_SPACING
  const dx = (heightAt(table, x + d, z) - heightAt(table, x - d, z)) / (2 * d)
  const dz = (heightAt(table, x, z + d) - heightAt(table, x, z - d)) / (2 * d)
  return Math.hypot(dx, dz)
}

export const isWater = (table: Table, x: number, z: number) =>
  hasGround(table, x, z) && heightAt(table, x, z) <= SEA_LEVEL

/** Every slot a board could legally go in, for highlighting the table. */
export function openSlots(table: Table, spec: SectionSpec): Array<{ col: number; row: number; fit: Fit }> {
  if (table.sections.size === 0) return [{ col: 0, row: 0, fit: fits(table, spec, 0, 0) }]
  const candidates = new Set<string>()
  for (const placed of table.sections.values()) {
    for (const [dc, dr] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]) {
      const c = placed.col + dc
      const r = placed.row + dr
      if (!table.sections.has(key(c, r))) candidates.add(key(c, r))
    }
  }
  const out: Array<{ col: number; row: number; fit: Fit }> = []
  for (const k of candidates) {
    const [c, r] = k.split(',').map(Number)
    const fit = fits(table, spec, c, r)
    if (fit.ok) out.push({ col: c, row: r, fit })
  }
  return out
}

/** Bounds of the placed table in world metres, for framing the camera. */
export function tableBounds(table: Table) {
  if (table.sections.size === 0) return { minX: 0, minZ: 0, maxX: SECTION, maxZ: SECTION }
  let minC = Infinity
  let minR = Infinity
  let maxC = -Infinity
  let maxR = -Infinity
  for (const p of table.sections.values()) {
    minC = Math.min(minC, p.col)
    minR = Math.min(minR, p.row)
    maxC = Math.max(maxC, p.col)
    maxR = Math.max(maxR, p.row)
  }
  return {
    minX: minC * SECTION,
    minZ: minR * SECTION,
    maxX: (maxC + 1) * SECTION,
    maxZ: (maxR + 1) * SECTION,
  }
}
