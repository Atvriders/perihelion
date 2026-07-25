import { Container, Graphics, Text } from 'pixi.js'
import { worldToScreen } from './camera'
import type { Camera } from './camera'
import { PALETTE } from './palette'
import type { Body, BodySnapshot } from '../physics/types'
import type { Vec2 } from '../physics/vec2'
import type { LevelDef } from '../levels/schema'
import type { WorldSnapshot } from '../sim/world'

/**
 * Worlds, and the marks drawn on them.
 *
 * Two containers come out of here because they belong at different depths: the
 * shaded discs sit near the bottom of the stack, and the objective marks (pad
 * arc, gate ring, altitude floor) sit above them but below the trajectory.
 *
 * Each disc is built **once** at a unit radius and thereafter only moved and
 * scaled. That is what keeps the shading affordable: a body is thirty-odd
 * stacked translucent circles standing in for a radial falloff — which is what
 * makes a planet read as a sphere rather than as a sticker — and rebuilding that
 * every frame at every zoom level would not be. Everything with a
 * screen-constant line width (limbs, pad arcs, dashed rings) lives in the flat
 * overlay `Graphics` instead, which is cleared and redrawn each frame.
 */

/** Radius, in local units, every disc is drawn at before scaling. */
const UNIT = 128

/** Screen radius below which a body would vanish; it is drawn this big instead. */
const MIN_SCREEN_RADIUS = 1.6

/** Screen radius beyond which arcs stop being tessellated at full size. */
const MAX_SCREEN_RADIUS = 20000

/**
 * Below this screen radius a body is marked rather than merely drawn.
 *
 * A world a few pixels across is, on its own, a dot the same size and colour
 * weight as the starfield behind it. Across a cluster spanning 5e11 m almost
 * every world is in that state almost all the time, so anything under the
 * threshold also gets a fixed-size ring in its own colour: honest about where
 * the body actually is, but unmistakably a world rather than a background star.
 */
const FAR_MARK_THRESHOLD = 3.5

/** Radius of that ring, in screen pixels, whatever the distance. */
const FAR_MARK_RADIUS = 6

const LABEL_FONT = ['ui-monospace', 'SF Mono', 'JetBrains Mono', 'Menlo', 'Consolas', 'monospace']

const TAU = Math.PI * 2

/**
 * One light direction for the whole system, from the upper left in *screen*
 * space. Consistency is what makes a row of discs read as a solar system rather
 * than as a palette.
 */
const LIGHT_X = -0.62
const LIGHT_Y = -0.55

/** Stacked translucent discs standing in for a radial gradient. */
const LIT_STEPS = 24
const HIGHLIGHT_STEPS = 10

/** How close each lit disc comes to touching the lit limb. 1 = exactly tangent. */
const LIT_TANGENT = 0.8

/** Stacked translucent discs standing in for an atmospheric falloff. */
const ATMOSPHERE_STEPS = 16
/** Top of the atmosphere shell, as a multiple of the body radius. */
const ATMOSPHERE_HEIGHT = 1.34

/**
 * Move a colour toward white (`amount > 0`) or toward the navy of deep space
 * (`amount < 0`).
 *
 * Shadows go navy rather than black on purpose: a body whose dark limb fades
 * into the background colour sits *in* the scene, where one that fades to black
 * punches a hole in it.
 */
function shade(color: number, amount: number): number {
  const t = Math.min(1, Math.abs(amount))
  const tr = amount >= 0 ? 255 : (PALETTE.space >> 16) & 0xff
  const tg = amount >= 0 ? 255 : (PALETTE.space >> 8) & 0xff
  const tb = amount >= 0 ? 255 : PALETTE.space & 0xff
  const r = Math.round(((color >> 16) & 0xff) * (1 - t) + tr * t)
  const g = Math.round(((color >> 8) & 0xff) * (1 - t) + tg * t)
  const b = Math.round((color & 0xff) * (1 - t) + tb * t)
  return (r << 16) | (g << 8) | b
}

