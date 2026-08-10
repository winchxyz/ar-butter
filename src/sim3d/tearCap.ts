/**
 * Closing the surface across a tear.
 *
 * When the lattice comes apart the renderer collapses every triangle whose
 * corners ended up in different pieces — otherwise they stretch across the gap
 * and read as webbing holding the halves together. That leaves each piece with
 * an open mouth, and a stick of butter torn in half is not a tube. The first
 * attempt at this was `side: DoubleSide` on the core material, which swapped
 * "you can see the background through the cut" for "you can see the inside of
 * the far wall". The hole was never closed; it was re-lit.
 *
 * Measured on the shipping 110 x 52 core mesh, a 6 s two-handed pull:
 * 11,336 triangles go to 11,152 surviving plus 184 collapsed, leaving the two
 * pieces with 80 and 90 boundary edges and a 1,627 and 1,642 mm² hole.
 *
 * THE CONSTRAINT THAT SHAPES EVERYTHING HERE: no new vertex may need a
 * `LatticeBinding`. Every core vertex is bound to the lattice once, at load, and
 * sampled every frame (`ButterScene.syncCore`); a vertex invented at tear time
 * would have nothing to skin it. That still leaves one legal move — a vertex
 * whose position is a FUNCTION of vertices that are already skinned. The centre
 * of each cap is the mean of its own rim, recomputed from the skinned buffer
 * every frame, so it follows the deformation exactly and binds to nothing.
 *
 * A fan anchored on the rim itself was tried first and is the obvious version:
 * it needs no extra vertices at all. It was rejected on measurement, not taste —
 * the rim of a torn piece is a genuinely non-planar ring, and anchoring the fan
 * on one of its own points folded 17 of 78 and 13 of 88 triangles back over the
 * cap on the two loops of the reference tear. Both loops, not an edge case.
 * Moving the anchor to the ring's own centre takes that to 10 and 13, covering
 * 5.8% and 15.0% of the lid's area; the remainder is the rim's own staircase and
 * is not removable by any choice of anchor, which the dish sweep below shows.
 *
 * Everything here is pure: index buffers, component labels and positions in,
 * index buffers and positions out. That is deliberate and not a matter of
 * taste — vitest runs with no DOM in this repo, so `scene.ts` is executed by no
 * test at all, and anything that lives there cannot be regressed. `scene.ts`
 * calls; this decides.
 */

/**
 * Weld tolerance, metres.
 *
 * Two vertices at the same place must count as one for any question about
 * whether a surface is closed, and this mesh has two families of coincident
 * vertices by construction:
 *
 *   - the seam column, duplicated so v = 0 and v = 1 can carry different UVs
 *     (`buildStickGeometry`). Measured separation: 3.2e-8 m, which is float
 *     noise in `signPow(sin(2*PI))`, not a real gap.
 *   - each tapered end, where a whole row of `segmentsV + 1` vertices sits on
 *     one point (`endTaper(0) === 0`), exactly coincident.
 *
 * 1e-5 m sits three orders above the seam mismatch and two below the closest
 * genuinely distinct vertices — measured 1.045 mm between rows and ~1.8 mm
 * between columns at the tightest point on the shipping 110 x 52 core mesh.
 * Welded, a pristine stick measures 0 boundary edges; counted by raw vertex
 * index it measures 220, all of them its own construction.
 */
const WELD_TOL = 1e-5

/**
 * How far the centre of a cap is pulled back into the piece, as a fraction of
 * the rim's mean radius.
 *
 * Zero is a taut drumskin across the mouth, and it reads as a lid — a flat
 * smooth disc is the one result worse than the hole, because a hole at least
 * does not claim to be a surface. Butter tears dished and matte: the break
 * necks before it parts, so the middle of it is BEHIND the rim.
 *
 * Swept on the reference tear, summed over both pieces:
 *
 *   dish   folded tris   folded area   volume mm³
 *   0.00   23            10.2%         119,138
 *   0.09   23            10.3%         118,415
 *   0.18   23            10.4%         117,692
 *   0.25   23            10.5%         117,130
 *   0.40   23            10.5%         115,925
 *   0.60   23            10.4%         114,318
 *
 * The first thing that sweep says is that the dish does NOT cause the folding —
 * 23 triangles at every depth including zero. That comes from the rim, which is
 * 24% of its own radius out of plane at the instant the stick parts (see
 * `tearCap.test.ts`), because the tear staircases between lattice layers 7.2 mm
 * apart. No fan can lie flat across a ring like that, and a torn surface should
 * not want to.
 *
 * So the dish is chosen for shape, not for flatness. 0.18 costs 1.2% of the
 * body's volume against an undished lid and reads as a break rather than a cap.
 */
