/**
 * The locomotive, as a model of one.
 *
 * Built from primitives on purpose. A model railway engine is a small painted
 * object with hard edges and a few bright details, and a pile of cylinders and
 * boxes in the right proportions reads as one far better than a detailed mesh
 * would at this scale. The proportions are what sell it: a long boiler, a
 * short cab set well back, and the whole thing sitting low between big wheels.
 *
 * `cabAnchor` is the important export. It is where the driver's eye goes when
 * the camera drops into the cab, and it has to be a real place on the model —
 * behind the boiler, under the roof, looking down the left side of the engine
 * the way you actually drive one.
 */
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
} from 'three'

const MAT = {
  boiler: new MeshStandardMaterial({ color: '#25402f', roughness: 0.55, metalness: 0.25 }),
  black: new MeshStandardMaterial({ color: '#1b1b1e', roughness: 0.6, metalness: 0.3 }),
  brass: new MeshStandardMaterial({ color: '#b98f3d', roughness: 0.32, metalness: 0.85 }),
  red: new MeshStandardMaterial({ color: '#8d2f28', roughness: 0.6 }),
  wheel: new MeshStandardMaterial({ color: '#232326', roughness: 0.55, metalness: 0.4 }),
  wood: new MeshStandardMaterial({ color: '#6b543c', roughness: 0.92 }),
  load: new MeshStandardMaterial({ color: '#7d7365', roughness: 0.97 }),
}

const cyl = (r: number, len: number, mat: MeshStandardMaterial, seg = 18) => {
  const m = new Mesh(new CylinderGeometry(r, r, len, seg), mat)
  m.rotation.x = Math.PI / 2 // lie it along +Z
  m.castShadow = true
  return m
}

const box = (w: number, h: number, d: number, mat: MeshStandardMaterial) => {
  const m = new Mesh(new BoxGeometry(w, h, d), mat)
  m.castShadow = true
  return m
}

export interface TrainModel {
  group: Group
  /** Where the driver's eye sits, as a child of the locomotive. */
  cabAnchor: Object3D
  /** Each vehicle, so they can be strung out along the line behind the engine. */
  vehicles: Group[]
}

/** The engine and tender. Origin is the centre of the driving wheelbase. */
function buildLoco(): { group: Group; cab: Object3D } {
  const g = new Group()

  // frames and footplate
  const frames = box(2.5, 0.5, 11.5, MAT.black)
  frames.position.set(0, 1.15, 0)
  g.add(frames)

  // boiler, smokebox, funnel, dome
  const boiler = cyl(1.15, 7.4, MAT.boiler)
  boiler.position.set(0, 2.5, 1.1)
  g.add(boiler)

  const smokebox = cyl(1.2, 1.9, MAT.black)
  smokebox.position.set(0, 2.5, 5.4)
  g.add(smokebox)

  const funnel = new Mesh(new CylinderGeometry(0.52, 0.66, 1.5, 14), MAT.black)
  funnel.position.set(0, 4.2, 5.5)
  funnel.castShadow = true
  g.add(funnel)

  const dome = new Mesh(new SphereGeometry(0.62, 14, 10), MAT.brass)
  dome.position.set(0, 3.5, 1.6)
  dome.scale.y = 0.8
  dome.castShadow = true
  g.add(dome)

  const buffer = box(2.6, 0.4, 0.4, MAT.red)
  buffer.position.set(0, 1.4, 6.6)
  g.add(buffer)

  // cab: two sides, a back and a roof, left open at the front
  const cabFloor = box(2.6, 0.16, 3.4, MAT.black)
  cabFloor.position.set(0, 1.45, -4.1)
  g.add(cabFloor)
  for (const side of [-1, 1]) {
    const wall = box(0.14, 2.1, 3.2, MAT.boiler)
    wall.position.set(side * 1.28, 2.6, -4.1)
    g.add(wall)
  }
  const back = box(2.6, 2.1, 0.14, MAT.boiler)
  back.position.set(0, 2.6, -5.7)
  g.add(back)
  const roof = box(2.9, 0.16, 3.6, MAT.black)
  roof.position.set(0, 3.75, -4.2)
  g.add(roof)
  // the firebox door, which is the one warm thing in the cab
  const fire = box(1.0, 1.0, 0.12, MAT.brass)
  fire.position.set(0, 2.2, -2.5)
  g.add(fire)

  // wheels: three coupled pairs and a leading pony truck
  for (const z of [-2.6, 0, 2.6]) {
    for (const side of [-1, 1]) {
      const w = new Mesh(new CylinderGeometry(1.05, 1.05, 0.22, 16), MAT.wheel)
      w.rotation.z = Math.PI / 2
      w.position.set(side * 1.15, 1.05, z)
      w.castShadow = true
      g.add(w)
    }
  }
  for (const side of [-1, 1]) {
    const w = new Mesh(new CylinderGeometry(0.62, 0.62, 0.2, 14), MAT.wheel)
    w.rotation.z = Math.PI / 2
    w.position.set(side * 1.15, 0.62, 5.0)
    w.castShadow = true
    g.add(w)
  }

  // The driver stands on the left of the footplate, looking forward past the
  // boiler — which is why the cab view has the boiler filling the right of the
  // frame rather than sitting neatly in the middle.
  const cab = new Object3D()
  cab.position.set(-0.72, 3.05, -3.6)
  g.add(cab)

  return { group: g, cab }
}

