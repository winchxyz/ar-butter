import { describe, expect, it } from 'vitest'
import { CHOCOLATE, HARD_WAX } from '../materials/presets'
import { faceIndex, findArrises, Shell } from './shell'
import { DEFAULT_STICK } from './stickGeometry'

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function makeShell(shardCount = 150, coating = HARD_WAX) {
  return new Shell({
    shape: DEFAULT_STICK,
    coating,
    shardCount,
    random: seeded(12345),
  })
}

describe('SurfaceChart', () => {
  it('measures a circumference consistent with the cross-section', () => {
    const shell = makeShell(40)
    const a = DEFAULT_STICK.halfHeight
    const b = DEFAULT_STICK.halfDepth
    // A rounded rectangle must sit between its inscribed ellipse (Ramanujan)
    // and its bounding rectangle. Deriving both from the shape means this keeps
    // testing something when the proportions are retuned, instead of pinning a
    // literal that has to be edited every time.
    const ellipse = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)))
    const rectangle = 4 * (a + b)
    expect(shell.chart.circumference).toBeGreaterThan(ellipse)
    expect(shell.chart.circumference).toBeLessThan(rectangle)
  })

  it('round-trips v through arc length across the seam', () => {
    const { chart } = makeShell(20)
    for (const v of [0, 0.1, 0.25, 0.5, 0.75, 0.99]) {
      expect(chart.vOfS(chart.sOfV(v))).toBeCloseTo(v, 4)
    }
  })

  it('round-trips u through axial arc length', () => {
    const { chart } = makeShell(20)
    for (const u of [0.02, 0.25, 0.5, 0.75, 0.98]) {
      expect(chart.uOfA(chart.aOfU(u))).toBeCloseTo(u, 3)
    }
  })

  it('is monotonic in both parameters', () => {
    const { chart } = makeShell(20)
    let prev = -1
    for (let i = 0; i <= 64; i++) {
      const s = chart.sOfV(i / 64)
      expect(s).toBeGreaterThan(prev)
      prev = s
    }
  })
})

describe('Shell generation', () => {
  it('produces close to the requested number of shards', () => {
    const shell = makeShell(150)
    expect(shell.shards.length).toBeGreaterThan(130)
    expect(shell.shards.length).toBeLessThanOrEqual(150)
  })

  it('lands shard sizes in the reference plate band (8-30 mm)', () => {
    // Reference footage shows coarse plates of 8-30 mm. Below ~6 mm the object
    // reads as mosaic or sand; 1.5-4 mm is the craze scale, which must be shader
    // work rather than geometry.
    const shell = makeShell(150)
    const spans = shell.shards.map((s) => Math.sqrt(s.areaMm2)).sort((a, b) => a - b)
    const p50 = spans[Math.floor(spans.length / 2)]!
    expect(p50).toBeGreaterThan(7)
    expect(p50).toBeLessThan(20)
  })

  it('keeps shard sizes reasonably uniform thanks to the arc-length chart', () => {
    // Tessellating in raw uv gives a >3x spread because the circumferential
    // metric swings by ~67x around the superellipse corners.
    const shell = makeShell(150)
    const spans = shell.shards.map((s) => Math.sqrt(s.areaMm2)).sort((a, b) => a - b)
    const lo = spans[Math.floor(spans.length * 0.05)]!
    const hi = spans[Math.floor(spans.length * 0.95)]!
    expect(hi / lo).toBeLessThan(2.6)
  })

  it('gives every shard real geometry with all three face types', () => {
    const shell = makeShell(60)
    for (const shard of shell.shards) {
      const pos = shard.geometry.getAttribute('position')
      const face = shard.geometry.getAttribute('aFace')
      expect(pos.count).toBeGreaterThan(12)
      expect(shard.geometry.getIndex()!.count).toBeGreaterThan(18)

      const seen = new Set<number>()
      for (let i = 0; i < face.count; i++) seen.add(face.getX(i))
      // 0 = outer cap, 1 = inner cap, 2 = side wall. The walls are what make a
      // broken edge read as thick rather than as paper.
      expect(seen.has(0)).toBe(true)
      expect(seen.has(1)).toBe(true)
      expect(seen.has(2)).toBe(true)
    }
  })

  it('emits geometry in each shard\'s own rest frame, centred near the origin', () => {
    // Required for BatchedMesh rotation and for Rapier's centre of mass.
    const shell = makeShell(60)
    for (const shard of shell.shards) {
      const s = shard.geometry.boundingSphere!
      expect(s.center.length()).toBeLessThan(0.012)
      expect(s.radius).toBeLessThan(0.020)
    }
  })

  it('gives shards a thickness matching the coating', () => {
    // Local +Z is the surface normal, so extent along it is thickness PLUS the
    // sagitta of whatever surface curvature the shard spans. A plate sitting on
    // a flat face has almost no sagitta, so the flattest shard isolates the
    // thickness; one straddling a corner arris legitimately measures several mm.
    // At the shipping count. Fewer, larger plates legitimately wrap more
    // curvature — a 17 mm shard at the tapered end genuinely folds over the end
    // edge, the way poured wax does.
    const shell = makeShell(150, HARD_WAX)
    const extents = shell.shards.map((shard) => {
      const pos = shard.geometry.getAttribute('position')
      let minZ = Infinity
      let maxZ = -Infinity
      for (let i = 0; i < pos.count; i++) {
        minZ = Math.min(minZ, pos.getZ(i))
        maxZ = Math.max(maxZ, pos.getZ(i))
      }
      return (maxZ - minZ) * 1000
    })
    const flattest = Math.min(...extents)
    expect(flattest).toBeGreaterThan(HARD_WAX.thicknessMm * 0.7)
    expect(flattest).toBeLessThan(HARD_WAX.thicknessMm * 2.0)

    // Median is thickness plus the sagitta of a ~11 mm plate on a 13.75 mm
    // radius. A wildly larger figure would mean the rest frame or the surface
    // normal had gone wrong somewhere.
    const sorted = [...extents].sort((a, b) => a - b)
    expect(sorted[Math.floor(sorted.length / 2)]!).toBeLessThan(3.5)
    expect(Math.max(...extents)).toBeLessThan(8)
  })
})

