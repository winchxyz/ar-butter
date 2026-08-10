/**
 * The shell: a pre-fractured coating built as real, separate geometry.
 *
 * This is the piece the previous build did not have. The coating is not a shader
 * effect over the core — it is N discrete plates, each with an outer face, an
 * inner face and SIDE WALLS, assembled so they read as one continuous surface.
 * A press separates them, and separated plates fall.
 *
 * Two design rules, both load-bearing:
 *
 * 1. **No gap, no bevel, no seam decal at rest.** It is tempting to shrink each
 *    shard slightly so the seams catch a dark line and "look like cracks". That
 *    makes the object a visible mosaic from the first frame, which is the same
 *    complaint as painting crack textures, only with more triangles. The plates
 *    are rigid and ride a deforming core, so when the core bends beneath them
 *    real geometric gaps open by themselves — roughly 1 mm, about 8 px at macro
 *    framing. The first visible crack has to be earned.
 *
 * 2. **Never call computeVertexNormals on a shard.** It smooths the 90° edge
 *    between the coated face and the fracture wall, and that hard edge is the
 *    single most legible feature of broken wax.
 *
 * Tessellation runs in ARC-LENGTH space (see chart.ts), not raw uv, or cells
 * come out stretched by up to 3x with the stretch direction flipping four times
 * around the stick.
 */
import { Delaunay } from 'd3-delaunay'
import {
  BufferGeometry,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  Uint8BufferAttribute,
  Uint32BufferAttribute,
  Vector3,
} from 'three'
import type { CoatingMaterial } from '../materials/presets'
import { SurfaceChart, surfaceNormal } from './chart'
import { surfacePoint, type StickShape } from './stickGeometry'

/** Trim in u; endTaper is flat enough here that coverage loss is negligible. */
const U_PAD = 0.015
const _n0 = new Vector3()
const _n1 = new Vector3()
/** Extra seeding density at a full arris, as a multiple of the flats. */
const ARRIS_DENSITY = 2.2
/** Normal turn rate, radians per unit v, treated as a full arris. */
const ARRIS_TURN_FULL = 9

const LLOYD_PASSES = 6
/** Subdivisions per Voronoi cell edge when resampling onto the curved surface. */
const SEGS_PER_EDGE = 2
/** Reference edge length for the Weibull weakest-link scaling, metres. */
const L_REF = 0.010

export interface Shard {
  index: number
  /** Geometry expressed in the shard's own rest frame, origin at mid-thickness. */
  geometry: BufferGeometry
  /** Chart-space centroid — where this shard samples the core. */
  u: number
  v: number
  restPosition: Vector3
  restQuaternion: Quaternion
  areaMm2: number
  /** Component id, updated by union-find as bonds open. */
  component: number
}

export interface Bond {
  a: number
  b: number
  /** True metric distance between shard centroids, metres. */
  restLenM: number
  /** True metric length of the shared edge, metres. */
  edgeLenM: number
  /**
   * Angle between the two plates' normals in the UNDEFORMED shell, radians.
   *
   * This is not a detail. The stick is curved, so two adjacent plates 11 mm
   * apart on a 13.75 mm radius already sit ~46 degrees apart before anything
   * touches them. Measuring bending from the absolute angle therefore reports
   * every bond as catastrophically overstrained at rest, and the whole shell
   * disintegrates on first contact. Bending strain is the DEVIATION from this.
   */
  restTheta: number
  midU: number
  midV: number
  threshold: number
  /**
   * Threshold multiplier: ARRIS_AFFINITY across a corner, the conservation
   * multiplier on a flat. NOT a selector — a test that picks bonds by
   * `affinity < 1` and then asserts they are weaker cannot fail, because
   * `threshold` is multiplied by this. Select by geometry.
   */
  affinity: number
}

export interface ShellOptions {
  shape: StickShape
  coating: CoatingMaterial
  shardCount: number
  random?: () => number
}

/** How much weaker a bond crossing a corner arris is than one on a flat. */
const ARRIS_AFFINITY = 0.45
/**
 * Population mean affinity the rest of the fracture calibration was tuned
 * against, and the reason the fixed rule needs a conservation pass.
 *
 * Every threshold is multiplied by its bond's affinity, so changing WHICH bonds
 * are weakened also changes the mean strength of the whole shell — and
 * `epsFail`, `MAX_OPEN_PER_STEP`, the fatigue floor and `flakeAreaMm2` were all
 * calibrated against that mean. Measured under the old (wrong) rule: 0.9292 at
 * N=90, 0.9046 at N=150, 0.9053 at N=300. The shipping count is 150. Holding
 * the mean fixed is what lets the arris fix be a pure REDISTRIBUTION of
 * strength, so no constant elsewhere has to follow it.
 */
