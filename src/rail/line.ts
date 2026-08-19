/**
 * Surveying a length of line.
 *
 * Little Lines' rail solver clamped every profile to a 4% ruling gradient and
 * *refused* anything it could not fit. That is right for a game where the
 * railway is an abstraction. It is exactly wrong here, because refusing the
 * player is how you stop them ever making the mistake the game is about.
 *
 * So this module never says no. It says what a line will cost, in four
 * currencies that trade against each other, and lets you choose badly:
 *
 *   money      earthworks, bridges and tunnels, paid once
 *   distance   a longer way round, paid on every trip in time
 *   gradient   paid on every trip forever, in tractive effort and steam
 *   curvature  paid in speed restrictions and a little extra drag
 *
 * The one line the game does draw is structural: past `LIMIT_GRADE` the wheels
 * have nothing to bite on and you are building a rack railway, not a railway.
 * That is a fact about adhesion, not a design opinion, so it is allowed to be
 * a hard stop.
 */
import { hasGround, heightAt, isWater, type Table } from '../terrain/table'
import type { TrackQuery } from '../sim/locomotive'

export type Vec3 = [number, number, number]

/** Beyond this no adhesion railway works at all. */
export const LIMIT_GRADE = 0.07
/** What a well-built line of this era aims at, and what the tools default to. */
export const EASY_GRADE = 0.02
/** Metres between sampled points along a line. */
export const SAMPLE_SPACING = 10
/** How close a new end has to land to join onto existing track. */
export const SNAP_RADIUS = 60
/** Above this much clearance the track is on a viaduct rather than a bank. */
export const DECK_CLEARANCE = 4
/** Below this much cover the line is in a cutting; deeper and you bore it. */
export const TUNNEL_DEPTH = 17
/** Formation width, metres, for turning depth of cut into a volume of spoil. */
export const FORMATION_WIDTH = 7.5

/* -------------------------------------------------------------- the money */

export const COST = {
  /** Per metre of plain line on the level: rail, sleepers, ballast, labour. */
  track: 46,
  /** Per cubic metre moved, either direction. */
  earthworks: 5.2,
  /** Per metre of viaduct deck. */
  bridge: 780,
  /** Per metre bored. The reason you look for a pass first. */
  tunnel: 2600,
}

/* ------------------------------------------------------------- the graph */

export interface RailNode {
  id: string
  x: number
  z: number
  y: number
}

export interface RailEdge extends LineSurvey {
  id: string
  a: string
  b: string
}

export interface RailNetwork {
  nodes: Record<string, RailNode>
  edges: RailEdge[]
}

export const emptyNetwork = (): RailNetwork => ({ nodes: {}, edges: [] })

/* ------------------------------------------------------------ the survey */

export interface LineSurvey {
  /** Centre line in world space, already profiled. */
  points: Vec3[]
  /** The plan alone, so the line can be re-profiled later. */
  plan: Array<{ x: number; z: number }>
  /** Ground level under each sample, for drawing cut and fill. */
  ground: number[]
  /** Metres of line, measured along the rail rather than across the map. */
  length: number
  /**
   * The gradient that governs what a train can haul over this line: the
   * steepest average over any continuous 200 m. Averaging matters — a single
   * ten-metre step at 6% between two easy lengths is a surveying artefact, not
   * a bank, and quoting it would make every line look impossible.
   */
  rulingGrade: number
  /** The steepest single step, which is what a short sharp pitch shows up as. */
  maxGrade: number
  /** Tightest curve on the line, in metres. Infinity on dead straight track. */
  minRadius: number
  /** Cubic metres out of the ground and into embankments. */
  cut: number
  fill: number
  /** Metres carried on structure, and metres bored. */
  bridged: number
  tunnelled: number
  cost: number
}

export interface SurveyOptions {
  /**
   * Try to hold the profile to this gradient. The solver gets as close as the
   * ground and the pinned ends allow and then reports what it actually
   * achieved — it does not fail.
   */
  targetGrade?: number
  /** Carry the line this far above the ground, or below it if negative. */
  lift?: number
  /** Heights the ends are nailed to, where they join existing track. */
  pins?: [number | null, number | null]
  /** Direction the line must leave the start along, to continue existing track. */
  tangent?: { x: number; z: number } | null
}

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(bx - ax, bz - az)

