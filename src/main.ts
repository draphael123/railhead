/**
 * RAILHEAD — the game loop.
 *
 * Three things happen here that are worth knowing before reading it:
 *
 * The clock accumulates a fixed 1/120 s step rather than integrating whatever
 * the frame took. The locomotive is a stiff system near a stall, and a variable
 * step makes the point at which a bank defeats you depend on your frame rate,
 * which is intolerable in a game whose whole subject is whether the bank defeats
 * you.
 *
 * There is a `setInterval` watchdog beside the animation frame. A hidden or
 * backgrounded panel never fires `requestAnimationFrame`, and the symptom is a
 * black screen that looks like a renderer bug rather than a scheduling one.
 *
 * And `window.RAILHEAD` exposes the simulation so a whole journey can be run
 * headless from the console. Sitting and watching a train fail to climb a hill
 * in real time is not a way to balance a game.
 */
import { Raycaster, Vector2, Vector3, Group, Object3D } from 'three'
import {
  SECTION,
  type Table,
  emptyTable,
  fits,
  hasGround,
  heightAt,
  openSlots,
  place,
  reshapeForLine,
  tableBounds,
} from './terrain/table'
import { buildBoard } from './render/boards'
import { buildScatter, buildSettlement } from './render/scatter'
import { buildTrack } from './render/track'
import { buildTrain } from './render/train'
import { createStage, buildWater } from './render/scene'
import { Rig } from './render/rig'
import {
  DRY,
  MOGUL,
  WET,
  DAMP,
  type Consist,
  type Controls,
  type TrainState,
  type Wagon,
  type Weather,
  consistMass,
  initialState,
  makeConsist,
  minCurveRadius,
  releasedControls,
  ruling,
  step,
  stoppingDistance,
} from './sim/locomotive'
import {
  DECK_CLEARANCE,
  EASY_GRADE,
  TUNNEL_DEPTH,
  type LineSurvey,
  type RailNetwork,
  addLine,
  emptyNetwork,
  joinRun,
  longestRun,
  routeOf,
  snapNode,
  surveyLine,
  tangentAt,
  totalCost,
  totalLength,
} from './rail/line'
import { type Card, type Deck, commit, describe, exhausted, makeDeck, oriented, turn } from './game/deck'
import { shell } from './ui/shell'
import { LOCO_BY_NAME, WEATHER_BY_NAME, type Settings } from './ui/settings'
import {
  type Settlement,
  population,
  siteOn,
  updateSettlements,
} from './game/settlements'
import { hud } from './ui/hud'

type Mode = 'place' | 'build' | 'drive'

const canvas = document.createElement('canvas')
canvas.id = 'view'
document.getElementById('app')!.appendChild(canvas)

const stage = createStage(canvas)
const rig = new Rig(innerWidth / Math.max(1, innerHeight))
const ui = hud(document.getElementById('app')!)

/* ------------------------------------------------------------------ state */

interface Game {
  table: Table
  deck: Deck
  network: RailNetwork
  settlements: Settlement[]
  mode: Mode
  /** Which card in the hand is being placed. */
  selected: number
  /** The line being dragged out, if any. */
  dragFrom: Vector3 | null
  preview: LineSurvey | null
  /** What the profiler was asked to hold to while dragging. */
  targetGrade: number
  consist: Consist
  train: TrainState
  controls: Controls
  weather: Weather
  /** The route the train is currently working over. */
  route: ReturnType<typeof routeOf> | null
  funds: number
  message: string
}

/**
 * The load every engine is given. Kept in one place so that changing which
 * locomotive is on the front changes the engine and nothing else — the whole
 * point of the roster is that the same train behaves differently depending on
 * what is pulling it.
 */
const CONSTRUCTION_TRAIN: Wagon['kind'][] = [
  'rail', 'rail', 'sleepers', 'sleepers', 'ballast', 'ballast', 'ballast', 'van',
]

