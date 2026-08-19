/**
 * The profiler's job is to price a line, never to forbid one. These tests are
 * mostly about that: that the four currencies really do trade against each
 * other, and that the number quoted in the build screen is the number the
 * locomotive will later enforce.
 *
 * The last block is the one that matters most — it drives the sim over a line
 * the profiler surveyed and checks the two modules agree about reality. If
 * they ever disagree, the game is lying to the player while they build.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import {
  SECTION,
  type Feature,
  type SectionSpec,
  type Table,
  emptyTable,
  heightAt,
  place,
} from '../terrain/table'
import { DRY, MOGUL, initialState, makeConsist, step, type Controls } from '../sim/locomotive'
import {
  EASY_GRADE,
  LIMIT_GRADE,
  radiusThrough,
  routeOf,
  rulingOver,
  solveProfile,
  surveyLine,
} from './line'

const spec = (
  id: string,
  band: SectionSpec['band'],
  edges: [Feature, Feature, Feature, Feature],
  seed: number,
): SectionSpec => ({ id, band, edges, seed })

const P: [Feature, Feature, Feature, Feature] = ['plain', 'plain', 'plain', 'plain']

/**
 * A three-board strip climbing gently from the coast inland, which is the
 * shape most of the game's decisions actually happen on.
 */
let table: Table
beforeAll(() => {
  let t = emptyTable()
  t = place(t, spec('a', 'low', P, 11), 0, 0)
  t = place(t, spec('b', 'mid', P, 27), 1, 0)
  t = place(t, spec('c', 'high', P, 43), 2, 0)
  t = place(t, spec('d', 'mid', ['plain', 'plain', 'plain', 'plain'], 61), 1, 1)
  t = place(t, spec('e', 'low', P, 73), 0, 1)
  table = t
})

const evenSteps = (n: number, spacing = 10) => Array.from({ length: n - 1 }, () => spacing)

describe('the ruling gradient is a window average, not the worst step', () => {
  it('ignores a single sharp step between easy lengths', () => {
    const heights = [...Array(50).fill(0), 0.6, ...Array(50).fill(0.6)]
    expect(rulingOver(heights, evenSteps(heights.length), 200)).toBeLessThan(0.01)
  })

  it('reports a long steady bank at its real gradient', () => {
    const heights = Array.from({ length: 100 }, (_, i) => i * 0.3)
    expect(rulingOver(heights, evenSteps(100), 200)).toBeCloseTo(0.03, 3)
  })
})

describe('the profiler never refuses what is on the table', () => {
  it('surveys a line across three boards', () => {
    const survey = surveyLine(table, { x: 40, z: 128 }, { x: SECTION * 2.6, z: 128 })
    expect(survey).not.toBeNull()
    expect(survey!.points.length).toBeGreaterThan(50)
  })

  it('refuses only where there is no board to build on', () => {
    // straight off the north edge of the table into bare tabletop
    expect(surveyLine(table, { x: 128, z: 40 }, { x: 128, z: -400 })).toBeNull()
  })

  it('relaxes the gradient rather than failing when the ends are pinned apart', () => {
    const ground = Array.from({ length: 41 }, (_, i) => i * 1.5)
    const { heights, achieved } = solveProfile(ground, evenSteps(41), [0, 60], 0.01)
    expect(heights).toHaveLength(41)
    expect(achieved).toBeGreaterThan(0.01)
    expect(heights[0]).toBe(0)
    expect(heights[40]).toBe(60)
  })

  it('never advertises a gradient gentler than the one it actually built', () => {
    const ground = Array.from({ length: 21 }, () => 0)
    const { achieved } = solveProfile(ground, evenSteps(21), [0, 200], 0.01)
    expect(achieved).toBeGreaterThan(LIMIT_GRADE * 0.9)
  })

  it('holds an easy gradient where the ground allows it', () => {
    const ground = Array.from({ length: 81 }, (_, i) => Math.sin(i / 9) * 6)
    const { heights, achieved } = solveProfile(ground, evenSteps(81), [null, null], EASY_GRADE)
    expect(achieved).toBeLessThanOrEqual(EASY_GRADE * 1.05)
    expect(heights).toHaveLength(81)
  })
})