/* ---------------------------------------------------------------- geometry */

/** A cubic Bézier, so a line can leave a junction along the existing track. */
export function bezier(
  a: { x: number; z: number },
  b: { x: number; z: number },
  tangent: { x: number; z: number } | null,
  samples: number,
): Array<{ x: number; z: number }> {
  const span = dist(a.x, a.z, b.x, b.z)
  const pull = span * 0.36
  const dirx = (b.x - a.x) / (span || 1)
  const dirz = (b.z - a.z) / (span || 1)
  const t = tangent ?? { x: dirx, z: dirz }
  const c1 = { x: a.x + t.x * pull, z: a.z + t.z * pull }
  const c2 = { x: b.x - dirx * pull * 0.55, z: b.z - dirz * pull * 0.55 }

  const out: Array<{ x: number; z: number }> = []
  for (let i = 0; i <= samples; i++) {
    const s = i / samples
    const u = 1 - s
    out.push({
      x: u * u * u * a.x + 3 * u * u * s * c1.x + 3 * u * s * s * c2.x + s * s * s * b.x,
      z: u * u * u * a.z + 3 * u * u * s * c1.z + 3 * u * s * s * c2.z + s * s * s * b.z,
    })
  }
  return out
}

/**
 * Radius of the circle through three consecutive points.
 *
 * Menelaus' formula: R = abc / 4A. Collinear points give zero area and
 * therefore infinite radius, which is the answer we want for straight track
 * rather than a division to guard against.
 */
export function radiusThrough(
  p: { x: number; z: number },
  q: { x: number; z: number },
  r: { x: number; z: number },
): number {
  const a = dist(p.x, p.z, q.x, q.z)
  const b = dist(q.x, q.z, r.x, r.z)
  const c = dist(p.x, p.z, r.x, r.z)
  const area = Math.abs((q.x - p.x) * (r.z - p.z) - (r.x - p.x) * (q.z - p.z)) / 2
  if (area < 1e-9) return Infinity
  return (a * b * c) / (4 * area)
}

/* ---------------------------------------------------------------- profile */

export interface ProfileResult {
  heights: number[]
  /** The gradient the solver actually managed to hold to. */
  achieved: number
}

/**
 * Turn ground heights into a profile a train could work.
 *
 * Real railways do not follow the ground: they cut through the high bits and
 * are carried over the low ones. The ground is eased first, then swept
 * forwards and backwards clamping every step to an allowance until it settles.
 *
 * Where the ends are pinned and the requested gradient cannot join them, the
 * limit is *relaxed* rather than the line refused — doubling towards the
 * structural limit until a profile exists. The returned `achieved` is what the
 * player is then told they have built, and what their locomotive will have to
 * live with.
 */
export function solveProfile(
  ground: number[],
  steps: number[],
  pins: [number | null, number | null],
  targetGrade = EASY_GRADE,
): ProfileResult {
  const n = ground.length
  if (n === 0) return { heights: [], achieved: 0 }
  if (n === 1) return { heights: [pins[0] ?? pins[1] ?? ground[0]], achieved: 0 }

  const [pinStart, pinEnd] = pins
  const run = steps.reduce((a, b) => a + b, 0)

  // The least gradient that could possibly join two pinned ends over this
  // distance. Below it no profile exists at any amount of effort.
  const needed =
    pinStart !== null && pinEnd !== null && run > 0 ? Math.abs(pinEnd - pinStart) / run : 0

  let limit = Math.max(targetGrade, needed * 1.02)
  limit = Math.min(limit, LIMIT_GRADE)

  const attempt = (grade: number): number[] => {
    const out = [...ground]
    // Just enough easing to take the sampling noise off the ground line. It is
    // tempting to smooth harder — but every pass here lifts the profile off
    // the ground in the hollows, and clearance is charged as viaduct. Smooth
    // eight times and even a 5% line floats over the whole valley on a deck it
    // never needed, which quietly destroys the trade the player is supposed to
    // be making. Let the gradient clamp below do the shaping instead.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < n - 1; i++) out[i] = out[i] * 0.5 + (out[i - 1] + out[i + 1]) * 0.25
    }
    if (pinStart !== null) out[0] = pinStart
    if (pinEnd !== null) out[n - 1] = pinEnd

    const pinned = (i: number) =>
      (i === 0 && pinStart !== null) || (i === n - 1 && pinEnd !== null)
    const clampTo = (i: number, anchor: number, allowance: number) => {
      if (pinned(i)) return
      out[i] = Math.max(anchor - allowance, Math.min(anchor + allowance, out[i]))
    }

    for (let pass = 0; pass < 90; pass++) {
      let worst = 0
      for (let i = 1; i < n; i++) clampTo(i, out[i - 1], grade * steps[i - 1])
      for (let i = n - 2; i >= 0; i--) clampTo(i, out[i + 1], grade * steps[i])
      for (let i = 1; i < n; i++) {
        worst = Math.max(worst, Math.abs(out[i] - out[i - 1]) - grade * steps[i - 1])
      }
      if (worst < 1e-9) break
    }
    return out
  }

  const worstStep = (h: number[]) => {
    let worst = 0
    for (let i = 1; i < n; i++) {
      if (steps[i - 1] > 0) worst = Math.max(worst, Math.abs(h[i] - h[i - 1]) / steps[i - 1])
    }
    return worst
  }

  let heights = attempt(limit)
  // If the pins have forced the profile past what was asked for, ease the
  // limit up until the sweeps converge instead of declaring the line unbuildable.
  for (let tries = 0; tries < 14 && worstStep(heights) > limit * 1.02; tries++) {
    limit = Math.min(LIMIT_GRADE, limit * 1.25)
    heights = attempt(limit)
    if (limit >= LIMIT_GRADE) break
  }

  return { heights, achieved: worstStep(heights) }
}

