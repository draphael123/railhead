/**
 * These tests are not really about correctness of arithmetic. They are the
 * only way to find out whether the *game* works, because the question "is a
 * 3% bank a real obstacle or a non-event?" is answered by physics I cannot
 * eyeball. Every number asserted here is a design decision.
 *
 * Sample size lesson from BANNERLINE applies: run the actual sim, not a
 * mental model of it.
 */
import { describe, expect, it } from 'vitest'
import {
  BOGIE,
  CONSOLIDATION,
  LOCOMOTIVES,
  MOGUL,
  DRY,
  WET,
  DAMP,
  G,
  type Controls,
  type Consist,
  type TrackQuery,
  adhesionLimit,
  axleLoad,
  consistMass,
  constantGrade,
  curveGrade,
  initialState,
  makeConsist,
  minCurveRadius,
  rollingResistance,
  ruling,
  step,
  stoppingDistance,
  straightLevelTrack,
} from './locomotive'

const working = (over: Partial<Controls> = {}): Controls => ({
  regulator: 1,
  cutoff: 0.75,
  brake: 0,
  sanding: false,
  reverse: false,
  ...over,
})

/** A construction train: rail, sleepers, ballast and a brake van. */
const constructionTrain = () =>
  makeConsist(MOGUL, [
    'rail',
    'rail',
    'sleepers',
    'sleepers',
    'ballast',
    'ballast',
    'ballast',
    'van',
  ])

const lightEngine = () => makeConsist(MOGUL, [])

/** Run the train until something decides the outcome. Returns what happened. */
function run(
  consist: Consist,
  track: TrackQuery,
  controls: Controls,
  weather = DRY,
  seconds = 600,
) {
  let state = initialState()
  const dt = 1 / 120
  let report = step(state, { consist, track, controls, weather, dt }).report
  let peak = 0
  for (let i = 0; i < seconds / dt; i++) {
    const out = step(state, { consist, track, controls, weather, dt })
    state = out.state
    report = out.report
    peak = Math.max(peak, state.v)
    if (report.atEnd) break
  }
  return { state, report, peak }
}

describe('the forces, and how badly they differ in size', () => {
  const train = constructionTrain()
  const mass = consistMass(train)

  it('is a bit under 400 tonnes of construction train', () => {
    expect(mass / 1000).toBeGreaterThan(330)
    expect(mass / 1000).toBeLessThan(400)
  })

  it('makes gradient dominate everything else by an order of magnitude', () => {
    const rolling = rollingResistance(mass, 8)
    const onFourPercent = mass * G * 0.04
    expect(onFourPercent / rolling).toBeGreaterThan(15)
  })

  it('charges a 200 m curve about a third of a percent in grade', () => {
    expect(curveGrade(1 / 200)).toBeGreaterThan(0.002)
    expect(curveGrade(1 / 200)).toBeLessThan(0.005)
  })
})

describe('what she will actually climb', () => {
  it('runs away on the level', () => {
    const { peak } = run(constructionTrain(), straightLevelTrack(20_000), working())
    expect(peak).toBeGreaterThan(10)
  })

  it('climbs 1 in 100 without drama', () => {
    const { peak } = run(constructionTrain(), constantGrade(0.01, 20_000), working())
    expect(peak).toBeGreaterThan(6)
  })

  it('is hurt but not beaten by 1 in 50', () => {
    const { peak } = run(constructionTrain(), constantGrade(0.02, 20_000), working())
    expect(peak).toBeGreaterThan(1.5)
    expect(peak).toBeLessThan(9)
  })

  /**
   * The headline design number. If a loaded train walks up 4% then the whole
   * game is pointless, because there is no reason to survey anything — you
   * would just lay the line straight at whatever you wanted to reach.
   */
  it('is stopped by 1 in 25 with a loaded train', () => {
    const { report, peak } = run(constructionTrain(), constantGrade(0.04, 20_000), working(), DRY, 300)
    expect(peak).toBeLessThan(2)
    expect(report.stalled).toBe(true)
  })

  it('but a light engine gets up 1 in 25 perfectly well', () => {
    const { peak } = run(lightEngine(), constantGrade(0.04, 20_000), working())
    expect(peak).toBeGreaterThan(5)
  })

  it('puts the ruling gradient for a loaded train between 2% and 3.5%', () => {
    const r = ruling(constructionTrain(), DRY)
    expect(r).toBeGreaterThan(0.02)
    expect(r).toBeLessThan(0.035)
  })
})

