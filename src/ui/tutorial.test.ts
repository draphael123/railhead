import { describe, expect, it } from 'vitest'
import { STEPS, advance, bodyOf, finished, stepsFor, type Probe } from './tutorial'

const at = (over: Partial<Probe> = {}): Probe => ({
  mode: 'place',
  loco: 'Mogul',
  holds: 0.0278,
  minRadius: 153,
  boards: 1,
  lineMetres: 0,
  speed: 0,
  surveying: false,
  ...over,
})

describe('the tutorial', () => {
  it('has unique ids and a sentence in every step', () => {
    expect(new Set(STEPS.map((s) => s.id)).size).toBe(STEPS.length)
    for (const s of STEPS) {
      expect(s.title.length).toBeGreaterThan(4)
      expect(bodyOf(s, at()).length).toBeGreaterThan(30)
    }
  })

  it('names the engine the player actually chose', () => {
    // The step that explains the hook must not quote a different engine's
    // numbers than the one on the front — that is worse than saying nothing.
    const shed = STEPS.find((s) => s.id === 'shed')!
    const text = bodyOf(shed, at({ loco: 'Consolidation', holds: 1 / 27, minRadius: 177 }))
    expect(text).toContain('Consolidation')
    expect(text).toContain('1 in 27')
    expect(text).toContain('177 metres')
    expect(text).not.toContain('Mogul')
  })

  it('drops the board-placing steps when the deck is gone, and keeps the rest', () => {
    // The promise made when this was written: cutting place mode is a filter,
    // not a rewrite.
    const without = stepsFor(false)
    expect(without.length).toBeLessThan(STEPS.length)
    expect(without.every((s) => s.phase === 'core')).toBe(true)
    expect(without.map((s) => s.id)).toContain('survey')
    expect(without.map((s) => s.id)).toContain('drive')
  })

  it('still teaches surveying and driving with the deck steps removed', () => {
    const steps = stepsFor(false)
    let i = 0
    i = advance(i, at(), steps)
    expect(steps[i].id).toBe('shed') // waits for Next, has no predicate
    i = advance(i + 1, at({ lineMetres: 400 }), steps)
    expect(steps[i].id).toBe('drive')
    i = advance(i, at({ lineMetres: 400, speed: 6 }), steps)
    expect(steps[i].id).toBe('grade')
  })

  it('does not tell you to do what you have already done', () => {
    // Skips a run of satisfied steps at once, so a player who lays a line
    // early is never asked to lay a line.
    const i = advance(1, at({ boards: 9, lineMetres: 900 }), STEPS)
    expect(STEPS[i].id).toBe('drive')
  })

  it('waits on steps that have no predicate', () => {
    expect(advance(0, at({ boards: 99, lineMetres: 99, speed: 99 }), STEPS)).toBe(0)
  })

  it('stops at the end instead of running off it', () => {
    const generous = at({ boards: 99, lineMetres: 99, speed: 99, surveying: true })
    const i = advance(1, generous, STEPS)
    expect(i).toBeLessThanOrEqual(STEPS.length)
    expect(STEPS[STEPS.length - 1].done).toBeUndefined()
    expect(finished(STEPS.length, STEPS)).toBe(true)
    expect(finished(0, STEPS)).toBe(false)
  })

  it('never advances past a step the game cannot satisfy', () => {
    // Every predicate must be reachable from a probe the game actually
    // reports, or the tutorial wedges.
    for (const s of STEPS) {
      if (!s.done) continue
      expect(s.done(at({ boards: 99, lineMetres: 99, speed: 99, surveying: true }))).toBe(true)
    }
  })
})