/* --------------------------------------------------------------- the survey */

/**
 * Survey a line between two points and price it, without committing anything.
 * The build UI shows this live while you drag; committing simply keeps it.
 */
export function surveyLine(
  table: Table,
  from: { x: number; z: number },
  to: { x: number; z: number },
  options: SurveyOptions = {},
): LineSurvey | null {
  const span = dist(from.x, from.z, to.x, to.z)
  if (span < 30) return null

  const samples = Math.max(4, Math.round(span / SAMPLE_SPACING))
  const plan = bezier(from, to, options.tangent ?? null, samples)

  // You can only build on boards that are actually on the table. This is the
  // diorama's version of a map edge, and it is the reason the placement puzzle
  // and the railway are the same game rather than two games in a trenchcoat:
  // to build further you must first have somewhere to build.
  if (plan.some((p) => !hasGround(table, p.x, p.z))) return null

  const steps: number[] = []
  for (let i = 1; i < plan.length; i++) {
    steps.push(dist(plan[i - 1].x, plan[i - 1].z, plan[i].x, plan[i].z))
  }

  const lift = options.lift ?? 0
  const ground = plan.map((p) => heightAt(table,p.x, p.z))
  const wanted = ground.map((g) => g + lift)
  const { heights } = solveProfile(
    wanted,
    steps,
    options.pins ?? [null, null],
    options.targetGrade ?? EASY_GRADE,
  )

  const points: Vec3[] = plan.map((p, i) => [p.x, heights[i], p.z])

  /* --- what it costs to put there ------------------------------------- */
  let cut = 0
  let fill = 0
  let bridged = 0
  let tunnelled = 0
  for (let i = 0; i < plan.length; i++) {
    const run = (steps[i - 1] ?? steps[0] ?? 0) / 2 + (steps[i] ?? 0) / 2
    const clearance = heights[i] - ground[i]
    const overWater = isWater(table,plan[i].x, plan[i].z)

    if (clearance > DECK_CLEARANCE || overWater) {
      // Carried on structure: no spoil, but a deck to pay for.
      bridged += run
    } else if (clearance < -TUNNEL_DEPTH) {
      // Too deep to open out — bore it.
      tunnelled += run
    } else if (clearance < 0) {
      // A cutting. Sides batter out at roughly 1:1, so the section is a
      // trapezium rather than a rectangle and deep cuttings get expensive fast.
      const d = -clearance
      cut += (FORMATION_WIDTH + d) * d * run
    } else {
      const d = clearance
      fill += (FORMATION_WIDTH + d * 1.5) * d * run
    }
  }

  /* --- how it will drive ------------------------------------------------ */
  let length = 0
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
      points[i][2] - points[i - 1][2],
    )
  }

  let maxGrade = 0
  for (let i = 1; i < points.length; i++) {
    if (steps[i - 1] > 0) {
      maxGrade = Math.max(maxGrade, Math.abs(heights[i] - heights[i - 1]) / steps[i - 1])
    }
  }

  let minRadius = Infinity
  for (let i = 1; i < plan.length - 1; i++) {
    minRadius = Math.min(minRadius, radiusThrough(plan[i - 1], plan[i], plan[i + 1]))
  }

  const cost =
    length * COST.track +
    (cut + fill) * COST.earthworks +
    bridged * COST.bridge +
    tunnelled * COST.tunnel

  return {
    points,
    plan,
    ground,
    length,
    rulingGrade: rulingOver(heights, steps, 200),
    maxGrade,
    minRadius,
    cut,
    fill,
    bridged,
    tunnelled,
    cost: Math.round(cost),
  }
}