const MEAN_AFFINITY = 0.905
/** Samples around the section when locating the arrises. */
const ARRIS_SCAN = 512
const _a0 = new Vector3()
const _a1 = new Vector3()
const arrisCache = new WeakMap<StickShape, readonly number[]>()

/**
 * Where the corner arrises actually are, in turns of v.
 *
 * Scanned off `surfaceNormal` rather than assumed, because the assumption was
 * wrong for the entire life of the project. The shipped rule discounted bonds
 * within 0.012 turns of v = 0, 0.25, 0.5 and 0.75 — measured, those are the
 * FLAT-FACE CENTRES. On DEFAULT_STICK, 512 samples at u = 0.5:
 *
 *   real arrises   v = 0.1387, 0.3594, 0.6387, 0.8594   turn rate 10.41 rad/turn
 *   shipped bands  v = 0,      0.25,   0.5,    0.75     turn rate  0.20-0.29
 *
 * So the rule weakened the middle of each flat by 55% and left every corner at
 * full strength — a factor of 36-52 away from the feature it names. Measured
 * consequence: the median threshold of a bond that genuinely crosses a corner
 * divided by one that does not was 1.029 at N=90 and 1.086 at N=150. The
 * corners were the STRONGEST part of the shell.
 *
 * Cached per shape. A per-bond scan is 512 `surfaceNormal` calls and blows the
 * vitest timeout on its own.
 */
export function findArrises(shape: StickShape): readonly number[] {
  const hit = arrisCache.get(shape)
  if (hit) return hit

  const d = 0.5 / ARRIS_SCAN
  const turn = new Float64Array(ARRIS_SCAN)
  let lo = Infinity
  let hi = 0
  for (let i = 0; i < ARRIS_SCAN; i++) {
    const v = i / ARRIS_SCAN
    const a = surfaceNormal(0.5, v - d, shape, _a0)
    const b = surfaceNormal(0.5, v + d, shape, _a1)
    const rate = Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) / (2 * d)
    turn[i] = rate
    if (rate < lo) lo = rate
    if (rate > hi) hi = rate
  }

  const peaks: number[] = []
  // A section with no corners at all — `cornerExponent` near 2 is a circle —
  // has a flat turn rate and nothing to weaken. Requiring a real spread first
  // stops floating-point noise being read as four arrises.
  if (hi >= 2 * lo) {
    for (let i = 0; i < ARRIS_SCAN; i++) {
      const prev = turn[(i - 1 + ARRIS_SCAN) % ARRIS_SCAN]!
      const next = turn[(i + 1) % ARRIS_SCAN]!
      if (turn[i]! >= 0.5 * hi && turn[i]! > prev && turn[i]! >= next) peaks.push(i / ARRIS_SCAN)
    }
  }
  // Exactly four or nothing. The rule describes the four corners of a
  // rounded-square section; any other count means the scan did not find them,
  // and skipping the rule is the honest response to that.
  const seams = peaks.length === 4 ? peaks : []
  arrisCache.set(shape, seams)
  return seams
}

/** Which flat face of the section a point sits on, 0..3. */
export function faceIndex(v: number, seams: readonly number[]): number {
  if (!seams.length) return 0
  const wrapped = v - Math.floor(v)
  let k = 0
  for (const s of seams) if (wrapped >= s) k++
  // The face straddling the seam at v = 0 is one face, not two.
  return k % seams.length
}

export class Shell {
  readonly shards: Shard[] = []
  readonly bonds: Bond[] = []
  readonly chart: SurfaceChart

  // Structure-of-arrays mirrors for the per-frame hot loop.
  bondA!: Int32Array
  bondB!: Int32Array
  bondRest!: Float32Array
  bondThresh!: Float32Array
  bondRestTheta!: Float32Array
  bondOpen!: Uint8Array
  /** CSR adjacency: bonds incident on each shard. */
  bondsOfOffset!: Int32Array
  bondsOfIndex!: Int32Array

  constructor(private readonly options: ShellOptions) {
    this.chart = new SurfaceChart(options.shape)
    this.build()
  }

