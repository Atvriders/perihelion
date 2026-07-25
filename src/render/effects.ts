import { Graphics } from 'pixi.js'
import { worldToScreen } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import type { Vec2 } from '../physics/vec2'

/**
 * Impact and arrival effects: a short spray of sparks and one expanding ring.
 *
 * Deliberately small. Three rules keep it that way:
 *
 * 1. A fixed pool of {@link MAX_PARTICLES}. A burst never allocates; it takes
 *    the stalest slots. Nothing here can grow without bound however long a
 *    session runs.
 * 2. Stepped by **frame count**, never by a wall clock. The renderer reads no
 *    clock anywhere in this project, and effects are not the place to start.
 * 3. Off entirely under `prefers-reduced-motion` — `burst()` becomes a no-op and
 *    anything in flight is cleared.
 *
 * Particles are anchored to a world point but drift in screen pixels: the burst
 * stays glued to the crater while the camera follows the ship, and a zoom part
 * way through does not fling the sparks across the screen.
 */

const MAX_PARTICLES = 64
const MAX_RINGS = 4

/** Per-frame velocity damping. */
const DRAG = 0.93

export type BurstKind = 'land' | 'crash' | 'gate'

type Particle = {
  active: boolean
  origin: Vec2
  ox: number
  oy: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  color: number
}

type Ring = {
  active: boolean
  origin: Vec2
  life: number
  maxLife: number
  from: number
  to: number
  color: number
  width: number
}

type BurstSpec = {
  count: number
  life: number
  minSpeed: number
  maxSpeed: number
  /** Screen-space bias added to every particle's velocity; -y is up. */
  biasY: number
  /** Particles start this far out from the impact point, in pixels. */
  ringStart: number
  size: number
  colors: readonly number[]
  ring: { from: number; to: number; life: number; width: number }
}

const SPECS: Record<BurstKind, BurstSpec> = {
  land: {
    count: 14,
    life: 36,
    minSpeed: 0.5,
    maxSpeed: 1.5,
    biasY: -0.35,
    ringStart: 0,
    size: 1.8,
    colors: [PALETTE.pad, PALETTE.star],
    ring: { from: 4, to: 26, life: 26, width: 1.4 },
  },
  crash: {
    count: 22,
    life: 30,
    minSpeed: 1.1,
    maxSpeed: 3.6,
    biasY: 0,
    ringStart: 0,
    size: 2.2,
    colors: [PALETTE.danger, PALETTE.warn, PALETTE.trail],
    ring: { from: 4, to: 46, life: 24, width: 2 },
  },
  gate: {
    count: 16,
    life: 32,
    minSpeed: 0.9,
    maxSpeed: 2.2,
    biasY: 0,
    ringStart: 7,
    size: 1.7,
    colors: [PALETTE.gate, PALETTE.star],
    ring: { from: 6, to: 54, life: 28, width: 1.6 },
  },
}

/** The same seeded LCG the starfield uses: deterministic, and not `Math.random`. */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export type EffectsLayer = {
  view: Graphics
  burst(kind: BurstKind, at: Vec2): void
  update(camera: Camera): void
  setReducedMotion(reduced: boolean): void
  destroy(): void
}

export function createEffects(): EffectsLayer {
  const view = new Graphics({ label: 'effects' })
  const rnd = lcg(0x1f123bb5)

  const particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    active: false,
    origin: { x: 0, y: 0 },
    ox: 0,
    oy: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 1,
    size: 1,
    color: PALETTE.star,
  }))
  const rings: Ring[] = Array.from({ length: MAX_RINGS }, () => ({
    active: false,
    origin: { x: 0, y: 0 },
    life: 0,
    maxLife: 1,
    from: 0,
    to: 0,
    color: PALETTE.star,
    width: 1,
  }))

  let reducedMotion = false
  let cursor = 0

  /** Next slot: a free one if there is one, otherwise the one used longest ago. */
  function takeParticle(): Particle {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = particles[(cursor + i) % MAX_PARTICLES]
      if (p !== undefined && !p.active) {
        cursor = (cursor + i + 1) % MAX_PARTICLES
        return p
      }
    }
    const p = particles[cursor] as Particle
    cursor = (cursor + 1) % MAX_PARTICLES
    return p
  }

  function takeRing(): Ring {
    let oldest = rings[0] as Ring
    for (const r of rings) {
      if (!r.active) return r
      if (r.life < oldest.life) oldest = r
    }
    return oldest
  }

  function clearAll(): void {
    for (const p of particles) p.active = false
    for (const r of rings) r.active = false
    view.clear()
  }

  return {
    view,

    burst(kind: BurstKind, at: Vec2): void {
      if (reducedMotion) return
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return
      const spec = SPECS[kind]

      for (let i = 0; i < spec.count; i++) {
        const p = takeParticle()
        const angle = rnd() * Math.PI * 2
        const speed = spec.minSpeed + rnd() * (spec.maxSpeed - spec.minSpeed)
        const colour = spec.colors[Math.floor(rnd() * spec.colors.length) % spec.colors.length]
        p.active = true
        p.origin = at
        p.ox = Math.cos(angle) * spec.ringStart
        p.oy = Math.sin(angle) * spec.ringStart
        p.vx = Math.cos(angle) * speed
        p.vy = Math.sin(angle) * speed + spec.biasY
        p.maxLife = spec.life * (0.7 + 0.6 * rnd())
        p.life = p.maxLife
        p.size = spec.size * (0.6 + 0.8 * rnd())
        p.color = colour ?? PALETTE.star
      }

      const ring = takeRing()
      ring.active = true
      ring.origin = at
      ring.maxLife = spec.ring.life
      ring.life = spec.ring.life
      ring.from = spec.ring.from
      ring.to = spec.ring.to
      ring.color = spec.colors[0] ?? PALETTE.star
      ring.width = spec.ring.width
    },

    update(camera: Camera): void {
      view.clear()
      if (reducedMotion) return

      for (const p of particles) {
        if (!p.active) continue
        p.life -= 1
        if (p.life <= 0) {
          p.active = false
          continue
        }
        p.ox += p.vx
        p.oy += p.vy
        p.vx *= DRAG
        p.vy *= DRAG

        const anchor = worldToScreen(camera, p.origin)
        if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) continue
        const fade = p.life / p.maxLife
        const alpha = fade * fade
        view
          .circle(anchor.x + p.ox, anchor.y + p.oy, p.size * (0.45 + 0.55 * fade))
          .fill({ color: p.color, alpha })
      }

      for (const r of rings) {
        if (!r.active) continue
        r.life -= 1
        if (r.life <= 0) {
          r.active = false
          continue
        }
        const anchor = worldToScreen(camera, r.origin)
        if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) continue
        // Ease out, so the ring leaps away from the impact and then settles.
        const t = 1 - r.life / r.maxLife
        const eased = 1 - (1 - t) * (1 - t)
        view.circle(anchor.x, anchor.y, r.from + (r.to - r.from) * eased).stroke({
          width: r.width,
          color: r.color,
          alpha: 0.55 * (1 - t),
        })
      }
    },

    setReducedMotion(reduced: boolean): void {
      reducedMotion = reduced
      if (reduced) clearAll()
    },

    destroy(): void {
      clearAll()
      view.destroy()
    },
  }
}
