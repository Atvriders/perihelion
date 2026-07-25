# Perihelion — Design Spec

**Date:** 2026-07-24
**Status:** Approved
**Repo:** `Atvriders/perihelion` (public) · **Local:** `/home/kasm-user/perihelion`
**Image:** `ghcr.io/atvriders/perihelion:latest` · **Port:** `8090:80`

---

## 1. What it is

A browser space-gravity simulation game. You press a point on the surface of a
starting planet, drag to set a launch vector, and release. The ship then coasts
forever under the summed Newtonian gravity of every body in the system — no
thrust, no corrections. A live-predicted trajectory shows exactly where that
commitment takes you. Twenty hand-authored levels ask you to land on a pad,
hold an orbit, or fly a gate, using nothing but the shot you chose.

Aesthetic: **mission-control observatory** — deep navy-black space, thin
luminous traces, clean shaded planet discs, monospace telemetry.

## 2. Non-goals (explicit YAGNI)

- No mid-flight thrust, fuel, staging, throttle, or RCS.
- No 3D, no inclination, no third dimension of any kind — strictly 2D plane.
- No multiplayer, no accounts, no backend. The container serves static files only.
- No procedural level generation. All twenty levels are hand-authored data.
- No ship rotation dynamics or torque. Attitude is cosmetic (sprite points along
  velocity), never a landing constraint.
- No relativistic or drag/atmosphere forces. Gravity only.

---

## 3. Architecture

Four layers with hard boundaries. Dependencies point strictly downward; nothing
below the line ever imports from above it.

```
ui/       Svelte 5 runes — HUD, menus, modals. Reads sim state, emits intents.
render/   PixiJS/WebGL — draws sim state. Never mutates it.
sim/      World state, step loop, launch, objectives, scoring. No DOM, no Pixi.
physics/  Pure functions. No state, no DOM, no imports outside physics/.
```

### File layout

```
perihelion/
  src/
    physics/
      vec2.ts          Vec2 type + pure ops (add, scale, len, norm, rot, dot)
      constants.ts     G, EPSILON, integration constants
      body.ts          Body/BodyState types, surface point math
      rails.ts         Analytic Kepler rail position/velocity at time t
      forces.ts        Summed gravitational acceleration on a test particle
      integrator.ts    Velocity-Verlet fixed-dt stepper
      predict.ts       Forward trajectory sampling -> polyline + events
      collide.ts       Surface intersection, landing vs crash classification
      orbit.ts         Osculating elements (peri, apo, ecc) vs a body
    sim/
      world.ts         World state, load level, step(n), reset
      launch.ts        Drag -> launch vector, clamping, commit
      objectives.ts    LAND / ORBIT / GATE evaluators + fail conditions
      scoring.ts       Star rating from attempts + launch dv
      events.ts        Typed sim event bus (launched, landed, crashed, escaped...)
    render/
      stage.ts         Pixi app bootstrap, layer order, resize
      camera.ts        Zoom/pan/follow, world<->screen transforms
      starfield.ts     Parallax star layers
      bodies.ts        Planet discs, atmosphere falloff, pads, gates
      trajectory.ts    Forecast polyline + fading actual-path trail
      ship.ts          Ship sprite, orientation, thrust-less coast
      effects.ts       Landing dust, crash burst, gate flash
      aim.ts           Drag aim vector + power meter overlay
    ui/
      App.svelte       Root: routes between menu / level / result
      Hud.svelte       Telemetry readout, warp, attempts, objective
      LevelSelect.svelte
      ResultModal.svelte
      Settings.svelte  Audio toggle, reduced motion, reset progress
      Tutorial.svelte  Per-level hint line
    levels/
      schema.ts        LevelDef types + runtime validator
      index.ts         Level registry, ordering, unlock rules
      *.json           20 level definitions + sandbox
    workers/
      predictor.worker.ts   Off-main-thread trajectory prediction
    audio/
      sfx.ts           WebAudio synth cues, mute persistence
    state/
      progress.ts      localStorage: stars, best attempts, best dv, settings
    main.ts            Wires sim + render + ui, owns the rAF loop
  docs/superpowers/    specs + plans
  Dockerfile  docker-compose.yml  nginx.conf
  .github/workflows/build.yml
```

