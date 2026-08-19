/**
 * The seam tests are the important ones. A mismatch of even a metre where two
 * boards meet puts a step in the ground that the profiler will happily lay
 * track over and the locomotive will then hit at speed — and because it only
 * shows up at board boundaries, it would read as "the physics is glitchy"
 * rather than "the terrain is wrong". Cheap to assert, miserable to debug.
 */
import { describe, expect, it } from 'vitest'
import {
  BANDS,
  PATCH,
  SECTION,
  type Feature,
  type SectionSpec,
  emptyTable,
  fits,
  hasGround,
  heightAt,
  openSlots,
  place,
  rotate,
  slopeAt,
  tableBounds,
} from './table'

const spec = (
  id: string,
  band: SectionSpec['band'],
  edges: [Feature, Feature, Feature, Feature],
  seed = 1,
): SectionSpec => ({ id, band, edges, seed })

const plain = (id = 'a', band: SectionSpec['band'] = 'low', seed = 1) =>
  spec(id, band, ['plain', 'plain', 'plain', 'plain'], seed)

describe('placement rules', () => {
  it('takes the first board anywhere', () => {
    const t = emptyTable()
    expect(fits(t, plain(), 0, 0).ok).toBe(true)
    expect(fits(t, plain(), 4, -2).ok).toBe(true)
  })

  it('makes later boards join the ones already down', () => {
    let t = emptyTable()
    t = place(t, plain(), 0, 0)
    expect(fits(t, plain('b'), 1, 0).ok).toBe(true)
    expect(fits(t, plain('b'), 5, 5).ok).toBe(false)
  })

  it('refuses a board already occupied', () => {
    let t = emptyTable()
    t = place(t, plain(), 0, 0)
    expect(fits(t, plain('b'), 0, 0).ok).toBe(false)
  })

  it('scores a matching feature and marks a clashing one', () => {
    let t = emptyTable()
    // east edge of (0,0) is a river
    t = place(t, spec('a', 'low', ['plain', 'river', 'plain', 'plain']), 0, 0)

    const mismatch = fits(t, spec('b', 'low', ['plain', 'plain', 'plain', 'plain']), 1, 0)
    expect(mismatch.ok).toBe(true) // allowed, but it does not count
    expect(mismatch.matched).toBe(0)
    expect(mismatch.clashed).toBe(1)

    const match = fits(t, spec('c', 'low', ['plain', 'plain', 'plain', 'river']), 1, 0)
    expect(match.matched).toBe(1)
    expect(match.clashed).toBe(0)
    expect(match.score).toBeGreaterThan(mismatch.score)
  })

  it('levels a board down rather than refusing too big a step', () => {
    let t = emptyTable()
    t = place(t, plain('a', 'low'), 0, 0)

    const oneStep = fits(t, plain('b', 'mid'), 1, 0)
    expect(oneStep.levelled).toBe(false)
    expect(oneStep.band).toBeCloseTo(BANDS.mid, 5)

    const twoSteps = fits(t, plain('c', 'high'), 1, 0)
    expect(twoSteps.ok).toBe(true)
    expect(twoSteps.levelled).toBe(true)
    // brought down to something the ground beside it can reach
    expect(twoSteps.band).toBeLessThan(BANDS.high)
    expect(twoSteps.band).toBeLessThanOrEqual(BANDS.mid + 5)
  })

  it('scores a board that satisfies more neighbours higher', () => {
    let t = emptyTable()
    t = place(t, plain('a'), 0, 0)
    t = place(t, plain('b'), 2, 0)
    const oneSide = fits(t, plain('c'), 0, 1)
    const twoSides = fits(t, plain('d'), 1, 0)
    expect(twoSides.matched).toBe(2)
    expect(oneSide.matched).toBe(1)
    expect(twoSides.score).toBeGreaterThan(oneSide.score)
  })

  /**
   * The regression that matters most in this file. An earlier version refused
   * both clashing features and a two-band step, and a hand of three highland
   * boards dealt beside a lowland coast had no legal move anywhere on the
   * table — the run was simply over, with no way for the player to tell why.
   * Whatever else changes, there must always be somewhere to put a board.
   */
  it('can never deal a hand with nowhere to play it', () => {
    const every: SectionSpec[] = []
    for (const band of ['low', 'mid', 'high'] as const) {
      for (const a of ['plain', 'river', 'ridge'] as Feature[]) {
        for (const b of ['plain', 'river', 'ridge'] as Feature[]) {
          every.push(spec(`${band}-${a}-${b}`, band, [a, b, a, b], 5))
        }
      }
    }

    // Build an awkward table out of the most extreme boards, then check that
    // every card in the game still has somewhere to go.
    let t = emptyTable()
    t = place(t, spec('x', 'low', ['river', 'river', 'river', 'river'], 3), 0, 0)
    t = place(t, spec('y', 'low', ['ridge', 'ridge', 'ridge', 'ridge'], 9), 1, 0)
    t = place(t, spec('z', 'mid', ['plain', 'plain', 'plain', 'plain'], 17), 0, 1)

    for (const s of every) {
      expect(openSlots(t, s).length).toBeGreaterThan(0)
    }
  })

  it('rotates a board through its four orientations', () => {
    const s = spec('a', 'low', ['river', 'plain', 'ridge', 'plain'])
    expect(rotate(s, 1).edges).toEqual(['plain', 'river', 'plain', 'ridge'])
    expect(rotate(s, 4).edges).toEqual(s.edges)
    expect(rotate(rotate(s, 2), 2).edges).toEqual(s.edges)
  })

  it('offers every legal slot around the table', () => {
    let t = emptyTable()
    t = place(t, plain(), 0, 0)
    const slots = openSlots(t, plain('b'))
    expect(slots.map((s) => `${s.col},${s.row}`).sort()).toEqual(
      ['-1,0', '0,-1', '0,1', '1,0'].sort(),
    )
  })
})

