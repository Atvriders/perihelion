/**
 * Where the explore-mode target marker should be drawn.
 *
 * The screen position is computed by `main.ts`, which owns the camera; the
 * component only draws. Keeping the type here rather than inside the component
 * lets both sides name the same shape instead of relying on two structural
 * definitions staying in step.
 */
export type NavMarkerState = {
  /** Target position in CSS pixels, already through `camera.worldToScreen`. */
  screen: { x: number; y: number }
  /** Whether that point falls inside the viewport. False pins it to the edge. */
  onScreen: boolean
  /** The target body's name. */
  label: string
  /** Distance to the target's surface, m. */
  distance: number
}