/** A dashed circle, as a set of disconnected arc subpaths. Stroke it yourself. */
function dashedRing(
  g: Graphics,
  cx: number,
  cy: number,
  r: number,
  dashes: number,
  duty: number,
  rotation: number,
): void {
  const step = TAU / dashes
  for (let i = 0; i < dashes; i++) {
    const a0 = rotation + i * step
    const a1 = a0 + step * duty
    // Without the moveTo, each arc would be joined to the previous one by a
    // chord across the circle.
    g.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r)
    g.arc(cx, cy, r, a0, a1)
  }
}

/** A radial tick pointing out from a circle's centre, between two radii. */
function radialTick(
  g: Graphics,
  cx: number,
  cy: number,
  angle: number,
  r0: number,
  r1: number,
): void {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  g.moveTo(cx + c * r0, cy + s * r0)
  g.lineTo(cx + c * r1, cy + s * r1)
}

/**
 * World angles run counter-clockwise from +x with +y up; screen angles run
 * clockwise from +x with +y down. Every arc drawn on a body has to cross that
 * boundary, and this is the crossing.
 */
const toScreenAngle = (worldAngle: number): number => -worldAngle

function buildDisc(body: Body): Container {
  const view = new Container({ label: body.id })
  const base = body.color

  // Atmosphere: filled discs from the outside in, each barely there. Where more
  // of them overlap — close to the surface — the glow builds up, and it thins to
  // nothing at the top of the shell. Concentric *strokes* would be cheaper, but
  // a stroke has one alpha across its width, and four of them stacked read as
  // tree rings rather than as air.
  if (body.atmosphere !== undefined && body.atmosphere > 0) {
    const strength = Math.min(1, body.atmosphere)
    const halo = new Graphics()
    const tint = shade(base, 0.26)
    for (let i = 0; i < ATMOSPHERE_STEPS; i++) {
      const t = i / (ATMOSPHERE_STEPS - 1)
      const r = UNIT * (ATMOSPHERE_HEIGHT - (ATMOSPHERE_HEIGHT - 1) * t)
      halo.circle(0, 0, r).fill({ color: tint, alpha: 0.04 * strength })
    }
    view.addChild(halo)
  }

  const disc = new Graphics()

  // The night side, laid down first as a flat base.
  disc.circle(0, 0, UNIT).fill({ color: shade(base, -0.66) })

  // Then the lit hemisphere, built by stacking translucent discs that shrink as
  // they walk toward the light. Where many overlap the base colour saturates;
  // where few do it stays night — a smooth terminator made of nothing but
  // geometry. A real radial gradient would look the same and cost a texture
  // upload, a canvas-2D context and a dependency on the platform having one.
  //
  // Each disc is offset to *nearly* the internal tangent (`LIT_TANGENT`) rather
  // than by a fixed fraction of the radius. The difference matters: offsetting
  // by a fixed amount leaves every layer short of the lit limb, which rings the
  // whole body in shadow and reads as a vignetted ball instead of a lit sphere.
  for (let i = 0; i < LIT_STEPS; i++) {
    const t = i / (LIT_STEPS - 1)
    const r = UNIT * (1 - 0.75 * t)
    const offset = (UNIT - r) * LIT_TANGENT
    disc
      .circle(LIGHT_X * offset, LIGHT_Y * offset, r)
      .fill({ color: shade(base, 0.04), alpha: 0.09 })
  }

  // A soft highlight where the light actually lands.
  for (let i = 0; i < HIGHLIGHT_STEPS; i++) {
    const t = i / (HIGHLIGHT_STEPS - 1)
    const r = UNIT * (0.42 - 0.34 * t)
    const offset = (UNIT - r) * 0.72
    disc
      .circle(LIGHT_X * offset, LIGHT_Y * offset, r)
      .fill({ color: shade(base, 0.5), alpha: 0.05 })
  }

  view.addChild(disc)

  return view
}

