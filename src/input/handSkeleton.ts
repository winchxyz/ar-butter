/**
 * The hand as a BODY: twenty capsules built from MediaPipe's twenty-one
 * landmarks.
 *
 * Why this exists, in the owner's words after an hour on a real camera: "тут
 * только кончики пальца трекаются, и то очень криво… почему нельзя сделать
 * симуляцию рук, чтобы масло трогали как бы виртуальные руки?" All twenty-one
 * landmarks were being tracked the whole time. What reached the physics was a
 * handful of independent spheres at the fingertips plus, for one gesture, a
 * single sphere on the palm — so a hand was a scatter of points, and a point is
 * the one shape a hand is not.
 *
 * Measured before this file existed, on the owner's own recorded landmarks with
 * the object held under the palm: a hand that opens over the stick and relaxes
 * produced 4 contacts at up to 9.3 mm of imposed indentation on 55 of 60 frames
 * and opened 57 bonds in the first second (414 mm lens); the same sequence at
 * the 817 mm lens that ships produced 0 contacts on 60 of 60. A single flat palm
 * laid on the stick left a footprint 14.4 mm wide at the narrow lens and made no
 * contact at all at the wide one. Either nothing, or a stamp.
 *
 * WHAT IS REAL HERE AND WHAT IS INVENTED — read this before trusting a
 * position out of this file.
 *
 * - REAL: everything in the plane of the screen. The bones' x and y come from
 *   raycasting each landmark's image position onto the object's own depth
 *   plane, which is the one measurement a single RGB camera is genuinely good
 *   at, and it is the same projection `handContacts.ts` has always used for
 *   fingertips.
 * - INVENTED: depth, entirely. Every bone is flattened onto the object's mid-
 *   depth plane, so the hand this file builds has no thickness along the view
 *   axis and a finger really held in FRONT of the butter is modelled as though
 *   it were level with the middle of it. MediaPipe's own landmark z is ignored
 *   on purpose — `handContacts.ts`'s header records why, and the grab refuses
 *   it too. This is the same bargain the caliper already struck when it read
 *   closure on screen as a squeeze, and it is not a full VR hand. It cannot be
 *   one from one camera.
 * - INVENTED: how far in the hand may go. A capsule sits where the landmark is
 *   and is displaced along the gesture's own axis by however much that gesture
 *   asks for. Nothing here decides that; the gestures do, exactly as before.
 *
 * The twenty: fifteen phalanges, three per finger, plus a five-capsule plate
 * across the palm. Against the ten to twelve spheres it replaces that is the
 * same order of cost and a different order of behaviour, because a palm becomes
 * a surface and a finger becomes a rod.
 *
 * Cost, measured on the shipping lattice (425 nodes, 4 substeps, one 120 Hz
 * step): 0.395 ms with no contacts at all, 0.439 with twelve spheres, 0.466
 * with twenty capsules, 0.556 with forty — two hands rolling, which is the
 * worst case this can produce. So the contact stage itself is 0.044 ms before
 * and 0.071 after, and the whole step is 6 % dearer for a hand that has bones.
 * The bounding test in `solveContacts` is what keeps that flat: a node nowhere
 * near a capsule costs three subtractions, exactly as it did for a sphere.
 */
import type { Matrix4, Vector3 } from 'three'
import type { SphereContact } from '../sim3d/core'
import { LM } from './landmarks'

/** Which part of the hand a bone belongs to, because they are not equally fat. */
export type BonePart = 'thumb' | 'finger' | 'palm'

export interface Bone {
  a: number
  b: number
  part: BonePart
}

/**
 * The three phalanges of each finger, thumb first — indexed to match
 * `FINGERTIPS` and therefore `HandState.fingertips`, so a gesture that names
 * finger 2 can ask for finger 2's bones without a second table.
 */
export const FINGER_BONES: ReadonlyArray<ReadonlyArray<Bone>> = [
  [
    { a: LM.THUMB_CMC, b: LM.THUMB_MCP, part: 'thumb' },
    { a: LM.THUMB_MCP, b: LM.THUMB_IP, part: 'thumb' },
    { a: LM.THUMB_IP, b: LM.THUMB_TIP, part: 'thumb' },
  ],
  [
    { a: LM.INDEX_MCP, b: LM.INDEX_PIP, part: 'finger' },
    { a: LM.INDEX_PIP, b: LM.INDEX_DIP, part: 'finger' },
    { a: LM.INDEX_DIP, b: LM.INDEX_TIP, part: 'finger' },
  ],
  [
    { a: LM.MIDDLE_MCP, b: LM.MIDDLE_PIP, part: 'finger' },
    { a: LM.MIDDLE_PIP, b: LM.MIDDLE_DIP, part: 'finger' },
    { a: LM.MIDDLE_DIP, b: LM.MIDDLE_TIP, part: 'finger' },
  ],
  [
    { a: LM.RING_MCP, b: LM.RING_PIP, part: 'finger' },
    { a: LM.RING_PIP, b: LM.RING_DIP, part: 'finger' },
    { a: LM.RING_DIP, b: LM.RING_TIP, part: 'finger' },
  ],
  [
    { a: LM.PINKY_MCP, b: LM.PINKY_PIP, part: 'finger' },
    { a: LM.PINKY_PIP, b: LM.PINKY_DIP, part: 'finger' },
    { a: LM.PINKY_DIP, b: LM.PINKY_TIP, part: 'finger' },
  ],
]