const game: Game = {
  table: emptyTable(),
  deck: makeDeck(Math.floor(Math.random() * 1e6)),
  network: emptyNetwork(),
  settlements: [],
  mode: 'place',
  selected: 0,
  dragFrom: null,
  preview: null,
  targetGrade: EASY_GRADE,
  consist: makeConsist(MOGUL, CONSTRUCTION_TRAIN),
  train: initialState(),
  controls: releasedControls(),
  weather: DRY,
  route: null,
  funds: 900_000,
  message: 'Place a board to begin.',
}

/* --------------------------------------------------------------- rendering */

const boardMeshes = new Map<string, Group>()
const settlementMeshes = new Map<string, Group>()
let trackGroup: Group | null = null
let trainModel: ReturnType<typeof buildTrain> | null = null
const ghost = new Group()

/* ------------------------------------------------------------------ shell */

/**
 * Settings are applied live rather than only at the start, so a player can
 * swap the engine mid-game and watch the same line become layable or not.
 * That is the fastest way to make the roster's argument, so it is worth the
 * train being rebuilt underneath them.
 */
function applySettings(s: Settings) {
  const swapped = game.consist.loco !== LOCO_BY_NAME[s.loco]
  game.consist = makeConsist(LOCO_BY_NAME[s.loco], CONSTRUCTION_TRAIN)
  game.weather = WEATHER_BY_NAME[s.weather]
  ui.setHelp(s.help)
  rig.setView(s.view)
  if (swapped && trainModel) {
    stage.props.remove(trainModel.group)
    trainModel = null
  }
}

const menu = shell(document.getElementById('app')!, {
  onStart(s) {
    applySettings(s)
    game.message = 'Place boards to build the country. E to survey a line, G to drive it.'
  },
  onChange: applySettings,
})

applySettings(menu.settings)
stage.props.add(ghost)

function syncBoards() {
  for (const [k, placed] of game.table.sections) {
    if (boardMeshes.has(k)) continue
    const board = buildBoard(placed)
    const water = buildWater(SECTION)
    water.position.set(
      placed.col * SECTION + SECTION / 2,
      water.position.y,
      placed.row * SECTION + SECTION / 2,
    )
    stage.boards.add(board.group)
    stage.water.add(water)
    stage.props.add(buildScatter(game.table, placed))
    // Keep the board's own group — adopting it into a wrapper would reparent
    // it straight back out of the scene graph, which is a silent way to render
    // absolutely nothing.
    boardMeshes.set(k, board.group)
  }
}

/** Rebuild one board's mesh after its ground has been cut or filled. */
function rebuildBoard(k: string) {
  const placed = game.table.sections.get(k)
  const existing = boardMeshes.get(k)
  if (!placed || !existing) return
  stage.boards.remove(existing)
  const board = buildBoard(placed)
  stage.boards.add(board.group)
  boardMeshes.set(k, board.group)
}

function syncSettlements() {
  for (const s of game.settlements) {
    const stamp = `${s.id}:${s.size}`
    const existing = settlementMeshes.get(s.id)
    if (existing && existing.userData.stamp === stamp) continue
    if (existing) stage.props.remove(existing)
    const mesh = buildSettlement(game.table, s)
    mesh.userData.stamp = stamp
    settlementMeshes.set(s.id, mesh)
    stage.props.add(mesh)
  }
}

function syncTrack() {
  if (trackGroup) stage.props.remove(trackGroup)
  trackGroup = new Group()
  for (const edge of game.network.edges) trackGroup.add(buildTrack(edge))
  if (game.preview) {
    const p = buildTrack(game.preview)
    p.traverse((o) => {
      const mesh = o as unknown as { material?: { transparent: boolean; opacity: number } }
      if (mesh.material) {
        mesh.material.transparent = true
        mesh.material.opacity = 0.55
      }
    })
    trackGroup.add(p)
  }
  stage.props.add(trackGroup)
}

