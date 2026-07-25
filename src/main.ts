import './app.css'

import { mount } from 'svelte'
import { createSubscriber } from 'svelte/reactivity'

import { SIM_DT } from './physics/constants'
import * as V from './physics/vec2'
import type { Vec2 } from './physics/vec2'
import type { BodySnapshot, ShipState } from './physics/types'
import type { Contact } from './physics/collide'
import type { CoastOpts } from './physics/coast'
import type { PredictOpts } from './physics/predict'
import type { ThrustCommand, ThrustLevel } from './physics/thrust'

import { LEVELS, SANDBOX, levelById, nextLevel } from './levels/index'
import type { LevelDef } from './levels/schema'

import { CLUSTER } from './universe'
import type { UniverseDef } from './universe/schema'

import { World } from './sim/world'
import type { WorldSnapshot } from './sim/world'
import { Explorer, LIFTOFF_ALTITUDE } from './sim/explorer'
import type { ExplorerSnapshot } from './sim/explorer'
import { SPEED_PER_METRE, launchVectorFromDrag, surfaceAngleFromPoint } from './sim/launch'
import { starsFor } from './sim/scoring'
import type { LossReason } from './sim/objectives'
import type { SimEvent } from './sim/events'

import { emptyProgress, loadProgress, recordWin, saveProgress } from './state/progress'
import type { Progress } from './state/progress'
import { emptyDiscovery, loadDiscovery, markVisited, saveDiscovery } from './state/discovery'
import type { Discovery } from './state/discovery'

import { fitBounds, follow, panBy, screenToWorld, worldToScreen, zoomAt } from './render/camera'
import type { Camera } from './render/camera'
import { createStage } from './render/stage'
import type { AimOverlay, BurstKind, Stage } from './render/stage'

import { createPredictor } from './workers/predictClient'
import type { PredictorHandle } from './workers/predictClient'

import { createSfx } from './audio/sfx'
import type { SfxCue } from './audio/sfx'

import App from './ui/App.svelte'
import type { NavMarkerState } from './ui/navMarker'
import type { Result } from './ui/result'

/*
 * ─── main.ts ─────────────────────────────────────────────────────────────────
 *
 * The only module that knows about all four layers at once, and the only one
 * that owns a clock. Everything under it is either pure (`physics/`), headless
 * (`sim/`), a drawing surface that decides nothing (`render/`) or a passive view
 * (`ui/`). This file is the wire between them.
 *
 * The frame is a straight line with no back edges:
 *
 *     input -> world.step(substeps) -> events -> snapshot -> draw + HUD
 *
 * The world never reaches out; the renderer never reaches back; the UI is handed
 * one value per frame and answers with intents. Time warp raises the *number* of
 * fixed `SIM_DT` steps taken per frame and changes nothing else, which is why
 * every warp setting flies the identical path — the same path the forecast drew.
 *
 * ─── two modes, one wire ─────────────────────────────────────────────────────
 *
 * `mode` chooses which simulation the frame drives, and it is the only branch in
 * this file that matters:
 *
 *     campaign -> World.step(fixed substeps) -> predict       -> Stage.draw(..)
 *     explore  -> Explorer.step(time budget) -> coastForecast -> Stage.draw(.., null)
 *
 * `Explorer` is a sibling of `World`, not a flag on it, and its snapshot is a
 * superset of `WorldSnapshot` — which is why the renderer, the camera and the
 * pointer gestures below are shared verbatim and nothing in `render/` knows this
 * mode exists. The level is passed as `null` in explore so no pad, gate or
 * altitude floor is drawn over a cluster that has no objective.
 *
 * Everything mode-specific is exactly this: which stepper runs, which forecast is
 * asked for, which keys are live, and how far the camera may zoom. Campaign key
 * bindings are untouched while `mode === 'campaign'`.
 */

/** How near the start body's surface a press must land to count as an aim, in pixels. */
const GRAB_PIXELS = 30

/** Margin around the system when a level is first framed, in pixels. */
const FIT_PADDING = 84

/** How far past the initial framing the camera may zoom out. */
const ZOOM_OUT_LIMIT = 8

/**
 * How far past the initial framing the camera may zoom out in explore mode.
 *
 * Explore is framed on the *whole cluster* rather than on one system, so this
 * multiplies an already enormous view — but the cluster spans ~5e11 m while its
 * smallest moon is 6.5e5 m across, a ratio near a million to one, so no single
 * scale serves both ends and the range has to be generous at both.
 */
const EXPLORE_ZOOM_OUT_LIMIT = 16

/** Zoomed fully in, the start body's radius covers this fraction of the viewport height. */
const ZOOM_IN_BODY_FRACTION = 0.45

/** Fallback zoom-in limit, as a multiple of the fit scale, when no start body is known. */
const ZOOM_IN_FALLBACK = 64

/** Per-frame easing of the follow camera. */
const FOLLOW_LERP = 0.12

/** Wheel zoom is exponential in deltaY; this is the rate. */
const WHEEL_ZOOM_RATE = 0.0015

/** A wheel event measured in lines rather than pixels: roughly this many pixels per line. */
const LINES_TO_PIXELS = 16

/** Hard cap on forecast integration steps, whatever a level's flight limit allows. */
const FORECAST_MAX_STEPS = 40000

/** Re-forecast the shot in flight this often, in frames. Every frame is wasted work. */
const FORECAST_EVERY = 4

const WARP_KEYS: Readonly<Record<string, (1 | 5 | 25 | 100) | undefined>> = {
  '1': 1,
  '2': 5,
  '3': 25,
  '4': 100,
}

/**
 * Explore's own warp ladder, on `1`–`5`.
 *
 * A separate scale rather than a shared one: the campaign's 100x ceiling covers a
 * transfer inside one system, and explore has to cross 2e11 m between stars. The
 * two modes never show each other's numbers.
 */
const EXPLORE_WARP_KEYS: Readonly<Record<string, (1 | 10 | 100 | 1000 | 10000) | undefined>> = {
  '1': 1,
  '2': 10,
  '3': 100,
  '4': 1000,
  '5': 10000,
}