describe('weather changes which railway you own', () => {
  it('cuts what she can hold roughly in half when wet', () => {
    const dry = ruling(constructionTrain(), DRY)
    const wet = ruling(constructionTrain(), WET)
    expect(wet).toBeLessThan(dry * 0.65)
  })

  it('shuts a bank she manages dry', () => {
    const bank = constantGrade(0.022, 20_000)
    const dry = run(constructionTrain(), bank, working(), DRY, 300)
    const wet = run(constructionTrain(), bank, working(), WET, 300)
    expect(dry.peak).toBeGreaterThan(1.5)
    expect(wet.peak).toBeLessThan(dry.peak * 0.6)
  })

  /**
   * Sand matters most exactly when you are worst off, which is the reason it
   * is a limited resource and not a switch you leave on. On wet rail adhesion
   * is what is stopping you, so sand nearly restores the railway.
   */
  it('nearly gives the railway back when it is wet', () => {
    const plain = ruling(constructionTrain(), WET, { sanding: false })
    const sanded = ruling(constructionTrain(), WET, { sanding: true })
    expect(sanded).toBeGreaterThan(plain * 1.5)
    expect(sanded).toBeGreaterThan(ruling(constructionTrain(), DRY) * 0.9)
  })

  /**
   * But it cannot make her stronger than her own cylinders. On damp rail she
   * is already effort-limited rather than adhesion-limited, so sanding buys
   * almost nothing — which is the correct and slightly disappointing answer.
   */
  it('cannot pull harder than the engine, however much you sand', () => {
    const plain = ruling(constructionTrain(), DAMP, { sanding: false })
    const sanded = ruling(constructionTrain(), DAMP, { sanding: true })
    expect(sanded).toBeGreaterThan(plain)
    expect(sanded).toBeLessThan(plain * 1.12)
    expect(sanded).toBeCloseTo(ruling(constructionTrain(), DRY), 5)
  })

  it('slips the wheels rather than pulling, when asked too hard on wet rail', () => {
    let state = initialState()
    const consist = constructionTrain()
    const track = constantGrade(0.03, 5000)
    for (let i = 0; i < 240; i++) {
      state = step(state, { consist, track, controls: working(), weather: WET, dt: 1 / 120 }).state
    }
    expect(state.slipping).toBe(true)
    expect(adhesionLimit(MOGUL, WET, false)).toBeLessThan(
      adhesionLimit(MOGUL, DRY, false),
    )
  })
})

describe('stopping, which is the other half of laying a gradient', () => {
  it('takes hundreds of metres to pull up from 40 km/h', () => {
    const d = stoppingDistance(constructionTrain(), DRY, 11.1)
    expect(d).toBeGreaterThan(120)
    expect(d).toBeLessThan(600)
  })

  it('takes considerably longer running downhill', () => {
    const level = stoppingDistance(constructionTrain(), DRY, 11.1, 0)
    const falling = stoppingDistance(constructionTrain(), DRY, 11.1, -0.03)
    expect(falling).toBeGreaterThan(level * 1.4)
  })

  it('does not let a standing train creep away down a bank with brakes on', () => {
    let state = initialState()
    const consist = constructionTrain()
    const track = constantGrade(0.03, 5000)
    const controls = working({ regulator: 0, brake: 1 })
    for (let i = 0; i < 1200; i++) {
      state = step(state, { consist, track, controls, weather: DRY, dt: 1 / 120 }).state
    }
    expect(state.v).toBe(0)
    expect(state.s).toBe(0)
  })
})

describe('the boiler is what makes a long bank different from a steep one', () => {
  it('empties the glass when flogged up a long climb', () => {
    const { state } = run(constructionTrain(), constantGrade(0.018, 30_000), working(), DRY, 900)
    expect(state.steam).toBeLessThan(0.5)
  })

  it('keeps her pressure at an easier cutoff', () => {
    const hard = run(constructionTrain(), constantGrade(0.012, 30_000), working({ cutoff: 0.85 }), DRY, 600)
    const easy = run(constructionTrain(), constantGrade(0.012, 30_000), working({ cutoff: 0.3 }), DRY, 600)
    expect(easy.state.steam).toBeGreaterThan(hard.state.steam)
  })

  it('recovers when she is eased', () => {
    const consist = constructionTrain()
    const track = constantGrade(0.02, 40_000)
    let state = initialState()
    const dt = 1 / 120
    for (let i = 0; i < 120 * 400; i++) {
      state = step(state, { consist, track, controls: working(), weather: DRY, dt }).state
    }
    const drained = state.steam
    for (let i = 0; i < 120 * 200; i++) {
      state = step(state, {
        consist,
        track,
        controls: working({ regulator: 0, brake: 1 }),
        weather: DRY,
        dt,
      }).state
    }
    expect(state.steam).toBeGreaterThan(drained)
  })
})

