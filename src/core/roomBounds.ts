/**
 * Where the walls go in the augmented room.
 *
 * There is a hard boundary on the lattice — `core.setBounds` — and in the room
 * it exists for one reason only: an object shoved hard enough would otherwise
 * leave for infinity, and there is no gravity out there to bring it back. It is
 * a backstop, not a container. The player must never be able to feel it, because
 * a wall you can feel but cannot see reads as the object being stuck on
 * something: "в кадре оно постоянно к чему-то привязано".
 *
 * It shipped as a constant, `setBounds(-Infinity, 0.32, 0.32)`, and a constant
 * cannot do this job — the wall's position has to be read against the LENS, and
 * the lens is not a constant:
 *
 *     lens                       half-frame   wall at 320 mm
 *     45 deg at 0.5 m (414 mm)     207 mm     155 % of it — outside, unfeelable
 *     68.5 deg at 0.6 m (817 mm)   408 mm      78 % of it — INSIDE THE PICTURE
 *
 * The second row is the lens `claude/youthful-curran-b92d31` measured against
 * the owner's own recordings, and it turns a wall that was safely off-screen
 * into one standing in the middle of the shot. The vertical is worse than it
 * looks, too: half-height is half-width divided by the viewport aspect, so a
 * square window at the new lens puts the ceiling at 408 mm as well, and a
 * portrait one puts it past 700.
 *
 * So the bound is derived, every time the viewport changes shape, and it is
 * derived from the camera itself rather than from a copy of the lens constants
 * — `render3d/scene.ts` owns those, and a duplicate here would be a second
 * source of truth that goes stale silently.
 */

/** Half-extents of the visible frame at the object's plane, metres. */
export interface HalfFrame {
  halfW: number
  halfH: number
}

/**
 * The frame a perspective camera sees at the plane it is looking at.
 *
 * @param fovDeg   vertical field of view, as three.js stores it
 * @param aspect   viewport width / height
 * @param distance camera to the object's plane, metres
 */
export function halfFrameAt(fovDeg: number, aspect: number, distance: number): HalfFrame {
  const halfH = Math.tan((fovDeg * Math.PI) / 360) * Math.abs(distance)
  return { halfH, halfW: halfH * Math.max(aspect, 0.001) }
}

/**
 * How far out the walls must stand to be unfeelable, metres.
 *
 * Beyond the larger half-extent by a whole stick length, because the bound
 * clamps NODES: the object has only fully left the picture once its NEAREST
 * node is past the frame edge, and its far node is up to a body-length beyond
 * that. Using the length rather than the half-diagonal (62.5 mm on this shape)
 * is a deliberate over-estimate — the cost of a wall that is too far away is
 * nothing, since `RECALL_DISTANCE` at 160 mm brings a lost object back long
 * before anything reaches it, and the cost of one too close is the report this
 * exists to prevent.
 */
export function roomBoundM(frame: HalfFrame, stickLengthM: number): number {
  return Math.max(frame.halfW, frame.halfH) + stickLengthM
}
