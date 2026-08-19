/**
 * The locomotive, as a machine you have to work.
 *
 * This is the load-bearing system of the whole game. Every other part — the
 * survey, the profiler, the money — exists to feed numbers into this file, and
 * the point of the game is that those numbers come back at you here as
 * something you feel. A gradient is not a stat in a tooltip; it is the reason
 * you are losing speed with the regulator wide open and the boiler falling.
 *
 * Three forces decide everything, and it is worth writing down how badly they
 * differ in size, because it is the whole reason railways are shaped the way
 * they are:
 *
 *   rolling resistance on the level   ~7 N per tonne
 *   curve resistance on a 200 m curve ~32 N per tonne
 *   grade resistance on 1 in 25 (4%)  ~392 N per tonne
 *
 * Gradient beats everything else by more than an order of magnitude. A player
 * who saves two minutes of building by taking a line straight over a shoulder
 * instead of around it has committed their locomotive to fifty times the work,
 * for as long as that railway exists. That trade is the game.
 *
 * Everything here is SI: metres, seconds, kilograms, newtons, pascals. The
 * integrator is fixed-step and pure, so `sim.ts` can run a whole journey
 * headless in a test without a renderer.
 */

export const G = 9.80665

/* ------------------------------------------------------------------ track */

/**
 * What the physics needs to know about the line under the train. The rail
 * module implements this over a real route; tests implement it over a made-up
 * one, which is the point of keeping it this small.
 */
export interface TrackQuery {
  /** Metres of line available. */
  length: number
  /** Rise over run at a distance along the line. Positive is uphill. */
  gradeAt(s: number): number
  /** 1 / radius in metres. Zero on straight track. */
  curvatureAt(s: number): number
}

export const straightLevelTrack = (length = 1e6): TrackQuery => ({
  length,
  gradeAt: () => 0,
  curvatureAt: () => 0,
})

/** A constant gradient, for reasoning about one hill at a time. */
export const constantGrade = (grade: number, length = 1e6): TrackQuery => ({
  length,
  gradeAt: () => grade,
  curvatureAt: () => 0,
})

/* --------------------------------------------------------------- the loco */

export interface LocoSpec {
  name: string
  /** Locomotive and tender, kilograms. */
  mass: number
  /** Of that mass, how much sits on the coupled driving wheels. */
  adhesiveMass: number
  /** Starting tractive effort at full regulator and full cutoff, newtons. */
  startingEffort: number
  /** Indicated power at the drawbar, watts. Caps effort once she is moving. */
  power: number
  /** Metres per second she will not exceed however much you ask. */
  maxSpeed: number
  /** Working boiler pressure, pascals. Cosmetic — the gauge reads from it. */
  boilerPressure: number
  /** Fractions of a full glass the fire makes per second at rest. */
  steamRate: number
  /** Fractions of a glass spent per joule of work at the drawbar. */
  steamPerJoule: number
  /**
   * How many axles are coupled to the rods. Divides the adhesive mass into
   * the axle load, which is what a bridge or a length of ballast actually
   * feels.
   */
  drivingAxles: number
  /**
   * Metres between the outermost coupled axles. Nothing between them can
   * steer, so this — not the total length — is what decides how tight a
   * curve she will take.
   */
  rigidWheelbase: number
}

/**
 * A six-coupled goods engine — the sort of thing that actually built frontier
 * railways. Slow, ungainly, and with most of her weight pressed onto the
 * driving wheels, because on a construction line you need pull, not speed.
 *
 * These numbers are the game's difficulty curve, so they are chosen rather
 * than looked up. Two relationships matter and both are asserted in the tests:
 *
 *   startingEffort < dry adhesion limit    — she never slips on dry rail, so
 *                                            wet weather is a real event and
 *                                            not just background noise
 *   startingEffort ≈ 96 kN vs a 368 t
 *   construction train                     — puts her ruling gradient at about
 *                                            1 in 39, so 2% is a working
 *                                            railway and 4% is a wall
 */