/** The translucent board that follows the pointer while a card is selected. */
function syncGhost(col: number | null, row: number | null) {
  ghost.clear()
  if (col === null || row === null || game.mode !== 'place') return
  const card = game.deck.hand[game.selected]
  if (!card) return
  const spec = oriented(card)
  if (!fits(game.table, spec, col, row).ok) return

  const preview = place(emptyTable(), spec, col, row)
  const placed = preview.sections.get(`${col},${row}`)
  if (!placed) return
  const mesh = buildBoard(placed)
  mesh.group.traverse((o) => {
    const m = o as unknown as { material?: { transparent: boolean; opacity: number } }
    if (m.material) {
      m.material.transparent = true
      m.material.opacity = 0.6
    }
  })
  ghost.add(mesh.group)
}

/* ------------------------------------------------------------------ input */

const raycaster = new Raycaster()
const pointer = new Vector2()
let dragging = false
let dragButton = 0
let last = { x: 0, y: 0 }

/** Where the pointer is on the diorama, or null over bare table. */
function pick(): Vector3 | null {
  raycaster.setFromCamera(pointer, rig.camera)
  const hits = raycaster.intersectObject(stage.boards, true)
  return hits.length > 0 ? hits[0].point.clone() : null
}

/** The slot under the pointer, found on the plane the boards sit on. */
function pickSlot(): { col: number; row: number } | null {
  raycaster.setFromCamera(pointer, rig.camera)
  const hit = pick()
  if (hit) return { col: Math.floor(hit.x / SECTION), row: Math.floor(hit.z / SECTION) }
  // Over bare table: intersect the datum plane so new boards can be placed
  // beyond the edge of what exists.
  const dir = raycaster.ray.direction
  if (Math.abs(dir.y) < 1e-4) return null
  const t = -raycaster.ray.origin.y / dir.y
  if (t < 0) return null
  const p = raycaster.ray.origin.clone().addScaledVector(dir, t)
  return { col: Math.floor(p.x / SECTION), row: Math.floor(p.z / SECTION) }
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId)
  dragging = true
  dragButton = e.button
  last = { x: e.clientX, y: e.clientY }

  if (e.button === 0 && game.mode === 'build') {
    const hit = pick()
    if (hit) {
      game.dragFrom = hit
      dragging = false // a build drag is not a camera drag
    }
  }
})

canvas.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1)
  const dx = e.clientX - last.x
  const dy = e.clientY - last.y
  last = { x: e.clientX, y: e.clientY }

  if (game.dragFrom) {
    const hit = pick()
    if (hit) updatePreview(game.dragFrom, hit)
    return
  }

  if (dragging) {
    if (dragButton === 2 && rig.view === 'table') rig.pan(-dx * 1.4, -dy * 1.4)
    else rig.drag(dx, dy)
    return
  }

  if (game.mode === 'place') {
    const slot = pickSlot()
    syncGhost(slot?.col ?? null, slot?.row ?? null)
  }
})

canvas.addEventListener('pointerup', (e) => {
  if (game.dragFrom) {
    const hit = pick()
    if (hit) commitLine(game.dragFrom, hit)
    game.dragFrom = null
    game.preview = null
    syncTrack()
  } else if (dragging && Math.abs(e.clientX - last.x) < 3 && game.mode === 'place') {
    const slot = pickSlot()
    if (slot) placeBoard(slot.col, slot.row)
  }
  dragging = false
})

canvas.addEventListener('click', () => {
  if (game.mode !== 'place') return
  const slot = pickSlot()
  if (slot) placeBoard(slot.col, slot.row)
})