/**
 * The palm, as a plate rather than as a point.
 *
 * Three capsules would leave a hole: the wrist-to-index and wrist-to-pinky
 * edges of the palm triangle are about 80 mm apart at the knuckle end, so at
 * the 16 mm radius below they cover 32 mm of that and the middle of the palm —
 * the part that actually lands on anything — would pass straight through. The
 * wrist-to-middle spar closes it, and the knuckle bar caps the far end.
 *
 * The fifth was found by rendering the thing and looking at it, which is why it
 * is here and not in the list above.
 */
export const PALM_BONES: ReadonlyArray<Bone> = [
  { a: LM.WRIST, b: LM.INDEX_MCP, part: 'palm' },
  { a: LM.WRIST, b: LM.MIDDLE_MCP, part: 'palm' },
  { a: LM.WRIST, b: LM.PINKY_MCP, part: 'palm' },
  { a: LM.INDEX_MCP, b: LM.PINKY_MCP, part: 'palm' },
  // The web of the thumb, and it was found by LOOKING rather than by measuring
  // — `.captures/hand-room-mode.jpg`, four palm spars and the thumb floating
  // clear of all of them with daylight between. The thumb's first joint is not
  // on the plate any other bone reaches, so without this the hand has a hole
  // exactly where a hand grips things.
  { a: LM.WRIST, b: LM.THUMB_CMC, part: 'palm' },
]

export const HAND_BONES: ReadonlyArray<Bone> = [...FINGER_BONES.flat(), ...PALM_BONES]

/**
 * Bone radii as a fraction of the hand's OWN palm length, wrist to middle
 * knuckle.
 *
 * A ratio rather than a length because the hand is projected onto the object's
 * plane, so a hand held further from the lens lands smaller — and a fixed 11 mm
 * fingertip would then be a fat hand at arm's length and a thin one up close.
 * The same argument `handOpenness` makes for dividing by this exact distance.
 *
 * The numbers are ordinary adult anthropometry against a 95 mm palm: a finger
 * is about 20 mm across at the proximal phalanx, a thumb about 25, and a palm
 * about 30 mm thick through the metacarpals. Radii, so half of each. The
 * fingertip figure lands at 10.0 mm against the 11 mm `FINGER_RADIUS` this
 * replaces, which is close enough that the caliper's feel does not move.
 */
export const BONE_RADIUS: Record<BonePart, number> = {
  finger: 0.105,
  thumb: 0.13,
  palm: 0.17,
}

/** A capsule in world space, ready to be handed to the solver. */
export interface Capsule {
  a: Vector3
  b: Vector3
  radius: number
  part: BonePart
}

/**
 * Build capsules from landmarks already projected onto the object's plane.
 *
 * `at(i)` returns the world position of landmark `i`, or null if that landmark
 * could not be projected — which happens at the edge of frame, where the ray
 * misses the plane. A bone with a missing end is dropped rather than guessed.
 */
export function buildCapsules(
  bones: ReadonlyArray<Bone>,
  at: (i: number) => Vector3 | null,
  palmLength: number,
  out: Capsule[] = [],
): Capsule[] {
  for (const bone of bones) {
    const a = at(bone.a)
    if (!a) continue
    const b = at(bone.b)
    if (!b) continue
    out.push({ a, b, radius: BONE_RADIUS[bone.part] * palmLength, part: bone.part })
  }
  return out
}

/**
 * A capsule, displaced along `axis` by `shift`, in the lattice's own frame.
 *
 * The displacement is what a gesture asks for: at shift 0 the capsule's skin
 * sits exactly on the tracked bone, and it advances into the object from there.
 * Rigid, so the finger keeps its shape — scaling each bone by its own radius
 * instead would stretch the finger as it pressed.
 */
export function capsuleContact(
  c: Capsule,
  axis: Vector3,
  shift: number,
  toLattice: Matrix4,
  strength: number,
  balanced: boolean,
  scratch: [Vector3, Vector3],
): SphereContact {
  const a = scratch[0].copy(c.a).addScaledVector(axis, shift).applyMatrix4(toLattice)
  const b = scratch[1].copy(c.b).addScaledVector(axis, shift).applyMatrix4(toLattice)
  return {
    x: a.x,
    y: a.y,
    z: a.z,
    bx: b.x,
    by: b.y,
    bz: b.z,
    radius: c.radius,
    strength,
    balanced,
  }
}