export const MOGUL: LocoSpec = {
  name: 'Mogul',
  mass: 48_000 + 34_000,
  adhesiveMass: 48_000,
  startingEffort: 96_000,
  power: 560_000,
  maxSpeed: 20, // ~72 km/h, and she will not enjoy it
  boilerPressure: 1_030_000, // 150 psi
  steamRate: 0.008,
  steamPerJoule: 1.4e-8,
  drivingAxles: 3,
  rigidWheelbase: 4.5,
}

/**
 * A light bogie engine with big wheels and only two coupled axles. Built to
 * run, not to pull: the leading truck holds her steady at speed and the short
 * rigid wheelbase takes curves nothing else will, but with barely half the
 * Mogul's weight pressed onto the rails she runs out of grip on any real
 * bank.
 *
 * The engine for easy country you want to cross quickly, and for threading a
 * line around a hill instead of over it.
 */
export const BOGIE: LocoSpec = {
  name: 'Bogie',
  mass: 40_000 + 30_000,
  adhesiveMass: 28_000,
  startingEffort: 62_000,
  power: 520_000,
  maxSpeed: 28, // ~100 km/h, and she is happy there
  boilerPressure: 1_100_000, // 160 psi
  steamRate: 0.0075,
  steamPerJoule: 1.3e-8,
  drivingAxles: 2,
  rigidWheelbase: 2.7,
}

/**
 * Eight coupled wheels and a boiler to feed them. She will drag a
 * construction train up a bank that stalls anything else on the roster, and
 * charges you for it twice: eighteen tonnes on every driving axle, so the
 * structures under her cost more, and five metres of rigid wheelbase, so the
 * curves have to open out to let her round them at all.
 *
 * The three engines are meant to be a triangle with no dominant corner, which
 * `describes a triangle` asserts:
 *
 *   pull    Consolidation > Mogul > Bogie
 *   curves  Bogie         > Mogul > Consolidation
 *   speed   Bogie         > Mogul > Consolidation
 *
 * Power costs you curves and bridges. Speed and agility cost you grade.
 */
export const CONSOLIDATION: LocoSpec = {
  name: 'Consolidation',
  mass: 78_000 + 40_000,
  adhesiveMass: 72_000,
  startingEffort: 150_000,
  power: 700_000,
  maxSpeed: 13, // ~47 km/h and no argument about it
  boilerPressure: 1_240_000, // 180 psi
  steamRate: 0.0105,
  steamPerJoule: 1.55e-8,
  drivingAxles: 4,
  rigidWheelbase: 5.2,
}

/** Everything in the shed, in the order the works offers them. */
export const LOCOMOTIVES: LocoSpec[] = [BOGIE, MOGUL, CONSOLIDATION]

/**
 * Tonnes pressed onto each coupled axle. What a bridge, a culvert or a
 * stretch of soft ballast has to carry, and the reason the big engine is not
 * simply the best one.
 */
export const axleLoad = (spec: LocoSpec) => spec.adhesiveMass / spec.drivingAxles / 1000

/**
 * The tightest curve she will round, metres.
 *
 * Real minimum radius falls out of flange wear, lateral play and how much
 * side-rod bind the shed will tolerate, none of which this game models. What
 * survives is the part the player has to feel: the longer the rigid
 * wheelbase, the wider the curve, proportionally.
 */
export const MIN_RADIUS_PER_METRE = 34
export const minCurveRadius = (spec: LocoSpec) => MIN_RADIUS_PER_METRE * spec.rigidWheelbase

/* ------------------------------------------------------------- the consist */

export interface Wagon {
  kind: 'ballast' | 'rail' | 'sleepers' | 'van'
  /** Loaded mass, kilograms. */
  mass: number
}

export const WAGON_MASS: Record<Wagon['kind'], number> = {
  ballast: 44_000,
  rail: 38_000,
  sleepers: 32_000,
  van: 14_000,
}

export interface Consist {
  loco: LocoSpec
  wagons: Wagon[]
}

export const consistMass = (c: Consist) =>
  c.loco.mass + c.wagons.reduce((n, w) => n + w.mass, 0)

