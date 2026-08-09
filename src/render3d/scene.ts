/**
 * The scene: a locked-off macro shot of one stick on a turntable.
 *
 * The camera never moves. Not a default — a rule. Real ASMR video is locked off,
 * and camera motion is the only genuine motion-sickness vector in a toy whose
 * whole audience is trying to down-regulate. The object rotates; the viewer does
 * not.
 *
 * There is no crack shader here any more. The coating is the BatchedMesh of real
 * shards; the core underneath is plain butter. A crack is two plates that have
 * physically moved apart, and what you see through the gap is the core.
 */
import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { CoatingMaterial } from '../materials/presets'
import type { CoreLattice, LatticeBinding } from '../sim3d/core'
import type { Shell } from '../sim3d/shell'
import { buildStickGeometry, DEFAULT_STICK, trayYFor, type StickShape } from '../sim3d/stickGeometry'
import { ShellRenderer } from './shellRenderer'

export class ButterScene {
  readonly renderer: WebGLRenderer
  readonly scene: Scene
  readonly camera: PerspectiveCamera
  /** Everything that turns. The camera is deliberately not in here. */
  readonly turntable: Group
  readonly core: Mesh
  readonly shell: ShellRenderer
  /** Invisible, undeformed, low-poly. Everything raycasts against this. */
  readonly pickProxy: Mesh

  aspect = 1

  /** Undeformed core vertex positions, and their lattice bindings. */
  private readonly coreRest: Float32Array
  private coreBindings: LatticeBinding[] | null = null
  /** Same, for the invisible pick proxy — it has to follow the body too. */
  private readonly proxyRest: Float32Array
  private proxyBindings: LatticeBinding[] | null = null

  constructor(
    private readonly canvas: HTMLCanvasElement,
    shellData: Shell,
    coating: CoatingMaterial,
    shape: StickShape = DEFAULT_STICK,
  ) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.92

    this.scene = new Scene()
    // Bright, but a MID-TONE surface, not white. The reference is a phone video
    // under a ring light on a desk. A dark background reads as "CG render", but
    // a pale one is worse: near-white wax on near-white loses all separation and
    // the object dissolves. A warm mid-tone desk gives the wax something to be
    // lighter than.
    this.scene.background = new Color(0x9b8f80)

    // Long lens, close in: the stick fills ~70% of frame width, which is what
    // reads as a macro shot rather than a product photo.
    this.camera = new PerspectiveCamera(16, 1, 0.05, 5)
    this.camera.position.set(0, 0.075, 0.33)
    this.camera.lookAt(0, -0.004, 0)

    this.turntable = new Group()
    this.scene.add(this.turntable)

    // The core: what shows through a crack and where a flaked-off plate leaves
    // bare butter. Satin, not glossy — the contrast against the coated shell is
    // most of what makes a break legible.
    const coreMaterial = new MeshPhysicalMaterial({
      // A proper saturated butter yellow. The pale cream this started as was
      // chosen under a dark key and simply blows out to white under a bright
      // one, which loses the entire shell-versus-core contrast that makes a
      // break legible.
      color: new Color().setRGB(0.93, 0.76, 0.33, SRGBColorSpace),
      roughness: 0.55,
      metalness: 0,
      sheen: 0.25,
      sheenColor: new Color(0xffe9bb),
    })
    // Lower tessellation than the shell needs: the core is mostly hidden, and
    // its normals are recomputed on the CPU every frame as the lattice deforms.
    this.core = new Mesh(
      buildStickGeometry({ ...shape, segmentsU: 110, segmentsV: 52 }),
      coreMaterial,
    )
    // Shrunk a hair so it never z-fights the inner faces of the shell plates.
    this.core.scale.setScalar(0.998)
    this.turntable.add(this.core)

    this.coreRest = Float32Array.from(
      this.core.geometry.getAttribute('position').array as Float32Array,
    )

    // Invisible low-poly stand-in for ray picking. Ten fingertips against the
    // 11k-triangle core mesh costs about a millisecond a frame; against 1.6k it
    // is free, and the undeformed proxy is within a millimetre of the deformed
    // surface, which is far below the precision hand tracking gives anyway.
    this.pickProxy = new Mesh(
      buildStickGeometry({ ...shape, segmentsU: 40, segmentsV: 20 }),
      coreMaterial,
    )
    this.pickProxy.visible = false
    this.turntable.add(this.pickProxy)
    this.proxyRest = Float32Array.from(
      this.pickProxy.geometry.getAttribute('position').array as Float32Array,
    )

    this.shell = new ShellRenderer(shellData, coating)
    this.turntable.add(this.shell.batch)

    // A tray for fallen pieces to land on and stay.
    const tray = new Mesh(
      new PlaneGeometry(0.5, 0.5),
      new MeshStandardMaterial({ color: 0x8d8375, roughness: 0.85 }),
    )
    tray.rotation.x = -Math.PI / 2
    // Shared with the physics floor and the debris floor. Computing it here
    // independently is what put this plane 42 mm above the body and hid it.
    tray.position.y = trayYFor(shape)
    this.scene.add(tray)

