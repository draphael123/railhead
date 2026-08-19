/**
 * The deck of baseboards.
 *
 * Dorfromantik's real mechanic is not hexagons, it is scarcity with a shuffle:
 * you hold a few pieces, you must place one, and placing it well earns you
 * more. That is what turns landscape-making into a game with tension in it.
 *
 * The reward rule here is deliberately the same shape as its ancestor —
 * satisfying more neighbours at once earns extra boards — because it produces
 * the behaviour the railway wants anyway. A player chasing edge matches builds
 * a compact, well-connected country, and a compact country is one a line can
 * actually be laid across. A sprawling one is not.
 */
import { makeRng } from '../terrain/noise'
import {
  BAND_ORDER,
  type Band,
  type Feature,
  type SectionSpec,
} from '../terrain/table'

export interface Card extends SectionSpec {
  /** How many quarter-turns the player has dialled in. */
  rotation: number
}

/**
 * The archetypes, with the weight each is drawn at.
 *
 * Plain country is common because it is what you build railway on; rivers and
 * ridges are rarer because they are problems, and a table made mostly of
 * problems is not a diorama, it is an obstacle course.
 */
const ARCHETYPES: Array<{
  name: string
  edges: [Feature, Feature, Feature, Feature]
  bands: Band[]
  weight: number
}> = [
  { name: 'Open country', edges: ['plain', 'plain', 'plain', 'plain'], bands: ['low', 'mid', 'high'], weight: 26 },
  { name: 'River reach', edges: ['river', 'plain', 'river', 'plain'], bands: ['low', 'mid'], weight: 11 },
  { name: 'River bend', edges: ['river', 'river', 'plain', 'plain'], bands: ['low', 'mid'], weight: 9 },
  { name: 'River head', edges: ['river', 'plain', 'plain', 'plain'], bands: ['mid', 'high'], weight: 6 },
  { name: 'Ridge run', edges: ['ridge', 'plain', 'ridge', 'plain'], bands: ['mid', 'high'], weight: 9 },
  { name: 'Ridge spur', edges: ['ridge', 'plain', 'plain', 'plain'], bands: ['mid', 'high'], weight: 8 },
  { name: 'Ridge shoulder', edges: ['ridge', 'ridge', 'plain', 'plain'], bands: ['high'], weight: 5 },
  { name: 'Water gap', edges: ['river', 'plain', 'plain', 'ridge'], bands: ['mid'], weight: 6 },
]

export interface Deck {
  /** Cards still to come, in order. */
  draw: Card[]
  /** What the player is choosing from. */
  hand: Card[]
  /** Boards placed so far, for the score line. */
  placed: number
  /** Extra boards earned by fitting well. */
  earned: number
}

export const HAND_SIZE = 3
const DECK_SIZE = 54

/** Extra draws for a placement, by how many neighbours it satisfied. */
export const BONUS = [0, 0, 1, 2, 4]

export function makeDeck(seed = 1): Deck {
  const rng = makeRng(seed)
  const total = ARCHETYPES.reduce((n, a) => n + a.weight, 0)
  const cards: Card[] = []

  for (let i = 0; i < DECK_SIZE; i++) {
    let roll = rng() * total
    const pick = ARCHETYPES.find((a) => (roll -= a.weight) <= 0) ?? ARCHETYPES[0]
    const band = pick.bands[Math.floor(rng() * pick.bands.length)]
    cards.push({
      id: `${pick.name}-${i}`,
      band,
      edges: [...pick.edges],
      seed: Math.floor(rng() * 1e6),
      rotation: 0,
    })
  }

  // The opening board is always easy country at the coast, so that the first
  // thing a player does is never "work out why nothing fits".
  cards[0] = {
    id: 'landfall',
    band: 'low',
    edges: ['plain', 'plain', 'plain', 'plain'],
    seed: 1234,
    rotation: 0,
  }

  return { draw: cards.slice(HAND_SIZE), hand: cards.slice(0, HAND_SIZE), placed: 0, earned: 0 }
}

/** The card as it currently sits, with the player's rotation applied. */
export function oriented(card: Card): SectionSpec {
  const q = ((card.rotation % 4) + 4) % 4
  const e = card.edges
  return {
    id: card.id,
    band: card.band,
    seed: card.seed,
    edges: [e[(0 - q + 4) % 4], e[(1 - q + 4) % 4], e[(2 - q + 4) % 4], e[(3 - q + 4) % 4]],
  }
}

export function turn(deck: Deck, index: number, by: number): Deck {
  const hand = deck.hand.map((c, i) => (i === index ? { ...c, rotation: c.rotation + by } : c))
  return { ...deck, hand }
}

/**
 * Take a card out of the hand and refill, awarding bonus draws for a good fit.
 * Returns the deck unchanged if the index is not in the hand.
 */
export function commit(deck: Deck, index: number, matched: number): Deck {
  if (index < 0 || index >= deck.hand.length) return deck
  const hand = [...deck.hand]
  hand.splice(index, 1)
  const draw = [...deck.draw]

  const bonus = BONUS[Math.min(matched, BONUS.length - 1)]
  const wanted = HAND_SIZE + bonus - hand.length
  for (let i = 0; i < wanted && draw.length > 0; i++) hand.push(draw.shift()!)
  // Bonus cards over-fill the hand; it settles back to HAND_SIZE as they are used.
  while (hand.length > HAND_SIZE && draw.length === 0) break

  return { draw, hand, placed: deck.placed + 1, earned: deck.earned + bonus }
}

export const exhausted = (deck: Deck) => deck.hand.length === 0

/** A short human label, so the hand reads as objects rather than data. */
export function describe(card: Card): string {
  const kinds = new Set(card.edges)
  const band = BAND_ORDER.indexOf(card.band)
  const height = band === 0 ? 'Lowland' : band === 1 ? 'Upland' : 'Highland'
  if (kinds.has('river') && kinds.has('ridge')) return `${height} water gap`
  if (kinds.has('river')) return `${height} river`
  if (kinds.has('ridge')) return `${height} ridge`
  return `${height} country`
}
