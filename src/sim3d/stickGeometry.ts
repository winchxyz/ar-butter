/**
 * The stick.
 *
 * A lofted superellipse: a rounded-square cross-section swept along the length,
 * with the radius tapering at each end so the surface closes without needing
 * separate cap charts. That last point matters more than it looks — the surface
 * rheology field, the crack lattice and the shell all share this one UV domain,
 * and every extra chart means another seam that cracks have to be handed across.
 *
 * UV convention, fixed once and depended on everywhere:
 *
 *   u = AXIAL      (0 at one end, 1 at the other)   does NOT wrap
 *   v = CIRCUMFERENTIAL                             WRAPS
 *
 * So the SRF texture is ClampToEdge in u and Repeat in v. Getting this backwards
 * puts a hairline seam down the length of the visible side of the stick, which
 * is the worst possible place for one.
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Uint32BufferAttribute,
  Vector3,
} from 'three'

export interface StickShape {
  /** Length, metres. A real stick of butter is 115 mm. */
  length: number
  /**
   * Half-extents of the cross-section, metres. A real stick of butter is not
   * square in section — it is noticeably taller than it is deep — and a single
   * radius cannot express that, which left the wax shell as a narrow band across
   * the middle of the authored model instead of wrapping it.
   */
  halfHeight: number
  halfDepth: number
  /**
   * Superellipse exponent. 2 = circular, 4 = the rounded square that actually
   * reads as a stick of butter, 8+ = a hard box with a visible crease.
   */
  cornerExponent: number
  /** How abruptly the ends round off. Higher = flatter ends. */
  endExponent: number
  /** Tessellation. */
  segmentsU: number
  segmentsV: number
}

export const DEFAULT_STICK: StickShape = {
  length: 0.115,
  // Matched to the authored butter model (115 x 35.8 x 29.3 mm), plus ~0.5 mm
  // so the wax sits ON the butter rather than intersecting it.
  halfHeight: 0.0184,
  halfDepth: 0.0152,
  // 4, and NOT because 4 is right. The authored model's real section was
  // measured — 1446 vertices within 2 mm of mid-length, least-squares fitting
  // |y/h|^n + |z/d|^n = 1 — and it comes out at n = 5.55. The half-extents below
  // already came from that same model (17.91 and 14.65 mm plus 0.5 mm of wax
  // clearance, which is exactly 18.4 and 15.2); the corner never did.
  //
  // Taking it needs the plate layout to change first, and the reason is
  // geometric rather than a bug. A tighter corner concentrates the same turn
  // into a narrower arris, so a plate unlucky enough to straddle one wraps more
  // curvature and its extent along its own normal grows. Measured across the
  // 150 plates, extent in mm on a 4 mm coating:
  //
  //   exponent  min   median  p90   max
  //   4         1.23  2.32    3.80  6.14
  //   4.5       1.23  2.20    3.83  8.23
  //   5.55      1.23  ~2.2    ~3.8  9.17
  //
  // The flats are untouched — min and median do not move at all — and only the
  // worst plate grows, past the 8 mm cap shell.test.ts puts on it. So the fix is
  // to seed more plates near the arrises so no single one spans a whole corner,
  // not to change how plates are extruded.
  cornerExponent: 4,
  // A real stick of butter has flat ends. 7 rounds them off like a capsule,
  // which also makes shell shards near the ends span a lot of curvature — the
  // taper is still at 79% of full radius only 1.5% along the stick. 12 keeps the
  // ends flat (90%+ radius at the same point) and halves the worst-case shard
  // curvature as a side effect.
  endExponent: 12,
  segmentsU: 200,
  segmentsV: 96,
}

/**
 * Height of the tray the stick rests on. THE one definition — physics, the
 * rendered plane and the Rapier debris floor must all read it from here.
 *
 * They did not, and it cost the whole build: `DEFAULT_CORE.trayY` was a literal
 * -0.0734, while the rendered tray and the debris floor both computed
 * `-halfHeight - 0.013` = -0.0314. Forty-two millimetres apart. The body settled
 * onto the physics floor at -73.4 mm with its top at -36.97 mm, and the opaque
 * half-metre tray plane sat at -31.4 mm — 5.6 mm ABOVE the top of the butter,
 * seen from a camera looking down at it. The product rendered a tray with
 * nothing on it, and debris spawned inside or below the floor.
 *
 * Three literals for one physical surface is the bug; correcting the numbers
 * without removing the duplication would only postpone it.
 */
