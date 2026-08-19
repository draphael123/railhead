/**
 * Everything that sits in front of the game: the title card, the settings,
 * and the tutorial.
 *
 * The shell owns no game state. It holds the player's `Settings`, tells the
 * game when they change, and renders whichever tutorial step the game's
 * `Probe` says we are on. That one-way arrangement is deliberate — the
 * tutorial can point at the game but never drive it, so no step can wedge a
 * player by waiting on something unreachable.
 *
 * Visually it follows the rule in app.css: this is the paperwork that comes
 * with the model, not a game HUD.
 */
import { OPTIONS, load, save, type Settings } from './settings'
import { advance, bodyOf, finished, stepsFor, type Probe, type Step } from './tutorial'

export interface ShellHooks {
  /** Leaving the title card for the game, with these settings. */
  onStart(settings: Settings): void
  /** A setting changed. Applied live, mid-game as well as from the title. */
  onChange(settings: Settings): void
}

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent: HTMLElement,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  parent.appendChild(node)
  return node
}

export function shell(root: HTMLElement, hooks: ShellHooks) {
  let settings = load()
  let started = false
  /** Which panel is up. 'none' means the game has the screen. */
  let panel: 'intro' | 'settings' | 'none' = 'intro'
  let step = 0
  let tutorialOn = false
  /** Board placing still exists, so the deck steps are still taught. */
  let includeDeck = true
  /**
   * The last thing the game said about itself, so a step whose text is built
   * from play has something to build from before the first sync lands.
   */
  let probe: Probe = {
    mode: '',
    loco: 'engine',
    holds: 0,
    minRadius: 0,
    boards: 0,
    lineMetres: 0,
    speed: 0,
    surveying: false,
  }

  const layer = el('div', 'shell', root)

  /* --------------------------------------------------------------- intro */

  const intro = el('div', 'sheet', layer)
  const introInner = el('div', 'sheet-in', intro)
  el('p', 'eyebrow', introInner, 'A railway you survey from the cab')
  el('h1', 'wordmark', introInner, 'RAILHEAD')
  el(
    'p',
    'lede',
    introInner,
    'The engine you choose decides what track you are allowed to build. ' +
      'Pull buys you gradients; a short wheelbase buys you curves. ' +
      'You cannot have both, so survey accordingly.',
  )
  const introButtons = el('div', 'buttons', introInner)
  const beginBtn = el('button', 'btn primary', introButtons, 'Begin')
  const settingsBtn = el('button', 'btn', introButtons, 'Settings')
  const introFoot = el('p', 'foot', introInner, '')

  /* ------------------------------------------------------------ settings */

  const sheet = el('div', 'sheet', layer)
  const sheetInner = el('div', 'sheet-in wide', sheet)
  el('h2', 'sheet-title', sheetInner, 'Settings')
  const optionList = el('div', 'options', sheetInner)
  const sheetButtons = el('div', 'buttons', sheetInner)
  const doneBtn = el('button', 'btn primary', sheetButtons, 'Done')

  /** One row per option, each a label and a strip of choices. */
  const rows = OPTIONS.map((option) => {
    const row = el('div', 'option', optionList)
    el('div', 'option-label', row, option.label)
    const strip = el('div', 'strip', row)
    const buttons = option.choices.map((choice) => {
      const b = el('button', 'chip', strip, choice.label)
      b.addEventListener('click', () => {
        settings = { ...settings, [option.key]: choice.value }
        save(settings)
        hooks.onChange(settings)
        render()
      })
      return b
    })
    const note = el('p', 'option-note', row, '')
    return { option, buttons, note }
  })

  /* ------------------------------------------------------------ tutorial */

  const card = el('div', 'panel tutor', layer)
  const tutorCount = el('div', 'tutor-count', card, '')
  const tutorTitle = el('h3', 'tutor-title', card, '')
  const tutorBody = el('p', 'tutor-body', card, '')
  const tutorKeys = el('p', 'tutor-keys', card, '')
  const tutorButtons = el('div', 'tutor-buttons', card)
  const nextBtn = el('button', 'btn small', tutorButtons, 'Next')
  const skipBtn = el('button', 'btn small ghost', tutorButtons, 'Skip tutorial')

  /* -------------------------------------------------------------- wiring */

  beginBtn.addEventListener('click', () => start())
  settingsBtn.addEventListener('click', () => {
    panel = 'settings'
    render()
  })
  doneBtn.addEventListener('click', () => {
    panel = started ? 'none' : 'intro'
    render()
  })
  nextBtn.addEventListener('click', () => {
    step += 1
    render()
  })
  skipBtn.addEventListener('click', () => {
    tutorialOn = false
    render()
  })

  function start() {
    started = true
    panel = 'none'
    tutorialOn = settings.tutorial
    step = 0
    hooks.onStart(settings)
    render()
  }

  function steps(): Step[] {
    return stepsFor(includeDeck)
  }

  /* ------------------------------------------------------------- drawing */

  function render() {
    intro.classList.toggle('shown', panel === 'intro')
    sheet.classList.toggle('shown', panel === 'settings')
    layer.classList.toggle('blocking', panel !== 'none')

    introFoot.textContent = settings.tutorial
      ? `Starting with the ${settings.loco} and the tutorial on.`
      : `Starting with the ${settings.loco}.`

    for (const { option, buttons, note } of rows) {
      const current = settings[option.key]
      option.choices.forEach((choice, i) => {
        buttons[i].classList.toggle('on', choice.value === current)
      })
      note.textContent = option.choices.find((c) => c.value === current)?.note ?? ''
    }

    const list = steps()
    const showing = tutorialOn && panel === 'none' && !finished(step, list)
    card.classList.toggle('shown', showing)
    if (showing) {
      const s = list[step]
      tutorCount.textContent = `Step ${step + 1} of ${list.length}`
      tutorTitle.textContent = s.title
      tutorBody.textContent = bodyOf(s, probe)
      tutorKeys.textContent = s.keys ?? ''
      tutorKeys.style.display = s.keys ? '' : 'none'
      // A step with a predicate moves on by itself once you have done it, so
      // offering Next as well would be telling the player to press a button
      // instead of to drive the train.
      nextBtn.textContent = s.done ? 'Skip step' : 'Next'
    }
  }

  render()

  return {
    /** Whether a panel is swallowing input, so the game should ignore keys. */
    get blocking() {
      return panel !== 'none'
    },
    get settings() {
      return settings
    },
    /** Escape: settings if playing, back to the game if already in settings. */
    toggleSettings() {
      if (!started) return
      panel = panel === 'settings' ? 'none' : 'settings'
      render()
    },
    /**
     * Called every frame with what the game is doing. Moves the tutorial on
     * when the player has done the thing rather than when they press a key.
     */
    sync(next: Probe) {
      if (!tutorialOn || panel !== 'none') return
      const moved = advance(step, next, steps())
      const list = steps()
      // Redraw when the step changes, and when a step whose text is built
      // from play has something new to say.
      const live = !finished(step, list) && typeof list[step].body === 'function'
      const changed =
        live && (next.loco !== probe.loco || Math.abs(next.holds - probe.holds) > 1e-6)
      probe = next
      if (moved !== step || changed) {
        step = moved
        render()
      }
    },
    /** Called when board placing is cut, so its steps stop being taught. */
    setDeckTaught(on: boolean) {
      includeDeck = on
      render()
    },
  }
}
