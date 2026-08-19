/**
 * The instruments.
 *
 * Two panels do the real work and everything else is furniture.
 *
 * The survey readout, while you are dragging a line, is where the game makes
 * its argument. It does not just quote a gradient — it converts that gradient
 * into the sentence that matters, which is whether *this* engine will get
 * *this* train up it. A number like "2.8%" means nothing to someone who has
 * not driven a train; "steeper than she will hold loaded" means everything.
 *
 * The footplate panel is the same information from the other end, after you
 * have committed: what she is doing now, and how much boiler you have left to
 * do it with.
 */
import type { Deck } from '../game/deck'
import { describe } from '../game/deck'
import type { Settlement } from '../game/settlements'
import type { LineSurvey, RailNetwork } from '../rail/line'
import type { Consist, Controls, TrainState, Weather } from '../sim/locomotive'
import { ruling, stoppingDistance } from '../sim/locomotive'

export interface HudState {
  mode: string
  view: string
  message: string
  funds: number
  deck: Deck
  selected: number
  settlements: Settlement[]
  population: number
  network: RailNetwork
  preview: LineSurvey | null
  train: TrainState
  controls: Controls
  weather: Weather
  report: { stalled: boolean; grade: number; effort: number }
  consist: Consist
  route: { length: number } | null
}

const el = (tag: string, className: string, parent: HTMLElement) => {
  const node = document.createElement(tag)
  node.className = className
  parent.appendChild(node)
  return node
}

/** "1 in 38", which is how a railwayman says a gradient. */
const asRatio = (g: number) => (g <= 0.0005 ? 'level' : `1 in ${Math.round(1 / g)}`)
const money = (n: number) => `£${Math.round(n).toLocaleString()}`