/** Metres of train, used for where the brake van sits and how long a curve holds you. */
export const consistLength = (c: Consist) => 19 + c.wagons.length * 9

export const makeConsist = (loco: LocoSpec, kinds: Wagon['kind'][]): Consist => ({
  loco,
  wagons: kinds.map((kind) => ({ kind, mass: WAGON_MASS[kind] })),
})

/* ------------------------------------------------------------- conditions */

export interface Weather {
  /**
   * Coefficient of friction between wheel and rail. Dry and sanded is about
   * 0.30; wet leaves in a cutting will take you under 0.12, at which point a
   * gradient you climbed yesterday is simply shut to you.
   */
  adhesion: number
  label: string
}

export const DRY: Weather = { adhesion: 0.3, label: 'Dry' }
export const DAMP: Weather = { adhesion: 0.19, label: 'Damp' }
export const WET: Weather = { adhesion: 0.12, label: 'Wet' }

/* ------------------------------------------------------------ the controls */

export interface Controls {
  /** 0 shut, 1 wide open. */
  regulator: number
  /**
   * Valve cutoff as a fraction of the stroke. Long cutoff (0.75) gives you
   * every newton she has and drinks steam; short cutoff (0.25) is how you
   * actually run once she is moving. Getting this wrong is how you arrive at
   * the foot of a bank with no pressure.
   */
  cutoff: number
  /** 0 released, 1 full application. */
  brake: number
  /** Sand on the rail buys you adhesion and runs out. */
  sanding: boolean
  reverse: boolean
}

export const releasedControls = (): Controls => ({
  regulator: 0,
  cutoff: 0.6,
  brake: 1,
  sanding: false,
  reverse: false,
})

/* ---------------------------------------------------------------- the state */

export interface TrainState {
  /** Metres travelled along the route. */
  s: number
  /** Metres per second, always positive; `reverse` says which way she faces. */
  v: number
  /** Fraction of working pressure remaining, 0..1. */
  steam: number
  /** How far the brakes have actually come on, which lags the handle. */
  brakePipe: number
  /** True while the drivers are turning faster than the train is moving. */
  slipping: boolean
  /** Sand left, in seconds of use. */
  sand: number
  stopped: boolean
}

export const initialState = (s = 0): TrainState => ({
  s,
  v: 0,
  steam: 1,
  brakePipe: 1,
  slipping: false,
  sand: 180,
  stopped: true,
})

/* ---------------------------------------------------------------- forces */

/**
 * Modified Davis rolling resistance, in newtons for the whole train.
 *
 * The constant term is journal and rail friction, the linear term is flange
 * and oscillation, the square term is air. At the speeds a construction train
 * works the constant term is nearly all of it, which is why this never once
 * decides anything — it is here so the train coasts to a stop honestly rather
 * than rolling forever.
 */
export function rollingResistance(massKg: number, v: number): number {
  const tonnes = massKg / 1000
  return tonnes * (6.4 + 0.28 * v) + 0.55 * v * v
}

/**
 * Curve resistance as an equivalent gradient.
 *
 * The old rule of thumb is that a degree of curvature costs you about 0.04% in
 * grade; converted out of chains and degrees that lands near 0.65/R. A 200 m
 * curve therefore costs about a third of a percent — small next to a real
 * bank, but it is charged on every single trip, and it is why the profiler
 * shows you your radii.
 */
export const curveGrade = (curvature: number) => 0.65 * Math.abs(curvature)

/**
 * Tractive effort the engine is *asking* for, before the rail gets a say.
 *
 * At a stand she can produce her full starting effort. Once moving, she is
 * power-limited: the same engine that will start 700 tonnes cannot accelerate
 * it, because effort falls as speed rises. Cutoff scales both the effort and
 * the appetite for steam, and low boiler pressure scales down what is left.
 */
