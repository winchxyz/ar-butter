/**
 * Renders the shell as one BatchedMesh.
 *
 * Assembled and detached shards live in the SAME batch — nothing is ever
 * re-parented. The only thing that changes when a piece breaks off is where its
 * matrix comes from.
 *
 * The `aFace` attribute distinguishes the coated outer face (0), the inner face
 * (1) and the fracture side wall (2). Shading the wall differently is what makes
 * a break read as real: a fresh fracture face in wax is bright white, matte and
 * opaque, against an outer surface that is glossy and takes its colour from the
 * core beneath. Without that contrast the pieces look like they were always
 * separate objects.
 */
import {
  BatchedMesh,
  Color,
  Matrix4,
  MeshPhysicalMaterial,
  SRGBColorSpace,
} from 'three'
import type { CoatingMaterial } from '../materials/presets'
import type { Shell } from '../sim3d/shell'

function srgb(c: readonly number[]): Color {
  return new Color().setRGB(c[0]!, c[1]!, c[2]!, SRGBColorSpace)
}

/**
 * The coat's own colour, tinted by the body it was poured over.
 *
 * THE MEASUREMENT, because this is the third pass at "цвет масла до сих пор
 * какой-то серо-жёлтый, а не жёлтый как в оригинале" and the first two both
 * repainted the CORE. Rendered into the owner's room and sampled off the object's
 * own pixels (`__butter.colour`), blue over red:
 *
 * | what is on screen                | median RGB      | b/r   |
 * |----------------------------------|-----------------|-------|
 * | bare core, shell hidden          | (166, 131,  17) | 0.102 |
 * | the same core UNDER the coat     | (160, 139,  83) | 0.519 |
 * | `docs/CAMERA-01.md`, real screen | (132, 122,  79) | 0.598 |
 *
 * So the butter was already yellow and what the player was looking at was not
 * the butter. The core's base is exonerated; so is the room's colour cast
 * (b/r moves 0.476 to 0.565 across four rooms, a modulation and not a cause) and
 * so is `sheen`, which is worth 0.019 of b/r with the shell off and 0.007 with
 * it on. The coat is 65 % opaque and its authored colour is a near-neutral
 * off-white, so two thirds of every pixel of this object was white paint.
 *
 * The fix is not a nicer off-white. An alpha blend models the coat as a VEIL —
 * light that never went anywhere near the butter — and a real dipped coat is
 * nothing of the kind: it is a thin scattering layer, and most of what comes
 * back out of it has been through it, off the body, and back out through it
 * again. That return carries the coat's tint AND the body's. This file's own
 * header already said so — "an outer surface that is glossy and takes its
 * colour from the core beneath" — and nothing implemented it.
 *
 * The split is Beer-Lambert over a round trip through the coat's own thickness,
 * so it is the coating's authored absorption and thickness that decide it and
 * there is no new constant to tune. Hard wax, 0.22/mm through 1.2 mm, returns
 * 41 % from the surface and 59 % from the body, and comes out #f3d898 — a warm
 * beeswax cream rather than paint. Chocolate at 12/mm through 2 mm returns
 * 100 % from the surface and is left exactly as authored, which is right: you
 * cannot see butter through chocolate.
 *
 * Measured after, same room, same sampling: b/r 0.519 -> 0.327, and the coat is
 * still plainly a coat — a broken plate reveals a core at 0.102 against a
 * surface at 0.33, which is a wider contrast than the 0.10-vs-0.52 it replaces
 * in ratio terms and the reason the earlier attempt to fix this by dropping
 * `opacity` to 0.45 was reverted.
 */
export function coatColor(coating: CoatingMaterial, body: Color | null): Color {
  const a = coating.appearance
  const coat = srgb(a.color)
  if (!body) return coat
  const surface = 1 - Math.exp(-2 * a.absorption * coating.thicknessMm)
  const out = coat.clone()
  // Linear, because this is a filter and filters multiply light rather than
  // pixels. `Color` holds linear-space working values whatever the space it was
  // set from, so the arithmetic is already in the right place.
  out.r += (body.r - 1) * coat.r * (1 - surface)
  out.g += (body.g - 1) * coat.g * (1 - surface)
  out.b += (body.b - 1) * coat.b * (1 - surface)
  return out
}