canvas.addEventListener('contextmenu', (e) => e.preventDefault())
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  rig.zoom(e.deltaY)
}, { passive: false })

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase()

  // Escape is the only key the shell wants, and while it has a panel up it
  // wants all of them — otherwise the regulator opens behind the settings.
  if (k === 'escape') {
    e.preventDefault()
    menu.toggleSettings()
    return
  }
  if (menu.blocking) return

  if (k === '1') rig.setView('table')
  if (k === '2') rig.setView('chase')
  if (k === '3') rig.setView('cab')

  if (k === 'q') setMode('place')
  if (k === 'e') setMode('build')
  if (k === 'r') {
    if (game.mode === 'place') {
      game.deck = turn(game.deck, game.selected, 1)
      const slot = pickSlot()
      syncGhost(slot?.col ?? null, slot?.row ?? null)
    }
  }
  if (k === 'tab') {
    e.preventDefault()
    game.selected = (game.selected + 1) % Math.max(1, game.deck.hand.length)
  }
  if (k === 'g') setMode('drive')

  // the driving controls
  if (game.mode === 'drive') {
    if (k === 'w') game.controls.regulator = Math.min(1, game.controls.regulator + 0.12)
    if (k === 's') game.controls.regulator = Math.max(0, game.controls.regulator - 0.12)
    if (k === 'arrowdown') game.controls.brake = Math.min(1, game.controls.brake + 0.2)
    if (k === 'arrowup') game.controls.brake = Math.max(0, game.controls.brake - 0.2)
    if (k === 'a') game.controls.cutoff = Math.max(0.15, game.controls.cutoff - 0.05)
    if (k === 'd') game.controls.cutoff = Math.min(0.85, game.controls.cutoff + 0.05)
    if (k === ' ') {
      e.preventDefault()
      game.controls.sanding = true
    }
  }

  // the weather, because it is the cheapest way to change the whole game
  if (k === 'f1') game.weather = DRY
  if (k === 'f2') game.weather = DAMP
  if (k === 'f3') game.weather = WET
})

addEventListener('keyup', (e) => {
  if (e.key === ' ') game.controls.sanding = false
})

addEventListener('resize', () => {
  rig.resize(innerWidth / Math.max(1, innerHeight))
  stage.renderer.setSize(innerWidth, innerHeight, false)
})

/* ------------------------------------------------------------------ verbs */

function setMode(mode: Mode) {
  game.mode = mode
  ghost.clear()
  game.preview = null
  if (mode === 'drive') startDriving()
  if (mode !== 'place') game.message = mode === 'build' ? 'Drag to lay a line.' : game.message
  syncTrack()
}

function placeBoard(col: number, row: number) {
  const card = game.deck.hand[game.selected]
  if (!card) return
  const spec = oriented(card)
  const fit = fits(game.table, spec, col, row)
  if (!fit.ok) {
    game.message = fit.reason ?? 'That board will not go there.'
    return
  }

  game.table = place(game.table, spec, col, row)
  const placed = game.table.sections.get(`${col},${row}`)!
  game.settlements = [...game.settlements, ...siteOn(game.table, placed, game.settlements)]
  game.deck = commit(game.deck, game.selected, fit.matched)
  game.selected = Math.min(game.selected, Math.max(0, game.deck.hand.length - 1))

  // Keep the whole diorama in shot as it grows. Framing it by hand is fine for
  // one board and impossible by twenty, and a player who has to chase the
  // table with the camera stops looking at what they are building.
  const bounds = tableBounds(game.table)
  rig.focus.set((bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2)
  if (rig.view === 'table') {
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ)
    const fit = (span * 1.25) / (2 * Math.tan((rig.camera.fov * Math.PI) / 360))
    rig.tableDistance = Math.max(rig.tableDistance, Math.min(3200, fit))
  }

  game.message =
    fit.matched >= 2
      ? `${describe(card)} — ${fit.matched} sides matched, extra boards drawn.`
      : `${describe(card)} laid.`

  syncBoards()
  syncSettlements()
  ghost.clear()

  if (exhausted(game.deck)) game.message = 'The last board is down. Finish your railway.'
}

function updatePreview(from: Vector3, to: Vector3) {
  const start = snapNode(game.network, from.x, from.z)
  const end = snapNode(game.network, to.x, to.z)
  game.preview = surveyLine(
    game.table,
    start ? { x: start.x, z: start.z } : { x: from.x, z: from.z },
    end ? { x: end.x, z: end.z } : { x: to.x, z: to.z },
    {
      targetGrade: game.targetGrade,
      pins: [start?.y ?? null, end?.y ?? null],
      tangent: start ? tangentAt(game.network, start.id) : null,
    },
  )
  syncTrack()
}

