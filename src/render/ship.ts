import { Container, Graphics } from 'pixi.js'
import { worldToScreen } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import type { WorldSnapshot } from '../sim/world'

/**
 * The ship.
 *
 * A dart, drawn once and thereafter only moved and turned. Its size is fixed in
 * *screen* pixels: at the scales this game works at, a ship drawn to scale would
 * be a fraction of a pixel across on every level, and the one thing the player
 * must never lose track of is where they are.
 *
 * It has no thrust and no attitude control, so orientation is honest cosmetics:
 * the nose points along the velocity vector, which is the direction you are
 * actually going. When velocity is zero the last heading is kept rather than
 * snapping to +x.
 */

/** Distance from the ship's centre to its nose, in CSS pixels. */
const SHIP_PX = 9

export type ShipLayer = {
  view: Container
  update(snap: WorldSnapshot, camera: Camera): void
  destroy(): void
}

export function createShip(): ShipLayer {
  const view = new Container({ label: 'ship' })

  // Just enough glow to separate a nine-pixel dart from a starfield — any more
  // and it reads as a body of its own.
  const halo = new Graphics()
  halo.circle(0, 0, 1.55).fill({ color: PALETTE.trace, alpha: 0.055 })
  halo.circle(0, 0, 1.05).fill({ color: PALETTE.trace, alpha: 0.075 })

  const hull = new Graphics()
  hull
    .poly([1, 0, -0.7, 0.62, -0.42, 0, -0.7, -0.62], true)
    .fill({ color: PALETTE.ship, alpha: 0.95 })
    .stroke({ width: 1.1 / SHIP_PX, color: PALETTE.trace, alpha: 0.85, join: 'round' })

  view.addChild(halo, hull)
  view.scale.set(SHIP_PX)
  view.visible = false

  let heading = 0

  return {
    view,

    update(snap: WorldSnapshot, camera: Camera): void {
      const ship = snap.ship
      if (ship === null) {
        view.visible = false
        return
      }

      const p = worldToScreen(camera, ship.pos)
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        view.visible = false
        return
      }

      // Screen-Y is flipped relative to world-Y, so a world heading of +theta is
      // a screen rotation of -theta.
      if (ship.vel.x !== 0 || ship.vel.y !== 0) {
        heading = Math.atan2(-ship.vel.y, ship.vel.x)
      }

      view.visible = true
      view.position.set(p.x, p.y)
      view.rotation = heading
      view.tint =
        snap.phase === 'lost'
          ? PALETTE.danger
          : snap.phase === 'won'
            ? PALETTE.pad
            : PALETTE.ship
    },

    destroy(): void {
      view.destroy({ children: true })
    },
  }
}
