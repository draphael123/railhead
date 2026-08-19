/**
 * The room the diorama sits in.
 *
 * A model railway is not lit like a landscape. It is lit like an object on a
 * table under a lamp: one warm key from a definite direction, a cool bounce
 * from the room, and shadows that are sharp because the light source is small
 * and close rather than ninety-three million miles away. Getting that wrong is
 * the difference between "a small world" and "a low-poly landscape".
 *
 * The tabletop underneath matters as much as the lighting. It is the thing
 * that tells you the world is finite and made, and it is what the unplaced
 * slots are cut out of.
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
  PCFSoftShadowMap,
  ACESFilmicToneMapping,
  SRGBColorSpace,
  DoubleSide,
} from 'three'
import { SEA_LEVEL } from '../terrain/table'

/** Where the tabletop sits. Everything on the diorama stands above this. */
export const TABLE_Y = -40

export interface Stage {
  scene: Scene
  renderer: WebGLRenderer
  key: DirectionalLight
  /** Added to on placement; cleared on a new game. */
  boards: Group
  water: Group
  props: Group
}

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFSoftShadowMap
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.outputColorSpace = SRGBColorSpace

  const scene = new Scene()
  scene.background = new Color('#171922')
  // Very light haze, only enough to keep the far side of a big table from
  // reading as sharply as the near side. Real fog would break the illusion
  // that this is a small object close to you.
  scene.fog = new Fog('#1d2028', 2400, 6200)

  /* --- the lamp -------------------------------------------------------- */
  const key = new DirectionalLight('#ffe7c4', 3.1)
  key.position.set(760, 1150, 520)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.0006
  key.shadow.normalBias = 0.6
  const d = 1500
  key.shadow.camera.left = -d
  key.shadow.camera.right = d
  key.shadow.camera.top = d
  key.shadow.camera.bottom = -d
  key.shadow.camera.near = 100
  key.shadow.camera.far = 3600
  scene.add(key, key.target)

  // Cool bounce off the room, so shadows are blue rather than black.
  scene.add(new HemisphereLight('#9fb6d8', '#3a3227', 0.85))
  scene.add(new AmbientLight('#7f8ba0', 0.22))

  /* --- the tabletop ---------------------------------------------------- */
  const table = new Mesh(
    new PlaneGeometry(24000, 24000),
    new MeshStandardMaterial({ color: '#3b2f26', roughness: 0.95, metalness: 0 }),
  )
  table.rotation.x = -Math.PI / 2
  table.position.y = TABLE_Y
  table.receiveShadow = true
  scene.add(table)

  const boards = new Group()
  const water = new Group()
  const props = new Group()
  scene.add(boards, water, props)

  return { scene, renderer, key, boards, water, props }
}

/**
 * A sheet of water for one board. Sat just above the datum and left to be
 * hidden by whatever terrain stands higher, which is cheaper and steadier than
 * trying to build a mesh that follows the shoreline.
 */
export function buildWater(size: number): Mesh {
  const mesh = new Mesh(
    new PlaneGeometry(size, size),
    new MeshStandardMaterial({
      color: '#4a6d84',
      roughness: 0.16,
      metalness: 0.35,
      transparent: true,
      opacity: 0.9,
      side: DoubleSide,
    }),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = SEA_LEVEL + 0.35
  mesh.receiveShadow = true
  return mesh
}