export type BodiesLayer = {
  /** Shaded discs. Goes below the trajectory. */
  discs: Container
  /** Limbs, pads, gates, altitude floors and labels. Goes above the discs. */
  marks: Container
  update(
    snap: WorldSnapshot,
    camera: Camera,
    level: LevelDef | null,
    frame: number,
    reducedMotion: boolean,
  ): void
  destroy(): void
}

export function createBodies(): BodiesLayer {
  const discs = new Container({ label: 'bodies' })
  const marks = new Container({ label: 'marks' })
  const overlay = new Graphics()
  const labels = new Container()
  marks.addChild(overlay, labels)

  const discOf = new Map<string, Container>()
  const labelOf = new Map<string, Text>()

  function viewFor(body: Body): Container {
    const existing = discOf.get(body.id)
    if (existing !== undefined) return existing
    const built = buildDisc(body)
    discOf.set(body.id, built)
    discs.addChild(built)
    return built
  }

  function labelFor(body: Body): Text {
    const existing = labelOf.get(body.id)
    if (existing !== undefined) return existing
    const text = new Text({
      text: body.name.toUpperCase(),
      style: {
        fontFamily: LABEL_FONT,
        fontSize: 10,
        letterSpacing: 1.8,
        fill: PALETTE.hud,
      },
    })
    text.anchor.set(0.5, 0)
    text.alpha = 0.5
    labelOf.set(body.id, text)
    labels.addChild(text)
    return text
  }

  /** Drop the views for bodies that are no longer in the world (level change). */
  function prune(present: ReadonlySet<string>): void {
    for (const [id, view] of discOf) {
      if (present.has(id)) continue
      view.destroy({ children: true })
      discOf.delete(id)
    }
    for (const [id, text] of labelOf) {
      if (present.has(id)) continue
      text.destroy()
      labelOf.delete(id)
    }
  }

  function screenRadius(body: BodySnapshot, camera: Camera): number {
    const r = body.body.radius * camera.scale
    return Number.isFinite(r) ? Math.max(MIN_SCREEN_RADIUS, r) : MIN_SCREEN_RADIUS
  }

  function visible(p: Vec2, radius: number, camera: Camera): boolean {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false
    const halfDiagonal = Math.hypot(camera.viewW, camera.viewH) / 2
    const fromCentre = Math.hypot(p.x - camera.viewW / 2, p.y - camera.viewH / 2)
    return fromCentre - radius <= halfDiagonal + 96
  }

  function find(snap: WorldSnapshot, id: string): BodySnapshot | null {
    for (const b of snap.bodies) if (b.id === id) return b
    return null
  }

  function drawObjective(
    snap: WorldSnapshot,
    camera: Camera,
    level: LevelDef,
    frame: number,
    reducedMotion: boolean,
  ): void {
    const objective = level.objective
    const pulse = reducedMotion ? 1 : 0.86 + 0.14 * Math.sin(frame * 0.055)
    const spin = reducedMotion ? 0 : frame * 0.0035

    if (objective.kind === 'land') {
      const target = find(snap, objective.bodyId)
      if (target === null) return
      const p = worldToScreen(camera, target.pos)
      const r = Math.min(screenRadius(target, camera), MAX_SCREEN_RADIUS)
      if (!visible(p, r, camera)) return

      // The pad turns red the moment the approach stops being survivable, which
      // is the single most useful thing the renderer can tell a player.
      const hot = snap.phase === 'flying' && snap.relSpeed > objective.landSpeedLimit
      const color = hot ? PALETTE.padFail : PALETTE.pad
      const width = Math.max(2.5, Math.min(9, r * 0.07))
      const arcRadius = r + width * 0.5

      const centre = toScreenAngle(objective.padCenter)
      const half = objective.padHalfWidth
      const from = centre - half
      const to = centre + half

      overlay.moveTo(p.x + Math.cos(from) * arcRadius, p.y + Math.sin(from) * arcRadius)
      overlay.arc(p.x, p.y, arcRadius, from, to)
      overlay.stroke({ width, color, alpha: 0.9 * pulse, cap: 'butt' })

      // Edge posts and a centre sight, so the arc reads as a *place* to aim at.
      const post = Math.max(6, width * 1.6)
      radialTick(overlay, p.x, p.y, from, arcRadius, arcRadius + post)
      radialTick(overlay, p.x, p.y, to, arcRadius, arcRadius + post)
      overlay.stroke({ width: 1.25, color, alpha: 0.55 * pulse })

      radialTick(overlay, p.x, p.y, centre, arcRadius + post * 0.4, arcRadius + post * 1.9)
      overlay.stroke({ width: 1, color, alpha: 0.3 * pulse })
      return
    }

    if (objective.kind === 'orbit') {
      if (objective.minAltitude <= 0) return
      const target = find(snap, objective.bodyId)
      if (target === null) return
      const p = worldToScreen(camera, target.pos)
      const floor = Math.min(
        (target.body.radius + objective.minAltitude) * camera.scale,
        MAX_SCREEN_RADIUS,
      )
      if (!Number.isFinite(floor) || floor < 4 || !visible(p, floor, camera)) return

      dashedRing(overlay, p.x, p.y, floor, 96, 0.45, spin)
      overlay.stroke({ width: 1, color: PALETTE.warn, alpha: 0.3 })
      return
    }

    const centre = worldToScreen(camera, { x: objective.x, y: objective.y })
    const r = Math.min(objective.radius * camera.scale, MAX_SCREEN_RADIUS)
    if (!Number.isFinite(r) || !visible(centre, r, camera)) return

    const ring = Math.max(6, r)
    dashedRing(overlay, centre.x, centre.y, ring, 32, 0.5, spin)
    overlay.stroke({ width: 2, color: PALETTE.gate, alpha: 0.85 * pulse })
    overlay.circle(centre.x, centre.y, ring).stroke({
      width: 1,
      color: PALETTE.gate,
      alpha: 0.16,
    })
    for (let i = 0; i < 4; i++) {
      radialTick(overlay, centre.x, centre.y, spin + (i * Math.PI) / 2, ring * 0.82, ring * 0.94)
    }
    overlay.stroke({ width: 1, color: PALETTE.gate, alpha: 0.4 })
    overlay.circle(centre.x, centre.y, 2).fill({ color: PALETTE.gate, alpha: 0.7 })
  }

  return {
    discs,
    marks,

    update(
      snap: WorldSnapshot,
      camera: Camera,
      level: LevelDef | null,
      frame: number,
      reducedMotion: boolean,
    ): void {
      overlay.clear()
      const present = new Set<string>()

      for (const b of snap.bodies) {
        present.add(b.id)
        const view = viewFor(b.body)
        const label = labelFor(b.body)
        const p = worldToScreen(camera, b.pos)
        const r = screenRadius(b, camera)

        if (!visible(p, r, camera)) {
          view.visible = false
          label.visible = false
          continue
        }

        view.visible = true
        view.position.set(p.x, p.y)
        view.scale.set(r / UNIT)

        const limb = Math.min(r, MAX_SCREEN_RADIUS)
        overlay.circle(p.x, p.y, limb).stroke({
          width: 1,
          color: shade(b.body.color, 0.5),
          alpha: 0.3,
        })

        if (r <= FAR_MARK_THRESHOLD) {
          overlay.circle(p.x, p.y, FAR_MARK_RADIUS).stroke({
            width: 1,
            color: b.body.color,
            alpha: 0.55,
          })
        }

        // Once a world fills the screen its name is noise, not information.
        const tooClose = r > Math.max(camera.viewW, camera.viewH) * 0.75
        label.visible = !tooClose && r > 3
        if (label.visible) label.position.set(p.x, p.y + r + 9)
      }

      prune(present)
      if (level !== null) drawObjective(snap, camera, level, frame, reducedMotion)
    },

    destroy(): void {
      discs.destroy({ children: true })
      marks.destroy({ children: true })
      discOf.clear()
      labelOf.clear()
    },
  }
}