function commitLine(from: Vector3, to: Vector3) {
  updatePreview(from, to)
  const survey = game.preview
  if (!survey) {
    game.message = 'There is no board under that line.'
    return
  }
  if (survey.cost > game.funds) {
    game.message = `That line costs £${survey.cost.toLocaleString()} and you have £${Math.round(game.funds).toLocaleString()}.`
    return
  }

  const start = snapNode(game.network, from.x, from.z)
  const end = snapNode(game.network, to.x, to.z)
  game.network = addLine(game.network, survey, { a: start?.id, b: end?.id })
  game.funds -= survey.cost

  // Actually dig what was paid for. Anything carried on structure or bored
  // through the hill leaves the ground where it is.
  const skip = survey.points.map((p, i) => {
    const clearance = p[1] - survey.ground[i]
    return clearance > DECK_CLEARANCE || clearance < -TUNNEL_DEPTH
  })
  for (const k of reshapeForLine(game.table, survey.points, skip)) rebuildBoard(k)

  const updated = updateSettlements(game.settlements, game.network)
  game.settlements = updated.settlements
  syncSettlements()

  const grade = (survey.rulingGrade * 100).toFixed(1)
  const holds = ruling(game.consist, game.weather)
  game.message =
    survey.rulingGrade > holds
      ? `Laid at 1 in ${Math.round(1 / survey.rulingGrade)} — steeper than she will hold loaded.`
      : `Laid: ${Math.round(survey.length)} m at ${grade}%. £${survey.cost.toLocaleString()}.`
  if (updated.grown.length > 0) {
    game.message += ` ${updated.grown.map((s) => s.name).join(', ')} growing.`
  }
}

/** Put the train on the longest run the network offers and hand over control. */
function startDriving() {
  if (game.network.edges.length === 0) {
    game.message = 'There is no railway to drive on yet.'
    game.mode = 'build'
    return
  }
  const startNode = game.network.edges[0].a
  const run = longestRun(game.network, startNode)
  const joined = joinRun(run, startNode)
  if (!joined) return

  game.route = routeOf(joined)
  game.train = initialState()
  game.controls = releasedControls()

  if (!trainModel) {
    trainModel = buildTrain(game.consist.wagons.map((w) => w.kind))
    stage.props.add(trainModel.group)
    rig.train = trainModel.vehicles[0]
    rig.cabAnchor = trainModel.cabAnchor
  }
  rig.setView('cab')
  game.message = 'Regulator on W, brake on the arrow keys. Sand with space.'
}

/** Sit each vehicle on the line, nose to tail behind the engine. */
function placeVehicles() {
  if (!trainModel || !game.route) return
  const route = game.route
  let offset = 0
  const spacing = [0, 11.5, 9.4, 9.4, 9.4, 9.4, 9.4, 9.4, 9.4, 9.4]

  trainModel.vehicles.forEach((v: Object3D, i: number) => {
    offset += spacing[i] ?? 9.4
    const s = Math.max(0, game.train.s - offset + spacing[0])
    const here = route.pointAt(s)
    const ahead = route.pointAt(Math.min(route.length, s + 2))
    v.position.set(here[0], here[1] + 0.02, here[2])
    v.lookAt(new Vector3(ahead[0], ahead[1] + 0.02, ahead[2]))
  })
}

/* ------------------------------------------------------------------- loop */

const DT = 1 / 120
let accumulator = 0
let previous = performance.now()
let lastReport = { stalled: false, grade: 0, effort: 0 }

function simulate(seconds: number) {
  if (!game.route || game.mode !== 'drive') return
  accumulator += seconds
  // Never try to catch up more than a quarter second, or a stall on a slow
  // frame turns into a spiral of doom.
  accumulator = Math.min(accumulator, 0.25)
  while (accumulator >= DT) {
    const out = step(game.train, {
      consist: game.consist,
      track: game.route,
      controls: game.controls,
      weather: game.weather,
      dt: DT,
    })
    game.train = out.state
    lastReport = { stalled: out.report.stalled, grade: out.report.grade, effort: out.report.effort }
    accumulator -= DT
  }
  placeVehicles()
}

