/**
 * The country arranges itself around the railway.
 *
 * You never place a house. Boards arrive with sites on them — a bend in a
 * river, a sheltered hollow — and those sites stay hamlets forever unless a
 * line reaches them. A place served by rail grows; a place served by rail that
 * is also *connected to somewhere else* grows properly, because the point of a
 * railway is not that it arrives but that it goes on somewhere.
 *
 * That second condition is what stops the optimal play being a spider of stubs
 * radiating from one town. It costs nothing to state and it shapes every
 * network the player will ever build.
 */
import { makeRng } from '../terrain/noise'
import {
  SECTION,
  SEA_LEVEL,
  type Placed,
  type Table,
  heightAt,
  isWater,
  slopeAt,
} from '../terrain/table'
import type { RailNetwork } from '../rail/line'

/** How near the line has to pass before a place counts as served. */
export const SERVED_RADIUS = 260

export interface Settlement {
  id: string
  x: number
  z: number
  y: number
  name: string
  /** 0 hamlet, 1 village, 2 town, 3 city. */
  size: number
  served: boolean
  /** Whether its line goes on somewhere else, which is what lets it grow. */
  connected: boolean
}

const FIRST = [
  'Kestrel',
  'Hollow',
  'Marl',
  'Bram',
  'Thistle',
  'Wither',
  'Grey',
  'Cold',
  'Nether',
  'Ash',
  'Salt',
  'Fern',
  'Rook',
  'Long',
  'Stony',
]
const LAST = ['bay', 'ford', 'combe', 'thwaite', 'bridge', 'moor', 'stead', 'wick', 'gate', 'holt']

function nameFor(rng: () => number): string {
  return `${FIRST[Math.floor(rng() * FIRST.length)]}${LAST[Math.floor(rng() * LAST.length)]}`
}

/**
 * How good a site this is for people to live on: flat, dry, above the water
 * but near it. Deliberately the same instinct as the old region sampler, kept
 * because it puts hamlets exactly where you want a station.
 */
export function siteScore(table: Table, x: number, z: number): number {
  const h = heightAt(table, x, z)
  if (h <= SEA_LEVEL + 1.5) return 0
  const slope = slopeAt(table, x, z)
  if (slope > 0.16) return 0

  let score = 1 - slope * 3.2
  let nearWater = false
  for (let a = 0; a < 8 && !nearWater; a++) {
    const angle = (a / 8) * Math.PI * 2
    for (const r of [40, 90, 150]) {
      if (isWater(table, x + Math.cos(angle) * r, z + Math.sin(angle) * r)) nearWater = true
    }
  }
  if (nearWater) score += 0.45
  return Math.max(0, score)
}

/** Site any hamlets a newly placed board deserves. */
export function siteOn(table: Table, placed: Placed, existing: Settlement[]): Settlement[] {
  const rng = makeRng(placed.spec.seed * 31 + 7)
  const found: Settlement[] = []
  const wanted = rng() < 0.62 ? 1 : rng() < 0.5 ? 2 : 0

  for (let attempt = 0; attempt < 90 && found.length < wanted; attempt++) {
    const x = placed.col * SECTION + 26 + rng() * (SECTION - 52)
    const z = placed.row * SECTION + 26 + rng() * (SECTION - 52)
    if (siteScore(table, x, z) < 0.75) continue
    // Never crowd another place; a diorama wants room between its villages.
    const tooClose = [...existing, ...found].some((s) => Math.hypot(s.x - x, s.z - z) < 190)
    if (tooClose) continue
    found.push({
      id: `s${placed.col},${placed.row},${found.length}`,
      x,
      z,
      y: heightAt(table, x, z),
      name: nameFor(rng),
      size: 0,
      served: false,
      connected: false,
    })
  }
  return found
}

/** The nearest point on the network to somewhere, and how far off it is. */
function distanceToNetwork(network: RailNetwork, x: number, z: number): { d: number; edge?: string } {
  let best = Infinity
  let edge: string | undefined
  for (const e of network.edges) {
    for (const p of e.points) {
      const d = Math.hypot(p[0] - x, p[2] - z)
      if (d < best) {
        best = d
        edge = e.id
      }
    }
  }
  return { d: best, edge }
}

/** Connected components of the rail graph, as a map from edge id to group. */
function componentOfEdge(network: RailNetwork): Map<string, number> {
  const parent: Record<string, string> = {}
  const find = (a: string): string => {
    parent[a] ??= a
    return parent[a] === a ? a : (parent[a] = find(parent[a]))
  }
  for (const e of network.edges) {
    const ra = find(e.a)
    const rb = find(e.b)
    if (ra !== rb) parent[ra] = rb
  }
  const groups = new Map<string, number>()
  const out = new Map<string, number>()
  for (const e of network.edges) {
    const root = find(e.a)
    if (!groups.has(root)) groups.set(root, groups.size)
    out.set(e.id, groups.get(root)!)
  }
  return out
}

/**
 * Bring the settlements up to date with the railway as it now stands.
 *
 * Growth is one step at a time and never reverses, so a player who lifts a
 * line does not watch a town they built vanish — the railway made it, and it
 * stays made.
 */
export function updateSettlements(
  settlements: Settlement[],
  network: RailNetwork,
): { settlements: Settlement[]; grown: Settlement[] } {
  const components = componentOfEdge(network)
  const grown: Settlement[] = []

  // Which component serves each place, if any.
  const serving = new Map<string, number>()
  for (const s of settlements) {
    const { d, edge } = distanceToNetwork(network, s.x, s.z)
    if (d <= SERVED_RADIUS && edge !== undefined) serving.set(s.id, components.get(edge)!)
  }

  // A component that serves more than one place is a railway going somewhere.
  const tally = new Map<number, number>()
  for (const c of serving.values()) tally.set(c, (tally.get(c) ?? 0) + 1)

  const next = settlements.map((s) => {
    const component = serving.get(s.id)
    const served = component !== undefined
    const connected = served && (tally.get(component!) ?? 0) > 1

    let size = s.size
    if (connected && size < 3) size++
    else if (served && size < 1) size++

    const updated = { ...s, served, connected, size }
    if (size > s.size) grown.push(updated)
    return updated
  })

  return { settlements: next, grown }
}

export const population = (settlements: Settlement[]) =>
  settlements.reduce((n, s) => n + [12, 90, 420, 1600][s.size], 0)
