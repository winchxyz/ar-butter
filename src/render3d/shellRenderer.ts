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
  CanvasTexture,
  Color,
  LinearFilter,
  Matrix4,
  MeshPhysicalMaterial,
  SRGBColorSpace,
  type Texture,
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
   * **ZERO, and it is the fish scales.** It was 0.8 mm, chosen to break the
   * silhouette — measured, the top edge spread from 8 px to 19 px at 12 mm of
   * swell — and it is a VERTEX displacement, so each plate moves its own copy
   * of the shared boundary. Adjacent plates disagree by a fraction of that
   * 0.8 mm at every seam, which is a real geometric step, and the owner has
   * reported the coat looking like scales repeatedly.
   *
   * Isolated by capture with one thing changed at a time, after four other
   * explanations were ruled out the same way (walls shaded as fracture, plate
   * normals — rendered as a normal map and smooth across every closed bond —
   * alpha double-blending, and the derivative bump). Swept: 0.0008 and 0.0004
   * show the cells plainly, 0.0002 leaves them faint, 0 removes them entirely.
   * Shadow bias does NOT reach this: normalBias was swept to 0.03, which is
   * 30 mm on a 115 mm object, and the seams survived all of it.
   *
   * The silhouette break is the price and it is a real loss. `pourRelief` still
   * runs — the pour keeps its bands and its bent highlight, `look()` reads 97.0
   * range against a gate of 90 and 62.1 contact against 40 — but the outline is
   * now smooth. Buy it back with geometry that shares its boundary vertices
   * rather than by displacing each plate's own copy.
   */
  readonly pourSwell = { value: 0 }

  /**
   * The printed wrapper, drawn once into a canvas.
   *
   * A real stick of butter is sold in printed paper and the reference clip is
   * no exception — "SALTED BUTTER 4 OZ NET WT 113g" in blue, measured off frame
   * 8 of `Video Project 14.mp4`. Without it the object reads as a bar of soap
   * whatever the coat is doing.
   *
   * Drawn rather than loaded: a texture file would be another asset to vendor
   * and `public/` is already not in git, which has cost this project a session
   * once (see the `npm run vendor` trap in `HANDOFF.md`).
   */
  private readonly print: Texture
  /** Off for coatings a print has no business showing through — chocolate. */
  readonly printOn = { value: 1 }

  private static makePrint(): Texture {
    const w = 1024
    const h = 384
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')!
    g.clearRect(0, 0, w, h)
    // Saturated, and MORE saturated than the reference's own ink measures.
    //
    // #2f4f9b is the colour sampled off frame 8 of the reference, and printed
    // through this scene it came out grey: the studio's key is warm and the
    // coat itself is a yellow filter, so a mid blue loses most of its blue on
    // the way to the eye. Ink is a diffuse albedo here, not a final pixel.
    g.fillStyle = '#1230c8'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `700 ${Math.round(h * 0.42)}px "Arial Black", Arial, sans-serif`
    g.fillText('BUTTER', w / 2, h * 0.54)
    g.font = `600 ${Math.round(h * 0.13)}px Arial, sans-serif`
    g.fillText('SALTED', w / 2, h * 0.22)
    const t = new CanvasTexture(c)
    t.colorSpace = SRGBColorSpace
    // No mips: the print is sampled through a `if` in the fragment shader, so a
    // mip chain built from a mostly-transparent canvas bleeds ink into the
    // margins at distance.
    t.generateMipmaps = false
    t.minFilter = LinearFilter
    t.magFilter = LinearFilter
    return t
  }

  /**
   * @param body the colour of what the coat was poured over, so the coat can
   *   carry it. Null renders the coat as authored, which is what it did before.
   */
  constructor(shell: Shell, coating: CoatingMaterial, body: Color | null = null) {
    const a = coating.appearance
    this.print = ShellRenderer.makePrint()
    // You cannot see a wrapper through chocolate, and `coatColor` already says
    // so for the same reason: at 12/mm through 2 mm the coat returns 100 % of
    // its light from the surface.
    this.printOn.value = a.absorption * coating.thicknessMm > 4 ? 0 : 1
    this.material = new MeshPhysicalMaterial({
      color: coatColor(coating, body),
      // TRANSLUCENT-MATTE, not glossy, and the owner's words are the reason:
      // "воск прозрачной глянцевой чешуёй, когда он должен быть
      // прозрачно-матовым".
      //
      // It used to be roughness 0.22 under a full mirror clearcoat at 0.06, on
      // the reading that the reference is "dipped, shiny". That coat is ~90
      // rigid plates, so a sharp specular layer gives each facet its own
      // highlight off the environment and the plating comes back AS GLOSS even
      // after the geometry that caused it was removed — this is the second
      // mechanism behind the same "scales" complaint, and it survived the first
      // fix (`pourSwell` to 0) because it does not need a geometric step, only
      // a mirror.
      //
      // Swept against `look()`, whose range gate is 90 and whose contact gate
      // is 40:
      //
      // | roughness | clearcoat | range | contact |
      // |---|---|---|---|
      // | 0.45 | 0.30 | 96.8 | 62.5 |
      // | 0.55 | 0.25 | 95.7 | 62.5 |
      // | 0.70 | 0.15 | 93.8 | 62.5 |
      // | 0.70 | 0.00 | **73.3** | 62.5 |
      //
      // The last row is why the clearcoat is dimmed rather than deleted: with
      // no specular layer at all the tonal range collapses through the gate and
      // the object reads as flat plastic. 0.55/0.25 keeps the dipped sheen as a
      // broad soft one and passes with 5.7 to spare.
      roughness: Math.max(a.roughness, 0.55),
      metalness: 0,
      clearcoat: 0.25,
      clearcoatRoughness: 0.5,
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
      shader.uniforms.uPrint = { value: this.print }
      shader.uniforms.uPrintOn = this.printOn

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aFace;
           attribute vec2 aStickUv;
           varying float vFace;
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
           uniform sampler2D uPrint;
           uniform float uPrintOn;
           uniform float uPourRelief;
           uniform float uWallRough;
           varying float vFace;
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
           float isWall = step( 1.5, vFace );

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

           // THE PRINTED WRAPPER, in stick space.
           //
           // Sampled by vStickUv rather than by a per-plate UV, so the word
           // is one word across the whole coat and TEARS with it: a plate that
           // parts takes its own letters with it, because its stick-space
           // coordinates went with the plate. A per-plate atlas would have
           // reprinted the word on every shard.
           //
           // v is around the girth, and the four flat faces are centred at
           // 0, 0.25, 0.5, 0.75 — the arrises measured off surfaceNormal sit
           // between them at 0.1387, 0.3594, 0.6387, 0.8594. This lands on the
           // face at 0.25 and spans a little over half its width, so the
           // lettering stops before the corner rather than wrapping round it.
           vec2 printUv = vec2(
             ( vStickUv.x - 0.20 ) / 0.60,
             ( vStickUv.y - 0.14 ) / 0.22 );
           if ( uPrintOn > 0.5 &&
                printUv.x > 0.0 && printUv.x < 1.0 &&
                printUv.y > 0.0 && printUv.y < 1.0 ) {
             vec4 ink = texture2D( uPrint, printUv );
             // Printed UNDER the wax, not on top of it: the coat's own
             // thickness term still multiplies it, so the letters sit below a
             // translucent layer the way the reference's wrapper does.
             // Full alpha, not 0.92. The remaining eighth of coat colour was
             // yellow, and yellow over blue is exactly the grey this is fixing.
             // The letters still read as UNDER the wax because the thickness
             // term above has already multiplied diffuseColor and the coat's
             // own opacity still composites over them.
             diffuseColor.rgb = mix( diffuseColor.rgb, ink.rgb, ink.a );
           }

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
    for (const shard of shell.shards) {
      const geometryId = this.batch.addGeometry(shard.geometry)
      this.instanceOf[shard.index] = this.batch.addInstance(geometryId)
    }
  }

  /** Push this frame's shard transforms. */
  sync(frames: Float32Array): void {
    for (let s = 0; s < this.instanceOf.length; s++) {
      _m.fromArray(frames, s * 16)
      this.batch.setMatrixAt(this.instanceOf[s]!, _m)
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