    this.buildLightingRig()
  }

  /**
   * Key / fill / rim. Contrast is the whole game: a pale object under a bright
   * key plus generous ambient saturates into a flat slab with no readable form,
   * and then neither a dent nor an open crack is visible however correct the
   * physics beneath them is.
   */
  private buildLightingRig(): void {
    // Big frontal key, standing in for a ring light.
    const key = new DirectionalLight(0xfff6e8, 2.3)
    key.position.set(-0.18, 0.45, 0.62)
    this.scene.add(key)

    const fill = new DirectionalLight(0xe8eeff, 0.9)
    fill.position.set(0.60, -0.10, 0.35)
    this.scene.add(fill)

    // Behind the object, pushing light through it. A translucent solid lit only
    // from the front is indistinguishable from painted plastic.
    const rim = new DirectionalLight(0xffe6c0, 1.1)
    rim.position.set(0.30, 0.35, -0.70)
    this.scene.add(rim)

    // Two close point lights give the gloss two distinct highlights to catch.
    // A single source produces one dead spot that reads as plastic; real dipped
    // wax always shows several, because a ring light is not a point.
    const kickerA = new PointLight(0xffffff, 0.55, 1.0, 2)
    kickerA.position.set(-0.09, 0.10, 0.20)
    this.scene.add(kickerA)
    const kickerB = new PointLight(0xfff2e0, 0.35, 1.0, 2)
    kickerB.position.set(0.11, 0.06, 0.17)
    this.scene.add(kickerB)

    // Enough ambient for a lit room, but not so much that it flattens the form:
    // past about 1.0 the shading collapses and the object loses its shape.
    this.scene.add(new AmbientLight(0xa8aab0, 0.7))
  }

  /**
   * Deform the core mesh to follow the lattice.
   *
   * Normals are recomputed every frame, which is why the core mesh is
   * deliberately coarser than the shell: it is almost entirely hidden, and the
   * only places it shows are through cracks and where plates have come away.
   */
  syncCore(core: CoreLattice): void {
    const attr = this.core.geometry.getAttribute('position')
    const arr = attr.array as Float32Array

    if (!this.coreBindings) {
      this.coreBindings = new Array(attr.count)
      for (let i = 0; i < attr.count; i++) {
        this.coreBindings[i] = core.bind(
          this.coreRest[i * 3]!,
          this.coreRest[i * 3 + 1]!,
          this.coreRest[i * 3 + 2]!,
        )
      }
    }

    for (let i = 0; i < attr.count; i++) {
      core.sample(this.coreBindings[i]!, _v)
      arr[i * 3] = _v.x
      arr[i * 3 + 1] = _v.y
      arr[i * 3 + 2] = _v.z
    }
    attr.needsUpdate = true
    this.core.geometry.computeVertexNormals()

    // The pick proxy must be skinned too. It used to be built once at the
    // analytic rest pose and left there, while the body settled onto the tray
    // beneath it — so every raycast that input depends on (mouse grab AND every
    // hand fingertip) tested a ghost hanging in the air above the object. The
    // mouse grab silently returned false and hand contacts landed in space.
    // Skinning it costs ~860 verts a frame against the core mesh's ~5.8k.
    const pAttr = this.pickProxy.geometry.getAttribute('position')
    const pArr = pAttr.array as Float32Array
    if (!this.proxyBindings) {
      this.proxyBindings = new Array(pAttr.count)
      for (let i = 0; i < pAttr.count; i++) {
        this.proxyBindings[i] = core.bind(
          this.proxyRest[i * 3]!,
          this.proxyRest[i * 3 + 1]!,
          this.proxyRest[i * 3 + 2]!,
        )
      }
    }
    for (let i = 0; i < pAttr.count; i++) {
      core.sample(this.proxyBindings[i]!, _v)
      pArr[i * 3] = _v.x
      pArr[i * 3 + 1] = _v.y
      pArr[i * 3 + 2] = _v.z
    }
    pAttr.needsUpdate = true
    // Raycaster early-outs on the bounding sphere; without this the proxy keeps
    // the bounds it had at load and picks fail outside them.
    this.pickProxy.geometry.computeBoundingSphere()
  }

  resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height, false)
    this.aspect = height > 0 ? width / height : 1
    this.camera.aspect = this.aspect
    this.camera.updateProjectionMatrix()
  }

  render(): void {
    this.renderer.render(this.scene, this.camera)
  }

  dispose(): void {
    this.coreBindings = null
    this.pickProxy.geometry.dispose()
    this.core.geometry.dispose()
    this.shell.dispose()
    this.renderer.dispose()
    void this.canvas
  }
}

const _v = new Vector3()