/**
 * The load-bearing invariant of the whole terrain model.
 */
describe('seams', () => {
  /** Sample straight across a shared boundary and measure the step. */
  const stepAcross = (t: ReturnType<typeof emptyTable>, x: number, from: number, to: number) => {
    let worst = 0
    for (let z = from; z < to; z += 3.1) {
      const a = heightAt(t, x - 0.05, z)
      const b = heightAt(t, x + 0.05, z)
      worst = Math.max(worst, Math.abs(a - b))
    }
    return worst
  }

  it('joins two boards of the same band with no step', () => {
    let t = emptyTable()
    t = place(t, plain('a', 'low', 3), 0, 0)
    t = place(t, plain('b', 'low', 99), 1, 0)
    expect(stepAcross(t, SECTION, 4, SECTION - 4)).toBeLessThan(0.05)
  })

  it('joins two boards of different bands with no step', () => {
    let t = emptyTable()
    t = place(t, plain('a', 'low', 3), 0, 0)
    t = place(t, plain('b', 'mid', 99), 1, 0)
    expect(stepAcross(t, SECTION, 4, SECTION - 4)).toBeLessThan(0.05)
  })

  it('carries a river across a seam without a step', () => {
    let t = emptyTable()
    t = place(t, spec('a', 'low', ['plain', 'river', 'plain', 'plain'], 5), 0, 0)
    t = place(t, spec('b', 'low', ['plain', 'plain', 'plain', 'river'], 77), 1, 0)
    expect(stepAcross(t, SECTION, 4, SECTION - 4)).toBeLessThan(0.05)
  })

  it('carries a ridge across a seam without a step', () => {
    let t = emptyTable()
    t = place(t, spec('a', 'mid', ['plain', 'ridge', 'plain', 'plain'], 5), 0, 0)
    t = place(t, spec('b', 'mid', ['plain', 'plain', 'plain', 'ridge'], 77), 1, 0)
    expect(stepAcross(t, SECTION, 4, SECTION - 4)).toBeLessThan(0.05)
  })

  /**
   * The promise that matters most: placing a new board must not move ground
   * that is already on the table, because track may already be sitting on it.
   */
  it('never moves ground under boards already placed', () => {
    let t = emptyTable()
    t = place(t, plain('a', 'low', 3), 0, 0)

    const sampled: Array<[number, number, number]> = []
    for (let x = 6; x < SECTION; x += 17) {
      for (let z = 6; z < SECTION; z += 17) sampled.push([x, z, heightAt(t, x, z)])
    }

    t = place(t, plain('b', 'mid', 12), 1, 0)
    t = place(t, plain('c', 'mid', 44), 0, 1)
    t = place(t, spec('d', 'low', ['plain', 'plain', 'plain', 'plain'], 8), -1, 0)

    for (const [x, z, was] of sampled) {
      expect(heightAt(t, x, z)).toBeCloseTo(was, 9)
    }
  })

  it('meets exactly at a corner where four boards join', () => {
    let t = emptyTable()
    t = place(t, plain('a', 'low', 1), 0, 0)
    t = place(t, plain('b', 'mid', 2), 1, 0)
    t = place(t, plain('c', 'mid', 3), 0, 1)
    t = place(t, plain('d', 'low', 4), 1, 1)
    const c = SECTION
    const around = [
      heightAt(t, c - 0.05, c - 0.05),
      heightAt(t, c + 0.05, c - 0.05),
      heightAt(t, c - 0.05, c + 0.05),
      heightAt(t, c + 0.05, c + 0.05),
    ]
    for (const h of around) expect(h).toBeCloseTo(around[0], 2)
  })
})