const CAP_DISH = 0.18

/**
 * The parts of a mesh that never change: which vertices are the same point, and
 * the pristine index buffer. Built once per mesh at load, because welding is
 * O(n) hashing over 5,883 vertices and the answer is the same on every frame.
 */
export interface CapTopology {
  readonly vertexCount: number
  /** The pristine index buffer. Never mutated. */
  readonly index: Uint32Array
  /** vertex -> welded point id. */
  readonly weld: Int32Array
  /** welded point id -> one vertex sitting on it. */
  readonly weldRep: Int32Array
  readonly weldCount: number
}

/**
 * The lid geometry for one partition of one mesh.
 *
 * Its vertices are its own, not the core mesh's, because the break must not
 * share normals with the wall it meets. `computeVertexNormals` averages every
 * triangle touching a vertex, so a cap sharing the rim would round the one edge
 * in the whole object that has to stay sharp. Measured on the reference tear,
 * 128 rim vertices turn 58.4 degrees on average and 179.9 degrees at worst when
 * the lid is built on the core's own vertices — at which point the wall by the
 * break is being lit as though it were part of the break.
 *
 * The first `gatherCount` of them are plain copies of a core vertex. The rest
 * are one centre per loop, each the mean of its own ring.
 */
export interface CapMesh {
  readonly vertexCount: number
  readonly gatherCount: number
  /** cap vertex i (< gatherCount) copies core vertex `gather[i]`. */
  readonly gather: Uint32Array
  /** CSR over `ringList`: loop L occupies [ringStart[L], ringStart[L+1]). */
  readonly ringStart: Uint32Array
  /** Cap vertex ids around each loop, in loop order. All < gatherCount. */
  readonly ringList: Uint32Array
  /** Cap triangles, in cap vertex ids. */
  readonly index: Uint32Array
  readonly loops: number
}

/** Welded-point id pair packed into one number, for edge maps. */
const edgeKey = (a: number, b: number, stride: number): number => a * stride + b

/**
 * Work out which vertices are the same point. Once per mesh, at load.
 *
 * A hash grid at the weld tolerance with a 27-cell probe, rather than rounding
 * to a grid: two points 3.2e-8 m apart can still land either side of a bucket
 * boundary, and a weld that fails at the seam leaves a 110-edge crack down the
 * visible side of the stick that every closure test would then report as real.
 */