export class ShellRenderer {
  readonly batch: BatchedMesh
  private readonly instanceOf: Int32Array
  /** Last `vBroken` written per shard, so `setColorAt` only runs on a change. */
  private readonly broken: Uint8Array
  /** Public so the scene can patch a grain term into it for the room. */
  readonly material: MeshPhysicalMaterial
  /**
   * How hard the pour bends the highlight. A uniform rather than a literal so
   * it can be SWEPT against `__butter.look()`, which gates the tonal range at
   * 90 levels: measured, 0.006 gives 73.8, 0.02 gives 84.2 and 0.05 gives 98.1.
   * Bending the highlight is not decoration here — it is most of what puts
   * shading variation on a near-white glossy surface at all.
   */
  readonly pourRelief = { value: 0.05 }
  /**
   * Peak-to-peak swell the pour adds to the coat, metres.
   *
   * 0.8 mm on a 4 mm shell, which is the research's +/-0.35-0.5 mm. Big enough
   * to break the outline, small enough that a plate cannot swell through its
   * neighbour: measured, plate-to-plate gaps at rest run well above this.
   */
  readonly pourSwell = { value: 0.0008 }

  /**
   * @param body the colour of what the coat was poured over, so the coat can
   *   carry it. Null renders the coat as authored, which is what it did before.
   */
  constructor(shell: Shell, coating: CoatingMaterial, body: Color | null = null) {
    const a = coating.appearance
    this.material = new MeshPhysicalMaterial({
      color: coatColor(coating, body),
      // Dipped wax is GLOSSY and slightly wet-looking, not chalky. The
      // reference is repeatedly described as "dipped, shiny"; a matte surface
      // was reading as soap however good the fracture underneath was.
      roughness: Math.min(a.roughness, 0.22),
      metalness: 0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      // Dipped wax is genuinely see-through — in reference photos the printed
      // wrapper reads clearly through it, only slightly diffused.
      //
      // NOT `transmission`: that is three's glass path, which samples a
      // render target of the scene BEHIND the transmissive object. The butter is
      // millimetres behind its own coating, so the refracted lookup lands on the
      // backdrop instead and the wax turns the colour of the room. Straight
      // alpha over the opaque core is both cheaper and what the reference
      // actually looks like.
      transparent: true,
      // Raised from 0.40 + absorption*0.22. At ~0.45 the coat took almost all
      // its colour from the saturated yellow core beneath and read as a tint
      // rather than as a layer of wax — you could see the plate SEAMS but not
      // the plates. Translucent is still the goal (the printed wrapper has to
      // read through it), just not to the point of invisibility.
      opacity: Math.max(0.5, Math.min(0.88, 0.58 + a.absorption * 0.3)),
      // Keep depth writes: the plates barely overlap each other, so ordinary
      // sorting is fine, and without it they blend with each other and go milky.
      depthWrite: true,
      // `attenuationColor` and `attenuationDistance` used to be set here, and
      // they were DEAD: three gates both behind `USE_TRANSMISSION`, and the
      // comment four lines up says why transmission is deliberately off. So a
      // field authored to make the coat carry the body's colour was read by
      // nothing, while the complaint it would have answered outlived three
      // fixes. What it was trying to say now lives in `coatColor`, where it is
      // actually sampled.
    })

    this.material.onBeforeCompile = (shader) => {
      // A fracture face is bright, matte and unpolished. Chocolate's fresh break
      // is paler than its surface; wax's is near-white.
      shader.uniforms.uWallColor = { value: srgb(wallColorFor(coating)) }
      shader.uniforms.uWallRough = { value: 0.85 }
      shader.uniforms.uPourRelief = this.pourRelief
      shader.uniforms.uPourSwell = this.pourSwell

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aFace;
           attribute vec2 aStickUv;
           varying float vFace;
           varying float vBroken;
           varying vec2 vStickUv;
           uniform float uPourSwell;

           float hashPourV( vec2 p ) {
             p = fract( p * vec2( 127.31, 311.7 ) );
             p += dot( p, p + 34.12 );
             return fract( p.x * p.y );
           }
           float noisePourV( vec2 p, float periodY ) {
             vec2 i = floor( p ), f = fract( p );
             vec2 w = f * f * ( 3.0 - 2.0 * f );
             vec2 i0 = vec2( i.x, mod( i.y, periodY ) );
             vec2 i1 = vec2( i.x + 1.0, mod( i.y, periodY ) );
             vec2 i2 = vec2( i.x, mod( i.y + 1.0, periodY ) );
             vec2 i3 = vec2( i.x + 1.0, mod( i.y + 1.0, periodY ) );
             return mix(
               mix( hashPourV( i0 ), hashPourV( i1 ), w.x ),
               mix( hashPourV( i2 ), hashPourV( i3 ), w.x ),
               w.y );
           }`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vFace = aFace;
           vStickUv = aStickUv;
           // Per-instance, written by sync() as the batch colour's red channel:
           // 1 once this plate has a bond open, 0 while it is still whole. The
           // side walls are shaded as a fresh fracture face, and an INTACT coat
           // has no fracture — see vBroken's use in the fragment stage.
           vBroken = vBatchColor.r;

           // The pour has to move the SILHOUETTE, not only the shading. Shading
           // alone leaves the outline of every plate mathematically smooth, and
           // an edge-on run of poured wax is exactly where the eye checks: a
           // dipped coat has a visibly uneven rim, a moulded one does not.
           //
           // The SAME field the fragment stage uses, duplicated here because a
           // varying cannot carry it backwards. Evaluated in stick space, so it
           // stays continuous across plate boundaries — a displacement that
           // disagreed from one plate to the next would tear the coat open along
           // every seam.
           //
           // Outer face only: aFace below 1.5 is the dipped surface, and a
           // fracture wall was never poured on. Swelling a broken edge would
           // push it through the plate beside it.
           {
             vec2 pv = aStickUv * vec2( 9.0, 5.0 );
             float dripV = noisePourV( pv * vec2( 1.8, 0.4 ), 2.0 );
             float poolV = noisePourV( pv * 0.6 + 11.3, 3.0 );
             float thick = 0.65 * poolV + 0.35 * dripV;
             transformed += normal * ( ( thick - 0.5 ) * uPourSwell
                                       * step( aFace, 1.5 ) );
           }`,
        )

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uWallColor;
           uniform float uPourRelief;
           uniform float uWallRough;
           varying float vFace;
           varying float vBroken;
           varying vec2 vStickUv;

           float hashPour( vec2 p ) {
             p = fract( p * vec2( 127.31, 311.7 ) );
             p += dot( p, p + 34.12 );
             return fract( p.x * p.y );
           }
           // PERIODIC in y, because y is the way round the stick and the seam
           // where the parameterisation wraps lands on the front centreline —
           // pointing straight at the camera, which stickGeometry.ts already
           // warns is the worst place in the object for one. Wrapping the
           // lattice makes the noise meet itself there instead of jumping.
           float noisePour( vec2 p, float periodY ) {
             vec2 i = floor( p ), f = fract( p );
             vec2 w = f * f * ( 3.0 - 2.0 * f );
             vec2 i0 = vec2( i.x, mod( i.y, periodY ) );
             vec2 i1 = vec2( i.x + 1.0, mod( i.y, periodY ) );
             vec2 i2 = vec2( i.x, mod( i.y + 1.0, periodY ) );
             vec2 i3 = vec2( i.x + 1.0, mod( i.y + 1.0, periodY ) );
             return mix(
               mix( hashPour( i0 ), hashPour( i1 ), w.x ),
               mix( hashPour( i2 ), hashPour( i3 ), w.x ),
               w.y );
           }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           // A wall is only a FRACTURE face once this plate has actually
           // fractured. Shading every wall as a fresh break made an untouched
           // coat read as ninety scales, each ringed in bright matte white,
           // against a promise in README.md and shell.ts that the plates are
           // seamless at rest. vBroken is 0 for an intact plate, so its walls
           // take the dipped surface's colour, gloss and clearcoat like the
           // outer cap they adjoin, and become the white matte break the frame
           // a bond opens.
           float isWall = step( 1.5, vFace ) * vBroken;

           // Pour texture, evaluated in STICK space so it stays continuous
           // across plate boundaries. Hand-dipped wax is never uniform: it runs
           // and pools, so thickness and gloss vary in soft bands that follow
           // gravity. A perfectly even coat is the giveaway that a surface was
           // generated rather than dipped.
           //
           // x runs ALONG the 115 mm stick, y goes the ~100 mm way around it, so
           // gravity is y. A feature elongates along whichever axis it is
           // sampled at FEWER cycles — and the drip term used to take 9 cycles
           // in x against 22.5 in y, stretching every run along the stick into
           // horizontal bands lying across gravity, reading as machining marks.
           // The comment sitting here claimed they followed gravity.
           //
           // Now 16 cycles along the stick against 2 around it: runs are long
           // and narrow the way a drip is, at a ~7 mm pitch. Simply swapping the
           // old ratio gave 40.5 against 5, which is a 2.8 mm pitch — combined
           // with the vertex swell that rendered as corduroy, a wall of vertical
           // fibres rather than poured wax. Direction was right, scale was not.
           vec2 puv = vStickUv * vec2( 9.0, 5.0 );
           float drip = noisePour( puv * vec2( 1.8, 0.4 ), 2.0 );
           float pool = noisePour( puv * 0.6 + 11.3, 3.0 );
           float grain = noisePour( puv * 26.0, 130.0 );

           float thickness = 0.55 * pool + 0.30 * drip + 0.15 * grain;
           // The SMOOTH part only, for the normal below. The grain term runs at 234
           // cycles along the stick — a 0.5 mm pitch — and a derivative-based
           // bump amplifies exactly that: gradient goes as amplitude over
           // wavelength, so the finest term dominates however small it is.
           // Feeding the full thickness in rendered the coat as a wall of
           // vertical fibres. Fine grain is micro-roughness and belongs in the
           // roughness channel, where it already is.
           float relief = 0.65 * pool + 0.35 * drip;
           diffuseColor.rgb *= 0.90 + 0.16 * thickness;
           // Thicker wax is glossier; thin spots and high points go duller.
           roughnessFactor = clamp(
             roughnessFactor + ( 0.5 - thickness ) * 0.22 + ( grain - 0.5 ) * 0.10,
             0.03, 1.0 );

           diffuseColor.rgb = mix( diffuseColor.rgb, uWallColor, isWall );
           roughnessFactor = mix( roughnessFactor, uWallRough, isWall );

           // A fresh fracture face is OPAQUE and bright. Breaking wax creates
           // scattering microstructure, so the broken edge frosts over while the
           // dipped surface stays clear. Without this the walls inherit the
           // coat's transparency and every break becomes invisible — which is
           // exactly what happened the moment the coat was made see-through.
           diffuseColor.a = mix( diffuseColor.a, 1.0, isWall );`,
        )
        // The pour has to BEND THE HIGHLIGHT, not just tint it.
        //
        // Until now it wrote diffuse colour and roughness only, which leaves the
        // highlight geometrically perfect — and in a high-key setup almost all
        // of what says "poured by hand" is how the specular streak wobbles as it
        // crosses a run or a pool. Modulating gloss alone still reads as a
        // smooth manufactured surface with a pattern printed on it.
        //
        // Mikkelsen's derivative bump, which needs no tangent frame: the surface
        // gradient of the height field is recovered from screen-space
        // derivatives of the height and of the view position. Injected after
        // `normal_fragment_maps`, where `normal` exists and nothing downstream
        // has used it yet.
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           {
             float hx = dFdx( relief );
             float hy = dFdy( relief );
             vec3 dpx = dFdx( -vViewPosition );
             vec3 dpy = dFdy( -vViewPosition );
             vec3 r1 = cross( dpy, normal );
             vec3 r2 = cross( normal, dpx );
             float det = dot( dpx, r1 );
             vec3 grad = ( r1 * hx + r2 * hy ) / max( abs( det ), 1e-8 );
             // Flat on a fresh break: a fracture face was never poured on.
             normal = normalize( normal - grad * ( uPourRelief * ( 1.0 - isWall ) ) );
           }`,
        )
        // A broken edge has no clearcoat. Leaving it on makes the fracture read
        // as polished plastic and collapses the whole white/glossy contrast.
        .replace(
          '#include <lights_physical_fragment>',
          `#include <lights_physical_fragment>
           material.clearcoat *= ( 1.0 - isWall );`,
        )
    }
    // onBeforeCompile only runs on a program-cache MISS and the default key is
    // the closure's source text, so without this every coating would render as
    // whichever compiled first.
    this.material.customProgramCacheKey = () => `shell-${coating.id}`

    let verts = 0
    let indices = 0
    for (const s of shell.shards) {
      verts += s.geometry.getAttribute('position').count
      indices += s.geometry.getIndex()!.count
    }

    // BatchedMesh picks Uint32 indices only when maxVertexCount > 65535. Forcing
    // the wide path avoids silent index corruption if a preset raises the count.
    this.batch = new BatchedMesh(
      shell.shards.length,
      Math.max(verts + 1024, 1 << 16),
      indices + 2048,
      this.material,
    )
    // Both default true and run a per-instance CPU loop plus a full sort on
    // every render AND every shadow pass. For one small object always in frame
    // they are pure cost.
    this.batch.perObjectFrustumCulled = false
    this.batch.sortObjects = false

    this.instanceOf = new Int32Array(shell.shards.length)
    this.broken = new Uint8Array(shell.shards.length)
    for (const shard of shell.shards) {
      const geometryId = this.batch.addGeometry(shard.geometry)
      const i = this.batch.addInstance(geometryId)
      this.instanceOf[shard.index] = i
      // Every plate starts whole, so every wall starts shaded as coat rather
      // than as a break. Written once here because `setColorAt` allocates the
      // batch's colour buffer on first use, and `sync` only writes on a change.
      this.batch.setColorAt(i, _c.setRGB(0, 0, 0))
    }
  }

  /**
   * Push this frame's shard transforms, and which plates have broken.
   *
   * `state` is `ShellSim.shardState`: 0 intact, 1 cracked, 2 falling. It rides
   * the batch's per-instance colour because that is the only per-instance
   * channel a `BatchedMesh` has, and the shader reads its red as `vBroken`.
   * Optional so the offline probes that drive this without a sim still compile;
   * absent means nothing has broken, which is what a probe with no shell sim is.
   */
  sync(frames: Float32Array, state?: Uint8Array): void {
    for (let s = 0; s < this.instanceOf.length; s++) {
      _m.fromArray(frames, s * 16)
      const i = this.instanceOf[s]!
      this.batch.setMatrixAt(i, _m)
      const broken = state ? (state[s]! > 0 ? 1 : 0) : 0
      if (broken !== this.broken[s]) {
        this.broken[s] = broken
        _c.setRGB(broken, broken, broken)
        this.batch.setColorAt(i, _c)
      }
    }
  }

  dispose(): void {
    this.batch.dispose()
    this.material.dispose()
  }
}

/** Colour of a fresh fracture face. */
function wallColorFor(coating: CoatingMaterial): [number, number, number] {
  switch (coating.id) {
    // Broken chocolate is markedly paler and duller than its glossy surface.
    case 'chocolate':
      return [0.42, 0.29, 0.20]
    // Sugar glass fractures conchoidally — glassy, not white.
    case 'sugarglass':
      return [0.88, 0.92, 0.95]
    default:
      return [0.97, 0.96, 0.93]
  }
}

const _m = new Matrix4()
const _c = new Color()