export function trayYFor(shape: StickShape): number {
  // 13 mm of clearance under the stick, which is what the camera was framed for.
  return -shape.halfHeight - 0.013
}

/** The tray height for the shipping stick. */
export const TRAY_Y = trayYFor(DEFAULT_STICK)

const signPow = (x: number, e: number) => Math.sign(x) * Math.pow(Math.abs(x), e)

/** Cross-section outline at angle `theta`, as a fraction of `radius`. */
export function crossSection(theta: number, cornerExponent: number): [number, number] {
  const e = 2 / cornerExponent
  return [signPow(Math.cos(theta), e), signPow(Math.sin(theta), e)]
}

/** Radius scale along the length; 1 in the middle, tapering to 0 at each end. */
export function endTaper(u: number, endExponent: number): number {
  const t = Math.abs(2 * u - 1)
  return Math.pow(Math.max(0, 1 - Math.pow(t, endExponent)), 1 / endExponent)
}

/** Surface position for a (u, v) pair. The single source of truth for the shape. */
export function surfacePoint(u: number, v: number, shape: StickShape, out = new Vector3()): Vector3 {
  const theta = v * Math.PI * 2
  const [cx, cy] = crossSection(theta, shape.cornerExponent)
  const taper = endTaper(u, shape.endExponent)
  return out.set(
    (u - 0.5) * shape.length,
    cy * shape.halfHeight * taper,
    cx * shape.halfDepth * taper,
  )
}

/**
 * Build the mesh.
 *
 * The seam column is duplicated (v = 0 and v = 1 share a position but not a UV)
 * so the texture does not smear across the wrap. That costs one column of
 * vertices and removes a whole class of sampling bug.
 */
export function buildStickGeometry(shape: StickShape = DEFAULT_STICK): BufferGeometry {
  const { segmentsU: nu, segmentsV: nv } = shape
  const cols = nv + 1
  const rows = nu + 1
  const count = rows * cols

  const positions = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  const p = new Vector3()

  for (let iu = 0; iu < rows; iu++) {
    const u = iu / nu
    for (let iv = 0; iv < cols; iv++) {
      const v = iv / nv
      surfacePoint(u, v, shape, p)
      const i = iu * cols + iv
      positions[i * 3] = p.x
      positions[i * 3 + 1] = p.y
      positions[i * 3 + 2] = p.z
      uvs[i * 2] = u
      uvs[i * 2 + 1] = v
    }
  }

  // Degenerate triangles at the tapered ends are dropped rather than emitted —
  // they would otherwise produce NaN normals and a black speck at each tip.
  const indices: number[] = []
  for (let iu = 0; iu < nu; iu++) {
    for (let iv = 0; iv < nv; iv++) {
      const a = iu * cols + iv
      const b = a + 1
      const c = a + cols
      const d = c + 1
      const rTop = endTaper(iu / nu, shape.endExponent)
      const rBot = endTaper((iu + 1) / nu, shape.endExponent)
      if (rTop > 1e-5) indices.push(a, c, b)
      if (rBot > 1e-5) indices.push(b, c, d)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(new Uint32BufferAttribute(new Uint32Array(indices), 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/** Surface area in mm², used to size flakes and to sanity-check the UV metric. */
export function approximateSurfaceAreaMm2(shape: StickShape = DEFAULT_STICK): number {
  const steps = 128
  let area = 0
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const d = new Vector3()
  const ab = new Vector3()
  const ac = new Vector3()
  for (let iu = 0; iu < steps; iu++) {
    for (let iv = 0; iv < steps; iv++) {
      surfacePoint(iu / steps, iv / steps, shape, a)
      surfacePoint((iu + 1) / steps, iv / steps, shape, b)
      surfacePoint(iu / steps, (iv + 1) / steps, shape, c)
      surfacePoint((iu + 1) / steps, (iv + 1) / steps, shape, d)
      area += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2
      area += ab.subVectors(b, d).cross(ac.subVectors(c, d)).length() / 2
    }
  }
  return area * 1e6
}
