/**
 * What the player has chosen, and what the choices mean.
 *
 * The settings are described as data rather than drawn by hand, so the menu
 * renders itself from `OPTIONS` and adding a setting is one entry rather than
 * one entry plus a slab of DOM. Every option carries the sentence explaining
 * what it costs you, because in this game none of them are neutral — picking
 * an engine is picking a difficulty curve, and picking the weather is picking
 * how much grip you have.
 */
import { BOGIE, CONSOLIDATION, DAMP, DRY, MOGUL, WET } from '../sim/locomotive'
import type { LocoSpec, Weather } from '../sim/locomotive'

export type LocoName = 'Bogie' | 'Mogul' | 'Consolidation'
export type WeatherName = 'Dry' | 'Damp' | 'Wet'
export type ViewName = 'table' | 'chase' | 'cab'

export interface Settings {
  loco: LocoName
  weather: WeatherName
  view: ViewName
  /** The key hints along the bottom of the screen. */
  help: boolean
  /** Whether the tutorial runs when a game starts. */
  tutorial: boolean
}

export const DEFAULTS: Settings = {
  loco: 'Mogul',
  weather: 'Dry',
  view: 'chase',
  help: true,
  tutorial: true,
}

export const LOCO_BY_NAME: Record<LocoName, LocoSpec> = {
  Bogie: BOGIE,
  Mogul: MOGUL,
  Consolidation: CONSOLIDATION,
}

export const WEATHER_BY_NAME: Record<WeatherName, Weather> = {
  Dry: DRY,
  Damp: DAMP,
  Wet: WET,
}

/* ------------------------------------------------------------ description */

export interface Choice<T extends string | boolean> {
  value: T
  label: string
  /** What choosing this costs or buys. Shown under the row. */
  note: string
}

export interface Option<K extends keyof Settings = keyof Settings> {
  key: K
  label: string
  choices: Choice<Settings[K]>[]
}

/**
 * The engine is the first setting because it is the game's actual character
 * sheet — see the roster in `sim/locomotive.ts`. The notes quote the loaded
 * ruling gradient on dry rail, which is the number that decides where a line
 * can go.
 */
export const OPTIONS: Option[] = [
  {
    key: 'loco',
    label: 'Engine',
    choices: [
      { value: 'Bogie', label: 'Bogie 4-4-0', note: 'Fast and light. Takes a 92 m curve, holds 1 in 55.' },
      { value: 'Mogul', label: 'Mogul 2-6-0', note: 'The all-rounder. 153 m curve, holds 1 in 36.' },
      {
        value: 'Consolidation',
        label: 'Consolidation 2-8-0',
        note: 'Climbs 1 in 25, but slow, heavy, and wants a 177 m curve.',
      },
    ] as Choice<LocoName>[],
  } as Option,
  {
    key: 'weather',
    label: 'Weather',
    choices: [
      { value: 'Dry', label: 'Dry', note: 'Full grip. She will not slip.' },
      { value: 'Damp', label: 'Damp', note: 'A third of your climb gone.' },
      { value: 'Wet', label: 'Wet', note: 'Half your climb gone. Sand or stall.' },
    ] as Choice<WeatherName>[],
  } as Option,
  {
    key: 'view',
    label: 'Camera',
    choices: [
      { value: 'chase', label: 'Line side', note: 'Alongside the train.' },
      { value: 'cab', label: 'Footplate', note: 'From the cab, where the game reads best.' },
      { value: 'table', label: 'Overhead', note: 'The whole country at once.' },
    ] as Choice<ViewName>[],
  } as Option,
  {
    key: 'help',
    label: 'Key hints',
    choices: [
      { value: true, label: 'Shown', note: 'Controls listed along the bottom.' },
      { value: false, label: 'Hidden', note: 'A clean screen.' },
    ] as Choice<boolean>[],
  } as Option,
  {
    key: 'tutorial',
    label: 'Tutorial',
    choices: [
      { value: true, label: 'On', note: 'Walks you through a first line. Skippable at any point.' },
      { value: false, label: 'Off', note: 'Straight into it.' },
    ] as Choice<boolean>[],
  } as Option,
]

/* --------------------------------------------------------------- storage */

export const STORAGE_KEY = 'railhead.settings.v1'

/**
 * Read back what was saved, keeping anything unrecognised out.
 *
 * Anything missing, misspelt or left over from an older build falls back to
 * the default for that one key rather than throwing the whole object away, so
 * adding a setting never wipes the player's other choices.
 */
export function coerce(raw: unknown): Settings {
  const out: Settings = { ...DEFAULTS }
  if (!raw || typeof raw !== 'object') return out
  const src = raw as Record<string, unknown>
  for (const option of OPTIONS) {
    const value = src[option.key]
    if (option.choices.some((c) => c.value === value)) {
      // Each option's choices are typed to its own key, which the loop cannot
      // prove to the compiler.
      ;(out as unknown as Record<string, unknown>)[option.key] = value
    }
  }
  return out
}

export function load(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Settings {
  if (!storage) return { ...DEFAULTS }
  try {
    const raw = storage.getItem(STORAGE_KEY)
    return coerce(raw ? JSON.parse(raw) : null)
  } catch {
    return { ...DEFAULTS }
  }
}

export function save(settings: Settings, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // A browser with storage disabled still gets to play; it just forgets.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