describe('the country it makes', () => {
  it('is bare table where nothing has been placed', () => {
    let t = emptyTable()
    t = place(t, plain(), 0, 0)
    expect(hasGround(t, 10, 10)).toBe(true)
    expect(hasGround(t, SECTION + 10, 10)).toBe(false)
  })

  /**
   * The lesson from Little Lines, asserted rather than eyeballed: terrain that
   * out-argues the ruling gradient makes the railway unbuildable and the game
   * pointless. Most of a plain board has to be gentle enough to lay line on.
   */
  it('is gentle enough on open boards to lay a railway', () => {
    let t = emptyTable()
    t = place(t, plain('a', 'mid', 21), 0, 0)
    const slopes: number[] = []
    for (let x = 8; x < SECTION - 8; x += 6) {
      for (let z = 8; z < SECTION - 8; z += 6) slopes.push(slopeAt(t, x, z))
    }
    slopes.sort((a, b) => a - b)
    const median = slopes[Math.floor(slopes.length / 2)]
    const p90 = slopes[Math.floor(slopes.length * 0.9)]
    expect(median).toBeLessThan(0.09)
    expect(p90).toBeLessThan(0.2)
  })

  it('puts a ridge board genuinely in the way', () => {
    let t = emptyTable()
    t = place(t, spec('a', 'mid', ['ridge', 'plain', 'plain', 'plain'], 4), 0, 0)
    // along the northern edge the ridge should stand well above the band
    let highest = -Infinity
    for (let x = 4; x < SECTION - 4; x += 4) highest = Math.max(highest, heightAt(t, x, 1))
    expect(highest).toBeGreaterThan(BANDS.mid + 18)
  })

  it('cuts a river below the waterline on a low board', () => {
    let t = emptyTable()
    t = place(t, spec('a', 'low', ['plain', 'river', 'plain', 'plain'], 4), 0, 0)
    let lowest = Infinity
    for (let z = 4; z < SECTION - 4; z += 4) lowest = Math.min(lowest, heightAt(t, SECTION - 1, z))
    expect(lowest).toBeLessThan(0)
  })

  it('reports its bounds for framing the camera', () => {
    let t = emptyTable()
    t = place(t, plain('a'), 0, 0)
    t = place(t, plain('b'), 1, 0)
    expect(tableBounds(t)).toEqual({ minX: 0, minZ: 0, maxX: SECTION * 2, maxZ: SECTION })
  })

  it('builds a patch of the declared size', () => {
    let t = emptyTable()
    t = place(t, plain(), 0, 0)
    expect(t.sections.get('0,0')!.patch.length).toBe(PATCH * PATCH)
  })
})