/** The directional thrust keys, lower-cased. WASD is world-space, not ship-relative. */
const THRUST_KEYS: ReadonlySet<string> = new Set(['w', 'a', 's', 'd', 'q', 'e'])

/**
 * The coast forecast's budget.
 *
 * Wider than a campaign forecast's in time (a coast can span a star crossing) and
 * narrower in points, because at cluster scale a 700-point polyline is already
 * finer than the screen can show.
 */
const COAST_OPTS: CoastOpts = { maxSubsteps: 6000, maxPoints: 700 }

/**
 * The smallest world in the cluster, metres — the zoom-in limit is set from it.
 *
 * Read once at module load rather than per frame: the cluster is a static import
 * and cannot change while the game is running.
 */
const SMALLEST_WORLD_RADIUS = CLUSTER.bodies.reduce(
  (smallest, b) => (b.radius > 0 && b.radius < smallest ? b.radius : smallest),
  Infinity,
)

/** Losses that were a collision, and so want the impact sound rather than a warning tone. */
const IMPACT_REASONS: ReadonlySet<LossReason> = new Set<LossReason>(['hard-impact', 'wrong-body'])

// ─── the reactive bridge into Svelte ─────────────────────────────────────────

/**
 * Everything the UI is allowed to see: a plain object, mutated by the frame loop
 * and read through getters on the props handed to `mount()`.
 *
 * Svelte 5 does not re-read a plain props object, so each getter calls
 * `subscribe()` — a `createSubscriber` handle — and the loop calls `notify()`
 * once per frame. That is the entire reactivity story in this file: one signal,
 * pulsed at most once a frame. Runes are unavailable here because this is a
 * `.ts` module rather than a component, and reaching into Svelte's internals to
 * fake them would be worse than one honest subscriber.
 */
type UiState = {
  level: LevelDef | null
  next: LevelDef | null
  snap: WorldSnapshot | null
  warp: 1 | 5 | 25 | 100
  result: Result | null
  progress: Progress
  /**
   * The newest explore frame, or null before the cluster has ever been stepped.
   *
   * Deliberately *not* cleared on leaving explore mode: the main menu reads
   * `visited` off it for the `WORLDS n / 37` card, and the screen the UI shows is
   * the UI's own state, so a frame left standing here is never rendered as a
   * running game.
   */
  explore: ExplorerSnapshot | null
  exploreWarp: 1 | 10 | 100 | 1000 | 10000
  /** Where the target mark goes this frame; null when nothing is targeted. */
  navMarker: NavMarkerState | null
}

const state: UiState = {
  level: null,
  next: null,
  snap: null,
  warp: 1,
  result: null,
  progress: emptyProgress(),
  explore: null,
  exploreWarp: 1,
  navMarker: null,
}

let notify: (() => void) | null = null
const subscribe = createSubscriber((update) => {
  notify = update
})

/** Tell the UI that something it can see has changed. */
function touch(): void {
  if (notify !== null) notify()
}

// ─── session state ───────────────────────────────────────────────────────────

/**
 * Which simulation the frame loop is driving.
 *
 * The campaign and the cluster never run at the same time — one clock, one ship,
 * one camera — so this is a mode, not a pair of parallel sessions.
 */
type Mode = 'campaign' | 'explore'

let mode: Mode = 'campaign'

let stage: Stage | null = null
let predictor: PredictorHandle | null = null
/** The level the worker is currently loaded with; see {@link syncPredictorLevel}. */
let predictorLevel: LevelDef | null = null
/** The universe the worker is currently loaded with; see {@link syncPredictorUniverse}. */
let predictorUniverse: UniverseDef | null = null
let world: World | null = null

/**
 * The cluster session. Built on first use and kept for the lifetime of the page,
 * so leaving explore for the menu and coming back resumes the flight rather than
 * teleporting the ship home.
 */
let explorer: Explorer | null = null

/** The persisted discovery log, folded forward on every `landed` / `discovered`. */
let discovery: Discovery = emptyDiscovery()

/** Keys currently held, lower-cased — only the thrust keys are tracked. */
const held = new Set<string>()

/** The engine setting `T` toggles. Held here because it survives a landing. */
let thrustLevel: ThrustLevel = 'gentle'

let camera: Camera = { center: V.ZERO, scale: 1e-6, viewW: 1, viewH: 1 }
/** The scale the current level was framed at; the zoom-out limit is relative to it. */
let fitScale = 1e-6

let forecast: readonly Vec2[] = []
let paused = false
let following = false
let frame = 0

/** The contact that ended the current shot, kept so the result modal can name it. */
let lastContact: Contact | null = null

const sfx = createSfx()

function play(cue: SfxCue): void {
  sfx.play(cue)
}

// ─── pointer state ───────────────────────────────────────────────────────────

/** Live pointers in canvas-relative CSS pixels. Two of them is a pinch. */
const pointers = new Map<number, Vec2>()

type AimDrag = {
  pointerId: number
  /** Where the press landed, screen pixels — the anchor the drag is measured from. */
  startScreen: Vec2
  currentScreen: Vec2
  /** Where on the start body the shot leaves from, radians in that body's frame. */
  surfaceAngle: number
}

type PanDrag = { pointerId: number; lastScreen: Vec2 }

type Pinch = { dist: number; mid: Vec2 }

let aimDrag: AimDrag | null = null
let panDrag: PanDrag | null = null
let pinch: Pinch | null = null

/** Set when the aim moves; the loop turns it into exactly one forecast request. */
let aimDirty = false

// ─── small helpers ───────────────────────────────────────────────────────────

function requireCanvas(selector: string): HTMLCanvasElement {
  const el = document.querySelector(selector)
  if (!(el instanceof HTMLCanvasElement)) {
    throw new Error(`perihelion: ${selector} is not a <canvas> in this document`)
  }
  return el
}

function requireHost(selector: string): HTMLElement {
  const el = document.querySelector(selector)
  if (!(el instanceof HTMLElement)) {
    throw new Error(`perihelion: ${selector} is missing from this document`)
  }
  return el
}

