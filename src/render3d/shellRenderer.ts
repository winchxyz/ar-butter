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

export class ShellRenderer {
  readonly batch: BatchedMesh
  private readonly instanceOf: Int32Array
  /** Public so the scene can patch a grain term into it for the room. */
  readonly material: MeshPhysicalMaterial

  constructor(shell: Shell, coating: CoatingMaterial) {
    const a = coating.appearance
    this.material = new MeshPhysicalMaterial({
      color: srgb(a.color),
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
      attenuationColor: srgb([a.color[0], a.color[1] * 0.92, a.color[2] * 0.78]),
      attenuationDistance: 0.03,
    })

    this.material.onBeforeCompile = (shader) => {
      // A fracture face is bright, matte and unpolished. Chocolate's fresh break
      // is paler than its surface; wax's is near-white.
      shader.uniforms.uWallColor = { value: srgb(wallColorFor(coating)) }
      shader.uniforms.uWallRough = { value: 0.85 }

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aFace;
           attribute vec2 aStickUv;
           varying float vFace;
           varying vec2 vStickUv;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vFace = aFace;
           vStickUv = aStickUv;`,
        )

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uWallColor;
           uniform float uWallRough;
           varying float vFace;
           varying vec2 vStickUv;

           float hashPour( vec2 p ) {
             p = fract( p * vec2( 127.31, 311.7 ) );
             p += dot( p, p + 34.12 );
             return fract( p.x * p.y );
           }
           float noisePour( vec2 p ) {
             vec2 i = floor( p ), f = fract( p );
             vec2 w = f * f * ( 3.0 - 2.0 * f );
             return mix(
               mix( hashPour( i ), hashPour( i + vec2( 1.0, 0.0 ) ), w.x ),
               mix( hashPour( i + vec2( 0.0, 1.0 ) ), hashPour( i + vec2( 1.0, 1.0 ) ), w.x ),
               w.y );
           }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float isWall = step( 1.5, vFace );

           // Pour texture, evaluated in STICK space so it stays continuous
           // across plate boundaries. Hand-dipped wax is never uniform: it runs
           // and pools, so thickness and gloss vary in soft bands that mostly
           // follow gravity. A perfectly even coat is the giveaway that a
           // surface was generated rather than dipped.
           vec2 puv = vStickUv * vec2( 9.0, 5.0 );
           float drip = noisePour( puv * vec2( 1.0, 4.5 ) );
           float pool = noisePour( puv * 0.6 + 11.3 );
           float grain = noisePour( puv * 26.0 );

           float thickness = 0.55 * pool + 0.30 * drip + 0.15 * grain;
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
