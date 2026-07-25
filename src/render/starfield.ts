import { Container, Graphics, GraphicsContext } from 'pixi.js'
import { worldToScreen } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'

/**
 * Three parallax star layers.
 *
 * The stars are generated once from a fixed seeded LCG — never `Math.random()` —
 * so the sky is the same sky on every load, on every machine. Two reasons that
 * matters: a screenshot of level 7 looks like level 7 tomorrow, and nothing in
 * this project is allowed to be non-reproducible without a reason.
 *
 * The layers translate with the camera but never scale: stars are infinitely
 * far away, so zoom must not move them. Each layer is one `GraphicsContext`
 * holding a tile of dots, instanced across a grid of `Graphics` that share that
 * context — so a whole sky costs one geometry upload, and panning is a couple of
 * transform writes per frame.
 */

/** Golden-ratio constant, used purely as a fixed LCG seed. */
const SEED = 0x9e3779b9

/** Edge length of the repeating star tile, in CSS pixels. */
const TILE = 1024

type LayerSpec = {
  /** Stars per tile. */
  count: number
  /** Fraction of the camera's screen-space motion this layer follows. */
  depth: number
  minRadius: number
  maxRadius: number
  /** Peak alpha; individual stars land somewhere below it. */
  alpha: number
}

/** Far, faint and dense at the back; near, brighter and sparse at the front. */
const LAYERS: readonly LayerSpec[] = [
  { count: 130, depth: 0.06, minRadius: 0.45, maxRadius: 0.9, alpha: 0.34 },
  { count: 70, depth: 0.15, minRadius: 0.6, maxRadius: 1.3, alpha: 0.5 },
  { count: 30, depth: 0.3, minRadius: 0.9, maxRadius: 1.8, alpha: 0.78 },
]

/** Numerical Recipes LCG. Deterministic, seeded, and good enough for dots. */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** Positive modulo — `%` alone leaves a negative result for a negative input. */
function wrap(v: number, m: number): number {
  return ((v % m) + m) % m
}

function buildTile(spec: LayerSpec, rnd: () => number): GraphicsContext {
  const ctx = new GraphicsContext()
  for (let i = 0; i < spec.count; i++) {
    const x = rnd() * TILE
    const y = rnd() * TILE
    const r = spec.minRadius + rnd() * (spec.maxRadius - spec.minRadius)
    const a = spec.alpha * (0.4 + 0.6 * rnd())
    // The brightest few get a soft halo, which is what stops a field of hard
    // dots from reading as noise.
    if (r > spec.maxRadius * 0.85) {
      ctx.circle(x, y, r * 3.4).fill({ color: PALETTE.star, alpha: a * 0.09 })
    }
    ctx.circle(x, y, r).fill({ color: PALETTE.star, alpha: a })
  }
  return ctx
}

type Layer = {
  spec: LayerSpec
  view: Container
  context: GraphicsContext
  cols: number
  rows: number
}

export type Starfield = {
  /** Add this to the stage. Bottom of the stack, above the backdrop. */
  view: Container
  update(camera: Camera): void
  destroy(): void
}

export function createStarfield(): Starfield {
  const view = new Container({ label: 'starfield' })
  const rnd = lcg(SEED)

  const layers: Layer[] = LAYERS.map((spec) => {
    const layer: Layer = {
      spec,
      view: new Container(),
      context: buildTile(spec, rnd),
      cols: 0,
      rows: 0,
    }
    view.addChild(layer.view)
    return layer
  })

  /** Grow (or shrink) the instance grid so it always covers the viewport. */
  function tileTo(layer: Layer, cols: number, rows: number): void {
    if (layer.cols === cols && layer.rows === rows) return
    layer.view.removeChildren().forEach((c) => c.destroy())
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const g = new Graphics({ context: layer.context })
        g.position.set(i * TILE, j * TILE)
        layer.view.addChild(g)
      }
    }
    layer.cols = cols
    layer.rows = rows
  }

  return {
    view,

    update(camera: Camera): void {
      // Screen position of the world origin tells us how far the camera has
      // travelled in pixels; scaling that by depth is the whole parallax effect.
      const origin = worldToScreen(camera, { x: 0, y: 0 })
      const driftX = origin.x - camera.viewW / 2
      const driftY = origin.y - camera.viewH / 2
      const cols = Math.ceil(Math.max(0, camera.viewW) / TILE) + 1
      const rows = Math.ceil(Math.max(0, camera.viewH) / TILE) + 1

      for (const layer of layers) {
        tileTo(layer, cols, rows)
        const dx = driftX * layer.spec.depth
        const dy = driftY * layer.spec.depth
        // A camera parked 10^11 metres out produces a finite but astronomical
        // offset; wrapping into one tile keeps the transform sane either way.
        layer.view.position.set(
          Number.isFinite(dx) ? wrap(dx, TILE) - TILE : -TILE,
          Number.isFinite(dy) ? wrap(dy, TILE) - TILE : -TILE,
        )
      }
    },

    destroy(): void {
      view.destroy({ children: true })
      for (const layer of layers) layer.context.destroy()
    },
  }
}