function buildTender(): Group {
  const g = new Group()
  const body = box(2.6, 1.9, 6.2, MAT.boiler)
  body.position.set(0, 2.2, 0)
  g.add(body)
  const coal = box(2.2, 0.7, 3.0, MAT.black)
  coal.position.set(0, 3.3, 0.9)
  g.add(coal)
  const frames = box(2.5, 0.45, 6.4, MAT.black)
  frames.position.set(0, 1.15, 0)
  g.add(frames)
  for (const z of [-2, 0, 2]) {
    for (const side of [-1, 1]) {
      const w = new Mesh(new CylinderGeometry(0.62, 0.62, 0.2, 14), MAT.wheel)
      w.rotation.z = Math.PI / 2
      w.position.set(side * 1.15, 0.62, z)
      w.castShadow = true
      g.add(w)
    }
  }
  return g
}

function buildWagon(kind: string): Group {
  const g = new Group()
  const isVan = kind === 'van'
  const body = isVan ? box(2.6, 2.4, 6.0, MAT.red) : box(2.7, 1.5, 6.4, MAT.wood)
  body.position.set(0, isVan ? 2.4 : 1.95, 0)
  g.add(body)

  if (!isVan) {
    // a heaped load, so a loaded train reads as loaded from the chase camera
    const load = box(2.3, 0.75, 5.6, MAT.load)
    load.position.set(0, 2.85, 0)
    g.add(load)
  }
  const frames = box(2.5, 0.4, 6.6, MAT.black)
  frames.position.set(0, 1.1, 0)
  g.add(frames)
  for (const z of [-2.2, 2.2]) {
    for (const side of [-1, 1]) {
      const w = new Mesh(new CylinderGeometry(0.58, 0.58, 0.2, 12), MAT.wheel)
      w.rotation.z = Math.PI / 2
      w.position.set(side * 1.15, 0.58, z)
      w.castShadow = true
      g.add(w)
    }
  }
  return g
}

/** Build the whole train: engine, tender, then whatever it is hauling. */
export function buildTrain(wagons: string[]): TrainModel {
  const group = new Group()
  const { group: loco, cab } = buildLoco()
  const vehicles: Group[] = [loco, buildTender(), ...wagons.map(buildWagon)]
  for (const v of vehicles) group.add(v)
  return { group, cabAnchor: cab, vehicles }
}