function render() {
  stage.renderer.render(stage.scene, rig.camera)
}

function frame(now: number) {
  const dt = Math.min(0.1, (now - previous) / 1000)
  previous = now

  simulate(dt)
  rig.update(dt)

  // Follow the sun a little so shadows stay useful wherever the table grows.
  const b = tableBounds(game.table)
  stage.key.target.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2)
  stage.key.position.set(
    (b.minX + b.maxX) / 2 + 760,
    1150,
    (b.minZ + b.maxZ) / 2 + 520,
  )
  stage.key.target.updateMatrixWorld()

  pushUI()
  render()
  requestAnimationFrame(frame)
}

/**
 * Hand the current state to the instruments and to the tutorial.
 *
 * Called from the animation frame and from the watchdog both, because a
 * backgrounded tab fires no animation frames and the watchdog used to redraw
 * the scene without refreshing the panels — so the picture moved while the
 * gauges sat frozen, which reads as a broken game rather than a stalled
 * scheduler.
 */
function pushUI() {
  ui.update({
    mode: game.mode,
    view: rig.view,
    message: game.message,
    funds: game.funds,
    deck: game.deck,
    selected: game.selected,
    settlements: game.settlements,
    population: population(game.settlements),
    network: game.network,
    preview: game.preview,
    train: game.train,
    controls: game.controls,
    weather: game.weather,
    report: lastReport,
    consist: game.consist,
    route: game.route,
  })

  // One way only: the tutorial reads this and can never write back.
  menu.sync({
    mode: game.mode,
    loco: game.consist.loco.name,
    holds: ruling(game.consist, game.weather),
    minRadius: minCurveRadius(game.consist.loco),
    boards: game.table.sections.size,
    lineMetres: game.network.edges.reduce((n, edge) => n + edge.length, 0),
    speed: game.train.v,
    surveying: game.preview !== null,
  })
}

stage.renderer.setSize(innerWidth, innerHeight, false)
requestAnimationFrame(frame)

/**
 * The watchdog. A panel that is not composited never fires an animation frame,
 * and the result looks exactly like a renderer that has crashed. This keeps the
 * picture alive at a low rate whatever the host is doing.
 */
setInterval(() => {
  if (performance.now() - previous > 500) {
    previous = performance.now()
    rig.update(1 / 30)
    pushUI()
    render()
  }
}, 250)

/* ------------------------------------------------------------ the dev seam */

declare global {
  interface Window {
    RAILHEAD: unknown
  }
}

