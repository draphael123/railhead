/**
 * Trees and buildings — the flocking and the little houses.
 *
 * All of it is instanced. A board carries a few hundred trees and a table can
 * hold thirty boards, so this is the one place in the renderer where being
 * careless would actually cost frames. One InstancedMesh per board per species
 * keeps the draw calls down to something trivial.
 *
 * Placement is rejection sampling against the same rules the eye uses: trees
 * grow on ground that is not too steep, not underwater, and not where the
 * railway is about to go.
 */
import {
  ConeGeometry,
  CylinderGeometry,
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { SECTION, SEA_LEVEL, type Placed, type Table, heightAt, slopeAt } from '../terrain/table'
import { makeRng } from '../terrain/noise'
import type { Settlement } from '../game/settlements'

const MAT = {
  conifer: new MeshStandardMaterial({ color: '#3d5540', roughness: 0.95 }),
  broadleaf: new MeshStandardMaterial({ color: '#57703f', roughness: 0.95 }),
  trunk: new MeshStandardMaterial({ color: '#4a3a2b', roughness: 0.98 }),
  wall: new MeshStandardMaterial({ color: '#d8cdb8', roughness: 0.92 }),
  roof: new MeshStandardMaterial({ color: '#8a4a3a', roughness: 0.88 }),
  stone: new MeshStandardMaterial({ color: '#9c9384', roughness: 0.94 }),
}

const TREES_PER_BOARD = 340

/** Trees for one board, as two instanced meshes. */
export function buildScatter(table: Table, placed: Placed): Group {
  const group = new Group()
  const rng = makeRng(placed.spec.seed * 977 + 13)

  const conifers: Matrix4[] = []
  const broadleaves: Matrix4[] = []
  const trunks: Matrix4[] = []
  const m = new Matrix4()
  const q = new Quaternion()
  const up = new Vector3(0, 1, 0)

  for (let i = 0; i < TREES_PER_BOARD; i++) {
    const x = placed.col * SECTION + rng() * SECTION
    const z = placed.row * SECTION + rng() * SECTION
    const h = heightAt(table, x, z)
    if (h <= SEA_LEVEL + 1.2) continue

    const slope = slopeAt(table, x, z)
    if (slope > 0.55) continue
    // Thin the woods out on open flat ground so pasture stays pasture.
    if (slope < 0.09 && rng() < 0.72) continue

    const scale = 0.7 + rng() * 0.7
    q.setFromAxisAngle(up, rng() * Math.PI * 2)
    m.compose(new Vector3(x, h, z), q, new Vector3(scale, scale * (0.85 + rng() * 0.4), scale))
    // Conifers take the high and steep ground, broadleaves the low and gentle.
    ;(h > 24 || slope > 0.3 ? conifers : broadleaves).push(m.clone())

    const t = new Matrix4().compose(
      new Vector3(x, h + 1.1 * scale, z),
      q,
      new Vector3(scale, scale, scale),
    )
    trunks.push(t)
  }

  const add = (list: Matrix4[], geom: THREE_GEOM, mat: MeshStandardMaterial) => {
    if (list.length === 0) return
    const mesh = new InstancedMesh(geom, mat, list.length)
    mesh.castShadow = true
    mesh.receiveShadow = true
    list.forEach((mat4, i) => mesh.setMatrixAt(i, mat4))
    mesh.instanceMatrix.needsUpdate = true
    group.add(mesh)
  }

  const cone = new ConeGeometry(2.1, 7.5, 7)
  cone.translate(0, 4.6, 0)
  const blob = new ConeGeometry(2.9, 5.4, 8)
  blob.translate(0, 4.0, 0)
  const trunk = new CylinderGeometry(0.32, 0.42, 2.4, 6)

  add(conifers, cone, MAT.conifer)
  add(broadleaves, blob, MAT.broadleaf)
  add(trunks, trunk, MAT.trunk)

  return group
}

type THREE_GEOM = ConeGeometry | CylinderGeometry | BoxGeometry

/**
 * A settlement, drawn at whatever size it has grown to.
 *
 * Houses are laid out in a loose ring so that a village reads as a village
 * from the table view rather than a grid, and rebuilt whenever it grows — a
 * town appearing where a hamlet was is the visible payoff for connecting it.
 */
export function buildSettlement(table: Table, s: Settlement): Group {
  const group = new Group()
  const rng = makeRng(Math.round(s.x * 13 + s.z * 7))
  const houses = [3, 8, 18, 34][s.size]
  const spread = [22, 46, 82, 130][s.size]

  const walls: Matrix4[] = []
  const roofs: Matrix4[] = []
  const q = new Quaternion()
  const up = new Vector3(0, 1, 0)

  for (let i = 0; i < houses; i++) {
    const angle = rng() * Math.PI * 2
    const r = Math.sqrt(rng()) * spread
    const x = s.x + Math.cos(angle) * r
    const z = s.z + Math.sin(angle) * r
    const h = heightAt(table, x, z)
    if (h <= SEA_LEVEL + 0.8) continue
    if (slopeAt(table, x, z) > 0.24) continue

    const w = 4.2 + rng() * 2.6
    const d = 5.4 + rng() * 3.2
    const tall = 3.0 + rng() * 1.4
    q.setFromAxisAngle(up, rng() * Math.PI * 2)

    walls.push(new Matrix4().compose(new Vector3(x, h + tall / 2, z), q, new Vector3(w, tall, d)))
    roofs.push(
      new Matrix4().compose(
        new Vector3(x, h + tall + 1.1, z),
        q.clone().multiply(new Quaternion().setFromAxisAngle(up, Math.PI / 4)),
        new Vector3(w * 0.82, 2.2, d * 0.82),
      ),
    )
  }

  if (walls.length === 0) return group

  const wall = new InstancedMesh(new BoxGeometry(1, 1, 1), MAT.wall, walls.length)
  const roof = new InstancedMesh(new ConeGeometry(0.78, 1, 4), MAT.roof, roofs.length)
  for (const mesh of [wall, roof]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  walls.forEach((m, i) => wall.setMatrixAt(i, m))
  roofs.forEach((m, i) => roof.setMatrixAt(i, m))
  wall.instanceMatrix.needsUpdate = true
  roof.instanceMatrix.needsUpdate = true
  group.add(wall, roof)

  // A town big enough to matter gets a church, which is how you find it on the
  // table from across the room.
  if (s.size >= 2) {
    const tower = new InstancedMesh(new BoxGeometry(4, 14, 4), MAT.stone, 1)
    tower.castShadow = true
    tower.setMatrixAt(
      0,
      new Matrix4().compose(
        new Vector3(s.x, heightAt(table, s.x, s.z) + 7, s.z),
        new Quaternion(),
        new Vector3(1, 1, 1),
      ),
    )
    group.add(tower)
  }

  return group
}