export function hud(root: HTMLElement) {
  const wrap = el('div', 'hud', root)

  const top = el('div', 'panel top', wrap)
  const stats = el('div', 'stats', top)
  const message = el('div', 'message', wrap)

  const survey = el('div', 'panel survey', wrap)
  const footplate = el('div', 'panel footplate', wrap)
  const hand = el('div', 'hand', wrap)
  const help = el('div', 'help', wrap)

  help.innerHTML = `
    <b>Q</b> boards · <b>E</b> survey · <b>G</b> drive
    &nbsp;·&nbsp; <b>1</b> table <b>2</b> chase <b>3</b> cab
    &nbsp;·&nbsp; <b>R</b> rotate <b>Tab</b> next board
    &nbsp;·&nbsp; <b>W/S</b> regulator <b>↑/↓</b> brake <b>A/D</b> cutoff <b>Space</b> sand`

  let handStamp = ''

  return {
    /** The key hints along the bottom, which the player can turn off. */
    setHelp(on: boolean) {
      help.style.display = on ? '' : 'none'
    },

    update(s: HudState) {
      /* --- the top line ---------------------------------------------- */
      const holds = ruling(s.consist, s.weather)
      stats.innerHTML = `
        <span><i>Funds</i>${money(s.funds)}</span>
        <span><i>Boards left</i>${s.deck.draw.length + s.deck.hand.length}</span>
        <span><i>Line</i>${Math.round(s.network.edges.reduce((n, e) => n + e.length, 0)).toLocaleString()} m</span>
        <span><i>People</i>${s.population.toLocaleString()}</span>
        <span><i>Rail</i>${s.weather.label}</span>
        <span><i>She holds</i>${asRatio(holds)}</span>`

      message.textContent = s.message

      /* --- the survey, while dragging out a line ---------------------- */
      if (s.preview) {
        const p = s.preview
        const over = p.rulingGrade > holds
        const marginal = !over && p.rulingGrade > holds * 0.82
        survey.className = `panel survey shown ${over ? 'bad' : marginal ? 'warn' : 'good'}`
        survey.innerHTML = `
          <h3>${Math.round(p.length).toLocaleString()} m of line</h3>
          <div class="rows">
            <div><i>Ruling gradient</i><b>${asRatio(p.rulingGrade)}</b> <span class="dim">(${(p.rulingGrade * 100).toFixed(1)}%)</span></div>
            <div><i>Steepest pitch</i>${asRatio(p.maxGrade)}</div>
            <div><i>Sharpest curve</i>${Number.isFinite(p.minRadius) ? `${Math.round(p.minRadius)} m` : 'straight'}</div>
            <div><i>Earthworks</i>${Math.round((p.cut + p.fill) / 100) / 10} thousand m³</div>
            ${p.bridged > 1 ? `<div><i>Viaduct</i>${Math.round(p.bridged)} m</div>` : ''}
            ${p.tunnelled > 1 ? `<div class="warn-row"><i>Tunnel</i>${Math.round(p.tunnelled)} m</div>` : ''}
            <div class="cost"><i>Cost</i><b>${money(p.cost)}</b></div>
          </div>
          <p class="verdict">${
            over
              ? `Too steep. She will stall on this loaded — ${asRatio(holds)} is her limit today.`
              : marginal
                ? `She will manage it, but only just, and not in the wet.`
                : `Comfortable. She will work this all day.`
          }</p>`
      } else {
        survey.className = 'panel survey'
      }

      /* --- the footplate ---------------------------------------------- */
      if (s.mode === 'drive' && s.route) {
        const kmh = s.train.v * 3.6
        const grade = s.report.grade
        const stop = stoppingDistance(s.consist, s.weather, s.train.v, grade)
        footplate.className = 'panel footplate shown'
        footplate.innerHTML = `
          <div class="speed"><b>${kmh.toFixed(0)}</b><i>km/h</i></div>
          <div class="dials">
            ${bar('Regulator', s.controls.regulator)}
            ${bar('Cutoff', (s.controls.cutoff - 0.15) / 0.7)}
            ${bar('Brake', s.train.brakePipe, 'brake')}
            ${bar('Steam', s.train.steam, s.train.steam < 0.35 ? 'bad' : 'steam')}
          </div>
          <div class="rows">
            <div><i>Gradient</i>${
              Math.abs(grade) < 0.0008
                ? 'level'
                : `${grade > 0 ? 'rising' : 'falling'} ${asRatio(Math.abs(grade))}`
            }</div>
            <div><i>At the drawbar</i>${Math.round(s.report.effort / 1000)} kN</div>
            <div><i>Pulling up needs</i>${Math.round(stop)} m</div>
            <div><i>Along the line</i>${Math.round(s.train.s).toLocaleString()} / ${Math.round(s.route.length).toLocaleString()} m</div>
          </div>
          ${s.train.slipping ? `<p class="alarm">Wheels slipping — shut off and sand.</p>` : ''}
          ${s.report.stalled ? `<p class="alarm">Stalled. This bank has beaten her.</p>` : ''}
          ${s.train.sand < 40 ? `<p class="note">Sand running low.</p>` : ''}`
      } else {
        footplate.className = 'panel footplate'
      }

      /* --- the hand ---------------------------------------------------- */
      const stamp = `${s.deck.hand.map((c) => c.id + c.rotation).join('|')}:${s.selected}:${s.mode}`
      if (stamp !== handStamp) {
        handStamp = stamp
        hand.className = s.mode === 'place' ? 'hand shown' : 'hand'
        hand.innerHTML = s.deck.hand
          .map((card, i) => {
            const spec = { ...card }
            const q = ((card.rotation % 4) + 4) % 4
            const e = card.edges
            const turned = [e[(0 - q + 4) % 4], e[(1 - q + 4) % 4], e[(2 - q + 4) % 4], e[(3 - q + 4) % 4]]
            return `
              <button class="card ${i === s.selected ? 'on' : ''}" data-index="${i}">
                <span class="band ${spec.band}">${spec.band}</span>
                <span class="title">${describe(card)}</span>
                <span class="edges">
                  ${turned.map((f) => `<i class="e ${f}" title="${f}"></i>`).join('')}
                </span>
              </button>`
          })
          .join('')
      }
    },
    /** Let main wire card clicks without the HUD knowing about game state. */
    onCard(fn: (index: number) => void) {
      hand.addEventListener('click', (e) => {
        const button = (e.target as HTMLElement).closest('.card') as HTMLElement | null
        if (button) fn(Number(button.dataset.index))
      })
    },
  }
}

function bar(label: string, value: number, kind = ''): string {
  const pct = Math.max(0, Math.min(1, value)) * 100
  return `<div class="dial"><i>${label}</i><span class="track"><span class="fill ${kind}" style="width:${pct.toFixed(0)}%"></span></span></div>`
}
