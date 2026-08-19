/**
 * The optional tutorial, as a list rather than a script.
 *
 * Every step is data: a sentence, the keys it is about, and an optional
 * predicate that decides when the player has actually done the thing. Nothing
 * here drives the game — the shell reads the current step and the game reports
 * a `Probe` back — so the tutorial can never wedge the player by waiting on a
 * state the game cannot reach. Any step can be skipped, and the whole thing
 * can be dismissed.
 *
 * Each step carries a `phase`. `deck` steps teach the baseboard-placing mode,
 * which is scheduled to be cut when the continuous region in `terrain/
 * region.ts` replaces it; when that happens they are removed by deleting
 * their entries, not by rewriting this file. `core` steps teach surveying and
 * driving, which survive.
 */

export type Phase = 'deck' | 'core'

/** What the game tells the tutorial about itself. Read-only, one way. */
export interface Probe {
  mode: string
  /** The engine actually on the front, so no step has to guess. */
  loco: string
  /** Ruling gradient she will hold with the train as loaded, as a fraction. */
  holds: number
  /** Tightest curve this engine will round, metres. */
  minRadius: number
  /** Baseboards on the table. */
  boards: number
  /** Metres of line committed so far. */
  lineMetres: number
  /** Metres per second. */
  speed: number
  /** Whether a line has been surveyed but not yet committed. */
  surveying: boolean
}

export interface Step {
  id: string
  phase: Phase
  title: string
  /**
   * A sentence, or one built from what the game is actually doing. The
   * opening step needs the second form: it explains the hook by quoting the
   * player's own engine, and quoting a different engine's numbers than the
   * one they picked is worse than saying nothing.
   */
  body: string | ((p: Probe) => string)
  /** Keys this step is about, shown on the card. */
  keys?: string
  /**
   * When this returns true the step is satisfied and the tutorial moves on by
   * itself. A step without one waits for the player to press Next.
   */
  done?: (p: Probe) => boolean
}

/** "1 in 36". Matches how the instruments talk about gradients. */
const asRatio = (grade: number) => (grade > 0 ? `1 in ${Math.round(1 / grade)}` : 'nothing at all')

/** The sentence for a step, whether it was written flat or built from play. */
export const bodyOf = (step: Step, probe: Probe): string =>
  typeof step.body === 'function' ? step.body(probe) : step.body

export const STEPS: Step[] = [
  {
    id: 'shed',
    phase: 'core',
    title: 'The engine is the character sheet',
    body: (p) =>
      `Everything you are allowed to build is decided by what you are driving. Your ${p.loco} ` +
      `will hold about ${asRatio(p.holds)} with the train as loaded, and wants ` +
      `${Math.round(p.minRadius)} metres of radius to get round a curve. A bigger engine climbs ` +
      'harder but needs wider curves and heavier bridges. Change her under Settings, at any ' +
      'time, and watch these numbers move.',
  },
  {
    id: 'boards',
    phase: 'deck',
    title: 'Lay some country',
    body:
      'Pick a board from the hand and click an empty edge to place it. Matching rivers to ' +
      'rivers and ridges to ridges earns you more boards.',
    keys: 'Click to place · R to rotate · Tab to change board',
    done: (p) => p.boards >= 3,
  },
  {
    id: 'survey',
    phase: 'core',
    title: 'Survey a line',
    body:
      'Press E, then drag from one point to another. The surveyors will work out a route, cut ' +
      'and fill where they must, and price it.',
    keys: 'E · drag',
    done: (p) => p.surveying || p.lineMetres > 0,
  },
  {
    id: 'quote',
    phase: 'core',
    title: 'Read the quote before you buy it',
    body:
      'The panel does not just give you a gradient — it tells you whether this engine will get ' +
      'this train up it. If it says she will not hold it, the line is not wrong, your engine is. ' +
      'Ease the grade, spend on earthworks, or go round.',
    done: (p) => p.lineMetres > 0,
  },
  {
    id: 'drive',
    phase: 'core',
    title: 'Now drive what you built',
    body:
      'Press G to take the footplate. W opens the regulator, S closes it, and the down arrow ' +
      'applies the brake. She is heavy and she will not stop quickly.',
    keys: 'G · W/S regulator · ↓ brake · Space sand',
    done: (p) => p.speed > 2,
  },
  {
    id: 'grade',
    phase: 'core',
    title: 'The grade is the whole game',
    body:
      'Watch the gradient on the footplate as you climb. If she stalls, the line you drew was ' +
      'steeper than the engine you chose. Try the weather keys — F1 dry, F2 damp, F3 wet — and ' +
      'see how much of your climb the rain takes away.',
    keys: 'F1/F2/F3 weather · 1/2/3 camera',
  },
]

/** The steps in play, given whether board-placing still exists. */
export const stepsFor = (includeDeck = true): Step[] =>
  includeDeck ? STEPS : STEPS.filter((s) => s.phase !== 'deck')

/**
 * Where the tutorial should be, given where it is and what the game reports.
 *
 * Satisfied steps are skipped in a run rather than one at a time, so a player
 * who lays a line before being asked to does not then get told to lay a line.
 * Stops at the last step; finishing is the shell's business.
 */
export function advance(index: number, probe: Probe, steps: Step[] = STEPS): number {
  let i = Math.max(0, Math.min(index, steps.length))
  while (i < steps.length && steps[i].done?.(probe)) i++
  return i
}

/** True once the player is past the end. */
export const finished = (index: number, steps: Step[] = STEPS) => index >= steps.length