### Frame loop (`main.ts`)

1. rAF tick -> compute `substeps = round(timeScale / 60 / SIM_DT)` (integer).
2. `world.step(substeps)` — physics advances in fixed `SIM_DT` increments.
3. Evaluate objectives + fail conditions; emit events.
4. Push state to renderer; renderer interpolates nothing (fixed step is fine
   at these speeds — the trail is sampled, not extrapolated).
5. Svelte HUD reads a `$state` snapshot updated once per frame.

---

## 4. Physics

### 4.1 Units and constants

Real SI throughout the core: meters, kilograms, seconds, `G = 6.674e-11`.
Levels author bodies with realistic masses/radii (Moon ≈ 7.35e22 kg, r ≈ 1.737e6 m).
Display converts to km and km/s at the HUD boundary only.

- `SIM_DT = 0.25` seconds of simulated time per integration step.
- Time warp presets: `1x, 5x, 25x, 100x` — these scale *substeps per frame*,
  never `SIM_DT`. Consequence: every warp level yields a bit-identical path.

### 4.2 Bodies on rails

Every body is either `static` (fixed position) or on a `rail`: an analytic
Keplerian orbit around a parent body, evaluated in closed form at time `t`.

```ts
type Rail = {
  parent: string      // body id
  a: number           // semi-major axis, m
  e: number           // eccentricity, 0 <= e < 1
  phase: number       // mean anomaly at t=0, radians
  retrograde?: boolean
}
```

Position is solved via Kepler's equation (Newton iteration on
`E - e·sin E = M`, ≤8 iterations, tolerance 1e-12). Rails never drift, never
accumulate error, and are exactly reproducible at any `t` — which is what makes
prediction and replay trustworthy.

### 4.3 The ship

The ship is a **massless test particle**. It feels the summed gravity of all
bodies; it exerts none. Acceleration at position `p`, time `t`:

```
a(p, t) = Σ_i  G · m_i · (r_i(t) − p) / |r_i(t) − p|³
```

Softening: if `|r_i − p| < body.radius`, the sample is a collision, handled by
`collide.ts` before the force is evaluated — no singularities.

Integrated with **velocity-Verlet** at fixed `SIM_DT`. Because bodies are
analytic in `t`, the "half-step" acceleration uses the exact body positions at
`t + SIM_DT/2`. Energy drift on a closed two-body orbit must stay under 0.1%
over 10 revolutions (tested).

### 4.4 Prediction

`predict.ts` runs *the same* integrator forward from the current ship state for
up to `maxSeconds` sim-time or until a terminating event (surface contact,
escape, gate pass, step budget). Returns a decimated polyline (adaptive: denser
where curvature is high) plus the terminating event.

Executed in a Web Worker so a 100k-step prediction never drops a frame. The
worker receives the level's bodies once and the ship state per request;
requests are coalesced (latest-wins) during a drag.

Because prediction and flight share one code path and bodies are analytic, the
forecast is not an estimate of the flight — it *is* the flight, to floating-point
determinism. A test asserts the flown path matches the predicted path exactly.

### 4.5 Collision, landing, escape

On each step, for each body, test `|p − r_i(t)| ≤ body.radius`. On contact:

- **Landing** requires all of: the body is the level's landing target; contact
  point lies within the pad arc (`padCenter ± padHalfWidth` radians of the
  body's frame); relative speed `|v_ship − v_body| ≤ landSpeedLimit`.
- Anything else is a **crash**.
- **Escape** = distance from system barycenter > `escapeRadius` → failure
  ("lost to deep space").

---

## 5. Launch mechanic

**The world is paused at `t = 0` until the shot is committed.** Bodies sit at
their rail phase-0 positions and do not move while you aim; the clock starts on
release. This is not only clearer to aim against — it is what lets a level's
recorded `solution` be a bare (angle, velocity) pair with no launch timestamp.

1. `pointerdown` on the start body's surface → record the surface point
   (angle on that body). The ship spawns there, at surface + 5 m.
2. Drag → launch vector = `(pointerStart − pointerNow)` mapped to speed,
   clamped to `maxLaunchSpeed`. Direction is free 360°, but is clamped to at
   least 2° above the local horizon, so a shot can never begin inside the body
   it launched from.
3. While dragging: aim line, power meter (% of max), and the live forecast arc
   render continuously.
4. `pointerup` commits: attempt counter increments, ship state is frozen in,
   `dvUsed = |v_launch|` recorded for scoring.
5. `R` or the retry button resets the world to `t = 0` instantly.

Touch: identical via pointer events. Pinch = zoom, two-finger drag = pan.

---

## 6. Objectives, failure, scoring

```ts
type Objective =
  | { kind: 'land';  bodyId: string; padCenter: number; padHalfWidth: number;
      landSpeedLimit: number }
  | { kind: 'orbit'; bodyId: string; revolutions: 1; minAltitude: number }
  | { kind: 'gate';  x: number; y: number; radius: number }
```

- **land** — as §4.5.
- **orbit** — accumulate signed swept angle about `bodyId` (from the ship's
  angular position relative to that body). Success when `|swept| ≥ 2π` without
  surface contact, escape, or dropping below `minAltitude`.
- **gate** — segment-circle intersection between consecutive ship positions and
  the gate disc, so a fast pass can never tunnel through it.

Failures: hard impact, impact on a non-target body, escape radius crossed, or
`maxFlightSeconds` elapsed without resolution (a shot parked in a stable but
useless orbit has to end — in the game and in the test suite alike).
Failure shows the result modal with the reason; retry is one keypress.

**Stars:** 1 = solved. 2 = solved in ≤ `parAttempts` attempts. 3 = also with
`dvUsed ≤ parDv`, where `dvUsed` is the launch speed of the *winning* attempt
(not a sum across retries). Progress (stars, best attempts, best dv, settings)
persists to `localStorage` under key `perihelion.progress.v1`; a corrupt or
version-mismatched blob is discarded and reset rather than throwing.

---

## 7. Level data

```ts
type LevelDef = {
  id: string
  chapter: 1|2|3|4|5
  name: string
  hint: string
  bodies: BodyDef[]           // >= 1, exactly one flagged `start: true`
  startAngle: number          // suggested surface angle for the camera
  maxLaunchSpeed: number      // m/s
  escapeRadius: number        // m from origin
  maxFlightSeconds: number    // shot that never resolves fails as 'timeout'
  timeScaleDefault: 1|5|25|100
  objective: Objective
  parAttempts: number
  parDv: number               // m/s
  solution: {                 // a recorded winning launch
    surfaceAngle: number
    velocity: { x: number; y: number }
  }
}
```

Every level ships a `solution`. A vitest case loads each level, applies the
recorded launch headlessly, steps until terminal, and asserts the objective is
met. **Solvability is proven by test, not asserted by hand** — this is the core
guarantee that the game is "complete".

### The 20 levels

| # | Chapter | Name | Teaches |
|---|---------|------|---------|
| 1 | 1 Basics | First Light | drag, release, land on the same world |
| 2 | 1 | Ballistic | arc to a pad over the horizon |
| 3 | 1 | The Neighbor | transfer to a second static body |
| 4 | 1 | Soft Touch | tight `landSpeedLimit` — speed discipline |
| 5 | 2 Orbits | Falling Sideways | first full revolution (orbit) |
| 6 | 2 | Low Pass | orbit with a `minAltitude` floor |
| 7 | 2 | Moving Target | land on a body that is on a rail |
| 8 | 2 | Threading | gate placed inside an orbital corridor |
| 9 | 3 Slingshots | The Assist | target unreachable without a gravity assist |
| 10 | 3 | Retrograde | assist off a retrograde-rail moon |
| 11 | 3 | Two Bites | double assist, two bodies |
| 12 | 3 | Escape Velocity | reach a far gate; escape radius is the trap |
| 13 | 4 Multi-body | Binary | two co-orbiting stars, landing on a planet |
| 14 | 4 | Trojan | land on a small body sharing a rail |
| 15 | 4 | Deep Well | a massive attractor to be avoided, not used |
| 16 | 4 | Metronome | fast-rail moon; timing-critical intercept |
| 17 | 5 Precision | Needle | very narrow pad arc |
| 18 | 5 | Corridor | gate threaded between two unequal masses |
| 19 | 5 | Cold Approach | very low `landSpeedLimit` on a moving body |
| 20 | 5 | Perihelion | capstone: assist, gate, then a precision landing |

Plus `sandbox.json` — a rich multi-body system for unlimited free flight. Since
`Objective` is a single-variant union with no "none" case, the sandbox carries a
gate parked far out of reach and records no solution: nothing to chase.

*(Corrected during implementation: level 18 was drafted as "gate + landing in
sequence", which `Objective` cannot express — it is one kind per level by
design. It shipped as a gate threaded between two unequal masses, which tests
the same skill without a compound-objective machinery nobody else needed.)*

Unlock rule: chapter N+1 unlocks when ≥3 levels of chapter N are solved.
Sandbox is available from the start.

---

## 8. UI & controls

**HUD (monospace, top-left):** ALT (above nearest surface), VEL, relative VEL to
target, PERI / APO of the osculating orbit around the dominant body, range to
target, attempt count, current warp, objective line. Values color-shift toward
warning when a periapsis dips below a surface or approach speed exceeds the
landing limit.

**Controls:** drag on start body = aim/launch · wheel = zoom · drag empty space =
pan · `Space` = pause · `1/2/3/4` = warp · `R` = retry · `Esc` = menu ·
`F` = toggle camera follow. All mouse actions have pointer-event touch parity.

**Accessibility:** `prefers-reduced-motion` disables parallax and particle
bursts; all HUD text meets 4.5:1 contrast; the full campaign is playable with
pointer alone; keyboard shortcuts are documented in Settings.

---

## 9. Testing strategy

Vitest (`npm test`), jsdom for UI, node env for physics. Target ≥150 tests.

- **physics/** — Vec2 algebra; Kepler solver vs analytic period; circular orbit
  energy drift <0.1% over 10 revolutions; symmetry (reversing time returns the
  start state within tolerance); determinism (identical inputs → identical
  float output); prediction === flight; gate tunneling at max speed; landing vs
  crash boundary cases exactly at the speed limit and pad edge.
- **sim/** — launch clamping into the horizon; attempt/dv accounting; objective
  evaluators including swept-angle wraparound; star thresholds.
- **levels/** — all 21 files validate against the schema; ids unique; every
  level's recorded `solution` wins when replayed headlessly; `parDv` is
  achievable by that solution.
- **render/** — camera transform round-trips (world→screen→world); trajectory
  decimation preserves endpoints.
- **ui/** — Svelte component tests for HUD formatting, level lock state, result
  modal star display.

Gate: `npm run typecheck && npm test && npm run build` must pass before commit.

---

## 10. Deployment

- **Dockerfile** — multi-stage: `node:20` build (`npm ci`, `npm run build`) →
  `nginx:alpine` serving `dist` with the standard SPA fallback in `nginx.conf`.
- **docker-compose.yml** — pulls the published image, does not build:
  ```yaml
  services:
    perihelion:
      image: ghcr.io/atvriders/perihelion:latest
      container_name: perihelion
      restart: unless-stopped
      ports: ["8090:80"]
  ```
- **.github/workflows/build.yml** — on push to master / PR / dispatch:
  job `web` (typecheck → test → build → upload dist), then job `docker-image`
  (needs `web`; buildx push to `ghcr.io/<owner-lowercased>/perihelion` tagged
  `latest` and `${{ github.sha }}`; `packages: write`; skip push on PRs).
- Repo and GHCR package are **public**.

## 11. Stack

TypeScript (strict) · Vite · Svelte 5 (runes) · PixiJS 8 (WebGL) · Vitest ·
`@testing-library/svelte`. No runtime dependency in `physics/` or `sim/` — they
are plain TypeScript and can be run in Node with no browser at all.
