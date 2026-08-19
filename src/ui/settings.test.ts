import { describe, expect, it } from 'vitest'
import {
  DEFAULTS,
  LOCO_BY_NAME,
  OPTIONS,
  STORAGE_KEY,
  WEATHER_BY_NAME,
  coerce,
  load,
  save,
} from './settings'
import { LOCOMOTIVES } from '../sim/locomotive'

const fakeStore = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    read: () => map,
  }
}

describe('settings', () => {
  it('offers every locomotive on the roster', () => {
    // If an engine is added to the shed and not to the menu, it is unreachable.
    const offered = OPTIONS.find((o) => o.key === 'loco')!.choices.map((c) => c.value)
    expect(offered.sort()).toEqual(LOCOMOTIVES.map((l) => l.name).sort())
    for (const name of offered) expect(LOCO_BY_NAME[name as keyof typeof LOCO_BY_NAME]).toBeDefined()
  })

  it('maps every weather choice to a real weather', () => {
    const offered = OPTIONS.find((o) => o.key === 'weather')!.choices.map((c) => c.value)
    for (const name of offered) {
      expect(WEATHER_BY_NAME[name as keyof typeof WEATHER_BY_NAME]).toBeDefined()
    }
  })

  it('describes every setting it stores, and stores every setting it describes', () => {
    expect(OPTIONS.map((o) => o.key).sort()).toEqual(Object.keys(DEFAULTS).sort())
  })

  it('gives every choice a note saying what it costs', () => {
    for (const option of OPTIONS) {
      for (const choice of option.choices) expect(choice.note.length).toBeGreaterThan(8)
    }
  })

  it('round-trips through storage', () => {
    const store = fakeStore()
    const chosen = { ...DEFAULTS, loco: 'Consolidation' as const, weather: 'Wet' as const, help: false }
    save(chosen, store)
    expect(load(store)).toEqual(chosen)
  })

  it('keeps the good keys when one is rubbish', () => {
    // An older build, a hand-edited value, or a renamed option must not cost
    // the player the rest of their choices.
    const store = fakeStore({
      [STORAGE_KEY]: JSON.stringify({ loco: 'Consolidation', weather: 'Torrential', nonsense: 7 }),
    })
    const got = load(store)
    expect(got.loco).toBe('Consolidation')
    expect(got.weather).toBe(DEFAULTS.weather)
    expect(got).not.toHaveProperty('nonsense')
  })

  it('survives absent, broken, or hostile storage', () => {
    expect(load(null)).toEqual(DEFAULTS)
    expect(load(fakeStore({ [STORAGE_KEY]: '{not json' }))).toEqual(DEFAULTS)
    expect(coerce('a string')).toEqual(DEFAULTS)
    expect(coerce(null)).toEqual(DEFAULTS)
    expect(() => save(DEFAULTS, null)).not.toThrow()
  })
})
