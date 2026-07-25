import type { Vec2 } from '../physics/vec2'

/**
 * The view onto the world.
 *
 * Pure math only — this module never imports `pixi.js` and never touches the
 * DOM, so every transform below is unit-testable in plain Node.
 *
 * `scale` is **pixels per metre**. Screen space is the usual canvas convention
 * (origin top-left, +Y down); world space is the usual orbital-diagram
 * convention (+Y up). The transform flips Y between the two.
 */
export type Camera = {
  /** World point rendered at the centre of the viewport, metres. */
  center: Vec2
  /** Pixels per metre. Always > 0. */
  scale: number
  /** Viewport width, pixels. */
  viewW: number
  /** Viewport height, pixels. */
  viewH: number
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

/** World metres -> screen pixels. Positive world-Y renders *up* the screen. */
export function worldToScreen(c: Camera, p: Vec2): Vec2 {
  return {
    x: (p.x - c.center.x) * c.scale + c.viewW / 2,
    y: (c.center.y - p.y) * c.scale + c.viewH / 2,
  }
}

/** Screen pixels -> world metres. Exact inverse of {@link worldToScreen}. */
export function screenToWorld(c: Camera, p: Vec2): Vec2 {
  return {
    x: (p.x - c.viewW / 2) / c.scale + c.center.x,
    y: c.center.y - (p.y - c.viewH / 2) / c.scale,
  }
}

/**
 * Zoom by `factor` about `screenPoint`, clamping the resulting scale to
 * `[min, max]`.
 *
 * The world point under the cursor stays under the cursor — including when the
 * scale hits a clamp, because the new centre is solved from the *clamped*
 * scale rather than the requested one.
 */
export function zoomAt(
  c: Camera,
  screenPoint: Vec2,
  factor: number,
  min: number,
  max: number,
): Camera {
  const scale = clamp(c.scale * factor, min, max)
  const anchor = screenToWorld(c, screenPoint)
  return {
    center: {
      x: anchor.x - (screenPoint.x - c.viewW / 2) / scale,
      y: anchor.y + (screenPoint.y - c.viewH / 2) / scale,
    },
    scale,
    viewW: c.viewW,
    viewH: c.viewH,
  }
}

/**
 * Drag the view by a screen-space delta.
 *
 * The world moves *with* the pointer: whatever was under the finger when the
 * drag started is still under it afterwards, so `worldToScreen` of any point
 * shifts by exactly `screenDelta`.
 */
export function panBy(c: Camera, screenDelta: Vec2): Camera {
  return {
    center: {
      x: c.center.x - screenDelta.x / c.scale,
      y: c.center.y + screenDelta.y / c.scale,
    },
    scale: c.scale,
    viewW: c.viewW,
    viewH: c.viewH,
  }
}

/**
 * Ease the centre toward `target` by fraction `lerp` (clamped to 0..1).
 *
 * Frame-count driven by the caller; this function reads no clock, so a replay
 * at any frame rate produces the same camera path.
 */
export function follow(c: Camera, target: Vec2, lerp: number): Camera {
  const k = clamp(lerp, 0, 1)
  return {
    center: {
      x: c.center.x + (target.x - c.center.x) * k,
      y: c.center.y + (target.y - c.center.y) * k,
    },
    scale: c.scale,
    viewW: c.viewW,
    viewH: c.viewH,
  }
}

/** Fallback scale when the bounding box is degenerate (empty or a single point). */
const DEFAULT_SCALE = 1e-6

/**
 * Frame every point inside the viewport with `padding` pixels of margin on all
 * four sides. Fits the tighter axis, so nothing is ever cropped.
 *
 * Degenerate input (no points, or a box with zero extent on both axes) yields a
 * usable camera at {@link DEFAULT_SCALE} rather than `Infinity` or `NaN`.
 */
export function fitBounds(
  points: readonly Vec2[],
  viewW: number,
  viewH: number,
  padding: number,
): Camera {
  if (points.length === 0) {
    return { center: { x: 0, y: 0 }, scale: DEFAULT_SCALE, viewW, viewH }
  }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }

  const spanX = maxX - minX
  const spanY = maxY - minY
  // A padding wider than the viewport would invert the available box; keep at
  // least one pixel to work with instead of producing a negative scale.
  const availW = Math.max(1, viewW - 2 * padding)
  const availH = Math.max(1, viewH - 2 * padding)
  const sx = spanX > 0 ? availW / spanX : Infinity
  const sy = spanY > 0 ? availH / spanY : Infinity
  const fitted = Math.min(sx, sy)

  return {
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    scale: Number.isFinite(fitted) && fitted > 0 ? fitted : DEFAULT_SCALE,
    viewW,
    viewH,
  }
}
