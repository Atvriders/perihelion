# Perihelion

A browser space-gravity simulation. You press a point on the surface of a planet, drag to set a
launch vector, and release. From that moment the ship is a coasting projectile: no engine, no
corrections, no second chances — it falls forever under the summed Newtonian gravity of every body
in the system, and a live forecast line shows you exactly where the shot you are holding will end
up. Twenty hand-authored levels ask you to land on a pad, hold a full orbit, or fly through a gate,
using nothing but the one shot you chose. Everything is metres, kilograms and seconds; the bodies
are real Keplerian orbits; the arc you draw is the arc you fly.

---

## Run it

The primary path is the published container. This pulls the pre-built public image
`ghcr.io/atvriders/perihelion:latest` from GitHub Container Registry and builds nothing locally:

```
docker compose up -d      # then open http://localhost:8090
```

The image is nginx serving a static bundle — no backend, no database, no accounts. `docker compose
down` removes it.

For local development:

```
npm ci
npm run dev
```

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | `tsc --noEmit` then a production bundle into `dist/` |
| `npm run typecheck` | TypeScript strict check only |
| `npm test` | Full vitest run |
| `npm run test:watch` | Vitest in watch mode |
| `npm run preview` | Serve the built `dist/` locally |
| `npm run solve` | Headless launch-space solver (see [Testing](#testing)) |

---

## How the physics works

**Bodies ride closed-form Kepler rails.** A body is either static at an authored position or on a
rail — semi-major axis, eccentricity, mean anomaly at `t = 0`, and an optional retrograde flag —
around a named parent, and rails nest (star → planet → moon, up to eight deep). Resolving a body at
sim time `t` means wrapping its mean anomaly into `(-π, π]`, solving `E - e·sin E = M` by Newton
iteration seeded at `E = M` (tolerance `1e-12`, hard cap of 8 iterations), and adding the parent's
state recursively. Nothing about a body is ever integrated, so nothing about a body ever drifts: the
system's configuration at `t` is the same value computed in any order, at any time, from any
process. That is the property everything else leans on.

**The ship is a massless test particle** integrated with velocity-Verlet at a fixed step of
`SIM_DT = 0.25` seconds. Its acceleration is the plain sum over every body,
`a(p, t) = Σ G·m_i·(r_i(t) − p) / |r_i(t) − p|³` with `G = 6.674e-11`; it feels every body and exerts
nothing back. Because the field is analytic in `t`, the Verlet half-step reads exact body positions
at `t` and at `t + SIM_DT` rather than approximating them. Separations under one metre are softened,
purely so a pathological sample cannot produce `NaN` — a sample that close is already a surface
contact and is resolved as one. Every route into the integrator — a single step, a batched step, a
live frame, a worker forecast — funnels through one function in one arithmetic order, so a step is
bit-identical however it was reached. Time warp (1x / 5x / 25x / 100x) scales the *number of
substeps per frame* and never the step size, which is why every warp setting flies the identical
path down to the last bit.

**Prediction reuses the flight integrator verbatim.** The forecast loop calls the same `stepShip`
against the same rails at the same `SIM_DT`, and tests surface contact with the same routine over
the same segment, so the line drawn on screen is not an estimate of the flight — it *is* the flight,
to floating-point determinism, and a test pins that equality. Contact is tested across the whole
`prev → next` segment rather than at its endpoint, so a fast shot cannot tunnel through a planet or
a gate. The forecast terminates on contact, escape, or step budget (in that order), then is thinned
to at most 900 points by Visvalingam–Whyatt decimation, which collapses straight coasting stretches
and keeps the tight curvature around a periapsis or a slingshot where you are actually reading it.
It runs in a Web Worker with latest-wins request coalescing so a drag never drops a frame; a browser
that refuses the worker still gets a fully playable game, just without the line.

What is deliberately **not** modelled: no thrust, fuel, staging, or RCS after release — the launch
is the entire input; no atmosphere and no drag (a body's `atmosphere` field is a cosmetic glow only);
no ship rotation dynamics or torque, attitude is a sprite orientation and never a landing
constraint; no relativity; and strictly two dimensions — no inclination, no third axis.

Landing succeeds only when all three hold: contact is with the level's target body, the contact
point lies within `padHalfWidth` radians of `padCenter` in that body's frame, and the ship-relative
impact speed is at or under `landSpeedLimit`. Anything else is a loss, reported as one of
`hard-impact`, `wrong-body`, `escaped`, `too-low`, or `timeout`.

---

## Controls

The world is paused at `t = 0` until you release the drag — bodies sit at their rail phase-0
positions while you aim, and the clock starts on commit.

| Input | Action |
|---|---|
| Press + drag on the start body | Aim. The drag is pulled *backwards*, slingshot-style; the arrow shows the true launch direction |
| Release | Commit the shot. Spends one attempt; a tap with no drag is ignored |
| Drag empty space | Pan (cancels camera follow) |
| Mouse wheel | Zoom about the cursor |
| Two-finger pinch | Zoom about the midpoint and pan in the same gesture |
| `Space` | Pause / resume |
| `1` `2` `3` `4` | Time warp 1x / 5x / 25x / 100x |
| `R` | Retry — reset the world to `t = 0` |
| `F` | Toggle camera follow |
| `Esc` | Back to the mission list |

Touch is full parity: everything above is driven by pointer events, so the whole campaign is
playable with a finger. Keys are ignored while a modifier is held, on auto-repeat, and while focus
is inside a button or a text field. The launch direction is clamped to at most 88° off the local
surface normal — two degrees above the horizon — so a shot can never begin inside the body it left,
and speed is clamped to the level's `maxLaunchSpeed`. The ship spawns five metres above the surface.

Stars: one for solving the level at all, two for solving it within `parAttempts`, three for that
*and* a winning launch no faster than `parDv`. Both pars are inclusive, and `dv` is the launch speed
of the winning attempt alone, never a sum across retries. Progress, settings and best runs persist
to `localStorage` under `perihelion.progress.v1`; a corrupt or version-mismatched blob is discarded
rather than thrown.

---

## Levels

Twenty campaign levels in five chapters, plus a sandbox. Chapter 1 is always open; chapter N opens
once at least three levels of chapter N−1 have been solved. The sandbox is available from the start
and is not part of the campaign — it records no solution, has no par worth chasing, and never counts
toward an unlock.

| Chapter | Levels | Teaches |
|---|---|---|
| I — Basics | First Light, Ballistic, The Neighbor, Soft Touch | Drag, release, and the fact that there is no engine afterwards. Lofting an arc to a pad past the horizon, then a transfer to a second static body, then the same transfer under a hard landing-speed limit. All four are landings. |
| II — Orbits | Falling Sideways, Low Pass, Moving Target, Threading | An orbit is a fall that keeps missing. A full revolution, then a revolution with an altitude floor, then landing on a body that is itself on a rail and will have moved by the time you arrive, then a gate hidden behind an obstacle. |
| III — Slingshots | The Assist, Retrograde, Two Bites, Escape Velocity | Borrowing momentum from a moving body. A target you cannot reach unaided; an assist off a retrograde rail; a double assist across two bodies; and one where the assist gives you *more* than you need and the escape radius is the trap. All four are gates. |
| IV — Multi-body | Binary, Trojan, Deep Well, Metronome | Systems where more than one body matters at once: co-orbiting pairs whose gap moves, a trojan sharing an orbit with a much easier wrong answer, a dead massive attractor that only ever takes, and a fast moon that has to be intercepted on timing. |
| V — Precision | Needle, Corridor, Cold Approach, Perihelion | Everything at once, with tolerances. A very narrow pad that does not face you, a gate whose geometry is skewed by an unequal mass pair, a landing limit of one hundred metres per second on a moving target, and a capstone that needs a close pass and then a held arc all the way to the ground. |
| Free flight | Sandbox | Four worlds, one of them a moon of a moon. No pass, no fail, unlimited relaunch. |

Level data is plain JSON — bodies, rails, objective, pars, and a recorded winning launch — validated
against a runtime schema when the registry module loads, so a rail pointing at a renamed body or a
duplicate id is one loud error naming the file and the field rather than a mystery at runtime.

---

## Architecture

Four layers with hard boundaries. Dependencies point strictly downward; nothing ever imports from a
layer above it.

| Layer | Contents | May import |
|---|---|---|
| `src/ui/` | Svelte 5 runes — HUD, level select, result modal, settings, tutorial. Reads state, emits intents. | everything below |
| `src/render/` | PixiJS 8 / WebGL — stage, camera, starfield, bodies, trajectory, ship, aim overlay, effects. Draws state, never mutates it. | `sim/`, `physics/` |
| `src/sim/` | World state, `step(n)`, launch, objectives, scoring, event bus. No DOM, no Pixi. | `physics/`, `levels/` |
| `src/physics/` | Pure functions: vectors, constants, Kepler rails, forces, integrator, prediction, collision, osculating elements. No state. | nothing outside `physics/` |

`src/main.ts` is the only module that knows all four at once and the only one that owns a clock. Its
frame is a straight line with no back edges: input → `world.step(substeps)` → events → snapshot →
draw and HUD.

The rule is enforceable because it is real: `pixi.js` is the only runtime dependency in
`package.json`, and it appears only under `render/`. `physics/` and `sim/` are plain TypeScript with
no runtime dependency and no browser API, which is exactly why they can be run headless in Node —
which is what the level-proof tests and the solver do.

---

## Testing

```
npm test
```

547 tests across 24 files (vitest, node environment for physics and sim, jsdom for the Svelte
components). They cover vector algebra, the Kepler solver against analytic periods, energy drift on
a closed orbit, step determinism and batched-versus-single equivalence, prediction equalling flight
exactly, gate tunnelling at maximum speed, landing-versus-crash behaviour exactly at the pad edge
and exactly at the speed limit, launch clamping, objective evaluation including swept-angle
wraparound, star thresholds, progress persistence against malformed and version-mismatched storage,
camera transform round-trips, out-of-order worker results being dropped, and component rendering.

The guarantee worth stating plainly: **every level ships a recorded winning launch, and the suite
replays each one headlessly and asserts a win.** A level's `solution` is a bare
`(surfaceAngle, velocity)` pair — no timestamp is needed, because the world is paused at `t = 0`
until commit and the rails are deterministic. The test loads the level, launches through the same
`World` class the game uses, steps until the shot resolves, and asserts the objective was met; a
second test asserts each solution's launch speed is within that level's own `parDv`. The campaign is
therefore provably completable rather than assumed to be, and a physics change that quietly breaks
level 14 fails CI instead of shipping.

Those launches are found by `npm run solve`, a headless launch-space searcher. It flies a coarse
grid of 24 surface angles × 48 directions × 12 speeds through the same `World`, abandons a candidate
the instant it registers a loss, then refines around the best winners for three rounds at 3×
resolution each. It optimises for the cheapest `dv`, tie-broken by shortest flight, and writes the
result back into the level JSON. Fixed grid, no RNG, no clock: the same level file always yields the
same solution.

The pre-commit gate is `npm run typecheck && npm test && npm run build`.

---

## Deploy

`.github/workflows/build.yml` runs on every push to `master`/`main`, on pull requests, and on manual
dispatch. Job `web` does `npm ci` → `npm run typecheck` → `npm test` → `npm run build` and uploads
`dist` as an artifact. Job `docker-image` needs `web` to pass first, then uses buildx to publish the
multi-stage image (`node:20` build → `nginx:alpine` serving `dist` with an SPA fallback, gzip, and a
30-day immutable cache on hashed assets) to `ghcr.io/<owner>/perihelion`, tagged both `latest` and
the commit SHA. Push is skipped on pull requests, so a PR is built and verified but never published.

The repository and the GHCR package are public — `docker compose up -d` needs no registry login.