export function demandedEffort(spec: LocoSpec, c: Controls, state: TrainState): number {
  if (c.regulator <= 0) return 0
  const cutoff = Math.max(0.15, Math.min(0.85, c.cutoff))
  // Effort falls away as cutoff shortens, but not linearly — there is still
  // useful pull at 25% because the steam expands.
  const cutoffFactor = 0.42 + 0.58 * (cutoff / 0.85)
  const atRest = spec.startingEffort * c.regulator * cutoffFactor

  // Power limit. Guarded at very low speed or this divides by nothing.
  const limited = state.v > 0.6 ? (spec.power * c.regulator) / state.v : Infinity

  // A boiler that has been flogged cannot make the effort it says on paper.
  // Below a third of a glass the engine is barely worth the coal.
  const pressure = Math.max(0, Math.min(1, state.steam))
  const fromSteam = pressure < 0.35 ? pressure / 0.35 : 1

  const speedTaper = Math.max(0, 1 - Math.pow(state.v / spec.maxSpeed, 3))
  return Math.min(atRest, limited) * fromSteam * speedTaper
}

/**
 * The most the rail will hold before the wheels turn without her.
 *
 * This is the ceiling that makes a wet morning a different game from a dry
 * one, and it is why an engine's adhesive weight matters more than her
 * nominal effort on anything steep.
 */
export function adhesionLimit(spec: LocoSpec, weather: Weather, sanding: boolean): number {
  const mu = weather.adhesion + (sanding ? 0.08 : 0)
  return mu * spec.adhesiveMass * G
}

/**
 * Braking force available. Deliberately feeble.
 *
 * A partly-fitted goods train of this era stops at something like 0.06 g with
 * everything hard on, and the brake takes seconds to propagate down the pipe.
 * From 40 km/h that is well over a hundred metres of stopping distance, which
 * is the number that turns a descent you built carelessly into a real problem.
 */
export const BRAKE_DECEL = 0.06 * G
/** Seconds for the brake pipe to come fully on or off. */
export const BRAKE_LAG = 4.5

export function brakingForce(massKg: number, applied: number, weather: Weather): number {
  const limit = weather.adhesion * massKg * G
  return Math.min(applied * BRAKE_DECEL * massKg, limit)
}

/* -------------------------------------------------------------- the step */

export interface StepInput {
  consist: Consist
  track: TrackQuery
  controls: Controls
  weather: Weather
  /** Seconds. Keep this fixed; 1/120 is what the game runs. */
  dt: number
}

export interface StepReport {
  /** Newtons actually delivered at the rail. */
  effort: number
  /** Newtons resisting, everything summed. */
  resistance: number
  /** The gradient under the train right now. */
  grade: number
  /** Metres per second squared. */
  acceleration: number
  /** True when she has stalled with the regulator open — the failure state. */
  stalled: boolean
  atEnd: boolean
}

/**
 * Advance the train one fixed step. Pure: state in, state out.
 *
 * The order matters. Effort is asked for, then the rail caps it, then
 * resistance is subtracted, and only then does anything move — so a slip is
 * decided before it can accelerate anything, and a stall is simply what
 * happens when the capped effort does not reach the resistance.
 */
