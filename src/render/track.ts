/**
 * Track, ballast and structures, built as model railway components.
 *
 * The line is swept along the surveyed centre line: a ballast shoulder, two
 * rails, and sleepers dropped at intervals. Where the survey said the line was
 * carried on a viaduct or bored through a hill, that gets built too — those
 * are the places the player spent real money, and a game that charges for a
 * tunnel and then does not show one has cheated them.
 */
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { DECK_CLEARANCE, TUNNEL_DEPTH, type LineSurvey } from '../rail/line'

const RAIL_GAUGE = 1.435
const RAIL_HEAD = 0.16
const SLEEPER_SPACING = 0.7
const BALLAST_WIDTH = 4.4

const MAT = {
  rail: new MeshStandardMaterial({ color: '#8d8377', roughness: 0.42, metalness: 0.75 }),
  sleeper: new MeshStandardMaterial({ color: '#4b3b2c', roughness: 0.95 }),
  ballast: new MeshStandardMaterial({ vertexColors: true, roughness: 0.98 }),
  deck: new MeshStandardMaterial({ color: '#7a6a58', roughness: 0.9 }),
  pier: new MeshStandardMaterial({ color: '#938775', roughness: 0.92 }),
  portal: new MeshStandardMaterial({ color: '#6d6357', roughness: 0.9 }),
}

const BALLAST_TOP = new Color('#9c9082')
const BALLAST_SIDE = new Color('#7d7264')

/** Frames along the line: position, forward and sideways, at every sample. */
function frames(points: LineSurvey['points']) {
  const out: Array<{ p: Vector3; f: Vector3; r: Vector3 }> = []
  for (let i = 0; i < points.length; i++) {
    const p = new Vector3(...points[i])
    const a = points[Math.max(0, i - 1)]
    const b = points[Math.min(points.length - 1, i + 1)]
    const f = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()
    // Sideways is forward crossed with up, which is stable for anything that
    // is not a vertical climb — and a railway never is.
    const r = new Vector3().crossVectors(f, new Vector3(0, 1, 0)).normalize()
    out.push({ p, f, r })
  }
  return out
}

/**
 * A swept ribbon: a strip of quads at a fixed offset either side of the line.
 * Used for the ballast shoulder and for each rail.
 */
function ribbon(
  fr: ReturnType<typeof frames>,
  halfWidth: number,
  rise: number,
  colourTop: Color,
  colourSide: Color,
): BufferGeometry {
  const positions: number[] = []
  const colours: number[] = []
  const indices: number[] = []

  for (const { p, r } of fr) {
    const l = new Vector3().copy(p).addScaledVector(r, -halfWidth)
    const rt = new Vector3().copy(p).addScaledVector(r, halfWidth)
    positions.push(l.x, l.y + rise, l.z, rt.x, rt.y + rise, rt.z)
    colours.push(colourTop.r, colourTop.g, colourTop.b, colourSide.r, colourSide.g, colourSide.b)
  }
  for (let i = 0; i < fr.length - 1; i++) {
    const a = i * 2
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
  }

  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

/** Build every mesh for one length of line. */
export function buildTrack(survey: LineSurvey): Group {
  const group = new Group()
  const fr = frames(survey.points)
  if (fr.length < 2) return group

  /* --- ballast -------------------------------------------------------- */
  const ballast = new Mesh(ribbon(fr, BALLAST_WIDTH / 2, 0.1, BALLAST_TOP, BALLAST_SIDE), MAT.ballast)
  ballast.receiveShadow = true
  ballast.castShadow = true
  group.add(ballast)

  /* --- rails ---------------------------------------------------------- */
  for (const side of [-1, 1]) {
    const offset = frames(survey.points).map((f) => ({
      ...f,
      p: f.p.clone().addScaledVector(f.r, (side * RAIL_GAUGE) / 2),
    }))
    const rail = new Mesh(
      ribbon(offset, RAIL_HEAD / 2, 0.62, new Color('#9a9186'), new Color('#6f675d')),
      MAT.rail,
    )
    rail.castShadow = true
    group.add(rail)
  }

  /* --- sleepers ------------------------------------------------------- */
  const count = Math.max(1, Math.floor(survey.length / SLEEPER_SPACING))
  const sleepers = new InstancedMesh(new BoxGeometry(2.6, 0.22, 0.26), MAT.sleeper, count)
  sleepers.castShadow = true
  sleepers.receiveShadow = true
  const m = new Matrix4()
  const q = new Quaternion()
  const up = new Vector3(0, 1, 0)
  for (let i = 0; i < count; i++) {
    const t = (i / count) * (fr.length - 1)
    const k = Math.min(fr.length - 2, Math.floor(t))
    const a = fr[k]
    const b = fr[k + 1]
    const s = t - k
    const p = new Vector3().lerpVectors(a.p, b.p, s)
    const f = new Vector3().lerpVectors(a.f, b.f, s).normalize()
    q.setFromUnitVectors(new Vector3(0, 0, 1), f)
    m.compose(new Vector3(p.x, p.y + 0.4, p.z), q, new Vector3(1, 1, 1))
    // keep the sleeper flat to the world rather than banking with the rail
    m.premultiply(new Matrix4().makeRotationAxis(up, 0))
    sleepers.setMatrixAt(i, m)
  }
  sleepers.instanceMatrix.needsUpdate = true
  group.add(sleepers)

  /* --- structures ------------------------------------------------------ */
  group.add(buildStructures(survey, fr))
  return group
}

/**
 * Viaducts where the line stands clear of the ground and portals where it
 * disappears into it. Both are read back out of the same clearance figure the
 * profiler used to price them, so what you see is exactly what you paid for.
 */
function buildStructures(survey: LineSurvey, fr: ReturnType<typeof frames>): Group {
  const group = new Group()
  const piers: Array<{ p: Vector3; h: number }> = []
  let inTunnel = false

  for (let i = 0; i < survey.points.length; i++) {
    const clearance = survey.points[i][1] - survey.ground[i]

    if (clearance > DECK_CLEARANCE) {
      // A pier every so often, not at every sample.
      if (i % 6 === 0) piers.push({ p: fr[i].p.clone(), h: clearance })
    }

    const bored = clearance < -TUNNEL_DEPTH
    if (bored !== inTunnel) {
      // A portal at each end of a bore.
      const portal = new Mesh(new BoxGeometry(9, 8, 1.6), MAT.portal)
      const f = fr[i].f
      portal.position.copy(fr[i].p).setY(fr[i].p.y + 3)
      portal.lookAt(portal.position.clone().add(f))
      portal.castShadow = true
      group.add(portal)
      inTunnel = bored
    }
  }

  if (piers.length > 0) {
    const pier = new InstancedMesh(new BoxGeometry(3.2, 1, 3.2), MAT.pier, piers.length)
    pier.castShadow = true
    pier.receiveShadow = true
    const m = new Matrix4()
    piers.forEach(({ p, h }, i) => {
      m.compose(
        new Vector3(p.x, p.y - h / 2, p.z),
        new Quaternion(),
        new Vector3(1, Math.max(1, h), 1),
      )
      pier.setMatrixAt(i, m)
    })
    pier.instanceMatrix.needsUpdate = true
    group.add(pier)

    // and a deck to carry the line across them
    const deck = new Mesh(ribbon(fr, 3.4, -0.6, new Color('#7a6a58'), new Color('#5f5245')), MAT.deck)
    deck.castShadow = true
    group.add(deck)
  }

  return group
}
