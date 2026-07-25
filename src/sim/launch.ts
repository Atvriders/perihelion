import * as V from '../physics/vec2'
import type { Vec2 } from '../physics/vec2'

/**
 * Metres of world-space drag per m/s of launch speed, inverted: multiply a drag
 * measured in world metres by this to get a launch speed.
 *
 * One kilometre of dragged world distance buys one metre per second. Because the
 * drag is measured in *world* metres rather than pixels, the mapping is the same
 * whatever the zoom: pulling the aim line out to a fixed fraction of the visible
 * system always means the same fraction of full power, whether you are looking
 * at a moon or at a whole binary star system.
 */
export const SPEED_PER_METRE = 1e-3

/**
 * Hard limit on how far off the surface normal a shot may be aimed: 88 degrees,
 * i.e. two degrees above the local horizon.
 *
 * A launch flatter than this would begin inside the body it is leaving, which is
 * not a shot, it is a crash on step one. Clamping is friendlier than rejecting —
 * a drag that skims the horizon still fires, at the shallowest legal angle.
 */
export const MAX_OFF_NORMAL = (88 * Math.PI) / 180

/**
 * Rotates `dir` (a unit vector) onto the nearest legal side of the horizon.
 *
 * The side is chosen by the sign of `normal x dir`, so a shot aimed below the
 * horizon comes back up on the side it was already leaning towards rather than
 * flipping across the body. A degenerate (zero) normal means there is no surface
 * to clear, and the direction passes through untouched.
 */
function clampToHorizon(dir: Vec2, surfaceNormal: Vec2): Vec2 {
  const n = V.norm(surfaceNormal)
  if (n.x === 0 && n.y === 0) return dir

  // acos of a dot product of unit vectors: the clamp guards float overshoot past +/-1.
  const off = Math.acos(Math.min(1, Math.max(-1, V.dot(dir, n))))
  if (off <= MAX_OFF_NORMAL) return dir

  const side = V.cross(n, dir) < 0 ? -1 : 1
  return V.rot(n, side * MAX_OFF_NORMAL)
}

/**
 * Turns a pointer drag into the launch velocity it commits to.
 *
 * **Frames:** `dragStart` and `dragNow` are *screen* points in pixels, Y down —
 * straight off a pointer event. `surfaceNormal` and the returned velocity are
 * *world* vectors, Y up. The flip between the two happens here, once, so callers
 * never have to think about it.
 *
 * The shot fires opposite the drag — pull back from the launch point and the
 * ship goes the other way, the gesture every slingshot game has taught players
 * to expect. `worldPerPixel` (the reciprocal of the camera's pixels-per-metre)
 * converts the pixel drag into world metres, and `SPEED_PER_METRE` turns that
 * distance into speed.
 *
 * Two clamps, in this order:
 *  1. **Speed** to `maxSpeed`, so a drag off the edge of the screen is exactly
 *     as strong as a drag to the edge of the screen.
 *  2. **Direction** to `MAX_OFF_NORMAL` off the surface normal, so a shot can
 *     never begin inside the body it launched from.
 *
 * Clamping direction after magnitude means the power reading never changes when
 * the aim is corrected — the meter answers "how hard", the arc answers "where".
 *
 * `power` is the fraction of full power actually committed, in 0..1, for the
 * aim overlay's meter.
 */
export function launchVectorFromDrag(
  dragStart: Vec2,
  dragNow: Vec2,
  worldPerPixel: number,
  maxSpeed: number,
  surfaceNormal: Vec2,
): { velocity: Vec2; power: number } {
  const gain = worldPerPixel * SPEED_PER_METRE
  const raw = V.vec((dragStart.x - dragNow.x) * gain, -(dragStart.y - dragNow.y) * gain)

  const rawSpeed = V.len(raw)
  // The negated comparisons also swallow NaN, which is what a pointer event can
  // hand over mid-gesture on some browsers; a NaN velocity would poison the run.
  if (!(rawSpeed > 0) || !(maxSpeed > 0)) return { velocity: V.ZERO, power: 0 }

  const speed = Math.min(rawSpeed, maxSpeed)
  const dir = clampToHorizon(V.scale(raw, 1 / rawSpeed), surfaceNormal)

  return { velocity: V.scale(dir, speed), power: Math.min(1, speed / maxSpeed) }
}

/**
 * The surface angle a world-space point sits at, in the body's own frame.
 *
 * The exact inverse of `rails.surfacePoint`: feed it a point picked off the
 * planet's disc and it names the spot to launch from, in the coordinates a
 * level's pad arc and recorded solution are written in.
 */
export function surfaceAngleFromPoint(point: Vec2, bodyPos: Vec2): number {
  return V.angle(V.sub(point, bodyPos))
}