describe('Shell bond graph', () => {
  it('has a mean degree near the Voronoi expectation of six', () => {
    const shell = makeShell(150)
    const mean = (shell.bonds.length * 2) / shell.shards.length
    expect(mean).toBeGreaterThan(4.5)
    expect(mean).toBeLessThan(7.5)
  })

  it('leaves no shard isolated', () => {
    const shell = makeShell(150)
    for (let i = 0; i < shell.shards.length; i++) {
      expect(shell.bondsOf(i).length).toBeGreaterThan(0)
    }
  })

  it('bonds across the circumferential seam', () => {
    // Without the periodic (tripled-seed) Voronoi, the seam is a line of
    // malformed shards running the length of the stick.
    const shell = makeShell(150)
    let crossing = 0
    for (const b of shell.bonds) {
      const A = shell.shards[b.a]!
      const B = shell.shards[b.b]!
      const dv = Math.abs(A.v - B.v)
      if (dv > 0.5) crossing++
    }
    expect(crossing).toBeGreaterThan(3)
  })

  it('never bonds a shard to itself and never duplicates a bond', () => {
    const shell = makeShell(150)
    const seen = new Set<string>()
    for (const b of shell.bonds) {
      expect(b.a).not.toBe(b.b)
      const key = b.a < b.b ? `${b.a}-${b.b}` : `${b.b}-${b.a}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
    }
  })

  it('finds the corner arrises where they actually are', () => {
    // They were not where the code said. The shipped rule discounted bonds near
    // v = 0, 0.25, 0.5, 0.75 — measured off `surfaceNormal`, those are the
    // FLAT-FACE CENTRES, turning at 0.20-0.29 rad/turn, while the real corners
    // turn at 10.41. So for the whole life of the project the rule weakened the
    // middle of each flat and left every corner at full strength.
    const seams = findArrises(DEFAULT_STICK)
    expect(seams).toHaveLength(4)
    const want = [0.1387, 0.3594, 0.6387, 0.8594]
    for (let i = 0; i < 4; i++) expect(seams[i]!).toBeCloseTo(want[i]!, 3)
  })

  it('skips the rule entirely on a section with no corners', () => {
    // cornerExponent 2 is an ellipse: the turn rate is smooth all the way round
    // and there is no arris to find. Reading four peaks out of numerical noise
    // would weaken an arbitrary quarter of the bonds, so the scan returns
    // nothing and the rule stands down.
    expect(findArrises({ ...DEFAULT_STICK, cornerExponent: 2 })).toHaveLength(0)
  })

  it('weakens bonds along the corner arrises', () => {
    // Cracks in the reference run along mould lines and edges rather than
    // wandering; affinity is what buys that causality cheaply.
    //
    // Selected BY GEOMETRY, and that is the whole point of the rewrite. This
    // test used to select `b.affinity < 1` and then assert those bonds had
    // lower thresholds — which is true by construction, since `threshold` is
    // multiplied by `affinity`. It could not fail, and it did not: measured on
    // the shipped build the median threshold of a bond genuinely crossing a
    // corner divided by one that does not was 1.029 at N=90 and 1.086 at N=150.
    // The corners were the strongest part of the shell and the test said fine.
    const seams = findArrises(DEFAULT_STICK)
    const med = (xs: number[]): number => {
      const s = [...xs].sort((a, b) => a - b)
      return s[Math.floor(s.length / 2)]!
    }
    for (const n of [90, 150, 300]) {
      const shell = makeShell(n)
      const face = (i: number): number => faceIndex(shell.shards[i]!.v, seams)
      const crossing = shell.bonds.filter((b) => face(b.a) !== face(b.b))
      const flat = shell.bonds.filter((b) => face(b.a) === face(b.b))
      expect(crossing.length).toBeGreaterThan(0)
      expect(med(crossing.map((b) => b.threshold)) / med(flat.map((b) => b.threshold))).toBeLessThan(
        0.5,
      )
    }
  })

  it('conserves the mean strength while redistributing it', () => {
    // The arris fix must be a REDISTRIBUTION, not a weakening. Every constant in
    // shellSim.ts and presets.ts was calibrated against a shell whose mean
    // affinity was 0.905, so if correcting which bonds are weak also dropped
    // that mean, epsFail and the fatigue floor would silently need retuning.
    // The interior multiplier is derived per shell from the crossing fraction
    // for exactly this reason.
    for (const n of [90, 150, 300]) {
      const shell = makeShell(n)
      const mean = shell.bonds.reduce((s, b) => s + b.affinity, 0) / shell.bonds.length
      expect(mean).toBeCloseTo(0.905, 3)
    }
  })

  it('scales shard count with the coating flake size', () => {
    // Chocolate throws far larger slabs than wax, so it needs fewer, bigger
    // plates for the same object.
    const wax = makeShell(150, HARD_WAX)
    const choc = makeShell(90, CHOCOLATE)
    const span = (s: Shell) => {
      const v = s.shards.map((x) => Math.sqrt(x.areaMm2)).sort((a, b) => a - b)
      return v[Math.floor(v.length / 2)]!
    }
    expect(span(choc)).toBeGreaterThan(span(wax))
  })
})
