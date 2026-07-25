import { Container, Graphics, Text } from 'pixi.js'
import { worldToScreen } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import type { Vec2 } from '../physics/vec2'

/**
 * The drag-to-launch overlay: an aim line and a power meter.
 *
 * `from` and `to` are **world** coordinates — the surface point the shot leaves
 * from, and wherever the pointer currently is — so the line stays locked to the
 * planet while the camera pans or zooms underneath it. Everything else here is
 * screen-space furniture that must not change size with zoom.
 *
 * `power` is the fraction of the level's maximum launch speed, and `valid` says
 * whether releasing right now would produce a legal shot. Both come from
 * `sim/launch.ts`; this module only draws them.
 */
export type AimOverlay = {
  from: Vec2
  to: Vec2
  /** 0..1 fraction of the level's maximum launch speed. */
  power: number
  valid: boolean
}

const BAR_WIDTH = 118
const BAR_HEIGHT = 5
const BAR_OFFSET = 26
const MARGIN = 20

const LABEL_FONT = ['ui-monospace', 'SF Mono', 'JetBrains Mono', 'Menlo', 'Consolas', 'monospace']

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

/** A straight line broken into dashes, as disconnected subpaths. */
function dashedLine(
  g: Graphics,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  dash: number,
  gap: number,
): void {
  const dx = bx - ax
  const dy = by - ay
  const length = Math.hypot(dx, dy)
  if (length < 1) return
  const ux = dx / length
  const uy = dy / length
  const stride = dash + gap
  for (let d = 0; d < length; d += stride) {
    const end = Math.min(d + dash, length)
    g.moveTo(ax + ux * d, ay + uy * d)
    g.lineTo(ax + ux * end, ay + uy * end)
  }
}

export type AimLayer = {
  view: Container
  update(aim: AimOverlay | null, camera: Camera): void
  destroy(): void
}

export function createAim(): AimLayer {
  const view = new Container({ label: 'aim' })
  const g = new Graphics()
  const readout = new Text({
    text: '',
    style: {
      fontFamily: LABEL_FONT,
      fontSize: 10,
      letterSpacing: 1.6,
      fill: PALETTE.hud,
    },
  })
  readout.anchor.set(0.5, 1)
  view.addChild(g, readout)
  view.visible = false

  // Assigning to `style.fill` re-rasterises the label, so only do it on change.
  let lastFill: number = PALETTE.hud

  return {
    view,

    update(aim: AimOverlay | null, camera: Camera): void {
      g.clear()
      if (aim === null) {
        view.visible = false
        readout.text = ''
        return
      }

      const a = worldToScreen(camera, aim.from)
      const b = worldToScreen(camera, aim.to)
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
        view.visible = false
        return
      }

      view.visible = true
      const power = clamp(aim.power, 0, 1)
      // Amber near the top of the range is a warning you are about to spend the
      // whole budget; red means the shot would be rejected outright.
      const color = !aim.valid ? PALETTE.danger : power > 0.93 ? PALETTE.warn : PALETTE.trace

      // Launch point: a ring on the surface, so you can see exactly where the
      // ship leaves from even when the planet is a few pixels across.
      g.circle(a.x, a.y, 5).stroke({ width: 1.2, color, alpha: 0.75 })
      g.circle(a.x, a.y, 1.4).fill({ color, alpha: 0.9 })

      dashedLine(g, a.x, a.y, b.x, b.y, 7, 5)
      g.stroke({ width: 1.4, color, alpha: 0.8, cap: 'round' })

      // Arrowhead at the pointer end, pointing the way the ship will go.
      const dx = b.x - a.x
      const dy = b.y - a.y
      const length = Math.hypot(dx, dy)
      if (length > 14) {
        const ux = dx / length
        const uy = dy / length
        const head = 11
        const spread = 0.42
        const cos = Math.cos(spread)
        const sin = Math.sin(spread)
        const lx = -(ux * cos - uy * sin)
        const ly = -(ux * sin + uy * cos)
        const rx = -(ux * cos + uy * sin)
        const ry = -(-ux * sin + uy * cos)
        g.moveTo(b.x + lx * head, b.y + ly * head)
        g.lineTo(b.x, b.y)
        g.lineTo(b.x + rx * head, b.y + ry * head)
        g.stroke({ width: 1.4, color, alpha: 0.9, cap: 'round', join: 'round' })
      }

      // Power meter, parked below the pointer and kept inside the viewport.
      const barX = clamp(b.x - BAR_WIDTH / 2, MARGIN, Math.max(MARGIN, camera.viewW - BAR_WIDTH - MARGIN))
      const barY = clamp(b.y + BAR_OFFSET, MARGIN + 14, Math.max(MARGIN + 14, camera.viewH - MARGIN))

      g.rect(barX, barY, BAR_WIDTH, BAR_HEIGHT).fill({ color: PALETTE.space, alpha: 0.7 })
      g.rect(barX, barY, BAR_WIDTH, BAR_HEIGHT).stroke({
        width: 1,
        color,
        alpha: 0.35,
      })
      if (power > 0) {
        g.rect(barX + 1, barY + 1, (BAR_WIDTH - 2) * power, BAR_HEIGHT - 2).fill({
          color,
          alpha: 0.85,
        })
      }
      // Quarter ticks: a bare bar gives no sense of where "half power" is.
      for (let i = 1; i < 4; i++) {
        const x = barX + (BAR_WIDTH * i) / 4
        g.moveTo(x, barY + BAR_HEIGHT)
        g.lineTo(x, barY + BAR_HEIGHT + 3)
      }
      g.stroke({ width: 1, color, alpha: 0.3 })

      readout.text = `${Math.round(power * 100)}%`
      if (color !== lastFill) {
        readout.style.fill = color
        lastFill = color
      }
      readout.position.set(barX + BAR_WIDTH / 2, barY - 4)
    },

    destroy(): void {
      view.destroy({ children: true })
    },
  }
}
