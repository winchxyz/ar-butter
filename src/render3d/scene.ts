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
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Uint32BufferAttribute,
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import type { CoatingMaterial } from '../materials/presets'
import type { CoreLattice, LatticeBinding } from '../sim3d/core'
import type { Shell } from '../sim3d/shell'
import { buildStickGeometry, DEFAULT_STICK, trayYFor, type StickShape } from '../sim3d/stickGeometry'
import {
  buildCapMesh,
  buildCapTopology,
  capRimFanIndex,
  splitWallIndex,
  writeCapPositions,
  type CapMesh,
  type CapTopology,
} from '../sim3d/tearCap'
import { makeWrapperTexture, ShellRenderer } from './shellRenderer'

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
  /**
   * One marker per tracked fingertip, drawn IN the scene on the object.
   *
   * The camera preview shows that fingers are tracked; it cannot show what they
   * mean for the butter. Without a marker on the object itself the player is
   * aiming at something they cannot see themselves aiming at, which is the
   * entire complaint. These sit on the object's own depth plane, so a fingertip
   * over the butter visibly touches it.
   */
  private readonly cursors: Mesh[] = []
  /** Shared by all ten markers, and freed once. */
  private readonly cursorGeometry: SphereGeometry

  aspect = 1

  /**
   * The break surface. A torn stick of butter is not a tube, and the triangles
   * that used to span the gap are deliberately gone, so something has to stand
   * where they were — see `sim3d/tearCap.ts`.
   *
   * Its own mesh, not extra triangles in the core's buffer, and that is the
   * whole reason it works. `computeVertexNormals` averages every triangle
   * touching a vertex, so a lid sharing the core's rim vertices would have its
   * normal averaged with the wall's and would round off the one edge in the
   * object that must stay sharp. Separate geometry, separate normals, hard rim.
   */
  readonly tearCap: Mesh

  /** Undeformed core vertex positions, and their lattice bindings. */
  private readonly coreRest: Float32Array
  private coreBindings: LatticeBinding[] | null = null
  /** Same, for the invisible pick proxy — it has to follow the body too. */
  private readonly proxyRest: Float32Array
  private proxyBindings: LatticeBinding[] | null = null
  /** Which vertices are the same point, per mesh. Built once, at load. */
  private readonly coreTopo: CapTopology
  private readonly proxyTopo: CapTopology
  private capData: CapMesh | null = null
  /** The lid's own position buffer, aliased by its geometry attribute. */
  private capPositions: Float32Array | null = null
  private splitGeneration = -1
  /** Pre-filtered studio environment. Owned here so dispose() can free it. */
  private envTarget: WebGLRenderTarget | null = null
  /** The surface the object rests on. Hidden when the room is a real room. */
  private readonly tray: Mesh
  private augmented = false
  /** How far the object stands from the lens, metres. See `setObjectDistance`. */
  private objectDistance = AR_DISTANCE
  private key!: DirectionalLight
  private above!: DirectionalLight
  private ambient!: AmbientLight
  /** Studio values, kept so room matching is a factor rather than a one-way trip. */
  private baseKey = 1
  private baseAbove = 3
  private baseEnv = 0.22

  constructor(
    canvas: HTMLCanvasElement,
    shellData: Shell,
    coating: CoatingMaterial,
    shape: StickShape = DEFAULT_STICK,
  ) {
    // Before the context exists, or the baseline is short by everything the
    // first scene uploaded. See `gpu()`.
    installGpuCensus()
    // Reused if this canvas already has one. See `renderers`.
    const existing = renderers.get(canvas)
    this.renderer =
      existing ??
      new WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: 'high-performance',
        // For the augmented mode, where the webcam image shows through.
        alpha: true,
      })
    renderers.set(canvas, this.renderer)
    // OPAQUE by default. Asking for an alpha buffer flips three's default clear
    // alpha to 0, so the studio backdrop went see-through the moment the
    // augmented mode needed the buffer at all — the page's own background showed
    // through and `__butter.look()` fell from 93.1 range and 72.5 contact to
    // 87.4 and 10.2. The augmented mode clears it again when it needs to.
    this.renderer.setClearAlpha(1)
    this.renderer.outputColorSpace = SRGBColorSpace
    // NEUTRAL, not ACESFilmic. ACES pre-multiplies by exposure/0.6, so the old
    // 0.92 was an effective 1.53x and parked the whole object in the shoulder,
    // where p5-p95 across it measured 10.1 levels of 255. Neutral at 1.0 keeps
    // the midtones linear and gives the shading somewhere to live.
    this.renderer.toneMapping = NeutralToneMapping
    // Exposure barely moves the tonal RANGE — swept live, 1.0 through 0.5 held
    // p5-p95 between 53.7 and 42.6 — because the range is set by the lighting
    // ratio, not by the transfer curve. 0.9 simply centres the histogram.
    this.renderer.toneMappingExposure = 0.9
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFSoftShadowMap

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
      // The model's map measures #efe287 across its brightest quarter, and
      // using that directly was a mistake worth naming: it is a LIT sample, and
      // a base colour is not. Multiplied by light and tone-mapped it came back
      // desaturated — "цвет масла до сих пор какой-то серо-жёлтый, а не жёлтый
      // как в оригинале". The base has to be more saturated than the appearance
      // it is meant to produce, so this is the same hue carried to a chroma
      // that survives the trip. Still not the orange 0.93/0.76/0.33 that
      // preceded it, which under a dimmed room light went brown.
      color: new Color().setHex(0xf7cf3f, SRGBColorSpace),
      roughness: 0.55,
      metalness: 0,
      sheen: 0.25,
      sheenColor: new Color(0xffe9bb),
      // DOUBLE-SIDED, so a torn stick is not hollow.
      //
      // The core is a closed surface with no geometry across a tear — the
      // triangles that used to span the gap are deliberately collapsed, because
      // stretched across it they read as webbing holding the halves together.
      // With front-face culling that leaves you looking straight through the
      // cut into nothing: "когда масло порвалось, то внутри все прозрачно".
      // Rendering the back faces puts the inside of the far wall there instead,
      // which is what you actually see when you tear something open.
      side: DoubleSide,
    })
    // Lower tessellation than the shell needs: the core is mostly hidden, and
    // its normals are recomputed on the CPU every frame as the lattice deforms.
    this.core = new Mesh(
      buildStickGeometry({ ...shape, segmentsU: 110, segmentsV: 52 }),
      coreMaterial,
    )
    // Shrunk a hair so it never z-fights the inner faces of the shell plates.
    this.core.scale.setScalar(0.998)
    // The bounding sphere is computed once, at the analytic rest pose, and the
    // skinned vertices leave it the moment the body is torn in half and the
    // pieces are carried apart — at which point the whole object is culled and
    // vanishes. Recomputing it every frame costs more than never culling one
    // mesh that is always on screen anyway.
    this.core.frustumCulled = false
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

    // Welded topology for both meshes, once. Measured at load on the shipping
    // tessellations: 5,883 core vertices collapse to 5,670 welded points and 861
    // proxy vertices to 822 — the difference is the duplicated UV seam and the
    // two tapered ends, and treating those as holes would make every closure
    // test report 220 boundary edges on a pristine stick.
    this.coreTopo = buildCapTopology(
      this.core.geometry.getIndex()!.array as ArrayLike<number>,
      this.coreRest,
    )
    const proxyIndex = this.pickProxy.geometry.getIndex()!
    this.proxyTopo = buildCapTopology(
      proxyIndex.array as ArrayLike<number>,
      this.proxyRest,
    )

    // The proxy closes its own tear inside its own index buffer, so that buffer
    // needs room for the wall plus a fan. Doubling is the proven bound: every
    // boundary edge belongs to a triangle that collapsed, and the fan emits at
    // most three indices per boundary edge. drawRange is what hides the slack,
    // and `Mesh.raycast` honours it.
    const doubled = new Uint32Array(proxyIndex.count * 2)
    doubled.set(proxyIndex.array as ArrayLike<number>)
    this.pickProxy.geometry.setIndex(new Uint32BufferAttribute(doubled, 1))
    this.pickProxy.geometry.setDrawRange(0, proxyIndex.count)

    // Matte, and FLAT SHADED. Both are the point rather than a preference: the
    // wax outside is a clearcoat mirror and the butter inside is not, and that
    // contrast is most of what makes a break legible. Flat shading also means
    // the lid takes its normals from its own facets in the fragment stage, so
    // there is no vertex normal to average and the 24%-out-of-plane rim reads as
    // the ragged thing it measures.
    this.tearCap = new Mesh(
      new BufferGeometry(),
      new MeshStandardMaterial({
        // The core's own base is 0xf7cf3f, deliberately over-saturated so it
        // survives tone mapping. A fresh break is paler and duller than the
        // outside of the same stick, so this is that hue carried down.
        color: new Color().setHex(0xe6bf51, SRGBColorSpace),
        roughness: 0.95,
        metalness: 0,
        flatShading: true,
        side: DoubleSide,
      }),
    )
    this.tearCap.visible = false
    // Same reasoning as the core: once torn, the pieces leave any bounding
    // sphere computed at rest, and culling them makes the object vanish.
    this.tearCap.frustumCulled = false
    this.tearCap.castShadow = true
    this.tearCap.receiveShadow = true
    this.turntable.add(this.tearCap)

    // The core's colour goes with it: a poured coat takes its colour from what
    // it was poured over, and `coatColor` is where the measurement for that
    // lives. Passing the material's own `Color` rather than a copy of the hex
    // means a second source of truth cannot appear.
    this.shell = new ShellRenderer(shellData, coating, coreMaterial.color)
    // Both surfaces of the object, so a cracked shell and the butter showing
    // through it carry the same grain.
    this.printWrapper(coreMaterial)
    this.addGrain(coreMaterial)
    this.addGrain(this.shell.material)
    // The break carries the room's sensor noise too. A surface that is
    // conspicuously cleaner than everything around it is the tell that gives
    // away a composite.
    this.addGrain(this.tearCap.material as MeshStandardMaterial)
    this.turntable.add(this.shell.batch)

    // The table. A tray for fallen pieces to land on and stay, and since the
    // genre change it is also the whole backdrop — the studio shot looks down
    // at it and never sees a horizon.
    //
    // 1.2 m, not the 0.5 m it was, and the number is the shot's rather than a
    // guess: from 0.242 m at 45 degrees the top of the frame meets the table
    // 0.384 m out (0.171 m of camera height over tan 24 deg) and spans 0.29 m
    // either side there. At 0.5 m the plane's own far corners were inside the
    // picture — a lit trapezoid floating on the background colour, which is
    // exactly what a table must not look like.
    const tray = new Mesh(
      new PlaneGeometry(1.2, 1.2),
      new MeshStandardMaterial({ color: 0x8d8375, roughness: 0.85 }),
    )
    tray.rotation.x = -Math.PI / 2
    // Shared with the physics floor and the debris floor. Computing it here
    // independently is what put this plane 42 mm above the body and hid it.
    tray.position.y = trayYFor(shape)
    // The contact shadow is what stops the object floating. Measured darkening
    // under it before this: 1 level out of 255.
    tray.receiveShadow = true
    this.scene.add(tray)
    this.tray = tray

    this.core.castShadow = true
    this.core.receiveShadow = true
    this.shell.batch.castShadow = true
    this.shell.batch.receiveShadow = true

    // Ten, because two hands have ten fingers. Unused ones are simply hidden.
    // 3.5 mm against a 37 mm-thick object: a fingertip mark, not a blob. At the
    // 6 mm this started at, and growing to 2.4x while squeezing, the markers
    // covered a third of the butter and hid the thing they exist to help you aim
    // at.
    // One sphere for all ten, held so `dispose()` can free it exactly once.
    // Disposing it per marker would delete the same GL buffers ten times over.
    const cursorGeo = new SphereGeometry(0.0035, 16, 12)
    this.cursorGeometry = cursorGeo
    for (let i = 0; i < 10; i++) {
      const m = new Mesh(
        cursorGeo,
        new MeshBasicMaterial({ color: 0xffd88a, transparent: true, opacity: 0.7, depthTest: false }),
      )
      m.visible = false
      // depthTest off and a late render order: a marker hidden behind the very
      // object you are aiming at is worse than useless.
      m.renderOrder = 10
      this.cursors.push(m)
      this.scene.add(m)
    }

    this.buildLightingRig()
    this.buildEnvironment()
  }

  /**
   * Place the fingertip markers. `points` are world positions; anything beyond
   * the supplied count is hidden.
   */
  setCursors(points: readonly Vector3[], colours: readonly number[], scales: readonly number[]): void {
    for (let i = 0; i < this.cursors.length; i++) {
      const c = this.cursors[i]!
      const p = points[i]
      if (!p) {
        c.visible = false
        continue
      }
      c.visible = true
      c.position.copy(p)
      const s = scales[i] ?? 1
      c.scale.setScalar(s)
      ;(c.material as MeshBasicMaterial).color.setHex(colours[i] ?? 0xffd88a)
    }
  }

  /**
   * Key / fill / rim, sized for NEUTRAL tone mapping.
   *
   * These values are much lower than they look like they should be, and that is
   * the fix rather than a side effect. The rig was built under ACESFilmic at
   * exposure 0.92 — and ACES pre-multiplies by exposure/0.6, so 0.92 is an
   * effective 1.53x. The whole object sat in the ACES shoulder, where measured
   * p5-p95 across it was 10.1 levels of 255. Four per cent of the available
   * range. Every roughness procedural, every crack, every dent was being
   * authored into a tonal window too narrow to show any of it, which is why the
   * pour shader was invisible and why a shell with 121 broken bonds rendered
   * indistinguishably from a pristine one.
   *
   * Target, from the research: key-lit face around 0.78 linear, shadow side
   * around 0.20.
   */
  private buildLightingRig(): void {
    // Frontal key, standing in for a ring light. Much weaker than it looks like
    // it should be: swept live, raising it past ~1.0 pushes the lit face into
    // the top of the range and COMPRESSES p5-p95 rather than widening it (2.1
    // gave 78.9 levels, 3.0 gave 45.4). The shaping comes from `above`.
    const key = new DirectionalLight(0xfff6e8, 1.0)
    key.position.set(-0.18, 0.45, 0.62)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    // The object is 115 mm across, so the shadow camera is a few centimetres of
    // world, not the default 10 m. Leaving the default put the entire stick
    // inside one texel. Sized for 115 mm PULLED APART, though: two halves
    // carried off by two hands cover far more ground than the intact stick, and
    // anything outside these bounds simply stops casting.
    const cam = key.shadow.camera
    cam.left = -0.2
    cam.right = 0.2
    cam.top = 0.2
    cam.bottom = -0.2
    cam.near = 0.2
    cam.far = 1.2
    cam.updateProjectionMatrix()
    // Bias in world units at a 0.115 m object scale. The stock defaults are
    // tuned for metre-scale scenes and shadow-acne this object into stripes.
    key.shadow.bias = -0.00005
    // 0.002, not 0.0006. THE SCALES WERE SHADOW ACNE, and nothing else.
    //
    // The owner reported the coat looking like fish scales. It was not the
    // walls, not the normals, not the alpha and not the pour: each was ruled
    // out by capture with only that one thing changed, and the seams survived
    // all four. Turning the shadow map off removed them completely.
    //
    // The mechanism is that the coat is ~90 rigid plates whose outer caps are
    // flat fans, so the surface is faceted at an 11 mm pitch while its NORMALS
    // are smooth — the shadow lookup therefore lands on the far side of the
    // facet it belongs to and shadows it. Normal bias offsets the lookup along
    // the normal, which is exactly the error here, and 0.0006 was fitted before
    // the coat was plated. Swept live at 0.0006 / 0.002 / 0.004 / 0.008 /
    // 0.015: acne is gone by 0.002 and stays gone, so this takes the smallest
    // value that clears it — a larger one starts detaching the contact shadow,
    // which measures 62.1 against a gate of 40 and is load-bearing.
    key.shadow.normalBias = 0.002
    this.scene.add(key)
    this.key = key

    // Overhead softbox, and its real job is the CONTACT SHADOW. The key sits
    // forward of the object, so from the locked-off camera its shadow falls
    // behind and is hidden by the object itself — measured 1.8 levels of
    // darkening under the stick against a gate of 40, on a frame where a shadow
    // was plainly visible off to one side. A near-vertical caster puts the dark
    // directly underneath, where the eye reads contact, and it works from every
    // viewpoint rather than only from the side the key happens to favour.
    // High and slightly BEHIND, not straight overhead. A vertical caster drops
    // its shadow exactly inside the object's own footprint, and from a camera
    // looking nearly along the tray the object hides it completely — measured
    // 0.8 levels of darkening. Pushing the source behind stretches the shadow
    // toward the viewer so it emerges in front of the base, which is the part
    // the eye actually reads as contact.
    // It is the main source, not a rim. Swept against both acceptance numbers,
    // it drives them together — at key 1.0, raising this from 1.1 to 3.0 took
    // p5-p95 from 57.2 to 91.1 and contact darkening from 34.5 to 72.5 — because
    // it lights the top the camera sees most AND casts the shadow the tray
    // receives. Both gates pass here; the object stops being a flat slab.
    const above = new DirectionalLight(0xfff2e2, 3.0)
    above.position.set(0.1, 1.0, -0.35)
    above.castShadow = true
    above.shadow.mapSize.set(2048, 2048)
    // A wide PCF kernel. A hard-edged shadow under a soft object reads as a
    // decal; the spread beyond the footprint is what sells the contact.
    above.shadow.radius = 6
    const acam = above.shadow.camera
    acam.left = -0.2
    acam.right = 0.2
    acam.top = 0.2
    acam.bottom = -0.2
    acam.near = 0.5
    acam.far = 1.5
    acam.updateProjectionMatrix()
    above.shadow.bias = -0.00005
    // Same 0.002 and the same reason as the key: this light casts onto the same
    // faceted coat, so it acnes the same way. See the key's note above.
    above.shadow.normalBias = 0.002
    this.scene.add(above)
    this.above = above

    const fill = new DirectionalLight(0xe8eeff, 0.12)
    fill.position.set(0.6, -0.1, 0.35)
    this.scene.add(fill)

    // Behind the object, pushing light through it. A translucent solid lit only
    // from the front is indistinguishable from painted plastic.
    const rim = new DirectionalLight(0xffe6c0, 0.28)
    rim.position.set(0.3, 0.35, -0.7)
    this.scene.add(rim)

    // The two point kickers are gone. They existed to give the gloss more than
    // one highlight, which is a real requirement — a single specular dot reads
    // as plastic — but an environment map does it properly, with a shaped
    // reflection instead of two dots, and for no per-frame cost.

    // Ambient is now a floor under the environment rather than the main source
    // of fill. It was 0.7, which alone was most of why the object had no form.
    this.ambient = new AmbientLight(0xa8aab0, 0.03)
    this.scene.add(this.ambient)
  }

  /**
   * A studio environment, built in code.
   *
   * This is the single largest item in the look, and its absence is why the
   * shell was invisible. The coat carries `clearcoat: 1.0` at roughness 0.06 —
   * a mirror-smooth lacquer layer — with nothing whatsoever to mirror, so it
   * contributed no reflection at all and the wax read as a flat tint over the
   * core. Measured high-pass detail on the object was 0.05 levels of 255.
   *
   * Built rather than loaded: an HDR file is another asset to ship, another
   * fetch to fail offline, and this needs four shapes, not a photograph. A big
   * soft source above and in front is the ring light the reference is shot
   * under; a warm panel behind the camera fills the shadow side; a cool strip
   * gives the top edge a cold rim to separate it from the backdrop; a dark floor
   * band stops the underside picking up light it should not have.
   *
   * PMREM pre-filters it once at construction, so the per-frame cost is zero.
   */
  private buildEnvironment(): void {
    const env = new Scene()

    const panel = (
      w: number,
      h: number,
      colour: number,
      intensity: number,
      pos: [number, number, number],
      lookAt: [number, number, number] = [0, 0, 0],
    ) => {
      const m = new Mesh(
        new PlaneGeometry(w, h),
        new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(intensity) }),
      )
      m.position.set(...pos)
      m.lookAt(...lookAt)
      env.add(m)
    }

    // Overall room tone, so nothing is lit by pure black.
    env.background = new Color(0x2a2622)
    // The ring light: broad, above and in front, slightly camera-left to match
    // the key so the reflection and the diffuse highlight agree.
    panel(6, 3.4, 0xfff4e6, 4.2, [-0.6, 3.2, 3.4])
    // Warm bounce behind the camera, filling the shadow side.
    panel(7, 4, 0xffd8b4, 0.85, [1.2, 0.4, 5.0])
    // Cool ceiling strip for a cold top rim against the warm backdrop.
    panel(5, 1.2, 0xbfd4ff, 1.5, [0, 4.0, -1.2])
    // Dark desk below, so the underside stays anchored.
    panel(8, 8, 0x3a3229, 0.5, [0, -1.6, 0], [0, 1, 0])

    const pmrem = new PMREMGenerator(this.renderer)
    pmrem.compileEquirectangularShader()
    const target = pmrem.fromScene(env, 0.04)
    this.scene.environment = target.texture
    // Low on purpose. The environment is here to give the clearcoat something
    // SHAPED to reflect, not to light the object — at 0.85 it acted as a giant
    // fill and flattened the form back out, holding p5-p95 at 35 levels against
    // a gate of 90. Directional contrast has to come from the key.
    this.scene.environmentIntensity = 0.22
    this.baseKey = this.key.intensity
    this.baseAbove = this.above.intensity
    this.baseEnv = this.scene.environmentIntensity

    env.traverse((o) => {
      const mesh = o as Mesh
      if (mesh.isMesh) {
        mesh.geometry.dispose()
        ;(mesh.material as MeshBasicMaterial).dispose()
      }
    })
    pmrem.dispose()
    this.envTarget = target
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
    recomputeNormals(this.core.geometry)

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

    // Skinning each vertex to its own piece is only half of a visible tear. The
    // triangles BETWEEN the pieces still exist, and they stretch across the gap
    // into a sheet of webbing that reads as "the butter is still attached" —
    // and on the pick proxy that webbing is solid to a raycast, so fingers
    // would grab a surface that is not there. Collapsing such a triangle to a
    // point makes the rasteriser and the raycaster both drop it.
    //
    // Only on frames where the partition actually changed. Tears are rare and
    // this walks the whole index buffer.
    if (core.componentGeneration !== this.splitGeneration) {
      this.splitGeneration = core.componentGeneration
      this.resplit(core)
    }

    // The lid follows the body every frame, not only when the partition
    // changes: the halves go on deforming long after they part. It is a gather
    // over ~170 vertices against the 5,883 the core itself skins.
    if (this.capData && this.capPositions) {
      writeCapPositions(this.capData, arr, this.capPositions)
      const attr = this.tearCap.geometry.getAttribute('position')
      attr.needsUpdate = true
      this.tearCap.geometry.computeVertexNormals()
    }
  }

  /**
   * Re-cut both meshes for a partition that has just changed.
   *
   * The wall loses every triangle spanning two pieces — stretched across the gap
   * they read as webbing holding the halves together, and on the pick proxy that
   * webbing is solid to a raycast, so fingers would grab a surface that is not
   * there. What replaces them is a lid: its own mesh for the core, so the break
   * can carry its own normals and its own material, and extra triangles in the
   * proxy's own buffer, because a raycast target needs neither.
   */
  private resplit(core: CoreLattice): void {
    const coreBindings = this.coreBindings!
    const comp = new Int32Array(coreBindings.length)
    for (let i = 0; i < comp.length; i++) comp[i] = core.componentAt(coreBindings[i]!)

    const index = this.core.geometry.getIndex()!
    splitWallIndex(this.coreTopo, comp, index.array as Uint32Array)
    index.needsUpdate = true

    const proxyBindings = this.proxyBindings!
    const pComp = new Int32Array(proxyBindings.length)
    for (let i = 0; i < pComp.length; i++) pComp[i] = core.componentAt(proxyBindings[i]!)

    const pIndex = this.pickProxy.geometry.getIndex()!
    const buffer = pIndex.array as Uint32Array
    const wall = splitWallIndex(this.proxyTopo, pComp, buffer)
    const fan = capRimFanIndex(this.proxyTopo, pComp, buffer.subarray(wall))
    pIndex.needsUpdate = true
    this.pickProxy.geometry.setDrawRange(0, wall + fan)

    // A body that has re-joined — or never parted — has no holes, and the lid
    // goes away rather than being drawn empty.
    const data = buildCapMesh(this.coreTopo, comp)
    this.capData = data
    this.syncCapVisibility()
    if (!data) return

    // A fresh geometry per tear rather than a buffer with headroom: tears are
    // rare, the lid is ~170 vertices, and sizing it exactly keeps the one number
    // that matters — how many triangles the break is made of — honest.
    this.capPositions = new Float32Array(data.vertexCount * 3)
    const geometry = new BufferGeometry()
    // BufferAttribute, not Float32BufferAttribute. The typed subclass runs
    // `new Float32Array(array)` on whatever it is given, so it takes a COPY —
    // and this buffer is written every frame. With the copy in place the lid was
    // built correctly, reported 198 triangles and `visible === true`, and every
    // one of its vertices stayed at the origin inside the butter: measured 0
    // pixels of difference between lid on and lid off from all seven viewpoints.
    // Nothing about that is visible from a screenshot, which is why it was found
    // by differencing frames rather than by looking at one.
    const position = new BufferAttribute(this.capPositions, 3)
    position.setUsage(DynamicDrawUsage)
    geometry.setAttribute('position', position)
    geometry.setIndex(new Uint32BufferAttribute(data.index, 1))
    this.tearCap.geometry.dispose()
    this.tearCap.geometry = geometry
  }

  /**
   * Show or hide the object — ALL of it.
   *
   * In the room the butter is not present until the player calls it in, because
   * a stick already hanging in the kitchen reads as a bug in the compositing
   * rather than as an invitation. That gate used to be two lines in `main.ts`
   * naming the core and the shell, and adding a third mesh to the object
   * silently escaped it: measured in the room before summoning, the object drew
   * 0 pixels and the break lid drew 3,727 of them, hanging alone in the player's
   * room with nothing attached to it.
   *
   * One owner, so the next mesh added to the object cannot repeat it. The lid's
   * visibility is DERIVED — it is drawn only when the object is shown and there
   * is actually a tear to cover.
   */
  setObjectVisible(on: boolean): void {
    this.objectVisible = on
    this.core.visible = on
    this.shell.batch.visible = on
    this.syncCapVisibility()
  }

  private objectVisible = true

  private syncCapVisibility(): void {
    this.tearCap.visible = this.objectVisible && this.capData !== null
  }

  /**
   * Put the object in the player's own room instead of a studio.
   *
   * Three things have to change together or it reads as a sticker. The backdrop
   * and the tray go, because the real room already has both and a painted
   * horizon behind a live camera image is instantly wrong. The clear alpha goes
   * to zero so the webcam shows through. And the lens widens: the studio rig is
   * a 16-degree macro at 0.33 m, which frames 165 mm, and against a hand at
   * arm's length that would make a stick of butter look about a metre long.
   *
   * The lens is the size knob and the ONLY one: position needs no calibration
   * and must not be touched for it. Alignment needs none either, and gets none
   * — hand landmarks arrive in normalised image coordinates, the video fills
   * the viewport, and contacts are already placed by raycasting the object's
   * plane through those same coordinates, so a fingertip and the butter under
   * it land on the same pixel whatever the webcam's real field of view is.
   *
   * How wide that frame should be was guessed twice and then measured off two
   * recordings of a real session — see `AR_DISTANCE` and `AR_HORIZONTAL_FOV`.
   * 60 degrees at 0.5 m (577 mm) read too small next to a real hand; 45 degrees
   * at 0.5 m (414 mm) overshot the other way to 2.0x oversized; the recordings
   * put the true frame at the hand at 766-867 mm, which is 68.5 degrees at
   * 0.6 m.
   */
  setAugmented(on: boolean): void {
    this.augmented = on
    if (!on) this.restoreStudioLight()
    this.scene.background = on ? null : new Color(0x9b8f80)
    this.renderer.setClearAlpha(on ? 0 : 1)
    this.tray.visible = !on
    this.core.castShadow = !on
    this.shell.batch.castShadow = !on
    this.applyObjectDistance()
    this.applyLens()
  }

  /**
   * Light the butter with the room it is standing in.
   *
   * A studio rig on an object composited into somebody's kitchen is the single
   * loudest tell that it is not there: the highlights point the wrong way and
   * the exposure does not match, and the eye reads "sticker" long before it
   * reads anything about the physics. The webcam frame is the only measurement
   * of that room available, and it is enough for the two things that matter —
   * how bright it is, and roughly where the light is coming from.
   *
   * `luma` is the frame's mean brightness against a reference of a normally
   * exposed one; `dx`/`dy` are its brightness gradient, which is a coarse but
   * real bearing on the dominant source — a window on your left makes the left
   * of the frame brighter. `dx` arrives already flipped for the mirrored
   * display, because the player sees a mirror and the light must agree with what
   * they see rather than with the raw sensor.
   *
   * Deliberately gentle: gain is clamped to 0.4-1.6 and the direction only
   * swings the key light within a cone. An estimate this crude driving the rig
   * hard would flicker with every passing shadow.
   */
  /**
   * Put the rig back the way the studio wants it.
   *
   * Room matching is a factor applied to the studio values, not a replacement
   * for them, so leaving the last room's gain and colour behind on the way out
   * means the studio is lit by somebody's kitchen — measured, switching back
   * left the key at 1.6 and the ambient at a cool f1f5ff instead of 1.0 and
   * a8aab0.
   */
  private restoreStudioLight(): void {
    this.key.intensity = this.baseKey
    this.above.intensity = this.baseAbove
    this.scene.environmentIntensity = this.baseEnv
    this.ambient.color.setHex(0xa8aab0)
    this.ambient.intensity = 0.03
    this.key.position.set(-0.18, 0.45, 0.62)
    this.key.updateMatrixWorld()
  }

  matchRoomLight(r: number, g: number, b: number, luma: number, dx: number, dy: number): void {
    if (!this.augmented) return
    // Lifted above the room rather than matched to it. An object rendered at
    // the scene's own mean sits INSIDE a bright frame and reads as a dark patch,
    // which is what came back from a real room: "масло какое-то тёмное". Real
    // objects near a camera are lit more strongly than the wall behind them, so
    // this is not a cheat.
    const gain = roomGain(luma)
    this.key.intensity = this.baseKey * gain
    this.above.intensity = this.baseAbove * gain
    this.scene.environmentIntensity = this.baseEnv * gain
    // Ambient carries the room's colour cast, which is what makes the butter
    // sit in tungsten or daylight rather than in neither.
    const peak = Math.max(r, g, b, 1e-3)
    this.ambient.color.setRGB(
      0.5 + (0.5 * r) / peak,
      0.5 + (0.5 * g) / peak,
      0.5 + (0.5 * b) / peak,
    )
    this.ambient.intensity = 0.03 + 0.09 * gain
    this.key.position.set(
      KEY_SWING * dx,
      0.45 + KEY_SWING * dy,
      0.62,
    )
    this.key.updateMatrixWorld()
  }

  /**
   * Borrow the camera for a capture, and give it back. DEV only.
   *
   * `__butter.angles()` exists because a change that looks right from the front
   * is routinely wrong from above, and it was silently producing EIGHT COPIES OF
   * THE FRONT. It moves the camera and then calls `capture()`, which calls
   * `resize()`, which calls `applyLens()`, which hard-sets the position back to
   * the locked-off shot before anything is drawn. Measured: the eight files
   * saved for one tear were byte-identical, and so were their pixel buffers read
   * straight off the framebuffer. The tool that finds the defects one viewpoint
   * hides had stopped being able to see them.
   *
   * An explicit override rather than making `resize` cheaper, because the camera
   * being reset on every frame is CORRECT — a locked-off shot is a rule in this
   * project, and the lens must survive a window that changes shape. What was
   * missing was a way to say "not right now, I am looking at it".
   *
   * Two sessions found this independently and on the same day, which is a
   * measurement about the bug rather than about either of them: anything that
   * tried to look at this object from a second side hit it immediately. The
   * other session's `freeLook` flag was the same early-out and is gone; what
   * came across from it is the part that outlives both, the self-check in
   * `__butter.angles()` that refuses to return if every capture hashes alike.
   */
  overrideView(position: Vector3, target: Vector3, fov: number): void {
    this.lensOverride = true
    this.camera.position.copy(position)
    this.camera.lookAt(target)
    this.camera.fov = fov
    this.camera.aspect = this.aspect
    this.camera.updateProjectionMatrix()
  }

  /** Hand the camera back to the locked-off shot. */
  clearView(): void {
    this.lensOverride = false
    this.applyLens()
  }

  private lensOverride = false

  /**
   * How far the object stands from the lens, metres — the size knob.
   *
   * THE OBJECT MOVES, THE CAMERA DOES NOT. That distinction is the whole design
   * and it is not pedantry. `AR_DISTANCE` and `AR_HORIZONTAL_FOV` are a claim
   * about the player's webcam — they were measured off two recordings and they
   * are right (`docs/CAMERA-01.md` Q5) — so the lens must not be the size knob a
   * second time. What was missing is that the object had no distance of its own:
   * it sat on the plane the lens is quoted at, always, and "поставить масло
   * дальше или ближе" had no expression in the code at all.
   *
   * A pure translation along the view axis, so the lattice's frame stays a rigid
   * copy of the world's. That matters more than it looks: every world length in
   * the input layer — bone radii, the caliper's chord, `MAX_DEPTH`, the walls —
   * is measured on the object's own plane and is carried by this for free. A
   * SCALE on the turntable would have delivered the same picture and quietly
   * broken all of them, because `capsuleContact` passes a radius through a
   * matrix that does not scale it.
   *
   * What moving the plane buys, and it is the point: the hand is projected onto
   * it, so an object at half the distance meets a hand that lands at half the
   * world size. The ratio of the two — the quantity `CAMERA-01` Q5 measured —
   * moves inversely with distance, which is exactly what a lens change cannot
   * do, since a lens carries the hand with it.
   */
  get objectDistanceM(): number {
    return this.objectDistance
  }

  setObjectDistance(metres: number): void {
    this.objectDistance = clampObjectDistance(metres)
    this.applyObjectDistance()
  }

  private applyObjectDistance(): void {
    // Only in the room. The studio is a 16-degree macro at 0.33 m with a tray
    // under the object and a shadow camera 200 mm wide; nothing there survives
    // the object being moved, and nothing there needs it.
    this.turntable.position.z = this.augmented ? AR_DISTANCE - this.objectDistance : 0
    this.turntable.updateMatrixWorld(true)
  }

  /** Frame the object for whichever room it is in. */
  private applyLens(): void {
    const cam = this.camera
    // Held by a capture. The aspect still has to track the viewport, or a
    // capture taken while the window changes shape comes out stretched.
    if (this.lensOverride) {
      cam.aspect = this.aspect
      cam.updateProjectionMatrix()
      return
    }
    if (this.augmented) {
      cam.position.set(0, 0, AR_DISTANCE)
      cam.lookAt(0, 0, 0)
      // Horizontal field first, then convert: the frame width is what sets how
      // big the butter looks next to a hand, and the viewport aspect varies.
      const halfW = arHalfFrameM()
      const halfH = halfW / Math.max(this.aspect, 0.001)
      cam.fov = 2 * Math.atan(halfH / AR_DISTANCE) * (180 / Math.PI)
    } else {
      // The table, seen from above, on the SAME measured lens as the room —
      // see STUDIO_ELEVATION and STUDIO_DISTANCE. The only difference between
      // the two shots is now where the eye stands, which is the whole of what
      // the genre change said: framing is direction, not a second measurement.
      cam.position.set(
        0,
        STUDIO_DISTANCE * Math.sin(STUDIO_ELEVATION),
        STUDIO_DISTANCE * Math.cos(STUDIO_ELEVATION),
      )
      cam.lookAt(0, 0, 0)
      const halfW = arHalfFrameM(STUDIO_DISTANCE)
      const halfH = halfW / Math.max(this.aspect, 0.001)
      cam.fov = 2 * Math.atan(halfH / STUDIO_DISTANCE) * (180 / Math.PI)
    }
    cam.aspect = this.aspect
    cam.updateProjectionMatrix()
  }

  resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height, false)
    this.aspect = height > 0 ? width / height : 1
    // Through applyLens, not straight onto the camera: in the augmented mode the
    // vertical field is DERIVED from the horizontal one, so a window that
    // changes shape must not silently change how big the butter looks.
    this.applyLens()
  }

  /**
   * How much sensor grain to mix into the object, 0-1 of a full-scale step.
   *
   * The other half of "that is not really there", after the lighting. Real
   * webcam footage at indoor light levels is visibly grainy, and a 3D object
   * rendered perfectly clean sits ON the picture rather than IN it — the eye
   * picks up the difference in texture long before it questions anything else.
   *
   * Mixed inside the object's own materials rather than in a post pass, and
   * that is not the obvious choice, so: a full-screen pass means rendering to a
   * target, and three's colour management does not survive the round trip
   * intact. Measured both ways — marking the target sRGB makes WebGL2 decode on
   * sample and the object came out at 97 instead of 153; leaving it linear and
   * encoding in the pass overshot to 167, with the dark blue channel worst hit
   * at 27 -> 61; passing straight through undershot to 99. Injecting after
   * `colorspace_fragment` puts the grain in display space, which is where sensor
   * noise lives, and leaves every pixel of the base image exactly as it was.
   */
  setGrain(amount: number): void {
    this.grain.value = Math.max(0, Math.min(0.25, amount))
  }

  /** Shared by every patched material, so one write covers the object. */
  private readonly grain = { value: 0 }
  private readonly grainSeed = { value: 0 }

  /**
   * Give a material a grain term, added after tone mapping and colour
   * conversion.
   */