window.RAILHEAD = {
  game,
  rig,
  stage,
  /** Run the train headless for a while and report what happened. */
  sim(seconds = 300, controls: Partial<Controls> = {}) {
    if (!game.route) return { error: 'no route — build a line and press G first' }
    Object.assign(game.controls, { regulator: 1, cutoff: 0.7, brake: 0, ...controls })
    let state = initialState(game.train.s)
    let stalled = false
    let peak = 0
    for (let i = 0; i < seconds / DT; i++) {
      const out = step(state, {
        consist: game.consist,
        track: game.route,
        controls: game.controls,
        weather: game.weather,
        dt: DT,
      })
      state = out.state
      peak = Math.max(peak, state.v)
      if (out.report.stalled) stalled = true
      if (out.report.atEnd) break
    }
    game.train = state
    return {
      reached: Math.round(state.s),
      of: Math.round(game.route.length),
      peakKmh: +(peak * 3.6).toFixed(1),
      steam: +state.steam.toFixed(2),
      stalled,
    }
  },
  /** What the current railway asks of the engine, versus what she can give. */
  census() {
    return {
      boards: game.table.sections.size,
      lines: game.network.edges.length,
      metres: Math.round(totalLength(game.network)),
      spent: totalCost(game.network),
      settlements: game.settlements.length,
      population: population(game.settlements),
      rulingDry: +(ruling(game.consist, DRY) * 100).toFixed(2),
      rulingWet: +(ruling(game.consist, WET) * 100).toFixed(2),
      trainTonnes: Math.round(consistMass(game.consist) / 1000),
      stopFrom40: Math.round(stoppingDistance(game.consist, game.weather, 11.1)),
    }
  },
  openSlots: () => openSlots(game.table, oriented(game.deck.hand[game.selected])),
  heightAt: (x: number, z: number) => heightAt(game.table, x, z),
  hasGround: (x: number, z: number) => hasGround(game.table, x, z),

  /* --- the same verbs the mouse drives, callable from a script ---------
   * Balancing this game by clicking is hopeless: a table is thirty boards and
   * a railway is a dozen drags, and the interesting question is what happens
   * on the twentieth minute. These let a whole game be played in a loop. */

  /** Select a card, rotate it, and put it down. */
  placeAt(col: number, row: number, card = 0, rotation = 0) {
    game.selected = Math.max(0, Math.min(game.deck.hand.length - 1, card))
    game.deck = turn(game.deck, game.selected, rotation)
    placeBoard(col, row)
    return { message: game.message, boards: game.table.sections.size }
  },

  /** Fill the table by always taking the best-scoring legal slot going. */
  autoPlace(count = 8) {
    for (let i = 0; i < count && game.deck.hand.length > 0; i++) {
      let best: { col: number; row: number; card: number; rotation: number; score: number } | null = null
      for (let c = 0; c < game.deck.hand.length; c++) {
        for (let r = 0; r < 4; r++) {
          const spec = oriented({ ...game.deck.hand[c], rotation: game.deck.hand[c].rotation + r })
          for (const slot of openSlots(game.table, spec)) {
            if (!best || slot.fit.score > best.score) {
              best = { col: slot.col, row: slot.row, card: c, rotation: r, score: slot.fit.score }
            }
          }
        }
      }
      if (!best) break
      game.selected = best.card
      game.deck = turn(game.deck, best.card, best.rotation)
      placeBoard(best.col, best.row)
    }
    return { boards: game.table.sections.size, settlements: game.settlements.length }
  },

  /** Survey and commit a line, exactly as a drag would. */
  layLine(x1: number, z1: number, x2: number, z2: number, targetGrade = EASY_GRADE) {
    game.targetGrade = targetGrade
    commitLine(new Vector3(x1, 0, z1), new Vector3(x2, 0, z2))
    game.preview = null
    syncTrack()
    const last = game.network.edges[game.network.edges.length - 1]
    return last
      ? {
          message: game.message,
          metres: Math.round(last.length),
          ruling: +(last.rulingGrade * 100).toFixed(2),
          cost: last.cost,
        }
      : { message: game.message }
  },

  /** Price a line without building it. */
  quote(x1: number, z1: number, x2: number, z2: number, targetGrade = EASY_GRADE) {
    const s = surveyLine(game.table, { x: x1, z: z1 }, { x: x2, z: z2 }, { targetGrade })
    if (!s) return null
    return {
      metres: Math.round(s.length),
      ruling: +(s.rulingGrade * 100).toFixed(2),
      max: +(s.maxGrade * 100).toFixed(2),
      radius: Number.isFinite(s.minRadius) ? Math.round(s.minRadius) : null,
      earthworks: Math.round(s.cut + s.fill),
      bridged: Math.round(s.bridged),
      tunnelled: Math.round(s.tunnelled),
      cost: s.cost,
    }
  },

  drive: () => setMode('drive'),
  view: (v: 'table' | 'chase' | 'cab') => rig.setView(v),
}

/* ------------------------------------------------------------ first board */

// Lay the opening board so the player is never looking at an empty table
// wondering what the game is.
placeBoard(0, 0)
game.message = 'Place boards to build the country. E to survey a line, G to drive it.'

export type { Card, Deck }