/** The system's reduced-motion preference, which the player's own setting can only add to. */
function prefersReducedMotion(): boolean {
  const query = globalThis.matchMedia
  if (typeof query !== 'function') return false
  try {
    return query.call(globalThis, '(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function applySettings(): void {
  sfx.setMuted(state.progress.settings.muted)
  stage?.setReducedMotion(state.progress.settings.reducedMotion || prefersReducedMotion())
}

/** A level's forecast budget: its own flight limit, capped so a drag stays cheap. */
function predictOpts(level: LevelDef): PredictOpts {
  return {
    escapeRadius: level.escapeRadius,
    maxSteps: Math.min(FORECAST_MAX_STEPS, Math.max(1, Math.ceil(level.maxFlightSeconds / SIM_DT))),
    sampleEvery: 4,
    maxPoints: 900,
  }
}

/**
 * Make sure the worker is holding the level we are about to ask it about.
 *
 * Idempotent, and safe to call before the worker exists — the level is re-synced
 * on the first forecast request, which covers a player who picks a mission in
 * the moment between the menu appearing and WebGL finishing its handshake.
 * Re-loading a level also raises the client's barrier, so an answer computed
 * against the previous world is dropped rather than drawn.
 */
function syncPredictorLevel(level: LevelDef): void {
  if (predictor === null || predictorLevel === level) return
  predictor.setLevel(level)
  predictorLevel = level
  // One cast of bodies is loaded at a time, and a level has just replaced it.
  predictorUniverse = null
}

/** The explore-mode twin of {@link syncPredictorLevel}: same contract, other world. */
function syncPredictorUniverse(universe: UniverseDef): void {
  if (predictor === null || predictorUniverse === universe) return
  predictor.setUniverse(universe)
  predictorUniverse = universe
  predictorLevel = null
}

function requestForecast(ship: ShipState): void {
  const level = state.level
  if (predictor === null || level === null) return
  syncPredictorLevel(level)
  predictor.request(ship, predictOpts(level))
}

/**
 * Ask for the path the ship would fly if it cut thrust now.
 *
 * The same worker and the same latest-wins coalescing the campaign uses; only the
 * job differs — adaptive-stepped, and terminating on nothing but contact or
 * budget, because explore mode has no escape radius.
 */
function requestCoast(ship: ShipState): void {
  const ex = explorer
  if (predictor === null || ex === null) return
  syncPredictorUniverse(ex.universe)
  predictor.requestCoast(ship, COAST_OPTS)
}

/**
 * Every corner of every body (and of a gate), so the opening shot crops nothing.
 *
 * `level` is null in explore mode, where there is no objective to frame — just
 * thirty-seven worlds and the space between them.
 */
function framingPoints(snap: WorldSnapshot, level: LevelDef | null): Vec2[] {
  const points: Vec2[] = []
  for (const b of snap.bodies) {
    const r = b.body.radius
    points.push(V.vec(b.pos.x - r, b.pos.y - r), V.vec(b.pos.x + r, b.pos.y + r))
  }
  const objective = level?.objective
  if (objective !== undefined && objective.kind === 'gate') {
    const r = objective.radius
    points.push(V.vec(objective.x - r, objective.y - r), V.vec(objective.x + r, objective.y + r))
  }
  return points
}

/** Entering explore, the world you are standing on covers this much of the height. */
const EXPLORE_OPEN_BODY_FRACTION = 0.28

/**
 * The camera explore mode opens with: centred on the world under the ship,
 * scaled so that world is actually a world rather than a sub-pixel dot.
 *
 * Falls back to the cluster framing if the ship somehow starts nowhere — an
 * empty view is a poor greeting, but a broken camera is worse.
 */
function exploreOpeningCamera(snap: ExplorerSnapshot, clusterFit: Camera): Camera {
  const home = snap.bodies.find((b) => b.id === snap.landedOn)
  if (home === undefined || !(home.body.radius > 0)) return clusterFit

  return {
    center: home.pos,
    scale: (camera.viewH * EXPLORE_OPEN_BODY_FRACTION) / home.body.radius,
    viewW: camera.viewW,
    viewH: camera.viewH,
  }
}

/**
 * How far the wheel and the pinch may take the camera.
 *
 * Out: eight times the opening framing, enough to watch an escaping shot leave
 * without losing the system entirely. In: until the start body's radius fills
 * nearly half the viewport, because aiming at a two-pixel disc is not a skill
 * test, it is a nuisance.
 *
 * Explore replaces both ends. Out, because the framing it starts from is already
 * the whole cluster and it still wants room around it; in, because the ship can
 * be standing on any of thirty-seven worlds rather than one known start body, so
 * the limit is set from the *smallest* of them and lets every world be filled.
 */
function zoomLimits(): { min: number; max: number } {
  if (mode === 'explore') {
    const min = fitScale / EXPLORE_ZOOM_OUT_LIMIT
    const max =
      Number.isFinite(SMALLEST_WORLD_RADIUS) && SMALLEST_WORLD_RADIUS > 0
        ? (camera.viewH * ZOOM_IN_BODY_FRACTION) / SMALLEST_WORLD_RADIUS
        : fitScale * ZOOM_IN_FALLBACK
    return { min, max: Math.max(min, max) }
  }

  const min = fitScale / ZOOM_OUT_LIMIT
  const fallback = { min, max: Math.max(min, fitScale * ZOOM_IN_FALLBACK) }

  const level = state.level
  if (level === null) return fallback

  const start = level.bodies.find((b) => b.start === true)
  if (start === undefined || !(start.radius > 0)) return fallback

  return { min, max: Math.max(min, (camera.viewH * ZOOM_IN_BODY_FRACTION) / start.radius) }
}

/** Where the start body is right now, and how big it is. */
function startBodyAt(
  snap: WorldSnapshot,
  level: LevelDef,
): { pos: Vec2; radius: number } | null {
  const start = level.bodies.find((b) => b.start === true)
  if (start === undefined) return null
  for (const s of snap.bodies) {
    if (s.id === start.id) return { pos: s.pos, radius: s.body.radius }
  }
  return null
}

/** The world the ship is currently parked on, resolved in this frame. Null while flying. */
function landedBodyAt(snap: ExplorerSnapshot): BodySnapshot | null {
  const id = snap.landedOn
  if (id === null) return null
  for (const b of snap.bodies) {
    if (b.id === id) return b
  }
  return null
}

/**
 * Where a drag-launch would leave from right now, or null if none can be aimed.
 *
 * The campaign aims off its one start body while the world is `aiming`; explore
 * aims off whichever of thirty-seven worlds the ship happens to be standing on.
 * Both are the same gesture on the same surface, so the pointer handlers below
 * ask this rather than branching on the mode themselves.
 */
function aimAnchor(): { pos: Vec2; radius: number } | null {
  if (mode === 'explore') {
    const snap = state.explore
    if (snap === null || snap.explorePhase !== 'landed') return null
    const under = landedBodyAt(snap)
    return under === null ? null : { pos: under.pos, radius: under.body.radius }
  }

  const level = state.level
  const snap = state.snap
  const current = world
  if (level === null || snap === null || current === null) return null
  if (current.phase !== 'aiming') return null
  return startBodyAt(snap, level)
}

/**
 * Match the camera and the renderer to the window.
 *
 * Called before the UI mounts as well as on every resize, so a level chosen in
 * the first few frames is framed against the real viewport rather than against
 * the 1x1 placeholder the camera starts life with.
 */
function resizeViewport(): void {
  const w = Math.max(1, Math.floor(window.innerWidth))
  const h = Math.max(1, Math.floor(window.innerHeight))
  stage?.resize(w, h)
  camera = { ...camera, viewW: w, viewH: h }
}

/** Canvas-relative CSS pixels — the space every camera transform thinks in. */
function eventPoint(canvas: HTMLCanvasElement, event: PointerEvent | WheelEvent): Vec2 {
  const rect = canvas.getBoundingClientRect()
  return V.vec(event.clientX - rect.left, event.clientY - rect.top)
}

type Aim = { overlay: AimOverlay; velocity: Vec2; surfaceAngle: number }

/**
 * Where the ship would be released from at `surfaceAngle`, and how hard it may be
 * thrown — the two mode-dependent inputs to {@link computeAim}.
 *
 * The campaign asks the world, which owns the answer. Explore reconstructs it
 * from the frame, because `Explorer` exposes departure as an action rather than
 * as a preview; the arithmetic mirrors `Explorer.depart` exactly, so the overlay
 * draws from the point the ship will actually leave.
 */
function aimOrigin(surfaceAngle: number): { from: Vec2; maxSpeed: number } | null {
  if (mode === 'explore') {
    const ex = explorer
    const snap = state.explore
    if (ex === null || snap === null || snap.explorePhase !== 'landed') return null
    const under = landedBodyAt(snap)
    if (under === null) return null
    return {
      from: V.add(under.pos, V.fromAngle(surfaceAngle, under.body.radius + LIFTOFF_ALTITUDE)),
      maxSpeed: ex.universe.maxLaunchSpeed,
    }
  }

  const level = state.level
  if (world === null || level === null) return null
  return { from: world.aimPreviewState(surfaceAngle, V.ZERO).pos, maxSpeed: level.maxLaunchSpeed }
}

/**
 * The drag overlay, and the shot releasing right now would commit to.
 *
 * `to` is the drag *mirrored* through the launch point. A slingshot is pulled
 * backwards, so a line drawn towards the pointer would put the arrowhead at the
 * opposite of where the ship goes. Mirroring keeps the length honest — it is the
 * drag distance, clamped exactly as the speed is — while the arrow tells the
 * truth about direction, including after the horizon clamp has moved it.
 */
function computeAim(): Aim | null {
  const drag = aimDrag
  if (drag === null) return null

  const origin = aimOrigin(drag.surfaceAngle)
  if (origin === null) return null

  const { velocity, power } = launchVectorFromDrag(
    drag.startScreen,
    drag.currentScreen,
    1 / camera.scale,
    origin.maxSpeed,
    V.fromAngle(drag.surfaceAngle),
  )
  const to = V.add(origin.from, V.scale(velocity, 1 / SPEED_PER_METRE))

  return {
    overlay: { from: origin.from, to, power, valid: power > 0 },
    velocity,
    surfaceAngle: drag.surfaceAngle,
  }
}

/**
 * The ship state a drag-launch would begin from, so the forecast can be drawn
 * before the shot is committed. The explore twin of `World.aimPreviewState`.
 *
 * The launch velocity is added to the world's own, exactly as `Explorer.launch`
 * does, so the previewed arc is the arc that will be flown.
 */
function exploreAimState(
  snap: ExplorerSnapshot,
  surfaceAngle: number,
  velocity: Vec2,
): ShipState | null {
  const under = landedBodyAt(snap)
  const ship = snap.ship
  if (under === null || ship === null) return null

  return {
    pos: V.add(under.pos, V.fromAngle(surfaceAngle, under.body.radius + LIFTOFF_ALTITUDE)),
    vel: V.add(under.vel, velocity),
    t: ship.t,
  }
}

// ─── session transitions ─────────────────────────────────────────────────────

function clearShotState(): void {
  aimDrag = null
  panDrag = null
  pinch = null
  aimDirty = false
  pointers.clear()
  forecast = []
  lastContact = null
}

function selectLevel(id: string): void {
  const level = levelById(id)
  if (level === undefined) return

  play('click')
  clearShotState()
  releaseThrustKeys()
  mode = 'campaign'

  world = new World(level)
  const snap = world.snapshot()

  state.level = level
  state.next = nextLevel(id) ?? null
  state.snap = snap
  state.warp = level.timeScaleDefault
  state.result = null

  paused = false
  following = false

  camera = fitBounds(framingPoints(snap, level), camera.viewW, camera.viewH, FIT_PADDING)
  fitScale = camera.scale

  stage?.setLevel(level)
  syncPredictorLevel(level)
  touch()
}

function retry(): void {
  const current = world
  if (current === null) return
  play('click')
  clearShotState()
  paused = false
  current.retry()
  state.result = null
  state.snap = current.snapshot()
  touch()
}

function toNextLevel(): void {
  const next = state.next
  if (next === null) return
  selectLevel(next.id)
}

function returnToMenu(): void {
  clearShotState()
  world = null
  state.level = null
  state.next = null
  state.snap = null
  state.result = null
  paused = false
  stage?.setLevel(null)
  touch()
}

// ─── explore transitions ─────────────────────────────────────────────────────

/**
 * The cluster session, built on first use.
 *
 * Built once per page rather than once per entry, so leaving for the menu and
 * coming back resumes the flight where it was. It is also called at boot, purely
 * so the menu's `WORLDS n / 37` card can read a real discovery count before the
 * player has ever pressed EXPLORE.
 */
function ensureExplorer(): Explorer {
  if (explorer === null) explorer = new Explorer(CLUSTER, discovery.visited)
  return explorer
}

/**
 * Enter explore mode: frame the whole cluster, point the worker at it, and hand
 * the frame loop over to the `Explorer`.
 *
 * The campaign session is dropped rather than suspended — it is one shot at a
 * time and re-selecting the mission rebuilds it — while the explore session is
 * kept, because a flight halfway between two stars is not something to throw
 * away for a trip to the menu.
 */
function enterExplore(): void {
  play('click')
  clearShotState()
  releaseThrustKeys()

  mode = 'explore'
  world = null
  state.level = null
  state.next = null
  state.snap = null
  state.result = null
  state.exploreWarp = 1

  paused = false

  // Follow is ON entering explore, unlike the campaign.
  //
  // A mission frames one system and the ship stays roughly in view whatever the
  // camera does. The cluster spans 5e11 m of mostly nothing, so a single
  // zoom-to-cursor can put the ship a thousand screens away with no landmark to
  // navigate back by. Following costs a player who wants a free camera one
  // keypress; not following costs a lost player their session.
  following = true

  const ex = ensureExplorer()
  const snap = ex.snapshot()
  state.explore = snap

  // The cluster framing sets the zoom-OUT reference, but it is not what we open
  // on. Across 5e11 m a planet is a hundredth of a pixel, so framing the cluster
  // would greet a player standing on a world with an empty starfield. Open on
  // the world under their feet; the cluster is one gesture out.
  const clusterFit = fitBounds(framingPoints(snap, null), camera.viewW, camera.viewH, FIT_PADDING)
  fitScale = clusterFit.scale
  camera = exploreOpeningCamera(snap, clusterFit)

  // Null, emphatically: no pad, no gate, no altitude floor over a cluster that
  // has no objective to draw them for.
  stage?.setLevel(null)
  syncPredictorUniverse(ex.universe)
  touch()
}

/**
 * Leave explore for the menu.
 *
 * `state.explore` survives on purpose — see {@link UiState} — and so does the
 * `Explorer` itself. Nothing needs saving here: the discovery log is written the
 * moment a world is reached, not on the way out.
 */
function exitExplore(): void {
  clearShotState()
  releaseThrustKeys()
  mode = 'campaign'
  paused = false
  following = false
  touch()
}

// ─── events out of the world ─────────────────────────────────────────────────

function burstAt(kind: BurstKind, at: Vec2 | undefined): void {
  if (at === undefined) return
  stage?.burst(kind, at)
}

function onWin(level: LevelDef, attempts: number, dv: number, snap: WorldSnapshot): void {
  const stars = starsFor(level, attempts, dv)
  state.progress = recordWin(state.progress, level.id, stars, attempts, dv)
  saveProgress(state.progress)
  state.result = { kind: 'won', stars, attempts, dv }

  const gate = level.objective.kind === 'gate'
  burstAt(gate ? 'gate' : 'land', lastContact?.point ?? snap.ship?.pos)
  play(gate ? 'gate' : 'land')
  forecast = []
}

function onLoss(reason: LossReason): void {
  state.result = {
    kind: 'lost',
    reason,
    impactSpeed: lastContact?.relSpeed ?? null,
    bodyId: lastContact?.bodyId ?? null,
  }
  burstAt('crash', lastContact?.point)
  play(IMPACT_REASONS.has(reason) ? 'crash' : 'warn')
  forecast = []
}

function routeEvents(events: readonly SimEvent[], level: LevelDef, snap: WorldSnapshot): void {
  for (const event of events) {
    switch (event.type) {
      case 'launched':
        lastContact = null
        state.result = null
        break
      case 'contact':
        // Always arrives before the `won` / `lost` that follows it in the same
        // batch, which is what lets both of those name what was hit.
        lastContact = event.contact
        break
      case 'won':
        onWin(level, event.attempts, event.dv, snap)
        break
      case 'lost':
        onLoss(event.reason)
        break
      case 'reset':
        lastContact = null
        state.result = null
        forecast = []
        break
      case 'landed':
      case 'discovered':
        // Explore-only announcements. `World` cannot raise either — it has no
        // landed state and no discovery log — so reaching here would mean the
        // campaign had grown a mode it does not have. Named rather than left to
        // a default case so that adding a third explore event breaks loudly here
        // instead of being silently swallowed.
        break
    }
  }
}

/**
 * Fan out one frame of explore events.
 *
 * Two of them do real work. `landed` is an *arrival* — a burst, a sound, and the
 * end of the drawn coast — never a failure, whatever the touchdown speed;
 * `discovered` is a world reached for the first time.
 *
 * The discovery log is written on these events and on nothing else. Persisting
 * per frame would mean a `JSON.stringify` and a synchronous `localStorage` write
 * sixty times a second for a list that changes a few dozen times in a session.
 */
function routeExploreEvents(events: readonly SimEvent[], snap: ExplorerSnapshot): void {
  let persist = false

  for (const event of events) {
    switch (event.type) {
      case 'landed':
        // The Explorer parks the ship exactly on the contact point, so this is
        // where the touchdown happened.
        burstAt(event.hard ? 'crash' : 'land', snap.ship?.pos)
        play(event.hard ? 'crash' : 'land')
        forecast = []
        discovery = markVisited(discovery, event.bodyId)
        persist = true
        break
      case 'discovered':
        play('gate')
        discovery = markVisited(discovery, event.bodyId)
        persist = true
        break
      case 'launched':
        // Sounded inside the gesture that caused it — see `commitLaunch` and the
        // `L` binding — because a browser will only start an AudioContext there.
        forecast = []
        break
      case 'contact':
      case 'won':
      case 'lost':
      case 'reset':
        // Campaign-only. `Explorer` raises none of them: nothing in this mode
        // ends, is scored, or is reset.
        break
    }
  }

  if (persist) saveDiscovery(discovery)
}

// ─── the frame ───────────────────────────────────────────────────────────────

/**
 * Fixed steps to take this frame at the given warp.
 *
 * `SIM_DT` is never scaled — only the count is — which is what makes 1x and 100x
 * walk the identical arithmetic and land on a bit-identical path.
 */
function substepsFor(warp: number): number {
  return Math.max(1, Math.round(warp / 60 / SIM_DT))
}

/**
 * The commanded acceleration this frame, read straight off the held keys.
 *
 * `W` is world **+Y**. The camera flips Y on its way to the screen, so mapping
 * `W` to −Y here to "match the screen" would flip it twice and send the ship
 * down. Flipping happens once, in `camera.worldToScreen`, and nowhere else.
 */
function currentCommand(): ThrustCommand {
  let x = 0
  let y = 0
  if (held.has('w')) y += 1
  if (held.has('s')) y -= 1
  if (held.has('d')) x += 1
  if (held.has('a')) x -= 1

  // Q is retrograde, E is prograde; holding both is holding neither.
  const along = (held.has('e') ? 1 : 0) - (held.has('q') ? 1 : 0)

  return {
    direction: V.vec(x, y),
    along: along > 0 ? 1 : along < 0 ? -1 : 0,
    level: thrustLevel,
  }
}

/**
 * Where to draw the target marker this frame, or null when nothing is targeted.
 *
 * The camera lives here, not in the UI, so the world-to-screen conversion is
 * done here and the component is handed a finished answer. `onScreen` is decided
 * against the live viewport rather than the camera's cached size so a marker
 * cannot linger inside a stale rectangle after a resize.
 */
function navMarkerFor(snap: ExplorerSnapshot): NavMarkerState | null {
  const id = snap.targetId
  if (id === null) return null

  const target = snap.bodies.find((b) => b.id === id)
  if (target === undefined) return null

  const screen = worldToScreen(camera, target.pos)
  const onScreen =
    screen.x >= 0 && screen.x <= camera.viewW && screen.y >= 0 && screen.y <= camera.viewH

  return { screen, onScreen, label: target.body.name, distance: snap.targetRange }
}

/**
 * One explore frame.
 *
 * The same straight line as the campaign's, with three substitutions: a time
 * budget instead of a step count, a coast forecast instead of a mission
 * prediction, and `null` where the level would go.
 */
function tickExplore(): void {
  const ex = explorer
  if (ex === null) return

  ex.setCommand(currentCommand())

  // step(0) still drains the events a launch or a lift-off left pending, so
  // pausing defers the simulation without swallowing anything.
  const events = ex.step(paused ? 0 : state.exploreWarp / 60)
  const snap = ex.snapshot()
  state.explore = snap
  state.navMarker = navMarkerFor(snap)
  routeExploreEvents(events, snap)

  const aim = computeAim()

  if (aim !== null && aimDirty) {
    // Coalesced to one request per frame, exactly as the campaign's drag is.
    const preview = exploreAimState(snap, aim.surfaceAngle, aim.velocity)
    if (preview !== null) requestCoast(preview)
    aimDirty = false
  } else if (
    snap.explorePhase === 'flying' &&
    snap.ship !== null &&
    frame % FORECAST_EVERY === 0
  ) {
    requestCoast(snap.ship)
  }

  if (following && snap.ship !== null) camera = follow(camera, snap.ship.pos, FOLLOW_LERP)

  stage?.draw(snap, camera, forecast, aim?.overlay ?? null, null)
  touch()
}

function tick(): void {
  requestAnimationFrame(tick)
  frame += 1

  if (mode === 'explore') {
    tickExplore()
    return
  }

  const current = world
  const level = state.level
  if (current === null || level === null) return

  // step(0) still drains the events a launch or a retry left pending, so pausing
  // defers the simulation without swallowing anything.
  const events = current.step(paused ? 0 : substepsFor(state.warp))
  const snap = current.snapshot()
  state.snap = snap
  routeEvents(events, level, snap)

  const aim = computeAim()

  if (aim !== null && aimDirty) {
    // Coalesced to one request per frame: a drag outruns the forecast, and the
    // client is latest-wins, so anything more is work thrown away.
    requestForecast(current.aimPreviewState(aim.surfaceAngle, aim.velocity))
    aimDirty = false
  } else if (current.phase === 'flying' && snap.ship !== null && frame % FORECAST_EVERY === 0) {
    requestForecast(snap.ship)
  }

  if (following && snap.ship !== null) camera = follow(camera, snap.ship.pos, FOLLOW_LERP)

  stage?.draw(snap, camera, forecast, aim?.overlay ?? null)
  touch()
}

// ─── input ───────────────────────────────────────────────────────────────────

function twoPointers(): { a: Vec2; b: Vec2 } | null {
  const points = [...pointers.values()]
  const a = points[0]
  const b = points[1]
  return a === undefined || b === undefined ? null : { a, b }
}

function beginPinch(): void {
  const pair = twoPointers()
  if (pair === null) return
  aimDrag = null
  panDrag = null
  aimDirty = false
  pinch = { dist: Math.max(1e-6, V.dist(pair.a, pair.b)), mid: V.scale(V.add(pair.a, pair.b), 0.5) }
}

/** Pinch to zoom about the midpoint, and drag that midpoint to pan, in one gesture. */
function updatePinch(): void {
  const previous = pinch
  if (previous === null) return
  const pair = twoPointers()
  if (pair === null) return

  const dist = Math.max(1e-6, V.dist(pair.a, pair.b))
  const mid = V.scale(V.add(pair.a, pair.b), 0.5)
  const limits = zoomLimits()

  camera = zoomAt(camera, mid, dist / previous.dist, limits.min, limits.max)
  camera = panBy(camera, V.sub(mid, previous.mid))
  following = false
  pinch = { dist, mid }
}

function onPointerDown(canvas: HTMLCanvasElement, event: PointerEvent): void {
  const point = eventPoint(canvas, event)
  pointers.set(event.pointerId, point)
  try {
    canvas.setPointerCapture(event.pointerId)
  } catch {
    // Capture is a nicety; the drag still works without it inside the canvas.
  }

  if (pointers.size >= 2) {
    beginPinch()
    return
  }

  const anchor = aimAnchor()

  if (anchor !== null) {
    const worldPoint = screenToWorld(camera, point)
    // A grab radius in pixels as well as metres: a moon framed forty pixels
    // across is still a perfectly reasonable thing to press on.
    const grab = Math.max(anchor.radius, GRAB_PIXELS / camera.scale)
    if (V.dist(worldPoint, anchor.pos) <= grab) {
      aimDrag = {
        pointerId: event.pointerId,
        startScreen: point,
        currentScreen: point,
        surfaceAngle: surfaceAngleFromPoint(worldPoint, anchor.pos),
      }
      aimDirty = true
      return
    }
  }

  panDrag = { pointerId: event.pointerId, lastScreen: point }
}

function onPointerMove(canvas: HTMLCanvasElement, event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return
  const point = eventPoint(canvas, event)
  pointers.set(event.pointerId, point)

  if (pinch !== null) {
    updatePinch()
    return
  }

  const aim = aimDrag
  if (aim !== null && aim.pointerId === event.pointerId) {
    aimDrag = { ...aim, currentScreen: point }
    aimDirty = true
    return
  }

  const pan = panDrag
  if (pan !== null && pan.pointerId === event.pointerId) {
    camera = panBy(camera, V.sub(point, pan.lastScreen))
    following = false
    panDrag = { pointerId: event.pointerId, lastScreen: point }
  }
}

/** Release: the shot commits, the clock starts, and the attempt is on the record. */
function commitLaunch(drag: AimDrag, releasedAt: Vec2): void {
  aimDrag = { ...drag, currentScreen: releasedAt }
  const aim = computeAim()
  aimDrag = null
  aimDirty = false
  forecast = []

  if (aim === null) return
  // A tap with no drag is not a shot. Leave the world aiming rather than spending
  // an attempt on a zero-velocity launch that just falls over.
  if (!(V.len(aim.velocity) > 0)) return

  if (mode === 'explore') {
    // Nothing is spent and nothing is judged here: in the cluster a drag-launch
    // is simply the cheapest way off a surface you are already standing on.
    explorer?.launch(aim.surfaceAngle, aim.velocity)
  } else {
    if (world === null) return
    world.launch(aim.surfaceAngle, aim.velocity)
  }

  // Played here rather than off the `launched` event because this call is inside
  // the gesture, and a browser will only start an AudioContext from one.
  play('launch')
  touch()
}

/** Drop a pointer from every gesture it was part of, without committing anything. */
function endPointer(canvas: HTMLCanvasElement, pointerId: number): void {
  if (panDrag !== null && panDrag.pointerId === pointerId) panDrag = null

  pointers.delete(pointerId)
  if (pointers.size < 2) pinch = null

  try {
    canvas.releasePointerCapture(pointerId)
  } catch {
    // Never captured, or already released.
  }
}

function onPointerUp(canvas: HTMLCanvasElement, event: PointerEvent): void {
  const drag = aimDrag
  if (drag !== null && drag.pointerId === event.pointerId) {
    // No level check: `computeAim` already answers null in every mode that has
    // nothing to launch from, so a stray release cannot fire a shot.
    commitLaunch(drag, eventPoint(canvas, event))
  }

  endPointer(canvas, event.pointerId)
}

/**
 * The gesture was taken away from us — the browser started a scroll, a pen left
 * the tablet, a third finger confused the touchscreen. Whatever it was, the
 * player did not release, so the shot must not fire.
 */
function onPointerCancel(canvas: HTMLCanvasElement, event: PointerEvent): void {
  if (aimDrag !== null && aimDrag.pointerId === event.pointerId) {
    aimDrag = null
    aimDirty = false
    forecast = []
  }
  endPointer(canvas, event.pointerId)
}

function onWheel(canvas: HTMLCanvasElement, event: WheelEvent): void {
  event.preventDefault()
  if (mode !== 'explore' && state.level === null) return

  const pixels = event.deltaMode === 1 ? event.deltaY * LINES_TO_PIXELS : event.deltaY
  const limits = zoomLimits()
  camera = zoomAt(
    camera,
    eventPoint(canvas, event),
    Math.exp(-pixels * WHEEL_ZOOM_RATE),
    limits.min,
    limits.max,
  )
  following = false
}

/** True when a keypress belongs to a control the player is actually operating. */
function isUiTarget(event: KeyboardEvent): boolean {
  const target = event.target
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON'
}

/** Drop every held thrust key, so nothing is left stuck on when the mode changes. */
function releaseThrustKeys(): void {
  held.clear()
}

/**
 * The explore bindings.
 *
 * `Escape` and `Tab` are deliberately absent: `App.svelte` owns both, because
 * `Escape` has to close the target list before it leaves the mode and only the
 * UI knows whether that list is open. It calls back through `onExitExplore`, so
 * there is exactly one path out of here and pressing `Escape` never both closes
 * a panel and quits.
 */
function onExploreKeyDown(event: KeyboardEvent): void {
  const key = event.key
  if (key === 'Escape' || key === 'Tab') return

  if (key === ' ' || key === 'Spacebar') {
    event.preventDefault()
    paused = !paused
    return
  }

  const warp = EXPLORE_WARP_KEYS[key]
  if (warp !== undefined) {
    state.exploreWarp = warp
    touch()
    return
  }

  const lower = key.toLowerCase()

  if (THRUST_KEYS.has(lower)) {
    held.add(lower)
    return
  }

  if (lower === 't') {
    thrustLevel = thrustLevel === 'gentle' ? 'powerful' : 'gentle'
    play('click')
    return
  }

  if (lower === 'l') {
    const ex = explorer
    if (ex === null || ex.phase !== 'landed') return
    ex.liftOff()
    // Inside the gesture, for the same AudioContext reason as `commitLaunch`.
    play('launch')
    return
  }

  if (lower === 'f') following = !following
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
  if (isUiTarget(event)) return

  if (mode === 'explore') {
    onExploreKeyDown(event)
    return
  }

  const key = event.key

  if (key === 'Escape') {
    // App.svelte handles Escape too, and both firing is harmless: returning to
    // the menu is idempotent.
    if (state.level !== null) returnToMenu()
    return
  }

  if (state.level === null) return

  if (key === ' ' || key === 'Spacebar') {
    event.preventDefault()
    paused = !paused
    return
  }

  const warp = WARP_KEYS[key]
  if (warp !== undefined) {
    state.warp = warp
    touch()
    return
  }

  if (key === 'r' || key === 'R') {
    retry()
    return
  }

  if (key === 'f' || key === 'F') following = !following
}

/**
 * Key release, in every mode and from every target.
 *
 * Unconditional on purpose. A key pressed on the canvas and released over a
 * focused button — or pressed in explore and released after `Escape` dropped the
 * mode — must still come up, or the engine burns forever in a direction nobody is
 * asking for.
 */
function onKeyUp(event: KeyboardEvent): void {
  const key = event.key
  if (key.length !== 1) return
  held.delete(key.toLowerCase())
}

// ─── boot ────────────────────────────────────────────────────────────────────

/**
 * The Vite-native worker form. The `new URL(..., import.meta.url)` shape is what
 * lets the bundler see the dependency and emit a real module worker; a string
 * path would resolve at runtime, against the wrong base, in the built app.
 */
function makeWorker(): Worker {
  return new Worker(new URL('./workers/predictor.worker.ts', import.meta.url), { type: 'module' })
}

function mountUi(host: HTMLElement): void {
  mount(App, {
    target: host,
    props: {
      levels: LEVELS,
      sandbox: SANDBOX,
      get progress(): Progress {
        subscribe()
        return state.progress
      },
      get level(): LevelDef | null {
        subscribe()
        return state.level
      },
      get next(): LevelDef | null {
        subscribe()
        return state.next
      },
      get snap(): WorldSnapshot | null {
        subscribe()
        return state.snap
      },
      get warp(): 1 | 5 | 25 | 100 {
        subscribe()
        return state.warp
      },
      get result(): Result | null {
        subscribe()
        return state.result
      },
      get explore(): ExplorerSnapshot | null {
        subscribe()
        return state.explore
      },
      universe: CLUSTER,
      get exploreWarp(): 1 | 10 | 100 | 1000 | 10000 {
        subscribe()
        return state.exploreWarp
      },
      get navMarker(): NavMarkerState | null {
        subscribe()
        return state.navMarker
      },
      onSelectLevel: selectLevel,
      onRetry: retry,
      onNext: toNextLevel,
      onMenu: returnToMenu,
      onExplore: enterExplore,
      onExitExplore: exitExplore,
      onSetTarget: (id: string | null): void => {
        explorer?.setTarget(id)
        play('click')
        touch()
      },
      onSettingsChange: (settings: Progress['settings']): void => {
        state.progress = { ...state.progress, settings: { ...settings } }
        saveProgress(state.progress)
        applySettings()
        play('click')
        touch()
      },
      onResetProgress: (): void => {
        // Settings are preferences, not progress: wiping the campaign should not
        // un-mute a player who asked for silence.
        const settings = { ...state.progress.settings }
        state.progress = { ...emptyProgress(), settings }
        saveProgress(state.progress)
        touch()
      },
    },
  })
}

async function boot(): Promise<void> {
  const canvas = requireCanvas('#stage')
  const host = requireHost('#app')

  state.progress = loadProgress()
  discovery = loadDiscovery()
  // Seeded before the shell mounts so the menu's EXPLORE card can print a real
  // `WORLDS n / 37` on its very first render, rather than zero until the player
  // has been into the cluster once this session.
  state.explore = ensureExplorer().snapshot()
  resizeViewport()

  // 1. The shell goes up first, so the menu is on screen while WebGL initialises.
  mountUi(host)

  stage = await createStage(canvas)

  // 2. Prediction moves off-thread. A browser that will not give us a worker
  //    still gets a playable game — it just flies without the forecast line.
  try {
    predictor = createPredictor(makeWorker)
    predictor.onResult((r) => {
      forecast = r.points
    })
  } catch {
    predictor = null
  }

  applySettings()

  // Pixi sizes the canvas from its own defaults on init; this is what puts it
  // back to the full viewport.
  resizeViewport()
  window.addEventListener('resize', resizeViewport)

  canvas.addEventListener('pointerdown', (e) => {
    onPointerDown(canvas, e)
  })
  canvas.addEventListener('pointermove', (e) => {
    onPointerMove(canvas, e)
  })
  canvas.addEventListener('pointerup', (e) => {
    onPointerUp(canvas, e)
  })
  canvas.addEventListener('pointercancel', (e) => {
    onPointerCancel(canvas, e)
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      onWheel(canvas, e)
    },
    { passive: false },
  )
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  // A tab that loses focus never delivers the keyup, so the engine would still be
  // burning when the player came back.
  window.addEventListener('blur', releaseThrustKeys)

  requestAnimationFrame(tick)
}

void boot().catch((error: unknown) => {
  console.error('perihelion: failed to start', error)
})