/**
 * The steepest average gradient over any continuous window of the line.
 *
 * This, not the worst single step, is what decides whether a train gets over.
 * A locomotive has momentum: it will take a short sharp pitch at a run and
 * barely notice, and then be defeated by a gentler bank that goes on for a
 * kilometre. Quoting the window average is the honest number.
 */
export function rulingOver(heights: number[], steps: number[], window: number): number {
  const n = heights.length
  if (n < 2) return 0
  let worst = 0
  for (let i = 0; i < n - 1; i++) {
    let run = 0
    for (let j = i; j < n - 1; j++) {
      run += steps[j]
      if (run >= window || j === n - 2) {
        if (run > 0) worst = Math.max(worst, Math.abs(heights[j + 1] - heights[i]) / run)
        if (run >= window) break
      }
    }
  }
  return worst
}

/* ------------------------------------------------------------- the route */

/**
 * A survey, presented as something the physics can drive along.
 *
 * The sim knows nothing about Béziers or heightfields — it asks for a gradient
 * and a curvature at a distance, and this is what answers. Curvature is read
 * from the plan and cached, because it is wanted 120 times a second.
 */
export function routeOf(survey: LineSurvey): TrackQuery & { pointAt(s: number): Vec3 } {
  const { points, plan } = survey
  const cumulative: number[] = [0]
  for (let i = 1; i < points.length; i++) {
    cumulative.push(
      cumulative[i - 1] +
        Math.hypot(points[i][0] - points[i - 1][0], points[i][2] - points[i - 1][2]),
    )
  }
  const total = cumulative[cumulative.length - 1]

  const curvature = points.map((_, i) => {
    if (i === 0 || i >= plan.length - 1) return 0
    const r = radiusThrough(plan[i - 1], plan[i], plan[i + 1])
    return Number.isFinite(r) && r > 1 ? 1 / r : 0
  })

  /** Index of the segment containing a distance, by binary search. */
  const segmentAt = (s: number) => {
    let lo = 0
    let hi = cumulative.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (cumulative[mid] <= s) lo = mid
      else hi = mid
    }
    return lo
  }

  return {
    length: total,
    gradeAt(s) {
      const i = segmentAt(Math.max(0, Math.min(total, s)))
      const run = cumulative[i + 1] - cumulative[i]
      if (!run) return 0
      return (points[i + 1][1] - points[i][1]) / run
    },
    curvatureAt(s) {
      return curvature[segmentAt(Math.max(0, Math.min(total, s)))] ?? 0
    },
    pointAt(s) {
      const clamped = Math.max(0, Math.min(total, s))
      const i = segmentAt(clamped)
      const run = cumulative[i + 1] - cumulative[i]
      const t = run > 0 ? (clamped - cumulative[i]) / run : 0
      const a = points[i]
      const b = points[i + 1] ?? a
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    },
  }
}

/* ------------------------------------------------------------ the network */

let seq = 0
const nextId = (p: string) => `${p}${(seq++).toString(36)}`

export function snapNode(network: RailNetwork, x: number, z: number): RailNode | null {
  let best: RailNode | null = null
  let bestD = SNAP_RADIUS
  for (const node of Object.values(network.nodes)) {
    const d = dist(node.x, node.z, x, z)
    if (d < bestD) {
      best = node
      bestD = d
    }
  }
  return best
}