  private build(): void {
    const { shape, coating, shardCount } = this.options
    const random = this.options.random ?? Math.random
    const chart = this.chart
    const circ = chart.circumference

    const aLo = chart.aOfU(U_PAD)
    const aHi = chart.aOfU(1 - U_PAD)

    // --- seeds, area-weighted -------------------------------------------
    // Weighting by the local area element stops the tapered ends collecting
    // disproportionately large shards.
    let maxArea = 0
    for (let i = 0; i <= 32; i++) {
      maxArea = Math.max(maxArea, chart.areaElement(U_PAD + (i / 32) * (1 - 2 * U_PAD), 0.125))
    }
    /**
     * How much more densely to seed where the section turns sharply.
     *
     * Poured wax cracks into smaller facets over an arris than over a flat, and
     * the generator did the opposite: area weighting plus Lloyd relaxation both
     * push toward EQUAL cells, so a plate could straddle a whole corner. It
     * shows up as the one measurement that fails when the section is sharpened
     * toward the authored model's true shape — across 150 plates on a 4 mm
     * coating the flats never move (min 1.23 mm, median 2.2-2.3 mm at every
     * exponent tried) while the worst plate grows 6.14 -> 8.23 -> 9.17 mm at
     * exponents 4, 4.5 and 5.55.
     */
    const density = (u: number, v: number): number => {
      // Curvature stand-in: how far the surface normal swings across a small
      // step in v. Free of any assumption about the section's formula, so it
      // keeps working if the exponent changes — which is the entire point.
      const d = 0.01
      const a = surfaceNormal(u, v - d, shape, _n0)
      const b = surfaceNormal(u, v + d, shape, _n1)
      const turn = Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) / (2 * d)
      return 1 + ARRIS_DENSITY * Math.min(1, turn / ARRIS_TURN_FULL)
    }

    let maxWeight = 0
    for (let i = 0; i <= 16; i++) {
      for (let j = 0; j <= 32; j++) {
        const u = U_PAD + (i / 16) * (1 - 2 * U_PAD)
        const v = j / 32
        maxWeight = Math.max(maxWeight, chart.areaElement(u, v) * density(u, v))
      }
    }

    const seeds: number[][] = []
    let guard = 0
    while (seeds.length < shardCount && guard++ < shardCount * 200) {
      const u = U_PAD + random() * (1 - 2 * U_PAD)
      const v = random()
      if (random() * maxWeight > chart.areaElement(u, v) * density(u, v)) continue
      seeds.push([chart.aOfU(u), chart.sOfV(v)])
    }

