import { Graphics } from 'pixi.js'
import { worldToScreen } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import type { Vec2 } from '../physics/vec2'

/**
 * The two lines that carry the whole game: where you have been, and where you
 * are going.
 *
 * The forecast is not a guess — prediction and flight share one integrator, so
 * this polyline *is* the path. It is drawn as a gradient from bright cyan at the
 * ship to a dim teal at the horizon of the forecast, which reads as depth in
 * time rather than as decoration.
 *
 * Pixi strokes a whole path with one style, so a gradient along a line means
 * chopping it into segments. `CHUNKS` is the compromise: enough for the ramp to
 * look continuous, few enough that a 900-point forecast costs a couple of dozen
 * draw instructions instead of nine hundred.
 */
const CHUNKS = 26

const FORECAST_WIDTH = 1.6
const TRAIL_WIDTH = 1.5

/** Linear blend between two 0xRRGGBB colours. */
function mixColor(a: number, b: number, t: number): number {
  const k = t < 0 ? 0 : t > 1 ? 1 : t
  const r = Math.round(((a >> 16) & 0xff) * (1 - k) + ((b >> 16) & 0xff) * k)
  const g = Math.round(((a >> 8) & 0xff) * (1 - k) + ((b >> 8) & 0xff) * k)
  const bl = Math.round((a & 0xff) * (1 - k) + (b & 0xff) * k)
  return (r << 16) | (g << 8) | bl
}

/**
 * Stroke a polyline in `CHUNKS` pieces, interpolating colour and alpha from the
 * head of the array to its tail.
 *
 * Chunks overlap by one point so the joins are invisible. Non-finite points —
 * possible when a camera is zoomed absurdly far in — break the line rather than
 * poisoning the geometry.
 */
function rampedPolyline(
  g: Graphics,
  points: readonly Vec2[],
  camera: Camera,
  colorHead: number,
  colorTail: number,
  alphaHead: number,
  alphaTail: number,
  width: number,
): void {
  const n = points.length
  if (n < 2) return

  const chunks = Math.min(CHUNKS, n - 1)
  const per = (n - 1) / chunks

  for (let c = 0; c < chunks; c++) {
    const from = Math.round(c * per)
    const to = Math.round((c + 1) * per)
    if (to <= from) continue

    let open = false
    for (let i = from; i <= to; i++) {
      const p = points[i]
      if (p === undefined) continue
      const s = worldToScreen(camera, p)
      if (!Number.isFinite(s.x) || !Number.isFinite(s.y)) {
        open = false
        continue
      }
      if (!open) {
        g.moveTo(s.x, s.y)
        open = true
      } else {
        g.lineTo(s.x, s.y)
      }
    }

    const t = chunks === 1 ? 0 : c / (chunks - 1)
    g.stroke({
      width,
      color: mixColor(colorHead, colorTail, t),
      alpha: alphaHead + (alphaTail - alphaHead) * t,
      cap: 'round',
      join: 'round',
    })
  }
}

export type TrajectoryLayer = {
  /** The flown path. Sits below the forecast. */
  trail: Graphics
  /** The predicted path. Sits above the trail, below the ship. */
  forecast: Graphics
  update(trail: readonly Vec2[], forecast: readonly Vec2[], camera: Camera): void
  destroy(): void
}

export function createTrajectory(): TrajectoryLayer {
  const trail = new Graphics({ label: 'trail' })
  const forecast = new Graphics({ label: 'forecast' })

  return {
    trail,
    forecast,

    update(trailPoints: readonly Vec2[], forecastPoints: readonly Vec2[], camera: Camera): void {
      trail.clear()
      forecast.clear()

      // The trail is stored oldest-first, so the ramp runs the other way: it
      // fades out behind you.
      rampedPolyline(
        trail,
        trailPoints,
        camera,
        PALETTE.trail,
        PALETTE.trail,
        0.08,
        0.72,
        TRAIL_WIDTH,
      )

      rampedPolyline(
        forecast,
        forecastPoints,
        camera,
        PALETTE.trace,
        PALETTE.traceDim,
        0.9,
        0.15,
        FORECAST_WIDTH,
      )

      // A ring at the far end of the forecast: the place this shot ends up.
      const last = forecastPoints[forecastPoints.length - 1]
      if (last !== undefined) {
        const s = worldToScreen(camera, last)
        if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
          forecast.circle(s.x, s.y, 3.5).stroke({
            width: 1,
            color: PALETTE.traceDim,
            alpha: 0.7,
          })
        }
      }
    },

    destroy(): void {
      trail.destroy()
      forecast.destroy()
    },
  }
}