export function buildCapTopology(
  index: ArrayLike<number>,
  restPositions: ArrayLike<number>,
): CapTopology {
  const vertexCount = Math.floor(restPositions.length / 3)
  const weld = new Int32Array(vertexCount).fill(-1)
  const reps: number[] = []
  const grid = new Map<string, number[]>()

  const cellOf = (v: number): number => Math.floor(v / WELD_TOL)
  const tol2 = WELD_TOL * WELD_TOL

  for (let i = 0; i < vertexCount; i++) {
    const x = restPositions[i * 3]!
    const y = restPositions[i * 3 + 1]!
    const z = restPositions[i * 3 + 2]!
    const cx = cellOf(x)
    const cy = cellOf(y)
    const cz = cellOf(z)

    let found = -1
    for (let dx = -1; dx <= 1 && found < 0; dx++) {
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (let dz = -1; dz <= 1 && found < 0; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`)
          if (!bucket) continue
          for (const id of bucket) {
            const r = reps[id]!
            const ex = x - restPositions[r * 3]!
            const ey = y - restPositions[r * 3 + 1]!
            const ez = z - restPositions[r * 3 + 2]!
            if (ex * ex + ey * ey + ez * ez <= tol2) {
              found = id
              break
            }
          }
        }
      }
    }

    if (found < 0) {
      found = reps.length
      reps.push(i)
      const key = `${cx},${cy},${cz}`
      const bucket = grid.get(key)
      if (bucket) bucket.push(found)
      else grid.set(key, [found])
    }
    weld[i] = found
  }

  return {
    vertexCount,
    index: Uint32Array.from(index as ArrayLike<number>),
    weld,
    weldRep: Int32Array.from(reps),
    weldCount: reps.length,
  }
}

/**
 * The wall: every rest triangle, with the ones spanning two pieces collapsed to
 * a point so neither the rasteriser nor the raycaster sees them.
 *
 * Writes `topo.index.length` indices and returns that count. Bit-identical to
 * the rest index while the body is whole, which is the property the renderer
 * relies on to leave an untorn stick alone.
 */
export function splitWallIndex(
  topo: CapTopology,
  componentPerVertex: ArrayLike<number>,
  out: Uint32Array,
): number {
  const rest = topo.index
  for (let t = 0; t < rest.length; t += 3) {
    const a = rest[t]!
    const b = rest[t + 1]!
    const c = rest[t + 2]!
    const straddles =
      componentPerVertex[a] !== componentPerVertex[b] ||
      componentPerVertex[b] !== componentPerVertex[c]
    out[t] = a
    out[t + 1] = straddles ? a : b
    out[t + 2] = straddles ? a : c
  }
  return rest.length
}

/**
 * Every hole in the collapsed surface, as closed rings of welded point ids in
 * winding order. Null while the body is whole, which is almost always.
 *
 * Orientation is inherited rather than guessed. On a closed, consistently wound
 * mesh every interior edge appears once in each direction; the edges left
 * pointing one way only are exactly the hole, and a cap triangle that supplies
 * the missing direction faces outward for free. Nothing here needs to know which
 * way "out" is, which matters because a torn piece can be held any way up.
 *
 * Runs on partition change only — a tear is rare and this walks the whole index
 * buffer.
 */
function boundaryLoops(
  topo: CapTopology,
  componentPerVertex: ArrayLike<number>,
): number[][] | null {
  const rest = topo.index
  const weld = topo.weld
  const stride = topo.weldCount

  const seen = new Map<number, number>()
  let straddled = false
  for (let t = 0; t < rest.length; t += 3) {
    const a = rest[t]!
    const b = rest[t + 1]!
    const c = rest[t + 2]!
    if (
      componentPerVertex[a] !== componentPerVertex[b] ||
      componentPerVertex[b] !== componentPerVertex[c]
    ) {
      straddled = true
      continue
    }
    const wa = weld[a]!
    const wb = weld[b]!
    const wc = weld[c]!
    // The tapered ends emit triangles with two corners on the same point. They
    // carry no edge and no area, and counting them as edges invents boundary.
    if (wa === wb || wb === wc || wc === wa) continue
    const ab = edgeKey(wa, wb, stride)
    const bc = edgeKey(wb, wc, stride)
    const ca = edgeKey(wc, wa, stride)
    seen.set(ab, (seen.get(ab) ?? 0) + 1)
    seen.set(bc, (seen.get(bc) ?? 0) + 1)
    seen.set(ca, (seen.get(ca) ?? 0) + 1)
  }
  if (!straddled) return null

  // A directed edge with no opposite is a hole edge.
  const outgoing = new Map<number, number[]>()
  for (const [key, count] of seen) {
    const a = Math.floor(key / stride)
    const b = key - a * stride
    const back = seen.get(edgeKey(b, a, stride)) ?? 0
    for (let k = 0; k < count - back; k++) {
      const list = outgoing.get(a)
      if (list) list.push(b)
      else outgoing.set(a, [b])
    }
  }
  if (outgoing.size === 0) return null

  const loops: number[][] = []
  for (const start of Array.from(outgoing.keys())) {
    for (;;) {
      const first = outgoing.get(start)
      if (!first || first.length === 0) break

      // Walk the hole. In-degree equals out-degree at every vertex of a closed
      // manifold with faces removed, so the walk always returns to its start; it
      // does not need a visited set and cannot run off the end.
      const loop: number[] = [start]
      let at = first.pop()!
      let guard = outgoing.size * 3 + 8
      while (at !== start && guard-- > 0) {
        loop.push(at)
        const next = outgoing.get(at)
        if (!next || next.length === 0) break
        at = next.pop()!
      }
      // A walk that did not close, or a loop with no area: no lid, and no
      // partial lid either. Emitting half a fan would close nothing and would
      // put stray triangles inside the piece.
      if (at !== start || loop.length < 3) continue
      loops.push(loop)
    }
  }
  return loops.length > 0 ? loops : null
}

/**
 * The lid, as its own little mesh. Null while the body is whole.
 *
 * Its vertices are copies of the rim plus one synthesised centre per loop, so it
 * carries its own normals — see `CapMesh`.
 */
export function buildCapMesh(
  topo: CapTopology,
  componentPerVertex: ArrayLike<number>,
): CapMesh | null {
  const found = boundaryLoops(topo, componentPerVertex)
  if (!found) return null

  const rep = topo.weldRep
  const gather: number[] = []
  const capOf = new Map<number, number>()
  const capVertex = (welded: number): number => {
    let id = capOf.get(welded)
    if (id === undefined) {
      id = gather.length
      gather.push(rep[welded]!)
      capOf.set(welded, id)
    }
    return id
  }

  const ringStart: number[] = [0]
  const ringList: number[] = []
  const tris: number[] = []

  for (let loopId = 0; loopId < found.length; loopId++) {
    const loop = found[loopId]!
    const base = ringList.length
    for (const w of loop) ringList.push(capVertex(w))
    ringStart.push(ringList.length)

    // Triangle (centre, v, u) supplies the reverse of hole edge u -> v, which
    // is what makes the piece closed and what points the lid outward. The
    // centre's id is not known until every loop is walked, so it is written as a
    // negative placeholder and resolved below.
    for (let i = 0; i < loop.length; i++) {
      const u = ringList[base + i]!
      const v = ringList[base + ((i + 1) % loop.length)]!
      if (u === v) continue
      tris.push(-1 - loopId, v, u)
    }
  }

  const loops = ringStart.length - 1
  if (loops === 0 || tris.length === 0) return null

  const gatherCount = gather.length
  const index = new Uint32Array(tris.length)
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i]!
    index[i] = v < 0 ? gatherCount + (-1 - v) : v
  }

  return {
    vertexCount: gatherCount + loops,
    gatherCount,
    gather: Uint32Array.from(gather),
    ringStart: Uint32Array.from(ringStart),
    ringList: Uint32Array.from(ringList),
    index,
    loops,
  }
}

/**
 * The same holes closed WITHOUT any new vertices, anchoring each fan on the
 * first point of its own rim. Writes into `out` and returns the count.
 *
 * This is the design rejected for the visible mesh — it folds 17 of 78 and 13 of
 * 88 triangles on the reference tear — and it is the right one for the pick
 * proxy, which is invisible and exists only to be hit by rays. A fold costs a
 * raycast nothing; a hole costs it a fingertip, which would otherwise sail
 * through the cut face and land on the inside of the far wall. Using existing
 * vertices means the proxy needs no second buffer and no second skinning pass.
 *
 * The caller must size `out` for the collapsed wall plus this; the bound is
 * three indices per boundary edge and every boundary edge belongs to a triangle
 * that collapsed, so `topo.index.length` of headroom can never be overrun.
 */
export function capRimFanIndex(
  topo: CapTopology,
  componentPerVertex: ArrayLike<number>,
  out: Uint32Array,
): number {
  const found = boundaryLoops(topo, componentPerVertex)
  if (!found) return 0
  const rep = topo.weldRep
  let n = 0
  for (const loop of found) {
    const a0 = rep[loop[0]!]!
    for (let i = 1; i + 1 < loop.length; i++) {
      const wb = loop[i]!
      const wc = loop[i + 1]!
      if (wb === loop[0] || wc === loop[0] || wb === wc) continue
      if (n + 3 > out.length) return n
      out[n++] = a0
      out[n++] = rep[wc]!
      out[n++] = rep[wb]!
    }
  }
  return n
}

/**
 * Place the cap's vertices from the core's already-skinned positions.
 *
 * Every frame, and it is cheap on purpose: 170 vertices against the 5,883 the
 * core itself skins. The rim is a gather; each centre is the mean of its ring,
 * pulled back along the lid's own normal so the break is dished rather than
 * flat. `dish` is a fraction of the ring's mean radius.
 */
export function writeCapPositions(
  mesh: CapMesh,
  corePositions: ArrayLike<number>,
  out: Float32Array,
  dish = CAP_DISH,
): void {
  const { gather, gatherCount, ringStart, ringList } = mesh
  for (let i = 0; i < gatherCount; i++) {
    const src = gather[i]!
    out[i * 3] = corePositions[src * 3]!
    out[i * 3 + 1] = corePositions[src * 3 + 1]!
    out[i * 3 + 2] = corePositions[src * 3 + 2]!
  }

  for (let L = 0; L < mesh.loops; L++) {
    const from = ringStart[L]!
    const to = ringStart[L + 1]!
    const n = to - from
    if (n === 0) continue

    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = from; i < to; i++) {
      const v = ringList[i]!
      cx += out[v * 3]!
      cy += out[v * 3 + 1]!
      cz += out[v * 3 + 2]!
    }
    cx /= n
    cy /= n
    cz /= n

    // Area vector of the fan about the centroid, which is the outward normal of
    // the lid, and the mean radius that sets how deep the dish goes.
    let ax = 0
    let ay = 0
    let az = 0
    let radius = 0
    for (let i = from; i < to; i++) {
      const u = ringList[i]!
      const v = ringList[from + ((i - from + 1) % n)]!
      const ux = out[u * 3]! - cx
      const uy = out[u * 3 + 1]! - cy
      const uz = out[u * 3 + 2]! - cz
      const vx = out[v * 3]! - cx
      const vy = out[v * 3 + 1]! - cy
      const vz = out[v * 3 + 2]! - cz
      // Wound as the cap triangles are, (centre, v, u).
      ax += vy * uz - vz * uy
      ay += vz * ux - vx * uz
      az += vx * uy - vy * ux
      radius += Math.sqrt(ux * ux + uy * uy + uz * uz)
    }
    radius /= n
    const len = Math.sqrt(ax * ax + ay * ay + az * az)
    const k = len > 0 ? (dish * radius) / len : 0

    const centre = gatherCount + L
    out[centre * 3] = cx - ax * k
    out[centre * 3 + 1] = cy - ay * k
    out[centre * 3 + 2] = cz - az * k
  }
}

/**
 * MEASUREMENT. Edges of an index buffer that are not shared by exactly two
 * triangles, welded so that duplicated seam and tip vertices do not read as
 * holes they are not.
 *
 * `boundary` is the number of edges with exactly one triangle — the hole this
 * whole file exists to close. `nonManifold` is edges with three or more, which
 * is how a fan folds back on itself, and it is reported separately because a cap
 * that closed the hole by making the surface non-manifold has not worked.
 */
export function weldedEdgeAudit(
  weld: ArrayLike<number>,
  weldCount: number,
  index: ArrayLike<number>,
  count: number,
): { boundary: number; nonManifold: number } {
  const use = new Map<number, number>()
  for (let t = 0; t + 2 < count; t += 3) {
    const wa = weld[index[t]!]!
    const wb = weld[index[t + 1]!]!
    const wc = weld[index[t + 2]!]!
    if (wa === wb || wb === wc || wc === wa) continue
    const e = (p: number, q: number) => {
      const key = edgeKey(Math.min(p, q), Math.max(p, q), weldCount)
      use.set(key, (use.get(key) ?? 0) + 1)
    }
    e(wa, wb)
    e(wb, wc)
    e(wc, wa)
  }
  let boundary = 0
  let nonManifold = 0
  for (const c of use.values()) {
    if (c === 1) boundary++
    else if (c > 2) nonManifold++
  }
  return { boundary, nonManifold }
}

/**
 * MEASUREMENT. Signed volume of a closed index buffer, mm³.
 *
 * Undefined for an open mesh, which is the point: "the torn piece is not
 * hollow" is not a thing you can see in a screenshot from one angle, but it is
 * exactly this number being finite, positive and conserved.
 *
 * Taken about the mesh's own centroid rather than the world origin. The
 * divergence theorem does not care for a closed surface, but the arithmetic
 * does — a piece carried 300 mm away by a hand accumulates its ~50,000 mm³ out
 * of terms three orders larger, and the cancellation eats the answer.
 */
export function signedVolumeMm3(
  positions: ArrayLike<number>,
  index: ArrayLike<number>,
  count: number,
): number {
  let cx = 0
  let cy = 0
  let cz = 0
  let n = 0
  for (let t = 0; t + 2 < count; t += 3) {
    for (let k = 0; k < 3; k++) {
      const v = index[t + k]!
      cx += positions[v * 3]!
      cy += positions[v * 3 + 1]!
      cz += positions[v * 3 + 2]!
      n++
    }
  }
  if (n === 0) return 0
  cx /= n
  cy /= n
  cz /= n

  let vol = 0
  for (let t = 0; t + 2 < count; t += 3) {
    const a = index[t]!
    const b = index[t + 1]!
    const c = index[t + 2]!
    const ax = positions[a * 3]! - cx
    const ay = positions[a * 3 + 1]! - cy
    const az = positions[a * 3 + 2]! - cz
    const bx = positions[b * 3]! - cx
    const by = positions[b * 3 + 1]! - cy
    const bz = positions[b * 3 + 2]! - cz
    const gx = positions[c * 3]! - cx
    const gy = positions[c * 3 + 1]! - cy
    const gz = positions[c * 3 + 2]! - cz
    vol += ax * (by * gz - bz * gy) + ay * (bz * gx - bx * gz) + az * (bx * gy - by * gx)
  }
  // m³ to mm³.
  return (vol / 6) * 1e9
}