    // --- periodic Voronoi + Lloyd relaxation ------------------------------
    let points = seeds
    for (let pass = 0; pass <= LLOYD_PASSES; pass++) {
      const cells = this.voronoiCells(points, aLo, aHi, circ)
      if (pass === LLOYD_PASSES) {
        this.emit(cells, points, shape, coating, random)
        break
      }
      points = cells.map((poly, i) => {
        if (!poly || poly.length < 3) return points[i]!
        // DENSITY-WEIGHTED centroid. Plain Lloyd drives every cell toward equal
        // area, which is exactly what erases the extra seeds the arrises were
        // given — the bias has to survive relaxation, not just precede it.
        let cx = 0
        let cy = 0
        let w = 0
        for (const p of poly) {
          const wi = density(chart.uOfA(p[0]!), chart.vOfS(p[1]!))
          cx += p[0]! * wi
          cy += p[1]! * wi
          w += wi
        }
        if (w <= 0) return points[i]!
        return [Math.min(aHi, Math.max(aLo, cx / w)), cy / w]
      })
    }
  }

  /**
   * Voronoi over the circumferentially periodic chart.
   *
   * s wraps, so every seed is tripled at s-CIRC, s, s+CIRC and only the middle
   * copy's cells are kept. Skipping this leaves a line of malformed shards down
   * the length of the stick, right where the camera is looking.
   */
  private voronoiCells(
    points: number[][],
    aLo: number,
    aHi: number,
    circ: number,
  ): Array<Array<[number, number]> | null> {
    const n = points.length
    const tripled: number[][] = new Array(n * 3)
    for (let i = 0; i < n; i++) {
      const [a, s] = points[i] as [number, number]
      tripled[i] = [a, s - circ]
      tripled[i + n] = [a, s]
      tripled[i + n * 2] = [a, s + circ]
    }
    const delaunay = Delaunay.from(tripled as Array<[number, number]>)
    const voronoi = delaunay.voronoi([aLo, -circ, aHi, 2 * circ])
    const out: Array<Array<[number, number]> | null> = new Array(n)
    for (let i = 0; i < n; i++) {
      out[i] = (voronoi.cellPolygon(i + n) as Array<[number, number]> | null) ?? null
    }
    // Stash for bond extraction; neighbours fold back with modulo n.
    this.lastDelaunay = delaunay
    this.lastCount = n
    return out
  }

  private lastDelaunay: Delaunay<number[]> | null = null
  private lastCount = 0

  private emit(
    cells: Array<Array<[number, number]> | null>,
    points: number[][],
    shape: StickShape,
    coating: CoatingMaterial,
    random: () => number,
  ): void {
    const chart = this.chart
    const n = points.length

    for (let i = 0; i < n; i++) {
      const poly = cells[i]
      if (!poly || poly.length < 3) continue
      const [ca, cs] = points[i] as [number, number]
      const u = chart.uOfA(ca)
      const v = chart.vOfS(cs)
      const shard = this.buildShard(this.shards.length, poly, u, v, shape, coating)
      if (shard) this.shards.push(shard)
      // Map the original seed slot onto the emitted shard for bond extraction.
      this.seedToShard[i] = shard ? this.shards.length - 1 : -1
    }

    this.buildBonds(coating, random)
  }

  private readonly seedToShard: Record<number, number> = {}

  /**
   * One shard: outer cap on the surface, inner cap offset inward by the coating
   * thickness, and side walls joining them. Explicit normals throughout.
   */
  private buildShard(
    index: number,
    poly: Array<[number, number]>,
    u: number,
    v: number,
    shape: StickShape,
    coating: CoatingMaterial,
  ): Shard | null {
    const chart = this.chart
    const thickness = coating.thicknessMm / 1000

    // Resample the cell boundary so it follows the curved surface rather than
    // cutting a chord across it.
    const ring: Array<{ u: number; v: number }> = []
    for (let e = 0; e < poly.length - 1; e++) {
      const p0 = poly[e] as [number, number]
      const p1 = poly[e + 1] as [number, number]
      for (let s = 0; s < SEGS_PER_EDGE; s++) {
        const t = s / SEGS_PER_EDGE
        const a = p0[0] + (p1[0] - p0[0]) * t
        const sArc = p0[1] + (p1[1] - p0[1]) * t
        ring.push({ u: chart.uOfA(a), v: chart.vOfS(sArc) })
      }
    }
    if (ring.length < 3) return null

    // --- rest frame -------------------------------------------------------
    const centreInner = surfacePoint(u, v, shape, new Vector3())
    const normal = surfaceNormal(u, v, shape, new Vector3())
    const origin = centreInner.clone().addScaledVector(normal, thickness * 0.5)

    const eps = 1e-4
    const axial = surfacePoint(Math.min(1, u + eps), v, shape, new Vector3())
      .sub(surfacePoint(Math.max(0, u - eps), v, shape, new Vector3()))
    if (axial.lengthSq() < 1e-16) axial.set(1, 0, 0)
    axial.normalize()
    // Re-orthogonalise against the normal so the basis is exactly rigid.
    axial.addScaledVector(normal, -axial.dot(normal)).normalize()
    const bitangent = new Vector3().crossVectors(normal, axial)

    const toLocal = (world: Vector3, out = new Vector3()): Vector3 => {
      const d = world.clone().sub(origin)
      return out.set(d.dot(axial), d.dot(bitangent), d.dot(normal))
    }

    const positions: number[] = []
    const normals: number[] = []
    const faces: number[] = []
    const indices: number[] = []
    // Stick-space (u, v) per vertex. Shards are each in their own local frame,
    // so without this the shader has no coherent coordinate to evaluate a pour
    // texture in and every plate gets its own disconnected pattern.
    const stickUv: number[] = []

    const outerWorld = ring.map((p) => {
      const base = surfacePoint(p.u, p.v, shape, new Vector3())
      const nrm = surfaceNormal(p.u, p.v, shape, new Vector3())
      return base.addScaledVector(nrm, thickness)
    })
    const innerWorld = ring.map((p) => surfacePoint(p.u, p.v, shape, new Vector3()))

    const push = (world: Vector3, nrm: Vector3, face: number, su: number, sv: number): number => {
      const local = toLocal(world)
      positions.push(local.x, local.y, local.z)
      normals.push(
        nrm.dot(axial),
        nrm.dot(bitangent),
        nrm.dot(normal),
      )
      faces.push(face)
      stickUv.push(su, sv)
      return positions.length / 3 - 1
    }

    // Outer cap: fan from the centre. Voronoi cells are convex, so no ear clip.
    const outerCentreWorld = centreInner.clone().addScaledVector(normal, thickness)
    const outerCentre = push(outerCentreWorld, normal, 0, u, v)
    const outerRing = outerWorld.map((w, k) =>
      push(w, surfaceNormal(ring[k]!.u, ring[k]!.v, shape, new Vector3()), 0, ring[k]!.u, ring[k]!.v),
    )
    for (let k = 0; k < outerRing.length; k++) {
      indices.push(outerCentre, outerRing[k]!, outerRing[(k + 1) % outerRing.length]!)
    }

    // Inner cap: same ring, reversed winding, normals flipped.
    const innerNormal = normal.clone().negate()
    const innerCentre = push(centreInner, innerNormal, 1, u, v)
    const innerRing = innerWorld.map((w, k) =>
      push(
        w,
        surfaceNormal(ring[k]!.u, ring[k]!.v, shape, new Vector3()).negate(),
        1,
        ring[k]!.u,
        ring[k]!.v,
      ),
    )
    for (let k = 0; k < innerRing.length; k++) {
      indices.push(innerCentre, innerRing[(k + 1) % innerRing.length]!, innerRing[k]!)
    }

    // Side walls: own vertices with flat per-quad normals, so the 90° edge to
    // the coated face stays hard.
    for (let k = 0; k < ring.length; k++) {
      const k2 = (k + 1) % ring.length
      const o0 = outerWorld[k]!
      const o1 = outerWorld[k2]!
      const i0 = innerWorld[k]!
      const i1 = innerWorld[k2]!
      const wallNormal = new Vector3()
        .subVectors(o1, o0)
        .cross(new Vector3().subVectors(i0, o0))
        .normalize()
      if (!Number.isFinite(wallNormal.x) || wallNormal.lengthSq() < 0.5) continue
      // Point the wall outward from the shard centre.
      if (wallNormal.dot(new Vector3().subVectors(o0, outerCentreWorld)) < 0) wallNormal.negate()

      const a = push(o0, wallNormal, 2, ring[k]!.u, ring[k]!.v)
      const b = push(o1, wallNormal, 2, ring[k2]!.u, ring[k2]!.v)
      const c = push(i1, wallNormal, 2, ring[k2]!.u, ring[k2]!.v)
      const d = push(i0, wallNormal, 2, ring[k]!.u, ring[k]!.v)
      indices.push(a, b, c, a, c, d)
    }

    // Chart-space area, for flake mass and impact loudness.
    let area2 = 0
    for (let k = 0; k < poly.length - 1; k++) {
      const p0 = poly[k] as [number, number]
      const p1 = poly[k + 1] as [number, number]
      area2 += p0[0] * p1[1] - p1[0] * p0[1]
    }
    const areaMm2 = Math.abs(area2) * 0.5 * 1e6

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
    // itemSize 1 with no gpuType binds as a float attribute, readable in GLSL as
    // `attribute float aFace` giving 0.0 / 1.0 / 2.0.
    geometry.setAttribute('aFace', new Uint8BufferAttribute(faces, 1))
    geometry.setAttribute('aStickUv', new Float32BufferAttribute(stickUv, 2))
    geometry.setIndex(new Uint32BufferAttribute(new Uint32Array(indices), 1))
    geometry.computeBoundingSphere()

    const basis = new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(axial, bitangent, normal),
    )

    return {
      index,
      geometry,
      u,
      v,
      restPosition: origin,
      restQuaternion: basis,
      areaMm2,
      component: index,
    }
  }

  /** Bond graph from the Delaunay dual, with replicas folded back. */
  private buildBonds(coating: CoatingMaterial, random: () => number): void {
    const delaunay = this.lastDelaunay
    const n = this.lastCount
    if (!delaunay) return

    const seen = new Set<number>()
    const m = Math.max(0.5, coating.weibullM)
    const medianNorm = Math.pow(Math.LN2, 1 / m)
    const seams = findArrises(this.options.shape)

    // PASS ONE: the pairs, and which of them cross a corner.
    const pairs: Array<{ si: number; sj: number; crosses: boolean }> = []
    for (let i = 0; i < n; i++) {
      const si = this.seedToShard[i]
      if (si === undefined || si < 0) continue
      for (const g of delaunay.neighbors(i + n)) {
        const j = ((g % n) + n) % n
        if (j === i) continue
        const sj = this.seedToShard[j]
        if (sj === undefined || sj < 0) continue
        const key = si < sj ? si * 100000 + sj : sj * 100000 + si
        if (seen.has(key)) continue
        seen.add(key)
        // CROSSING, not proximity. A bond is on an arris when its two plates
        // sit on different flats of the section — which is a property of the
        // pair, where the old rule tested one interpolated midpoint against a
        // band of fixed width and so depended on plate size.
        const crosses =
          faceIndex(this.shards[si]!.v, seams) !== faceIndex(this.shards[sj]!.v, seams)
        pairs.push({ si, sj, crosses })
      }
    }

    // THE CONSERVATION PASS. Weakening the corners by 55% has to be paid for by
    // the flats, or the whole shell gets weaker and every constant calibrated
    // against its mean strength quietly moves with it. Measured crossing
    // fractions: 32.6% at N=90, 25.9% at N=150, 20.8% at N=300, giving interior
    // multipliers of 1.161, 1.064 and 1.025 — so the correction is real but
    // small, and it is derived per shell rather than typed in.
    const crossing = pairs.reduce((s, p) => s + (p.crosses ? 1 : 0), 0)
    const f = pairs.length ? crossing / pairs.length : 0
    const interior =
      seams.length && f < 1
        ? Math.max(1, Math.min(2, (MEAN_AFFINITY - ARRIS_AFFINITY * f) / (1 - f)))
        : 1

    // PASS TWO: thresholds. Same order as pass one, so the Weibull draws land
    // on the same bonds they always did.
    for (const { si, sj, crosses } of pairs) {
      const A = this.shards[si]!
      const B = this.shards[sj]!
      const restLenM = A.restPosition.distanceTo(B.restPosition)
      // True edge length is not directly available from the dual; the centroid
      // separation is a good proxy at these cell aspect ratios.
      const edgeLenM = restLenM * 0.85

      const midU = (A.u + B.u) * 0.5
      // Average v on the circle so the seam does not average to the far side.
      const dv = ((B.v - A.v + 1.5) % 1) - 0.5
      const midV = (A.v + dv * 0.5 + 1) % 1

      const affinity = crosses ? ARRIS_AFFINITY : interior
      const uni = Math.min(1 - 1e-6, Math.max(1e-6, random()))
      const threshold =
        ((coating.epsFail * Math.pow(-Math.log(1 - uni), 1 / m)) / medianNorm) *
        Math.pow(L_REF / Math.max(edgeLenM, 1e-4), 1 / m) *
        affinity

      const nA = surfaceNormal(A.u, A.v, this.options.shape, new Vector3())
      const nB = surfaceNormal(B.u, B.v, this.options.shape, new Vector3())
      const restTheta = Math.acos(Math.max(-1, Math.min(1, nA.dot(nB))))

      this.bonds.push({
        a: si,
        b: sj,
        restLenM,
        edgeLenM,
        midU,
        midV,
        threshold,
        affinity,
        restTheta,
      })
    }

    this.packBonds()
  }

  private packBonds(): void {
    const count = this.bonds.length
    this.bondA = new Int32Array(count)
    this.bondB = new Int32Array(count)
    this.bondRest = new Float32Array(count)
    this.bondThresh = new Float32Array(count)
    this.bondRestTheta = new Float32Array(count)
    this.bondOpen = new Uint8Array(count)

    const degree = new Int32Array(this.shards.length + 1)
    for (let i = 0; i < count; i++) {
      const b = this.bonds[i]!
      this.bondA[i] = b.a
      this.bondB[i] = b.b
      this.bondRest[i] = b.restLenM
      this.bondThresh[i] = b.threshold
      this.bondRestTheta[i] = b.restTheta
      degree[b.a + 1] = degree[b.a + 1]! + 1
      degree[b.b + 1] = degree[b.b + 1]! + 1
    }
    for (let i = 0; i < this.shards.length; i++) degree[i + 1] = degree[i + 1]! + degree[i]!
    this.bondsOfOffset = degree
    this.bondsOfIndex = new Int32Array(count * 2)
    const cursor = Int32Array.from(degree)
    for (let i = 0; i < count; i++) {
      const b = this.bonds[i]!
      this.bondsOfIndex[cursor[b.a]!++] = i
      this.bondsOfIndex[cursor[b.b]!++] = i
    }
  }

  /** Bonds incident on a shard. */
  bondsOf(shard: number): Int32Array {
    return this.bondsOfIndex.subarray(this.bondsOfOffset[shard]!, this.bondsOfOffset[shard + 1]!)
  }

  get openCount(): number {
    let n = 0
    for (let i = 0; i < this.bondOpen.length; i++) n += this.bondOpen[i]!
    return n
  }
}