export function step(
  state: TrainState,
  input: StepInput,
): { state: TrainState; report: StepReport } {
  const { consist, track, controls, weather, dt } = input
  const spec = consist.loco
  const mass = consistMass(consist)

  const grade = track.gradeAt(state.s)
  const curve = track.curvatureAt(state.s)

  // --- brake pipe lags the handle in both directions
  const wanted = Math.max(0, Math.min(1, controls.brake))
  const rate = dt / BRAKE_LAG
  const brakePipe =
    wanted > state.brakePipe
      ? Math.min(wanted, state.brakePipe + rate)
      : Math.max(wanted, state.brakePipe - rate)

  // --- what she asks for, and what the rail allows
  const sanding = controls.sanding && state.sand > 0
  const asked = demandedEffort(spec, controls, state)
  const limit = adhesionLimit(spec, weather, sanding)

  // Once slipping, adhesion drops to its kinetic value and stays there until
  // the driver shuts off — which is exactly how it behaves, and why the
  // recovery is "close the regulator", not "ask harder".
  const slipping = asked > limit || (state.slipping && controls.regulator > 0.05 && asked > limit * 0.7)
  const effort = slipping ? limit * 0.55 : Math.min(asked, limit)

  // --- everything pulling the other way
  const rolling = rollingResistance(mass, state.v)
  const gradeForce = mass * G * grade
  const curveForce = mass * G * curveGrade(curve)
  const brakeForce = brakingForce(mass, brakePipe, weather)

  // Brakes and rolling resistance oppose motion; they must not push a standing
  // train backwards down a hill, so they are only applied against actual travel.
  const opposing = state.v > 0.01 ? rolling + brakeForce + curveForce : 0
  const net = effort - gradeForce - opposing

  let v = state.v + (net / mass) * dt
  let stopped = false

  // A stationary train held by its brakes stays stationary. Without this a
  // train standing on a bank creeps, and standing at the foot of a bank with
  // the brakes on is something you do constantly in this game.
  if (v <= 0) {
    const holding = brakingForce(mass, brakePipe, weather) + rollingResistance(mass, 0)
    if (effort - gradeForce <= holding) {
      v = 0
      stopped = true
    } else {
      // Rolling back. The game does not model reverse motion in the route
      // parameter yet, so she is simply held — flagged as a stall instead.
      v = 0
      stopped = true
    }
  }

  v = Math.min(v, spec.maxSpeed)
  let s = state.s + v * dt
  const atEnd = s >= track.length
  if (atEnd) {
    s = track.length
    v = 0
    stopped = true
  }

  // --- the boiler
  //
  // Steam is spent doing work, so it is the *integral* of effort × distance
  // that empties the glass, not the regulator position. That is what makes a
  // long climb different in kind from a short steep one: the bank does not
  // have to beat her tractive effort to defeat you, it only has to outlast
  // her water.
  const workThisStep = effort * v * dt
  const spent = workThisStep * spec.steamPerJoule
  // The fire recovers fastest when she is being worked lightly, because the
  // steam is not being drawn off as fast as it is raised.
  const made = spec.steamRate * dt * (1 - 0.55 * controls.regulator)
  const steam = Math.max(0, Math.min(1, state.steam - spent + made))

  const sand = sanding ? Math.max(0, state.sand - dt) : state.sand

  const resistance = gradeForce + opposing
  const stalled = stopped && controls.regulator > 0.3 && brakePipe < 0.2 && !atEnd

  return {
    state: { s, v, steam, brakePipe, slipping, sand, stopped },
    report: {
      effort,
      resistance,
      grade,
      acceleration: net / mass,
      stalled,
      atEnd,
    },
  }
}

/* ------------------------------------------------------------ reasoning */

/**
 * The steepest gradient this train can hold at all, ignoring how long it takes
 * to get there. The number the profiler quotes when it tells you a line is
 * beyond you.
 */
export function ruling(
  consist: Consist,
  weather: Weather,
  { sanding = false, speed = 4 }: { sanding?: boolean; speed?: number } = {},
): number {
  const spec = consist.loco
  const mass = consistMass(consist)
  const effort = Math.min(
    adhesionLimit(spec, weather, sanding),
    Math.min(spec.startingEffort, speed > 0.6 ? spec.power / speed : Infinity),
  )
  return (effort - rollingResistance(mass, speed)) / (mass * G)
}

/**
 * Metres to stop from a speed with everything hard on, brake lag included.
 *
 * Quoted at the player when a descent is planned, because the mistake this
 * game is built around is laying a falling gradient into a curve or a station
 * without ever working out whether you could pull up on it.
 */
export function stoppingDistance(
  consist: Consist,
  weather: Weather,
  v: number,
  grade = 0,
): number {
  const mass = consistMass(consist)
  const full = brakingForce(mass, 1, weather)
  // Half the lag is spent at roughly full speed before much happens.
  const duringLag = v * (BRAKE_LAG * 0.5)
  const decel = (full + mass * G * grade) / mass
  if (decel <= 0) return Infinity
  return duringLag + (v * v) / (2 * decel)
}
