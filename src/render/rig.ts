/**
 * One camera, three jobs.
 *
 * The rule the whole rig is built on: never cut. Dropping from the table view
 * into the cab is the moment the game makes its case — the tabletop object you
 * were arranging turns out to be somewhere you can stand — and a hard cut
 * throws that away. So every change of view is a dolly, and the camera is the
 * one thing in the game that is always interpolating.
 *
 * Field of view moves with it. The table view runs long and narrow, the way
 * you would photograph a model to make it look like a model; the cab runs wide
 * because you are inside a small box and need to see out of it. Sliding
 * between the two does more to sell the change of scale than the position
 * does.
 */
import { MathUtils, Object3D, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { SECTION } from '../terrain/table'

export type View = 'table' | 'chase' | 'cab'

const FOV = { table: 32, chase: 52, cab: 68 }

/** Seconds a full transition takes. Long enough to read as travel. */
const TRAVEL = 1.15

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export interface RigInput {
  /** Mouse drag, in radians. */
  yaw: number
  pitch: number
  /** Wheel, in world metres of boom height. */
  distance: number
  /** Where the table view is centred. */
  focus: Vector3
}

export class Rig {
  readonly camera: PerspectiveCamera
  view: View = 'table'

  /** Orbit around the table, and independently around the train. */
  tableYaw = -0.6
  tablePitch = 0.92
  tableDistance = 900
  chaseYaw = 0
  chasePitch = 0.34
  chaseDistance = 46
  /** Where the driver is looking, relative to the way the engine faces. */
  cabYaw = 0
  cabPitch = -0.06

  focus = new Vector3(SECTION / 2, 0, SECTION / 2)

  /** The anchor the cab and chase views hang off, when there is a train. */
  train: Object3D | null = null
  cabAnchor: Object3D | null = null

  private from = { pos: new Vector3(), look: new Vector3(), fov: FOV.table }
  private travel = 1
  private readonly pos = new Vector3()
  private readonly look = new Vector3()

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(FOV.table, aspect, 0.6, 12000)
    this.solve(this.pos, this.look)
    this.camera.position.copy(this.pos)
    this.camera.lookAt(this.look)
  }

  /** Begin a move to another view, starting from wherever the camera is now. */
  setView(view: View) {
    if (view === this.view) return
    // A train is required for the two views that sit on one.
    if ((view === 'cab' || view === 'chase') && !this.train) return
    this.from.pos.copy(this.camera.position)
    this.from.look.copy(this.currentLook())
    this.from.fov = this.camera.fov
    this.view = view
    this.travel = 0
  }

  get moving() {
    return this.travel < 1
  }

  private currentLook(): Vector3 {
    return this.camera.getWorldDirection(new Vector3()).multiplyScalar(60).add(this.camera.position)
  }

  /** Where this view wants the camera, ignoring any transition in progress. */
  private solve(pos: Vector3, look: Vector3) {
    if (this.view === 'cab' && this.cabAnchor) {
      this.cabAnchor.getWorldPosition(pos)
      // Look along the engine, offset by wherever the driver has turned their
      // head. Leaning out of the cab to see round the boiler is a real thing
      // drivers do, and on a curve it is the only way to see where you are going.
      const forward = new Vector3(0, 0, 1).applyQuaternion(
        this.cabAnchor.getWorldQuaternion(new Quaternion()),
      )
      look.copy(pos).add(this.aim(forward))
      return
    }

    if (this.view === 'chase' && this.train) {
      const centre = this.train.getWorldPosition(new Vector3())
      const yaw = this.chaseYaw + this.trainHeading()
      pos.set(
        centre.x - Math.sin(yaw) * Math.cos(this.chasePitch) * this.chaseDistance,
        centre.y + Math.sin(this.chasePitch) * this.chaseDistance + 5,
        centre.z - Math.cos(yaw) * Math.cos(this.chasePitch) * this.chaseDistance,
      )
      look.copy(centre).add(new Vector3(0, 3, 0))
      return
    }

    // the table
    pos.set(
      this.focus.x - Math.sin(this.tableYaw) * Math.cos(this.tablePitch) * this.tableDistance,
      this.focus.y + Math.sin(this.tablePitch) * this.tableDistance,
      this.focus.z - Math.cos(this.tableYaw) * Math.cos(this.tablePitch) * this.tableDistance,
    )
    look.copy(this.focus)
  }

  /** The direction the driver is looking, given where they have turned. */
  private aim(forward: Vector3): Vector3 {
    const flat = new Vector3(forward.x, 0, forward.z).normalize()
    const right = new Vector3().crossVectors(flat, new Vector3(0, 1, 0)).normalize()
    return flat
      .clone()
      .multiplyScalar(Math.cos(this.cabYaw))
      .addScaledVector(right, -Math.sin(this.cabYaw))
      .setY(Math.tan(this.cabPitch))
      .normalize()
      .multiplyScalar(60)
  }

  private trainHeading(): number {
    if (!this.train) return 0
    const f = new Vector3(0, 0, 1).applyQuaternion(this.train.quaternion)
    return Math.atan2(f.x, f.z)
  }

  update(dt: number) {
    this.solve(this.pos, this.look)
    const targetFov = FOV[this.view]

    if (this.travel < 1) {
      this.travel = Math.min(1, this.travel + dt / TRAVEL)
      const t = easeInOut(this.travel)
      this.camera.position.lerpVectors(this.from.pos, this.pos, t)
      const look = new Vector3().lerpVectors(this.from.look, this.look, t)
      this.camera.lookAt(look)
      this.camera.fov = MathUtils.lerp(this.from.fov, targetFov, t)
    } else {
      // A little smoothing even when settled, so the chase camera trails the
      // train rather than being welded to it.
      const follow = this.view === 'cab' ? 1 : 1 - Math.exp(-dt * 9)
      this.camera.position.lerp(this.pos, follow)
      this.camera.lookAt(this.look)
      this.camera.fov = targetFov
    }
    this.camera.updateProjectionMatrix()
  }

  resize(aspect: number) {
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }

  /** Mouse drag, routed to whichever view is live. */
  drag(dx: number, dy: number) {
    if (this.view === 'table') {
      this.tableYaw -= dx * 0.005
      this.tablePitch = MathUtils.clamp(this.tablePitch + dy * 0.004, 0.22, 1.45)
    } else if (this.view === 'chase') {
      this.chaseYaw -= dx * 0.006
      this.chasePitch = MathUtils.clamp(this.chasePitch + dy * 0.005, -0.15, 1.2)
    } else {
      this.cabYaw = MathUtils.clamp(this.cabYaw - dx * 0.004, -2.2, 2.2)
      this.cabPitch = MathUtils.clamp(this.cabPitch + dy * 0.004, -0.7, 0.6)
    }
  }

  zoom(delta: number) {
    if (this.view === 'table') {
      this.tableDistance = MathUtils.clamp(this.tableDistance * (1 + delta * 0.0012), 180, 3200)
    } else if (this.view === 'chase') {
      this.chaseDistance = MathUtils.clamp(this.chaseDistance * (1 + delta * 0.0014), 16, 260)
    }
  }

  /** Pan the table view, in world metres. */
  pan(dx: number, dz: number) {
    const c = Math.cos(this.tableYaw)
    const s = Math.sin(this.tableYaw)
    this.focus.x += dx * c - dz * s
    this.focus.z += dx * s + dz * c
  }
}