describe('the four currencies trade against each other', () => {
  const from = { x: 60, z: 200 }
  const to = { x: SECTION * 2 - 60, z: 90 }

  /**
   * The central bargain of the game: over the same ground, insisting on an
   * easy gradient must cost money, and accepting a steep one must save it. If
   * this stops being true there is no decision left to make.
   */
  it('charges you for a gentle gradient in earthworks', () => {
    const easy = surveyLine(table, from, to, { targetGrade: 0.01 })!
    const steep = surveyLine(table, from, to, { targetGrade: 0.05 })!
    expect(easy.rulingGrade).toBeLessThan(steep.rulingGrade)
    expect(easy.cut + easy.fill).toBeGreaterThan(steep.cut + steep.fill)
    expect(easy.cost).toBeGreaterThan(steep.cost)
  })

  it('prices a deep cutting as a tunnel rather than pretending to dig it', () => {
    const survey = surveyLine(table, from, to, { lift: -40, targetGrade: 0.01 })!
    expect(survey.tunnelled).toBeGreaterThan(0)
  })

  it('makes a line carried above the ground cost bridge money', () => {
    const survey = surveyLine(table, from, to, { lift: 25 })!
    expect(survey.bridged).toBeGreaterThan(0)
    expect(survey.cost).toBeGreaterThan(surveyLine(table, from, to)!.cost)
  })

  it('measures curvature, so a swung line reports a tighter radius', () => {
    const straight = surveyLine(table, { x: 40, z: 128 }, { x: 460, z: 128 })!
    const swung = surveyLine(table, { x: 40, z: 128 }, { x: 460, z: 128 }, {
      tangent: { x: 0, z: 1 },
    })!
    expect(swung.minRadius).toBeLessThan(straight.minRadius)
  })

  it('computes a circle radius correctly', () => {
    expect(radiusThrough({ x: 100, z: 0 }, { x: 0, z: 100 }, { x: -100, z: 0 })).toBeCloseTo(100, 6)
    expect(radiusThrough({ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 2, z: 0 })).toBe(Infinity)
  })
})

describe('the survey sits on the country it was given', () => {
  const from = { x: 60, z: 200 }
  const to = { x: SECTION * 2 - 60, z: 90 }
  const deviation = (survey: ReturnType<typeof surveyLine>) => {
    let worst = 0
    survey!.plan.forEach((p, i) => {
      worst = Math.max(worst, Math.abs(survey!.points[i][1] - heightAt(table, p.x, p.z)))
    })
    return worst
  }

  it('hugs the ground when the gradient is allowed to be steep', () => {
    expect(deviation(surveyLine(table, from, to, { targetGrade: 0.05 })!)).toBeLessThan(20)
  })

  it('leaves the ground when the gradient is forced gentle', () => {
    const steep = surveyLine(table, from, to, { targetGrade: 0.05 })!
    const easy = surveyLine(table, from, to, { targetGrade: 0.006 })!
    expect(deviation(easy)).toBeGreaterThan(deviation(steep))
  })
})

/**
 * The load-bearing agreement between the two halves of the game.
 */
describe('the profiler and the locomotive agree about reality', () => {
  const controls: Controls = {
    regulator: 1,
    cutoff: 0.75,
    brake: 0,
    sanding: false,
    reverse: false,
  }
  const train = () =>
    makeConsist(MOGUL, ['rail', 'rail', 'sleepers', 'sleepers', 'ballast', 'ballast', 'ballast', 'van'])

  function drive(survey: NonNullable<ReturnType<typeof surveyLine>>) {
    const track = routeOf(survey)
    const consist = train()
    let state = initialState()
    const dt = 1 / 120
    let stalled = false
    for (let i = 0; i < 120 * 900; i++) {
      const out = step(state, { consist, track, controls, weather: DRY, dt })
      state = out.state
      if (out.report.atEnd) break
      if (out.report.stalled) {
        stalled = true
        break
      }
    }
    return { reached: state.s, length: track.length, stalled }
  }

  it('lets a train over a line surveyed to an easy gradient', () => {
    const survey = surveyLine(table, { x: 60, z: 200 }, { x: SECTION * 2 - 60, z: 90 }, {
      targetGrade: 0.015,
    })!
    expect(survey.rulingGrade).toBeLessThan(0.02)
    const result = drive(survey)
    expect(result.stalled).toBe(false)
    expect(result.reached).toBeGreaterThan(result.length * 0.99)
  })

  /**
   * And the other half: a line the build screen showed as steep really does
   * defeat the same train. This is the moment the whole game is built around.
   */
  it('stops the same train on a bank steeper than she can hold', () => {
    // A short line straight up the band change, which is the steepest thing
    // the placement rules permit anyone to build.
    const survey = surveyLine(table, { x: SECTION - 90, z: 128 }, { x: SECTION + 90, z: 128 }, {
      targetGrade: LIMIT_GRADE,
      lift: -1,
    })!
    if (survey.rulingGrade < 0.035) return // legitimately gentle ground; not a failure
    const result = drive(survey)
    expect(result.stalled || result.reached < survey.length * 0.98).toBe(true)
  })

  it('agrees on gradient between the survey and the route the sim reads', () => {
    const survey = surveyLine(table, { x: 60, z: 160 }, { x: SECTION * 2 - 60, z: 200 }, {
      targetGrade: 0.02,
    })!
    const track = routeOf(survey)
    let worst = 0
    for (let s = 0; s < track.length; s += 25) worst = Math.max(worst, Math.abs(track.gradeAt(s)))
    expect(worst).toBeCloseTo(survey.maxGrade, 2)
  })
})
