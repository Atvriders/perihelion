# Perihelion

A browser space-gravity simulation. You press a point on the surface of a planet, drag to set a
launch vector, and release. From that moment the ship is a coasting projectile: no engine, no
corrections, no second chances — it falls forever under the summed Newtonian gravity of every body
in the system, and a live forecast line shows you exactly where the shot you are holding will end
up. Twenty hand-authored levels ask you to land on a pad, hold a full orbit, or fly through a gate,
using nothing but the one shot you chose. Everything is metres, kilograms and seconds; the bodies
are real Keplerian orbits; the arc you draw is the arc you fly.

Beside the campaign sits [Explore mode](#explore-mode): the Lantern Cluster — five stars, nineteen
planets and thirteen moons in one continuous simulated space — flown with an engine, with nothing
scored and no way to fail.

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
`SIM_DT = 0.25` seconds in the campaign — explore mode keeps the same integrator but chooses its
step from the state, for reasons given [below](#adaptive-stepping). Its acceleration is the plain
sum over every body,
`a(p, t) = Σ G·m_i·(r_i(t) − p) / |r_i(t) − p|³` with `G = 6.674e-11`; it feels every body and exerts
nothing back. Because the field is analytic in `t`, the Verlet half-step reads exact body positions
at `t` and at `t + SIM_DT` rather than approximating them. Separations under one metre are softened,
purely so a pathological sample cannot produce `NaN` — a sample that close is already a surface
contact and is resolved as one. Every route into the integrator — a single step, a batched step, a
live frame, a worker forecast — funnels through one function in one arithmetic order, so a step is
bit-identical however it was reached. Campaign time warp (1x / 5x / 25x / 100x) scales the *number
of substeps per frame* and never the step size, which is why every warp setting flies the identical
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
is the entire input, and [Explore mode](#explore-mode) is the single, deliberate exception, with an
engine but still no fuel; no atmosphere and no drag (a body's `atmosphere` field is a cosmetic glow only);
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

The **Mode** column says where a binding is live. *Campaign* bindings do nothing in explore mode,
which has its own set — the two warp ladders in particular are different scales on different keys,
and neither mode ever shows the other's numbers. See [Explore mode](#controls-1) for that table.

| Input | Action | Mode |
|---|---|---|
| Press + drag on the start body | Aim. The drag is pulled *backwards*, slingshot-style; the arrow shows the true launch direction | Campaign |
| Release | Commit the shot. Spends one attempt; a tap with no drag is ignored | Campaign |
| `1` `2` `3` `4` | Time warp 1x / 5x / 25x / 100x | Campaign |
| `R` | Retry — reset the world to `t = 0` | Campaign |
| `Esc` | Back to the mission list | Campaign |
| Drag empty space | Pan (cancels camera follow) | Both |
| Mouse wheel | Zoom about the cursor | Both |
| Two-finger pinch | Zoom about the midpoint and pan in the same gesture | Both |
| `Space` | Pause / resume | Both |
| `F` | Toggle camera follow | Both |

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

The Lantern Cluster below is not in this table and never counts toward an unlock.

---

## Explore mode

A second mode beside the campaign, reached from the **EXPLORE** card at the top of the mission list.
It is always unlocked and never gated on progress. It puts you on the surface of **Harbor** — an
ocean world in the Lantern system — with an engine, thirty-six other places to go, and nothing at
all to score.

### The Lantern Cluster

One hand-authored data file, `src/universe/cluster.json`: **five stars, nineteen planets and
thirteen moons — thirty-seven bodies in one continuous simulated space.** No procedural generation
and no seeds; the same cluster every time, on the same closed-form rails and the same summed
Newtonian gravity as the campaign.

| Star | Class | Planets | Moons | Worlds |
|---|---|---|---|---|
| **Lantern** | yellow, at the origin | 5 | 4 | Cinder, Verity, Harbor, Cormorant *(Tallow, Wick)*, Thimble *(Mote, Sable)* |
| **Ember** | red dwarf | 3 | 2 | Forge, Bellows, Cinnabar *(Ashling, Smelt)* |
| **Corvus** | blue-white | 4 | 3 | Rook, Quill, Pinion *(Talon)*, Jackdaw *(Magpie, Augur)* |
| **Thule** | orange dwarf | 4 | 2 | Cairn, Brume, Hoarfrost *(Flint)*, Longwinter *(Vigil)* |
| **Pale** | white | 3 | 2 | Ossuary, Saltmarch, Reliquary *(Chalk, Vellum)* |

Moons are in italics beside the planet they belong to. All five stars are `fixed` — one at the
origin, four at authored positions — because static stars keep intercepts legible and the motion
that matters is planetary. Planets ride rails of 4×10⁹–3×10¹⁰ m at eccentricities up to 0.25; moons
ride 1×10⁸–8×10⁸ m at up to 0.1 and must additionally satisfy the real stability criterion

```
a_moon <= 0.4 x r_Hill,   where  r_Hill = a_planet x (m_planet / (3 x m_star))^(1/3)
```

which has a consequence worth naming rather than hiding: a small planet close to its star has a Hill
radius of order 10⁷ m and therefore carries **no moons at all**. Thirteen moons across nineteen
planets is not a gap in the authoring — it is that criterion doing its job, and a test checks every
moon in the file against its own planet's Hill radius. Two of them, Sable and Augur, are retrograde.

Colour is world class rather than decoration — molten, rock, desert, ocean, ice, methane, basalt and
two shades of gas giant. All nine classes appear in the cluster, and no system is monochrome: every
star carries at least three. Gas giants and ocean worlds carry an `atmosphere` value; airless rock,
basalt and ice do not.

### Why this is the only mode with an engine

The campaign's whole rule is one shot, no engine, no corrections. Explore breaks that rule
deliberately, and it is the only place in the game that does, because star-to-star travel on a
single ballistic shot is not a game — it is a lottery. Aiming one coast across 2×10¹¹ m of a
five-body field to arrive somewhere specific is not a skill you can practise; it is a number you
either guessed or did not, and no forecast line makes guessing interesting. So the explorer carries
thrust: **2 m/s² gentle, 50 m/s² powerful**, toggled with `T`, unlimited at both settings. There is
no fuel, no fuel bar and no fuel field anywhere in the code. Gentle is the default because at
2 m/s² a star's pull still shapes every trajectory; powerful is for when you just want to be there.

Holding two thrust inputs never yields more than one input's worth of acceleration — the commanded
direction and the prograde unit vector are summed and *then* normalised — and `Q`/`E` do nothing at
zero velocity, because there is no prograde without motion.

`stepShipThrust` is the campaign's velocity-Verlet with the commanded acceleration added at both
half-steps, and a test asserts it is **bit-identical** to `stepShip` when the thrust is zero. That
equality is the guardrail: the new code path cannot quietly change the old one.

### The compromise on scale, stated plainly

Real interstellar distances are about 4×10¹⁶ m. A planetary system here spans about 10¹⁰ m. Flying
between real stars, at any thrust a player would sit through, takes years, and no amount of time
warp fixes that honestly.

So the Lantern Cluster is **compressed, on purpose**. Each star's nearest neighbour is
1.9–2.7×10¹¹ m away and the whole cluster fits inside roughly 5×10¹¹ m — about **1.3 to 1.8 AU
between stars**, which is planet spacing, not star spacing, and around five orders of magnitude
closer than the real thing. That is a deliberate lie about exactly one number, and it is the only
one: everything *inside* a system is physically ordinary, the masses and radii are unremarkable, the
orbits are real Keplerian rails, and the field is the same summed Newtonian gravity the campaign
uses. A test pins the star separations to that band, so the compression stays a stated choice
instead of drifting into an accident.

What it buys: a crossing under gentle thrust is on the order of five simulated days — under a minute
of real time at 10 000× — and roughly a day under powerful thrust. Both are trips you can actually
take in one sitting, which was the entire point of the compression.

### Adaptive stepping

The campaign's fixed 0.25 s step cannot serve this mode: 3×10¹¹ m at 0.25 s a step is 10⁹ steps. But
a coarse step near a surface tunnels straight through it. So explore chooses its step from the
state:

```
dt = clamp(0.05 x distance to the nearest surface / max(speed, 1),  0.25 s,  64 s)
```

One step therefore never covers more than 5 % of the gap to the nearest surface. Deep space runs at
the 64 s ceiling, a landing approach walks in quarter-seconds, and the choice is a pure function of
state, so it stays reproducible — explore records no solutions and does not need the campaign's
bit-identical guarantee, but determinism is free here and worth keeping. `Explorer.step` consumes a
*time budget* rather than a step count and never overshoots it, which is why warp reads as
sim-seconds per real second at every tier.

Explore's warp ladder is **1× / 10× / 100× / 1 000× / 10 000×** on `1`–`5`. The campaign keeps its
own 1/5/25/100 on `1`–`4`; the two modes do not share a warp scale and neither HUD shows the other's
numbers.

The forecast line is the path you would fly **if you cut thrust now** — the same adaptive coast,
computed in the same Web Worker as the campaign's prediction, whose request protocol gained a
`kind: 'mission' | 'coast'` discriminator to carry it. It terminates on surface contact or on its
step budget, and never on escape, because in this mode there is no escape.

### Nothing can go wrong

There are no fail states of any kind. Contact with any body at any speed is an **arrival**: the ship
parks on that surface, the world is logged, and you can leave again. Touchdown above 400 m/s
additionally sets `hardLanding`, which buys a redder particle burst and a different sound and
nothing else. No escape radius, no flight-time limit, no crash, no attempts, no par, no stars — the
snapshot's outcome is permanently `running`, and `Explorer` has no code path that can raise a loss.
Leaving the cluster for the menu keeps the flight exactly where it was, so a trip back to the
mission list is not a trip back to Harbor.

Departure from a landing is either gesture: **drag on the surface** exactly as in the campaign, or
`L` to lift off, which releases the ship five metres up carrying the world's own velocity so you can
simply thrust away.

### Controls

| Input | Action |
|---|---|
| `W` `A` `S` `D` | Thrust up / left / down / right in **world** space, not ship-relative (`W` is world +Y) |
| `Q` / `E` | Thrust retrograde / prograde along the current velocity |
| `T` | Toggle the engine: GENTLE (2 m/s²) ↔ POWERFUL (50 m/s²) |
| `1` `2` `3` `4` `5` | Time warp 1× / 10× / 100× / 1 000× / 10 000× |
| `L` | Lift off, when landed |
| `Tab` | Open / close the target list |
| Press + drag on the surface under the ship | Launch ballistically, the campaign's gesture on whichever of the thirty-seven worlds you are standing on |
| `Space` | Pause / resume |
| `F` | Toggle camera follow |
| `Esc` | Close the target list if it is open, otherwise leave for the menu |
| Wheel · pinch · drag empty space | Zoom and pan, as in the campaign — the zoom-out limit is raised here so the whole cluster fits |

`R` is not bound in this mode: there is no attempt to retry. The HUD shows altitude, speed, the
engine setting, warp and `WORLDS n / 37`, and never an attempt count or a `dv`, because explore
scores nothing.

### The discovery log

A world counts as visited when you land on it **or** pass within three of its radii. The count shows
as `WORLDS n / 37` in the explore HUD and on the EXPLORE card in the main menu.

The log persists to `localStorage` under its own key, `perihelion.discovery.v1`, entirely separate
from `perihelion.progress.v1` — a test asserts that writing one leaves the other untouched, so
exploring can never disturb campaign stars — and a corrupt or version-mismatched blob resets
silently rather than throwing, exactly as campaign progress does. It is written when a world is
reached, not once a frame.

Any of the thirty-seven can be set as a target from the searchable list on `Tab`, grouped by star;
searching a star's name pulls in its whole system. The HUD then reads out the target's name, the
range to its **surface**, the closing speed and an ETA. Closing speed subtracts the target's own
velocity, so a body whose orbit you are matching reads zero rather than pretending you are gaining
on it, and the ETA is `∞` whenever you are not actually closing.

The target is also marked on screen: a reticle while it is in view, and — far more often — a pointer
pinned to the edge of the viewport, angled at where the target actually is, captioned with its name
and range. At cluster scale most of what you care about is off-screen, so the pointer is usually the
only thing telling you which way to burn.

For the same reason, any body drawn smaller than a few pixels also gets a fixed-size ring in its own
colour. A world at that distance is otherwise a dot indistinguishable from the starfield behind it;
the ring is what separates the places you can go from the scenery.

---

## Architecture

Four layers with hard boundaries. Dependencies point strictly downward; nothing ever imports from a
layer above it.

| Layer | Contents | May import |
|---|---|---|
| `src/ui/` | Svelte 5 runes — HUD, level select, result modal, settings, tutorial, explore HUD and target list. Reads state, emits intents. | everything below |
| `src/render/` | PixiJS 8 / WebGL — stage, camera, starfield, bodies, trajectory, ship, aim overlay, effects. Draws state, never mutates it. | `sim/`, `physics/` |
| `src/sim/` | Campaign `World`, explore `Explorer`, `step`, launch, objectives, scoring, navigation, event bus. No DOM, no Pixi. | `physics/`, `levels/`, `universe/` |
| `src/physics/` | Pure functions: vectors, constants, Kepler rails, forces, integrator, prediction, collision, osculating elements, thrust, adaptive coasting. No state. | nothing outside `physics/` |

Three data-and-storage modules sit beside them and import nothing above themselves: `src/levels/`
(the campaign's twenty JSON levels and their schema), `src/universe/` (the Lantern Cluster and its
schema — body validation is shared with `levels/` rather than duplicated), and `src/state/` (the two
independent `localStorage` blobs).

`src/main.ts` is the only module that knows all four layers at once and the only one that owns a
clock. Its frame is a straight line with no back edges: input → step → events → snapshot → draw and
HUD. The only branch in it that matters is the mode:

```
campaign -> World.step(fixed substeps) -> predict       -> Stage.draw(.., level)
explore  -> Explorer.step(time budget) -> coastForecast -> Stage.draw(.., null)
```

`Explorer` is a **sibling of `World`, not a flag on it** — the campaign judges a shot and explore
judges nothing, so almost none of `World` would have been reused anyway, and bolting flags onto it
would have put the campaign's tests at risk for no gain. `ExplorerSnapshot` is defined as a superset
of `WorldSnapshot` and maps its own two states onto the existing phase union, which is why
**not one file in `src/render/` changed for explore mode** — the renderer is handed a snapshot it
already understands and a `null` level, so no pad, gate or altitude floor is drawn over a cluster
that has no objective.

The rule is enforceable because it is real: `pixi.js` is the only runtime dependency in
`package.json`, and it appears only under `render/`. `physics/` and `sim/` are plain TypeScript with
no runtime dependency and no browser API, which is exactly why they can be run headless in Node —
which is what the level-proof tests and the solver do.

---

## Testing

```
npm test
```

**831 tests across 35 files**, all passing (vitest, node environment for physics and sim, jsdom for
the Svelte components). They cover vector algebra, the Kepler solver against analytic periods, energy
drift on a closed orbit, step determinism and batched-versus-single equivalence, prediction equalling
flight exactly, gate tunnelling at maximum speed, landing-versus-crash behaviour exactly at the pad
edge and exactly at the speed limit, launch clamping, objective evaluation including swept-angle
wraparound, star thresholds, progress persistence against malformed and version-mismatched storage,
camera transform round-trips, out-of-order worker results being dropped, and component rendering.

Explore mode brought eleven new test files and 260 of those tests: thrust magnitudes and the
two-held-inputs clamp, `stepShipThrust` matching `stepShip` bit for bit at zero thrust and
reproducing ½at² in free space, the adaptive step's bounds and its 5 % gap rule, a coast that ends
on contact and provably never on escape, the cluster's 5 / 19 / 13 counts with every rail parent
resolving and every moon inside 0.4 of its planet's Hill radius, a 2 km/s impact producing a landing
rather than a loss, no timeout at any elapsed time and no loss at 10¹³ m from the origin, a world
counting as discovered exactly once, a discovery blob that cannot disturb campaign progress, and the
explore HUD, target list and target marker. The other twenty-four files — the ones the campaign shipped with — now
hold 571 tests, twenty-four more than the 547 they started at, and every one of them still passes:
the campaign did not regress to make room for this.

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
