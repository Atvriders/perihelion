import { Application, Container, Graphics } from 'pixi.js'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import { createStarfield } from './starfield'
import { createBodies } from './bodies'
import { createTrajectory } from './trajectory'
import { createShip } from './ship'
import { createAim } from './aim'
import type { AimOverlay } from './aim'
import { createEffects } from './effects'
import type { BurstKind } from './effects'
import type { Vec2 } from '../physics/vec2'
import type { LevelDef } from '../levels/schema'
import type { WorldSnapshot } from '../sim/world'

export type { AimOverlay } from './aim'
export type { BurstKind } from './effects'

/**
 * The renderer.
 *
 * One rule governs this whole directory: **the stage draws, it never decides.**
 * Every number that reaches a draw call comes from `camera.ts`, from the
 * predictor, or from a `WorldSnapshot`. Nothing here mutates simulation state,
 * nothing here reads a clock, and nothing here would change the outcome of a
 * shot if it were deleted. That is why these modules carry no unit tests: there
 * is no logic in them to test, and keeping it that way is the point.
 *
 * Pixi's own ticker is left stopped. `main.ts` owns the frame loop, so the scene
 * graph is updated and presented exactly once per game frame — no second rAF
 * quietly re-rendering an identical scene.
 *
 * Layer order, bottom to top:
 *
 * ```
 *   backdrop     a soft central lift, so the void is not a flat black rectangle
 *   starfield    three parallax layers, seeded, never scaled
 *   bodies       shaded discs and atmospheres
 *   marks        limbs, landing pads, gates, altitude floors, labels
 *   trail        where the ship has actually been
 *   forecast     where it is going — the same integrator, drawn ahead
 *   ship         the dart
 *   aim          drag line and power meter
 *   effects      sparks and rings
 * ```
 */
export type Stage = {
  app: Application

  /** Resize to a CSS-pixel viewport. Device pixel ratio is handled internally. */
  resize(w: number, h: number): void

  /**
   * Draw one frame.
   *
   * `forecast` is the predicted path in world metres, `aim` the drag overlay (or
   * null when not aiming). `level` is optional: pass it here or via
   * {@link Stage.setLevel} — either way the stage needs it to know where the
   * landing pad, the gate or the altitude floor belongs, since a `WorldSnapshot`
   * carries the world but not the objective.
   */
  draw(
    snap: WorldSnapshot,
    camera: Camera,
    forecast: readonly Vec2[],
    aim: AimOverlay | null,
    level?: LevelDef | null,
  ): void

  /** Tell the stage which level's objective marks to draw. */
  setLevel(level: LevelDef | null): void

  /** Fire a particle burst at a world point. */
  burst(kind: BurstKind, at: Vec2): void

  /** Honour `prefers-reduced-motion`: no particles, no pulsing, no rotation. */
  setReducedMotion(reduced: boolean): void

  destroy(): void
}

/** Pixels per device pixel. Falls back to 1 where the global is absent. */
function pixelRatio(): number {
  const dpr = globalThis.devicePixelRatio
  return typeof dpr === 'number' && dpr > 0 ? Math.min(dpr, 2) : 1
}

/** Concentric discs in the backdrop wash. */
const WASH_STEPS = 18

/**
 * A wide, very soft lift centred on the viewport.
 *
 * Deep space is not evenly lit, and a perfectly uniform background reads as a
 * flat panel rather than as distance. Two shades of navy and nothing else — the
 * restraint is the aesthetic. Built from stacked translucent discs rather than a
 * gradient texture, and only repainted on resize.
 */
function paintBackdrop(g: Graphics, w: number, h: number): void {
  g.clear()
  if (w <= 0 || h <= 0) return
  const cx = w / 2
  const cy = h * 0.46
  const maxRadius = Math.hypot(w, h) * 0.62
  for (let i = 0; i < WASH_STEPS; i++) {
    const t = i / (WASH_STEPS - 1)
    g.circle(cx, cy, maxRadius * (1 - 0.94 * t)).fill({
      color: PALETTE.spaceEdge,
      alpha: 0.028,
    })
  }
}

export async function createStage(canvas: HTMLCanvasElement): Promise<Stage> {
  const app = new Application()
  await app.init({
    canvas,
    background: PALETTE.space,
    antialias: true,
    resolution: pixelRatio(),
    autoDensity: true,
    autoStart: false,
    powerPreference: 'high-performance',
  })
  app.ticker.stop()

  const backdrop = new Graphics({ label: 'backdrop' })
  const starfield = createStarfield()
  const bodies = createBodies()
  const trajectory = createTrajectory()
  const ship = createShip()
  const aimLayer = createAim()
  const effects = createEffects()

  const world = new Container({ label: 'world' })
  world.addChild(
    starfield.view,
    bodies.discs,
    bodies.marks,
    trajectory.trail,
    trajectory.forecast,
    ship.view,
    aimLayer.view,
    effects.view,
  )
  app.stage.addChild(backdrop, world)

  let level: LevelDef | null = null
  let reducedMotion = false
  let frame = 0

  // `screen` is CSS pixels; `renderer.width` counts device pixels, which would
  // paint the wash at twice the size on a retina display.
  paintBackdrop(backdrop, app.screen.width, app.screen.height)

  return {
    app,

    resize(w: number, h: number): void {
      if (!(w > 0) || !(h > 0)) return
      app.renderer.resize(w, h)
      paintBackdrop(backdrop, w, h)
    },

    draw(
      snap: WorldSnapshot,
      camera: Camera,
      forecast: readonly Vec2[],
      aim: AimOverlay | null,
      levelOverride?: LevelDef | null,
    ): void {
      if (levelOverride !== undefined) level = levelOverride
      frame += 1

      starfield.update(camera)
      bodies.update(snap, camera, level, frame, reducedMotion)
      trajectory.update(snap.trail, forecast, camera)
      ship.update(snap, camera)
      aimLayer.update(aim, camera)
      effects.update(camera)

      app.render()
    },

    setLevel(next: LevelDef | null): void {
      level = next
    },

    burst(kind: BurstKind, at: Vec2): void {
      effects.burst(kind, at)
    },

    setReducedMotion(reduced: boolean): void {
      reducedMotion = reduced
      effects.setReducedMotion(reduced)
    },

    destroy(): void {
      starfield.destroy()
      bodies.destroy()
      trajectory.destroy()
      ship.destroy()
      aimLayer.destroy()
      effects.destroy()
      backdrop.destroy()
      app.stage.removeChildren()
      app.destroy({ removeView: false }, { children: true })
    },
  }
}