describe('determinism', () => {
  it('gives identical results for identical inputs', () => {
    const a = run(constructionTrain(), constantGrade(0.015, 8000), working())
    const b = run(constructionTrain(), constantGrade(0.015, 8000), working())
    expect(a.state.s).toBe(b.state.s)
    expect(a.state.v).toBe(b.state.v)
    expect(a.state.steam).toBe(b.state.steam)
  })
})

/* ------------------------------------------------------------ the roster */

/**
 * The shed is the character sheet, so what matters is not any one engine's
 * numbers but that the three of them disagree — and disagree in opposite
 * directions, so that picking one is a real decision rather than an upgrade.
 */
describe('the shed', () => {
  /** Six loaded ballast wagons: the construction train the game is balanced on. */
  const train = (spec: typeof MOGUL) =>
    makeConsist(spec, ['ballast', 'ballast', 'ballast', 'ballast', 'ballast', 'ballast'])

  it('describes a triangle with no dominant corner', () => {
    const pull = (spec: typeof MOGUL) => ruling(train(spec), DRY)

    // Pull: the big engine wins.
    expect(pull(CONSOLIDATION)).toBeGreaterThan(pull(MOGUL))
    expect(pull(MOGUL)).toBeGreaterThan(pull(BOGIE))

    // Curves: exactly reversed. Every axle you couple to the rods is another
    // metre that cannot steer.
    expect(minCurveRadius(BOGIE)).toBeLessThan(minCurveRadius(MOGUL))
    expect(minCurveRadius(MOGUL)).toBeLessThan(minCurveRadius(CONSOLIDATION))

    // Speed: reversed again.
    expect(BOGIE.maxSpeed).toBeGreaterThan(MOGUL.maxSpeed)
    expect(MOGUL.maxSpeed).toBeGreaterThan(CONSOLIDATION.maxSpeed)

    // And what the structures underneath have to carry, once more reversed,
    // so the engine that climbs best is also the one that costs most to
    // build a road for.
    expect(axleLoad(BOGIE)).toBeLessThan(axleLoad(MOGUL))
    expect(axleLoad(MOGUL)).toBeLessThan(axleLoad(CONSOLIDATION))
  })

  it('spreads the ruling gradient far enough to change where a line can go', () => {
    // 1 in 55, 1 in 36, 1 in 25 on dry rail. Three genuinely different
    // railways: a bank the Consolidation shrugs at is a wall to the Bogie.
    expect(1 / ruling(train(BOGIE), DRY)).toBeGreaterThan(45)
    expect(1 / ruling(train(MOGUL), DRY)).toBeCloseTo(36, 0)
    expect(1 / ruling(train(CONSOLIDATION), DRY)).toBeLessThan(28)
  })

  it('keeps the Mogul where the original balance put her', () => {
    // The engine you start with, quoted at about 1 in 39 by the author of
    // this file, so 2% is a working railway and 4% is a wall. Anything that
    // moves this number moves the whole difficulty curve.
    const held = 1 / ruling(train(MOGUL), DRY)
    expect(held).toBeGreaterThan(33)
    expect(held).toBeLessThan(42)
  })

  it('never lets an engine slip on dry rail, so weather stays an event', () => {
    // The invariant the original file asserted for the Mogul, now held for
    // the whole roster: effort is limited by the regulator on a dry day and
    // by grip on a wet one.
    for (const spec of LOCOMOTIVES) {
      expect(spec.startingEffort).toBeLessThan(adhesionLimit(spec, DRY, false))
      expect(spec.startingEffort).toBeGreaterThan(adhesionLimit(spec, WET, false))
    }
  })

  it('costs every engine most of its climb in the wet', () => {
    for (const spec of LOCOMOTIVES) {
      expect(ruling(train(spec), WET)).toBeLessThan(ruling(train(spec), DRY) * 0.75)
    }
  })
})
