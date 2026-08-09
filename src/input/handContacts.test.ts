import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three'
import { describe, expect, it } from 'vitest'
import type { Fingertip, HandState, InputFrame } from '../core/types'
import { HandContactMapper } from './handContacts'

/**
 * The object stands in for the butter: a box 115 x 37 x 30 mm at the origin,
 * seen by the shipped camera rig.
 */
function makeScene() {
  const target = new Mesh(new BoxGeometry(0.115, 0.037, 0.03), new MeshBasicMaterial())
  target.updateMatrixWorld(true)
  const camera = new PerspectiveCamera(16, 16 / 9, 0.05, 5)
  camera.position.set(0, 0, 0.33)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  return { target, camera }
}

function tip(x: number, y: number, f: number): Fingertip {
  return { x, y, vx: 0, vy: 0, press: 0, radius: 0.05, handIndex: 0, fingerIndex: f }
}

/** One hand whose thumb and index sit `gap` apart vertically, centred on the object. */
function handWithGap(gap: number): InputFrame {
  const fingertips = [
    tip(0, gap / 2, 0),
    tip(0, -gap / 2, 1),
    tip(0, -gap / 2, 2),
    tip(0.5, 0.5, 3),
    tip(0.5, 0.6, 4),
  ]
  const hand: HandState = {
    index: 0,
    handedness: 'Right',
    points: new Float32Array(42),
    world: new Float32Array(63),
    fingertips,
    pinch: 0,
    grabbing: false,
    press: 0,
    confidence: 1,
  }
  return { hands: [hand], fingertips, tracking: true, source: 'camera' }
}

describe('HandContactMapper — the caliper', () => {
  const ASPECT = 16 / 9

  it('does nothing when the hand is open wider than the object', () => {
    // THE regression. Press used to be the apparent closure of the whole hand,
    // so merely holding an open palm up near the camera dented the butter —
    // "even just open palms already bend it somehow". An open hand must be
    // inert however close to the lens it is.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    const wide = mapper.map(handWithGap(1.4), camera, target, ASPECT)
    expect(wide.contacts).toHaveLength(0)
  })

  it('squeezes once the fingers close past the object width', () => {
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    const closed = mapper.map(handWithGap(0.05), camera, target, ASPECT)
    expect(closed.contacts.length).toBeGreaterThan(0)
  })

  it('squeezes harder the further the fingers close', () => {
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()

    const depthAt = (gap: number): number => {
      mapper.map(handWithGap(gap), camera, target, ASPECT)
      let d = 0
      for (const c of mapper.cursors) if (c.squeeze > d) d = c.squeeze
      return d
    }
    // The object is 37 mm tall and the visible half-height at this rig is
    // 46.4 mm, so a stage gap of 0.80 is exactly its width. Just inside that is
    // a light squeeze; well inside is a hard one. Closing much further than this
    // saturates the depth clamp, which is correct — at that point you have
    // crushed it flat.
    const light = depthAt(0.72)
    const hard = depthAt(0.45)
    expect(hard).toBeGreaterThan(light)
    expect(light).toBeGreaterThan(0)
  })

  it('reports a cursor for every tracked fingertip pair, squeezing or not', () => {
    // The markers are how the player sees where their fingers are ON the
    // object, so they must exist while hovering — not only once contact starts,
    // which would leave them aiming at nothing.
    const { target, camera } = makeScene()
    const mapper = new HandContactMapper()
    mapper.map(handWithGap(1.4), camera, target, ASPECT)
    expect(mapper.cursors.length).toBeGreaterThan(0)
    for (const c of mapper.cursors) expect(c.squeeze).toBe(0)
  })
})