/**
   * Print the wrapper onto the BUTTER, so it reads through the wax.
   *
   * A real stick is butter in printed paper, dipped afterwards. The ink is
   * therefore UNDER the coat, and the coat is already translucent — 0.65 opacity
   * over a Beer-Lambert tint — so it does the diffusing for free. Printing on
   * the shell instead, which is where this started, put the label on the outside
   * of the dip and gave every plate a piece of the word.
   *
   * Sampled by the core mesh's own `uv`, which `buildStickGeometry` writes as
   * u along the length and v around the girth — the same parameterisation the
   * shell's stick-space UV uses, so the placement below is the flat face
   * centred at v = 0.25, between arrises measured off `surfaceNormal` at 0.1387
   * and 0.3594. The word therefore stops before the corner instead of wrapping
   * round it, and it deforms with the lattice because the mesh it is on is the
   * skinned one.
   *
   * COMPOSED with whatever the material already carries, for the same reason
   * `addGrain` is: `onBeforeCompile` is one slot, and assigning over it once
   * silently deleted the entire pour texture.
   */
  private printWrapper(material: MeshStandardMaterial | MeshPhysicalMaterial): void {
    const tex = makeWrapperTexture()
    const previous = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      previous?.call(material, shader, renderer)
      shader.uniforms.uWrap = { value: tex }
      // Carry the UV over ourselves. `vMapUv` only exists when the material has
      // a map, and this one has none: referencing it produced a shader that did
      // not compile, three dropped the mesh, and THE BUTTER STOPPED BEING DRAWN
      // — the wax was all that was left on screen and it looked like the print
      // had simply not landed. Caught by hiding the shell and finding nothing
      // under it but a shadow.
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'varying vec2 vWrapUv;\nvoid main() {')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vWrapUv = uv;')
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          'uniform sampler2D uWrap;\nvarying vec2 vWrapUv;\nvoid main() {',
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            vec2 wuv = vec2( ( vWrapUv.x - 0.20 ) / 0.60,
                             ( vWrapUv.y - 0.14 ) / 0.22 );
            if ( wuv.x > 0.0 && wuv.x < 1.0 && wuv.y > 0.0 && wuv.y < 1.0 ) {
              vec4 ink = texture2D( uWrap, wuv );
              diffuseColor.rgb = mix( diffuseColor.rgb, ink.rgb, ink.a );
            }
          }`,
        )
    }
    material.needsUpdate = true
  }

  private addGrain(material: MeshStandardMaterial | MeshPhysicalMaterial): void {
    // COMPOSED with whatever the material already had, never assigned over it.
    // `onBeforeCompile` is a single slot, and the shell arrives with its own
    // patch already in it — the whole pour texture. Assigning here silently
    // deleted it: the wax shipped with no runs, no pools and no grain
    // modulation at all, and nothing failed, because a shader that lost a
    // feature still compiles. Caught only by asking the compiled source whether
    // `float thickness` was still in it.
    const previous = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      previous?.call(material, shader, renderer)
      shader.uniforms.uGrain = this.grain
      shader.uniforms.uGrainSeed = this.grainSeed
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          'uniform float uGrain;\nuniform float uGrainSeed;\nvoid main() {',
        )
        .replace(
          '#include <colorspace_fragment>',
          `#include <colorspace_fragment>
          if (uGrain > 0.0) {
            float g = fract(sin(dot(gl_FragCoord.xy + uGrainSeed,
                                    vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
            gl_FragColor.rgb += g * uGrain;
          }`,
        )
    }
    material.needsUpdate = true
  }

  render(): void {
    // Grain that does not move is a texture stuck to the object rather than
    // noise in a picture of it.
    if (this.grain.value > 0) this.grainSeed.value = (this.grainSeed.value + 37) % 1024
    this.renderer.render(this.scene, this.camera)
  }

  /**
   * What this canvas's GL context is still holding, live. DEV only.
   *
   * `renderer.info` cannot see a rebuild leak, and that is a measurement rather
   * than a caveat. `rebuild()` throws the whole `ButterScene` away and builds
   * another over the SAME canvas — `getContext` hands the second renderer the
   * first one's context — so `info.memory` is a fresh counter on a fresh
   * renderer while everything the old one uploaded is still resident. Anything
   * that reads `scene.renderer.info` across a rebuild is reading an instrument
   * that was replaced along with the leak: measured across twelve rebuilds,
   * `info.memory` sat at 8 textures and 3 geometries on every single one while
   * the context's own live texture count climbed 12 -> 120.
   *
   * `createTexture`/`deleteTexture` on the context prototype is the one place
   * the old renderer and the new one meet, so that is where this counts. It is
   * installed from the constructor, before the context exists, so the baseline
   * includes the first scene.
   */
  gpu(): GpuReading {
    return {
      live: { ...gpuLive },
      info: {
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        programs: this.renderer.info.programs?.length ?? 0,
      },
      shadowMaps: [this.key, this.above].filter((l) => l.shadow.map !== null).length,
    }
  }

  dispose(): void {
    this.coreBindings = null
    this.proxyBindings = null
    this.capData = null
    this.capPositions = null
    this.pickProxy.geometry.dispose()
    this.core.geometry.dispose()
    ;(this.core.material as MeshPhysicalMaterial).dispose()
    this.tearCap.geometry.dispose()
    ;(this.tearCap.material as MeshStandardMaterial).dispose()
    this.shell.dispose()
    this.envTarget?.dispose()
    this.envTarget = null
    this.scene.environment = null
    // The shadow maps, and they are most of the leak this method was missing.
    //
    // Each shadow-casting light lazily allocates a 2048x2048 render target with
    // its own depth texture on the first frame it is drawn, and the lights are
    // rebuilt with the scene. Nothing here reached them. Measured over twelve
    // `rebuild()` calls in a mouse session, live GL textures on this canvas's
    // context: 12 -> 120, exactly +9 a rebuild, of which these two lights are
    // 4 textures and 2 framebuffers. `LightShadow.dispose()` frees the depth
    // texture too — `deallocateRenderTarget` disposes `renderTarget.depthTexture`
    // before it deletes the framebuffer.
    this.key.shadow.dispose()
    this.above.shadow.dispose()
    // The fingertip markers. Ten materials over one shared sphere, and they
    // upload nothing until a hand is actually tracked — which is why they are
    // 0 of that +9 in a mouse session and are still a leak in a camera one.
    for (const c of this.cursors) (c.material as MeshBasicMaterial).dispose()
    this.cursorGeometry.dispose()
    // The tray is the only thing left holding GPU memory, and rebuild() runs on
    // every coating switch and every 'R'.
    this.scene.traverse((o) => {
      const m = o as Mesh
      if (m.isMesh && m.geometry instanceof PlaneGeometry) {
        m.geometry.dispose()
        ;(m.material as MeshStandardMaterial).dispose()
      }
    })
    // The renderer is deliberately NOT disposed, and the order above is why it
    // can be: three only deletes a GL object from the renderer that uploaded
    // it, and it only learns to from a `dispose` event, so everything freed
    // here is freed while that renderer is still alive. `renderer.dispose()`
    // used to be the last line and it gave nothing back — see `renderers`.
  }
}

/**
 * One renderer per canvas, and the reason is a measurement rather than tidiness.
 *
 * `rebuild()` throws this whole object away and builds another over the same
 * canvas, and `getContext` hands every one of them the SAME WebGL2 context — so
 * a second `WebGLRenderer` is not a second context, it is a second set of
 * per-renderer GL objects sitting on the first one's context.
 * `WebGLRenderer.dispose()` does not give those back: it clears `properties`,
 * which is a WeakMap, and the caches, and nothing anywhere calls
 * `deleteTexture`.
 *
 * Measured with the shadow maps already freed, twelve rebuilds still stranded
 * +5 textures, +3 framebuffers and +4 programs each — 12 -> 72 textures,
 * 6 -> 42 framebuffers — and every survivor traced to renderer-owned objects:
 * four empty binding textures from `new WebGLState`, three utility framebuffers
 * from `initGLContext`, the shared `emptyTexture` that `WebGLUniforms` uploads
 * into every unused sampler slot, and the program cache. None of it is
 * reachable from here, so the only way to give it back is to stop asking for
 * new ones. With the renderer reused, all three series are flat.
 *
 * A `WeakMap` rather than a field: the app has exactly one canvas, but keying
 * on the canvas is what makes the rule true by construction instead of by
 * convention, and it lets the entry go when the canvas does.
 */
const renderers = new WeakMap<HTMLCanvasElement, WebGLRenderer>()

/** Live WebGL objects on the shared context, created minus deleted. */
export interface GpuCensus {
  textures: number
  buffers: number
  programs: number
  framebuffers: number
  renderbuffers: number
  vertexArrays: number
}

export interface GpuReading {
  /** The context's own count, across every renderer that has owned it. */
  live: GpuCensus
  /** What the CURRENT renderer thinks it owns. Resets on every rebuild. */
  info: { geometries: number; textures: number; programs: number }
  /** How many of the two shadow-casting lights have allocated their map yet. */
  shadowMaps: number
}

const gpuLive: GpuCensus = {
  textures: 0,
  buffers: 0,
  programs: 0,
  framebuffers: 0,
  renderbuffers: 0,
  vertexArrays: 0,
}

const GPU_KINDS: ReadonlyArray<[keyof GpuCensus, string, string]> = [
  ['textures', 'createTexture', 'deleteTexture'],
  ['buffers', 'createBuffer', 'deleteBuffer'],
  ['programs', 'createProgram', 'deleteProgram'],
  ['framebuffers', 'createFramebuffer', 'deleteFramebuffer'],
  ['renderbuffers', 'createRenderbuffer', 'deleteRenderbuffer'],
  ['vertexArrays', 'createVertexArray', 'deleteVertexArray'],
]

let gpuCensusInstalled = false

/**
 * Count GL objects at the context prototype, so the count outlives a renderer.
 *
 * Deliberately at the prototype and not on one context instance: the whole
 * point is to be counting the same objects before and after `rebuild()` swaps
 * the renderer underneath. `delete*` is only counted when it is handed a real
 * object, because passing `null` is legal and a no-op.
 */
function installGpuCensus(): void {
  if (gpuCensusInstalled || !import.meta.env.DEV) return
  gpuCensusInstalled = true
  const proto = (globalThis as unknown as {
    WebGL2RenderingContext?: { prototype: Record<string, unknown> }
  }).WebGL2RenderingContext?.prototype
  if (!proto) return
  for (const [kind, make, drop] of GPU_KINDS) {
    const born = proto[make] as ((...a: unknown[]) => unknown) | undefined
    const died = proto[drop] as ((...a: unknown[]) => unknown) | undefined
    if (!born || !died) continue
    proto[make] = function (this: unknown, ...a: unknown[]) {
      const made = born.apply(this, a)
      if (made) gpuLive[kind]++
      return made
    }
    proto[drop] = function (this: unknown, ...a: unknown[]) {
      if (a[0]) gpuLive[kind]--
      return died.apply(this, a)
    }
  }
}

/** Mean frame brightness taken as "normally exposed", 0-1. */
const ROOM_REFERENCE_LUMA = 0.45
/**
 * How much brighter than its room the object is lit, and how far that is
 * allowed to go either way.
 *
 * 1.35 was the first answer to "масло какое-то тёмное" and it was not enough:
 * the owner's second report is "цвет масла до сих пор какой-то серо-жёлтый",
 * and grey-yellow is a dull yellow as much as it is a washed-out one. Sampled
 * off the object's own pixels in the room (`__butter.colour`), median red
 * against the gain the room asks for:
 *
 * | gain | 0.60 | 0.76 | 1.03 | 1.13 | 1.54 | 2.00 |
 * |------|------|------|------|------|------|------|
 * | red  | 125  | 140  | 161  | 169  | 194  | 218  |
 *
 * A dim tungsten room (frame luma 0.343) asked for 1.03 and got 161. At 2.4 it
 * asks for 1.83 and gets 208, which is butter rather than khaki.
 *
 * WHAT THIS COSTS, said plainly rather than left for someone to discover: with
 * the lift at 2.4 every ordinarily-lit room lands on the cap, so the room's
 * BRIGHTNESS now moves the object hardly at all — between 1.25 and 2.0, and only
 * a genuinely gloomy room sees the bottom of that. Exposure matching is most of
 * the way retired. It is kept as a floor and a cap rather than deleted because
 * the direction still has to be right (a pitch-dark room must not get a
 * spotlit object) and because the room's real contribution to the composite is
 * its COLOUR CAST and the key's bearing, both of which are untouched and both
 * of which measure as the parts that carry. This is a product decision, taken
 * against habit 7: the owner has reported the colour wrong twice, and a
 * physically faithful exposure that reads as khaki is the wrong trade for a toy
 * whose reference is a ring-lit macro shot.
 */
const ROOM_LIFT = 2.4
/**
 * 1.25, not 0.6. The floor is what a room dark enough to swallow the subject
 * gets, and at 0.6 that was red 125 — a brown stick. 1.25 reads 174, which is
 * dim but still butter-coloured.
 */
const ROOM_GAIN_FLOOR = 1.25
/** Unchanged. Above this the tone curve is doing the work, not the light. */
const ROOM_GAIN_CAP = 2.0

/**
 * How hard the rig is driven for a frame of this mean brightness.
 *
 * Exported so the bound can be gated without a WebGL context — the pixels it
 * produces need one, and the numbers they produced are in the table on
 * `ROOM_LIFT`.
 */
export function roomGain(luma: number): number {
  if (!Number.isFinite(luma)) return ROOM_GAIN_FLOOR
  return Math.max(ROOM_GAIN_FLOOR, Math.min(ROOM_GAIN_CAP, (luma / ROOM_REFERENCE_LUMA) * ROOM_LIFT))
}
/** How far the estimated bearing may swing the key light, metres. */
const KEY_SWING = 0.55

/*
 * The two knobs that set how big the butter looks, and nothing else does.
 *
 * Both were guesses until two hour-long recordings of a real session were
 * measured. Against the owner's hand the stick rendered at a length ratio of
 * **1.21** (1.12-1.29 across three frames) where the physical truth is
 * 115 mm / 190 mm = **0.605** — about 2.0x oversized.
 *
 * A second measurement that does not use the hand at all agrees: the render
 * covered 540/1918 = 28.2 % of the viewport, and the shipped 45 deg at 0.5 m
 * frames 2*tan(22.5 deg)*0.5 = 414 mm, in which 115 mm is 27.8 %. Predicted
 * 533 px against 540 measured, +1.3 %. The renderer was doing exactly what
 * these two constants asked; the constants were wrong.
 *
 * Inverting the same arithmetic on the hand — 190 mm spanning 376-438 px of
 * viewport — puts the real frame at the hand at **766-867 mm**, mid 816.
 * 68.5 deg at 0.6 m frames 817 mm, a 1.97x shrink against the 1.85-2.09x the
 * hand asks for.
 *
 * Values that were tried and did not work: 60 deg at 0.5 m (577 mm, stick at
 * a fifth of the width) read too small next to a real hand and was replaced
 * by 45 deg at 0.5 m (414 mm), which overshot the other way by 2x. Neither
 * was measured against a camera; both are what this pair replaces.
 */
/**
 * Where the player's hands are assumed to be, metres from the lens.
 *
 * 0.6 rather than 0.5: the owner works at about 60 cm out in both recordings.
 */
const AR_DISTANCE = 0.6
/**
 * Assumed webcam horizontal field of view, radians.
 *
 * 68.5 deg is what the recordings imply for a 816 mm frame at 0.6 m, and it
 * is an ordinary number for a laptop webcam rather than a value chosen to
 * make a gate pass.
 */
const AR_HORIZONTAL_FOV = (68.5 * Math.PI) / 180

/**
 * An adult hand, wrist crease to the tip of the longest finger, metres.
 *
 * The denominator of the size ratio, and it is a physical fact rather than a
 * tuning knob: `docs/CAMERA-01.md` Q5 measures the app against 115/190 = 0.605
 * and found 1.21. Kept here beside the lens so the ratio and the lens cannot
 * drift apart.
 */
const HAND_LENGTH_M = 0.19

/**
 * The wrist-to-middle-knuckle length of the owner's hand, as a fraction of the
 * frame's HEIGHT, at the distance they ordinarily play at.
 *
 * Measured, not assumed: 1931 confident detections across the three windows of
 * `src/input/fixtures/hands-real.json`, run through the shipped model —
 * min 1.1 %, median 13.4 %, p90 15.4 %, max 18.6 %.
 *
 * It exists so that the size gesture is anchored on a MEASUREMENT rather than
 * on anthropometry. Turning a palm's apparent size into an absolute distance
 * needs the webcam's true field of view, and this project has never measured
 * that — only the PRODUCT of distance and field of view, which is all the frame
 * width depends on and all the render needs. Reading the palm against this
 * instead makes the gesture purely relative: a player whose hand sits where the
 * owner's sits gets exactly the 0.6 m the app already shipped, and the absolute
 * calibration never enters. A fraction of frame HEIGHT because stage
 * coordinates carry the aspect on x and not on y, so this is one number for
 * every window shape and every camera resolution.
 */
export const PALM_FRACTION_REF = 0.134

/**
 * How near and how far the object may be put, metres.
 *
 * The near end is the owner's ask — "я бы хотел большое масло, чуть ли не на
 * весь экран" — taken literally: 0.121 m puts the 115 mm stick across 69.8 % of
 * the frame's width, at a size ratio of 3.00 against the honest 0.605.
 *
 * IT IS PAST WHERE THE GESTURE STILL WORKS, DELIBERATELY, and here is the
 * measurement so nobody has to rediscover it. Replaying the owner's own
 * landmarks with the object held between thumb and index — the control that
 * isolates size, `replayHarness.ts` — samples in which the caliper reached
 * `squeeze`, of 1320:
 *
 * | distance | ratio | stick, % of frame | squeeze |
 * |----------|-------|-------------------|---------|
 * | 0.900    | 0.404 | 9.4               | 118     |
 * | 0.600    | 0.605 | 14.1              | 293     |
 * | 0.350    | 1.038 | 24.1              | 295     |
 * | 0.280    | 1.297 | 30.2              | 512     |
 * | 0.242    | 1.501 | 34.9              | **594** |
 * | 0.220    | 1.651 | 38.4              | 565     |
 * | 0.200    | 1.816 | 42.2              | 156     |
 * | 0.180    | 2.018 | 46.9              | 0       |
 * | 0.121    | 3.001 | 69.8              | 0       |
 *
 * So the caliper doubles between the shipped size and 1.5, peaks there, and is
 * gone by 2.0 — because it must get two fingertips OUTSIDE the object, and a
 * hand cannot straddle something wider than itself. The playable band is
 * 1.0-1.8 and the owner's "almost the whole screen" is not inside it. Both are
 * offered; the band is published rather than enforced, because the owner is the
 * instrument on how it feels and a toy that refuses to be big is not the fix.
 * The gesture that reaches past 1.8 is thumb-against-palm rather than
 * thumb-against-fingertip, and it is `NEXT.md` §4's open item, not this one's.
 *
 * The far end is 0.9 m, a size ratio of 0.404 — smaller than physically honest,
 * so "and back again" has somewhere to land.
 */
export const SIZE_NEAR_M = 0.121
export const SIZE_FAR_M = 0.9

export function clampObjectDistance(metres: number): number {
  if (!Number.isFinite(metres)) return AR_DISTANCE
  return Math.max(SIZE_NEAR_M, Math.min(SIZE_FAR_M, metres))
}

/**
 * Where to stand the object so a palm of this apparent size is holding it.
 *
 * `palmFraction` is the projected wrist-to-middle-knuckle distance as a
 * fraction of the frame's HEIGHT — the same quantity `PALM_FRACTION_REF`
 * measures. A palm twice as big on screen is a hand half as far away, so the
 * object goes half as far away too; the reference pins the whole curve to the
 * distance the app already shipped.
 *
 * Returns the default distance for a palm that cannot be measured, so a
 * half-tracked hand cannot fling the object anywhere.
 */
export function distanceForPalm(palmFraction: number): number {
  if (!Number.isFinite(palmFraction) || palmFraction <= 1e-4) return AR_DISTANCE
  return clampObjectDistance(AR_DISTANCE * (PALM_FRACTION_REF / palmFraction))
}

/** The palm size that asks for a given distance — `distanceForPalm` inverted. */
export function palmForDistance(metres: number): number {
  return (AR_DISTANCE * PALM_FRACTION_REF) / metres
}

/**
 * Stick length over hand length, both as the camera sees them.
 *
 * `docs/CAMERA-01.md` Q5's quantity. The hand is taken to be on the plane the
 * lens is quoted at, which is where it was when that measurement was made, so
 * this is 115/190 = 0.605 exactly at `AR_DISTANCE` and moves inversely with how
 * far the object is put from there. Read it as "how many hand-lengths of butter
 * the player is looking at".
 *
 * A second reading of the same quantity exists and is 1.40x larger at every
 * distance: taken on the owner's recorded hands rather than on a 190 mm one,
 * `replayCapture().sizeRatio` reads 0.848 where this reads 0.605, because in
 * those particular windows their hand sat further back than the frames Q5
 * measured — projecting to 136 mm rather than 190. The two differ by a constant,
 * so the trend and the range agree exactly and only the zero point moves. This
 * one is the gate's, because 115/190 is a fact about a stick and a hand and the
 * other is a fact about three windows.
 */
export function sizeRatioAt(objectDistanceM: number): number {
  return (DEFAULT_STICK.length / HAND_LENGTH_M) * (AR_DISTANCE / Math.max(objectDistanceM, 1e-6))
}

/** `sizeRatioAt` inverted: how far away a given ratio wants the object. */
export function distanceForSizeRatio(ratio: number): number {
  return (DEFAULT_STICK.length / HAND_LENGTH_M) * (AR_DISTANCE / Math.max(ratio, 1e-6))
}

/**
 * How high above the table the eye stands, radians from the table plane.
 *
 * The genre is "a table seen from above", and this is the only number in it
 * that had to be chosen rather than inherited. Swept live at a fixed 0.33 m
 * and fov 16, reading `__butter.look()` at each stop — p5-p95 across the
 * object (gate >= 90) and contact darkening under it (gate >= 40):
 *
 * | elevation | p5-p95 | contact |
 * |-----------|--------|---------|
 * | 12 (shipped) | 93.7 | **10.0** |
 * | 30        | 99.1   | 65.3    |
 * | 45        | 98.0   | 65.0    |
 * | 60        | 96.8   | 63.7    |
 * | 75        | **71.6** | 63.0  |
 * | 88        | **33.0** | 62.1  |
 *
 * TWO THINGS THAT MEASUREMENT SETTLED, and both were believed the other way.
 *
 * The contact-shadow gate has read ~10 for this project's whole life, and both
 * `HANDOFF.md` and `NEXT.md` §2 explain it as "the object floats 13 mm clear of
 * the tray, so there is no contact to shadow". That is refuted. The float is
 * real (`trayYFor` puts the tray at -31.4 mm under a body whose underside is at
 * -18.4 mm, measured live) and it is NOT what the gate was reading: raise the
 * eye and the same float reads 65. The shadow was always there, cast behind the
 * object, hidden by the object, from a camera looking along the tray. The gate
 * was measuring the camera angle.
 *
 * And straight down is wrong, which was not obvious. Past 60 degrees the form
 * gate collapses — 33 levels at 88 — because the overhead softbox lights the
 * top face flat and a top-down view sees nothing else. "Seen from above" has to
 * mean a steep three-quarter or the butter becomes a slab of one colour.
 *
 * 45 is the middle of the band where both gates pass, and it is where the
 * `above` light's own shadow stays behind the object; at 55 it emerges past the
 * far edge and reads as a second grey object sitting on the table.
 */
const STUDIO_ELEVATION = (45 * Math.PI) / 180

/**
 * How far the eye stands from the butter in the studio, metres.
 *
 * Not a framing preference — it is `distanceForSizeRatio(1.5)` to five figures,
 * and 1.5 is the measured peak of the caliper. The sweep is published above
 * `SIZE_NEAR_M`: replaying the owner's own landmarks, samples in which the
 * caliper reached `squeeze` run 293 at the shipped 0.605 ratio, 594 at 1.5, and
 * 0 by 2.0, because a hand cannot straddle something wider than itself.
 *
 * The studio used to be its own private rig — 16 degrees at 0.33 m, a 165 mm
 * frame — and that is the number the genre change invalidated. A 165 mm frame
 * draws the player's hand at 0.236 x 165 = 39 mm (the hand spans 22-25 % of the
 * frame in both recordings, `docs/CAMERA-01.md` Q5: 420-438 px of 1918 and
 * 376-381 px of 1516) against a 115 mm stick. A hand a third the size of the
 * butter is the "spheres on fingertips" failure with more polygons, and with
 * the webcam demoted to a corner inset that drawn hand is the ONLY thing that
 * says where the player is reaching.
 *
 * Reading the same lens at 0.242 m instead puts the frame at 330 mm: the stick
 * covers 34.9 % of it and the hand draws at 78 mm. Measured on the shipped
 * tree: p5-p95 98.9, contact 62.1.
 *
 * THE BUTTER IS STILL 2.5x OVERSIZED AGAINST THE HAND, and that is a choice
 * rather than an oversight — 1.5 hand-lengths where life is 0.605. It is the
 * same class of error the room mode was corrected FOR, so it is worth being
 * exact about why it is allowed here. In the room the object was composited
 * into the player's own kitchen, and a stick of butter twice life size hanging
 * in a real room is the tell that it is not there; the number had to be honest
 * because the picture around it was. A studio table has no such reference in
 * frame, the owner asked for большое масло, and 1.5 is where the caliper
 * measurably peaks. The old studio was 4.9x by nobody's decision at all.
 *
 * What this does NOT do is make the butter fill the screen, and the genre
 * sentence asks for that too. It cannot have both: the playable band ends at
 * 1.8 (the caliper is gone by 2.0, because a hand cannot straddle something
 * wider than itself) and "almost the whole screen" is 3.0. Going past the band
 * needs a bigger stick or a thumb-against-palm grip, not a nearer camera.
 */
const STUDIO_DISTANCE = distanceForSizeRatio(1.5)

/** How wide the studio frames the table at the butter, millimetres. */
export function studioFrameWidthMm(): number {
  return arFrameWidthMm(STUDIO_DISTANCE)
}

/** Stick length over hand length as the studio shot draws them. */
export function studioSizeRatio(): number {
  return sizeRatioAt(STUDIO_DISTANCE)
}

/** How high the studio eye stands above the table plane, degrees. */
export function studioElevationDeg(): number {
  return (STUDIO_ELEVATION * 180) / Math.PI
}

/** Half the width of the augmented frame at a given distance, metres. */
function arHalfFrameM(distanceM = AR_DISTANCE): number {
  return Math.tan(AR_HORIZONTAL_FOV / 2) * distanceM
}

/**
 * How wide the frame the app draws is, in millimetres, at the plane the object
 * sits in — the app's claim about the player's room, stated as a length.
 *
 * Exported so the claim can be gated. It reads the same arithmetic `applyLens`
 * uses rather than restating it, because a gate against a second copy of the
 * formula would have passed happily while the renderer framed 414 mm.
 */
export function arFrameWidthMm(distanceM = AR_DISTANCE): number {
  return arHalfFrameM(distanceM) * 2000
}

/**
 * The stick's length as a fraction of that frame's width — the same quantity
 * a player sees, and the one measured off the recordings at 28.2 % when it
 * should be 115/816 = 14.1 %.
 *
 * Takes the object's distance, because the frame the object covers is the one
 * at the plane the object is on. At the default distance it is unchanged.
 */
export function stickShareOfFrame(distanceM = AR_DISTANCE): number {
  return (DEFAULT_STICK.length * 1000) / arFrameWidthMm(distanceM)
}

const _v = new Vector3()

/**
 * Vertex normals for an indexed geometry, allocation-free.
 *
 * **Measured, in the live scene, on the shipped core mesh** — 11,336 triangles
 * over 5,883 vertices, recomputed every frame because the mesh is CPU-skinned
 * to the lattice:
 *
 * | | ms |
 * |---|---|
 * | `syncCore` total, before | 4.073 |
 * | of which `computeVertexNormals` | **2.897** |
 *
 * Three quarters of the cost of skinning, and `NEXT.md` had the whole of
 * skinning recorded at 0.167 ms from a machine and a mesh ago. At 60 fps the
 * frame was spending 2 x 3.305 ms of solver plus 4.073 of this against a
 * 16.67 ms budget, which is why the owner reported the SCENE lagging rather
 * than only the tracker.
 *
 * Identical arithmetic to three's own: accumulate the un-normalised cross
 * product of each face into its three vertices, so faces are area-weighted,
 * then normalise once per vertex. The difference is that this touches no
 * `Vector3` — three allocates and re-reads through `fromBufferAttribute` per
 * face — and reads the index and position buffers directly.
 */
export function recomputeNormals(geometry: BufferGeometry): void {
  const index = geometry.getIndex()
  const posAttr = geometry.getAttribute('position')
  const nrmAttr = geometry.getAttribute('normal')
  if (!index || !posAttr || !nrmAttr) {
    geometry.computeVertexNormals()
    return
  }
  const idx = index.array as ArrayLike<number>
  const pos = posAttr.array as Float32Array
  const nrm = nrmAttr.array as Float32Array
  nrm.fill(0)

  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]! * 3
    const b = idx[t + 1]! * 3
    const c = idx[t + 2]! * 3
    const ax = pos[a]!, ay = pos[a + 1]!, az = pos[a + 2]!
    const e1x = pos[b]! - ax, e1y = pos[b + 1]! - ay, e1z = pos[b + 2]! - az
    const e2x = pos[c]! - ax, e2y = pos[c + 1]! - ay, e2z = pos[c + 2]! - az
    // Un-normalised, so a big triangle counts for more — the same weighting
    // three uses, and the reason a fan's centre vertex does not dominate.
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz
    nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz
    nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz
  }

  for (let v = 0; v < nrm.length; v += 3) {
    const x = nrm[v]!, y = nrm[v + 1]!, z = nrm[v + 2]!
    const len = Math.sqrt(x * x + y * y + z * z)
    if (len > 0) {
      const s = 1 / len
      nrm[v] = x * s; nrm[v + 1] = y * s; nrm[v + 2] = z * s
    }
  }
  nrmAttr.needsUpdate = true
}
