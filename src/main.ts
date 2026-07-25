import './app.css'

import { mount } from 'svelte'
import { createSubscriber } from 'svelte/reactivity'

import { SIM_DT } from './physics/constants'
import * as V from './physics/vec2'
import type { Vec2 } from './physics/vec2'
import type { ShipState } from './physics/types'
import type { Contact } from './physics/collide'
import type { PredictOpts } from './physics/predict'

import { LEVELS, SANDBOX, levelById, nextLevel } from './levels/index'
import type { LevelDef } from './levels/schema'

import { World } from './sim/world'
import type { WorldSnapshot } from './sim/world'
import { SPEED_PER_METRE, launchVectorFromDrag, surfaceAngleFromPoint } from './sim/launch'
import { starsFor } from './sim/scoring'
import type { LossReason } from './sim/objectives'
import type { SimEvent } from './sim/events'

import { emptyProgress, loadProgress, recordWin, saveProgress } from './state/progress'
import type { Progress } from './state/progress'

import { fitBounds, follow, panBy, screenToWorld, zoomAt } from './render/camera'
import type { Camera } from './render/camera'
import { createStage } from './render/stage'
import type { AimOverlay, BurstKind, Stage } from './render/stage'

import { createPredictor } from './workers/predictClient'
import type { PredictorHandle } from './workers/predictClient'

import { createSfx } from './audio/sfx'
import type { SfxCue } from './audio/sfx'

import App from './ui/App.svelte'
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
 */

/** How near the start body's surface a press must land to count as an aim, in pixels. */
const GRAB_PIXELS = 30

/** Margin around the system when a level is first framed, in pixels. */
const FIT_PADDING = 84

/** How far past the initial framing the camera may zoom out. */
const ZOOM_OUT_LIMIT = 8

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
}

const state: UiState = {
  level: null,
  next: null,
  snap: null,
  warp: 1,
  result: null,
  progress: emptyProgress(),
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

let stage: Stage | null = null
let predictor: PredictorHandle | null = null
/** The level the worker is currently loaded with; see {@link syncPredictorLevel}. */
let predictorLevel: LevelDef | null = null
let world: World | null = null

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
}

function requestForecast(ship: ShipState): void {
  const level = state.level
  if (predictor === null || level === null) return
  syncPredictorLevel(level)
  predictor.request(ship, predictOpts(level))
}

/** Every corner of every body (and of a gate), so the opening shot crops nothing. */
function framingPoints(snap: WorldSnapshot, level: LevelDef): Vec2[] {
  const points: Vec2[] = []
  for (const b of snap.bodies) {
    const r = b.body.radius
    points.push(V.vec(b.pos.x - r, b.pos.y - r), V.vec(b.pos.x + r, b.pos.y + r))
  }
  const objective = level.objective
  if (objective.kind === 'gate') {
    const r = objective.radius
    points.push(V.vec(objective.x - r, objective.y - r), V.vec(objective.x + r, objective.y + r))
  }
  return points
}

/**
 * How far the wheel and the pinch may take the camera.
 *
 * Out: eight times the opening framing, enough to watch an escaping shot leave
 * without losing the system entirely. In: until the start body's radius fills
 * nearly half the viewport, because aiming at a two-pixel disc is not a skill
 * test, it is a nuisance.
 */
function zoomLimits(): { min: number; max: number } {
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

/**
 * The drag overlay, and the shot releasing right now would commit to.
 *
 * `to` is the drag *mirrored* through the launch point. A slingshot is pulled
 * backwards, so a line drawn towards the pointer would put the arrowhead at the
 * opposite of where the ship goes. Mirroring keeps the length honest — it is the
 * drag distance, clamped exactly as the speed is — while the arrow tells the
 * truth about direction, including after the horizon clamp has moved it.
 */
function computeAim(
  level: LevelDef,
): { overlay: AimOverlay; velocity: Vec2; surfaceAngle: number } | null {
  const drag = aimDrag
  if (drag === null || world === null) return null

  const from = world.aimPreviewState(drag.surfaceAngle, V.ZERO).pos
  const { velocity, power } = launchVectorFromDrag(
    drag.startScreen,
    drag.currentScreen,
    1 / camera.scale,
    level.maxLaunchSpeed,
    V.fromAngle(drag.surfaceAngle),
  )
  const to = V.add(from, V.scale(velocity, 1 / SPEED_PER_METRE))

  return {
    overlay: { from, to, power, valid: power > 0 },
    velocity,
    surfaceAngle: drag.surfaceAngle,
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
    }
  }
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

function tick(): void {
  requestAnimationFrame(tick)
  frame += 1

  const current = world
  const level = state.level
  if (current === null || level === null) return

  // step(0) still drains the events a launch or a retry left pending, so pausing
  // defers the simulation without swallowing anything.
  const events = current.step(paused ? 0 : substepsFor(state.warp))
  const snap = current.snapshot()
  state.snap = snap
  routeEvents(events, level, snap)

  const aim = computeAim(level)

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

  const level = state.level
  const snap = state.snap
  const current = world
  const start = level === null || snap === null ? null : startBodyAt(snap, level)

  if (current !== null && current.phase === 'aiming' && start !== null) {
    const worldPoint = screenToWorld(camera, point)
    // A grab radius in pixels as well as metres: a moon framed forty pixels
    // across is still a perfectly reasonable thing to press on.
    const grab = Math.max(start.radius, GRAB_PIXELS / camera.scale)
    if (V.dist(worldPoint, start.pos) <= grab) {
      aimDrag = {
        pointerId: event.pointerId,
        startScreen: point,
        currentScreen: point,
        surfaceAngle: surfaceAngleFromPoint(worldPoint, start.pos),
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
function commitLaunch(level: LevelDef, drag: AimDrag, releasedAt: Vec2): void {
  const current = world
  aimDrag = { ...drag, currentScreen: releasedAt }
  const aim = computeAim(level)
  aimDrag = null
  aimDirty = false
  forecast = []

  if (aim === null || current === null) return
  // A tap with no drag is not a shot. Leave the world aiming rather than spending
  // an attempt on a zero-velocity launch that just falls over.
  if (!(V.len(aim.velocity) > 0)) return

  current.launch(aim.surfaceAngle, aim.velocity)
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
  const level = state.level
  if (drag !== null && drag.pointerId === event.pointerId && level !== null) {
    commitLaunch(level, drag, eventPoint(canvas, event))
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
  if (state.level === null) return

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

function onKeyDown(event: KeyboardEvent): void {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
  if (isUiTarget(event)) return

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
      onSelectLevel: selectLevel,
      onRetry: retry,
      onNext: toNextLevel,
      onMenu: returnToMenu,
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

  requestAnimationFrame(tick)
}

void boot().catch((error: unknown) => {
  console.error('perihelion: failed to start', error)
})
