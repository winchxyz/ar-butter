/**
 * Arc-length chart for the stick surface.
 *
 * The raw (u, v) parameterisation is metrically singular. The cross-section is a
 * superellipse, so |dP/dv| swings by a factor of ~67 around the circumference —
 * tiny on the flat faces, enormous at the four corners where d/dθ of |cos θ|^0.5
 * diverges. Running a Voronoi tessellation in raw (u, v) therefore stretches
 * every cell by the local metric, and the stretch direction FLIPS four times
 * around the stick, worst exactly on the faces the camera is looking at.
 *
 * The fix is to tessellate in millimetres instead. The metric is separable —
 * |dP/dv|(u, v) = endTaper(u) · g(v) — so a pair of 1D cumulative arc-length
 * tables removes essentially all of the anisotropy. Measured: shard size spread
 * drops from 3.2x to 1.5x.
 */
import { Vector3 } from 'three'
import { surfacePoint, type StickShape } from './stickGeometry'

const NV = 4096
const NU = 2048

export class SurfaceChart {
  /** Cumulative circumferential arc length, metres, sampled at mid-length. */
  private readonly sv = new Float64Array(NV + 1)
  /** Cumulative axial arc length, metres, sampled on a flat face. */
  private readonly su = new Float64Array(NU + 1)

  /** Total circumference and axial length, metres. */
  readonly circumference: number
  readonly axialLength: number

  constructor(readonly shape: StickShape) {
    const a = new Vector3()
    const b = new Vector3()

    // Circumference at u = 0.5, where the taper is exactly 1.
    for (let i = 0; i < NV; i++) {
      surfacePoint(0.5, i / NV, shape, a)
      surfacePoint(0.5, (i + 1) / NV, shape, b)
      this.sv[i + 1] = this.sv[i]! + a.distanceTo(b)
    }
    this.circumference = this.sv[NV]!

    // Axial length along v = 0.125, a point on a flat face rather than a corner.
    for (let i = 0; i < NU; i++) {
      surfacePoint(i / NU, 0.125, shape, a)
      surfacePoint((i + 1) / NU, 0.125, shape, b)
      this.su[i + 1] = this.su[i]! + a.distanceTo(b)
    }
    this.axialLength = this.su[NU]!
  }

  /** v (0..1, wrapping) -> circumferential arc length in metres. */
  sOfV(v: number): number {
    const wrapped = v - Math.floor(v)
    const turns = Math.floor(v)
    const x = wrapped * NV
    const i = Math.min(NV - 1, Math.floor(x))
    const f = x - i
    return this.sv[i]! + (this.sv[i + 1]! - this.sv[i]!) * f + turns * this.circumference
  }

  /** Circumferential arc length -> v. Inverse of sOfV. */
  vOfS(s: number): number {
    const turns = Math.floor(s / this.circumference)
    const rem = s - turns * this.circumference
    let lo = 0
    let hi = NV
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (this.sv[mid]! <= rem) lo = mid
      else hi = mid
    }
    const span = this.sv[lo + 1]! - this.sv[lo]!
    const f = span > 1e-12 ? (rem - this.sv[lo]!) / span : 0
    return (lo + f) / NV + turns
  }

  /** u (0..1) -> axial arc length in metres. */
  aOfU(u: number): number {
    const x = Math.min(1, Math.max(0, u)) * NU
    const i = Math.min(NU - 1, Math.floor(x))
    const f = x - i
    return this.su[i]! + (this.su[i + 1]! - this.su[i]!) * f
  }

  /** Axial arc length -> u. Inverse of aOfU. */
  uOfA(a: number): number {
    const clamped = Math.min(this.axialLength, Math.max(0, a))
    let lo = 0
    let hi = NU
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (this.su[mid]! <= clamped) lo = mid
      else hi = mid
    }
    const span = this.su[lo + 1]! - this.su[lo]!
    const f = span > 1e-12 ? (clamped - this.su[lo]!) / span : 0
    return (lo + f) / NU
  }

  /**
   * Local area element |dP/du x dP/dv| at (u, v), m² per unit uv.
   * Used to area-weight seed placement so the tapered ends do not collect
   * disproportionately large shards.
   */
  areaElement(u: number, v: number): number {
    const eps = 1e-4
    const p = surfacePoint(u, v, this.shape, new Vector3())
    const du = surfacePoint(Math.min(1, u + eps), v, this.shape, new Vector3()).sub(p)
    const dv = surfacePoint(u, v + eps, this.shape, new Vector3()).sub(p)
    return du.cross(dv).length() / (eps * eps)
  }
}

/** Outward unit normal at (u, v), by finite difference of the surface. */
export function surfaceNormal(
  u: number,
  v: number,
  shape: StickShape,
  out = new Vector3(),
): Vector3 {
  const eps = 1e-4
  const p = surfacePoint(u, v, shape, new Vector3())
  // Near the tapered ends du degenerates, so step inward rather than across.
  const uf = u > 1 - 2 * eps ? -1 : 1
  const du = surfacePoint(u + uf * eps, v, shape, new Vector3()).sub(p).multiplyScalar(uf)
  const dv = surfacePoint(u, v + eps, shape, new Vector3()).sub(p)
  out.copy(du).cross(dv).normalize()

  // Guard the poles, where du x dv collapses: fall back to the radial direction.
  if (!Number.isFinite(out.x) || out.lengthSq() < 0.5) {
    out.set(0, p.y, p.z)
    if (out.lengthSq() < 1e-12) out.set(0, 1, 0)
    out.normalize()
  }
  // endTaper shrinks the section toward each end, which flips the sign of the
  // du x dv cross product there; force the normal to point away from the axis.
  if (out.y * p.y + out.z * p.z < 0) out.negate()
  return out
}