/** The direction track already runs at a node, so a new line can continue it. */
export function tangentAt(network: RailNetwork, nodeId: string): { x: number; z: number } | null {
  const node = network.nodes[nodeId]
  if (!node) return null
  for (const edge of network.edges) {
    const pts = edge.points
    if (pts.length < 2) continue
    if (edge.a === nodeId) {
      const p = pts[1]
      const d = Math.hypot(p[0] - node.x, p[2] - node.z) || 1
      return { x: (node.x - p[0]) / d, z: (node.z - p[2]) / d }
    }
    if (edge.b === nodeId) {
      const p = pts[pts.length - 2]
      const d = Math.hypot(p[0] - node.x, p[2] - node.z) || 1
      return { x: (node.x - p[0]) / d, z: (node.z - p[2]) / d }
    }
  }
  return null
}

export function addLine(
  network: RailNetwork,
  survey: LineSurvey,
  ends: { a?: string; b?: string } = {},
): RailNetwork {
  const nodes = { ...network.nodes }
  const first = survey.points[0]
  const last = survey.points[survey.points.length - 1]

  const aId = ends.a ?? nextId('n')
  if (!nodes[aId]) nodes[aId] = { id: aId, x: first[0], y: first[1], z: first[2] }
  const bId = ends.b ?? nextId('n')
  if (!nodes[bId]) nodes[bId] = { id: bId, x: last[0], y: last[1], z: last[2] }

  return { nodes, edges: [...network.edges, { ...survey, id: nextId('e'), a: aId, b: bId }] }
}

export const totalLength = (n: RailNetwork) => n.edges.reduce((a, e) => a + e.length, 0)
export const totalCost = (n: RailNetwork) => n.edges.reduce((a, e) => a + e.cost, 0)

/**
 * Walk the network from a node, longest-first, to get one continuous run for a
 * train to work over. Junctions are left for later: this takes the longest
 * path it can find, which is all the vertical slice needs.
 */
export function longestRun(network: RailNetwork, fromNode: string): RailEdge[] {
  const byNode = new Map<string, RailEdge[]>()
  for (const e of network.edges) {
    for (const id of [e.a, e.b]) {
      if (!byNode.has(id)) byNode.set(id, [])
      byNode.get(id)!.push(e)
    }
  }

  let best: RailEdge[] = []
  const walk = (node: string, used: Set<string>, path: RailEdge[]) => {
    if (path.length > best.length) best = [...path]
    for (const edge of byNode.get(node) ?? []) {
      if (used.has(edge.id)) continue
      used.add(edge.id)
      walk(edge.a === node ? edge.b : edge.a, used, [...path, edge])
      used.delete(edge.id)
    }
  }
  walk(fromNode, new Set(), [])
  return best
}

/** Stitch a run of edges into one survey the train can drive end to end. */
export function joinRun(run: RailEdge[], fromNode: string): LineSurvey | null {
  if (run.length === 0) return null
  const points: Vec3[] = []
  const plan: Array<{ x: number; z: number }> = []
  const ground: number[] = []
  let node = fromNode

  for (const edge of run) {
    const forward = edge.a === node
    const p = forward ? edge.points : [...edge.points].reverse()
    const q = forward ? edge.plan : [...edge.plan].reverse()
    const g = forward ? edge.ground : [...edge.ground].reverse()
    const skip = points.length > 0 ? 1 : 0
    points.push(...p.slice(skip))
    plan.push(...q.slice(skip))
    ground.push(...g.slice(skip))
    node = forward ? edge.b : edge.a
  }

  const steps: number[] = []
  for (let i = 1; i < plan.length; i++) {
    steps.push(dist(plan[i - 1].x, plan[i - 1].z, plan[i].x, plan[i].z))
  }
  const heights = points.map((p) => p[1])
  let length = 0
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
      points[i][2] - points[i - 1][2],
    )
  }

  return {
    points,
    plan,
    ground,
    length,
    rulingGrade: rulingOver(heights, steps, 200),
    maxGrade: run.reduce((a, e) => Math.max(a, e.maxGrade), 0),
    minRadius: run.reduce((a, e) => Math.min(a, e.minRadius), Infinity),
    cut: run.reduce((a, e) => a + e.cut, 0),
    fill: run.reduce((a, e) => a + e.fill, 0),
    bridged: run.reduce((a, e) => a + e.bridged, 0),
    tunnelled: run.reduce((a, e) => a + e.tunnelled, 0),
    cost: run.reduce((a, e) => a + e.cost, 0),
  }
}
