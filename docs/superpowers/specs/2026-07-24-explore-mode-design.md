# Perihelion — Explore Mode Design Spec

**Date:** 2026-07-24
**Status:** Approved
**Builds on:** `2026-07-24-perihelion-design.md` (the campaign, shipped)

---

## 1. What it is

A second mode alongside the 20-level campaign: a free-flight sandbox in one
continuous simulated space containing five stars, nineteen planets and thirteen
moons — the **Lantern Cluster**. You fly star to star and planet to planet with
an engine, land wherever you like, and take off again. Nothing can kill you and
nothing is scored. The point is to go and look.

The campaign's rule is one shot and no engine. Explore mode deliberately breaks
that rule — it is the only place in the game with thrust — because star-to-star
travel on a single ballistic shot is not a game, it is a lottery.

## 2. Non-goals

- No objectives, no stars, no par, no fail states of any kind in this mode.
- No procedural generation. The cluster is one hand-authored data file.
- No new physics: same rails, same gravity, same collision code as the campaign.
- No changes to campaign behaviour. `World` is not modified.
- No fuel, no resource management, no ship upgrades, no economy.
- No 3D and no inclination — still strictly 2D, like everything else.

## 3. The honest compromise on scale

Real interstellar distances are ~4×10¹⁶ m. A planetary system here spans ~10¹⁰ m.
Flying between real stars, at any thrust a player would tolerate, takes years.

The Lantern Cluster therefore places its stars so that **each one's nearest
neighbour is 1.9–2.7×10¹¹ m away**, with the whole cluster spanning under
5×10¹¹ m — about one to three astronomical units, which is planet-spacing, not
star-spacing.
Everything *inside* a system stays physically sane; the cluster as a whole is a
deliberate compression, and the spec says so rather than pretending otherwise.

With that spacing: a crossing under gentle thrust is ~6 sim-days (≈54 s at
10 000× warp); under powerful thrust ~1.3 sim-days (≈11 s). Both are flyable.

## 4. Architecture

`Explorer` is a **sibling of `World`, not a flag on it.** Explore has no
objective, no fail states and a live engine — enough divergence that bolting
flags onto `World` would put the campaign's 547 passing tests at risk for no
gain. Both classes sit on the same pure `physics/`.

```
ui/            + ExploreHud, TargetList, NavMarker, and an 'exploring' screen
render/        UNCHANGED — Explorer's snapshot is assignable to WorldSnapshot
sim/           + explorer.ts, navigation.ts        (world.ts untouched)
physics/       + thrust.ts, coast.ts, one added integrator function
universe/      + cluster.json, schema.ts
state/         + discovery.ts
```

### 4.1 Reusing the renderer for free

`ExplorerSnapshot` is defined as `WorldSnapshot & { …explore-only fields }`, and
maps its own states onto the existing `Phase` union (`landed → 'aiming'`,
`flying → 'flying'`; `'won'` and `'lost'` never occur). `Stage.draw` therefore
works unchanged, with `level` passed as `null` so no pad, gate or altitude floor
is drawn. **No file in `render/` is modified.**

Navigation marks — the target reticle and the off-screen direction pointer — are
drawn in the **UI layer** as DOM positioned via `camera.worldToScreen`, not in
Pixi. Cheaper, testable in jsdom, and it keeps `render/` at zero blast radius.

## 5. Thrust

```ts
// physics/thrust.ts
export type ThrustLevel = 'gentle' | 'powerful'
export const THRUST_GENTLE = 2       // m/s^2
export const THRUST_POWERFUL = 50    // m/s^2
export type ThrustCommand = {
  /** World-space direction from WASD. ZERO when no directional key is held. */
  direction: Vec2
  /** +1 prograde, -1 retrograde, 0 none — from Q / E. */
  along: -1 | 0 | 1
  level: ThrustLevel
}
export function thrustMagnitude(level: ThrustLevel): number
export function thrustAcceleration(cmd: ThrustCommand, vel: Vec2): Vec2
```

`thrustAcceleration` sums the normalized WASD direction and the prograde/
retrograde unit vector along `vel`, normalizes the sum, and scales by the level's
magnitude — so holding two inputs never yields more thrust than one. With `vel`
at zero, `along` contributes nothing (there is no prograde to speak of).

Fuel is unlimited at both levels. The level toggles with `T` and is shown in the
HUD. Gentle is the default because at 2 m/s² a star's pull still shapes every
trajectory; powerful exists for when you just want to get somewhere.

### 5.1 Integrating with thrust

```ts
// physics/integrator.ts — ADDED, existing functions untouched
export function stepShipThrust(
  ship: ShipState, bodies: BodyMap, thrust: Vec2, dt?: number,
): ShipState
```

Same velocity-Verlet, with the constant commanded acceleration added to the
gravitational term at both half-steps. **A test asserts that
`stepShipThrust(s, b, ZERO, dt)` is bit-identical to `stepShip(s, b, dt)`** —
that equality is the guardrail proving the campaign cannot regress.

## 6. Adaptive stepping

The campaign's fixed 0.25 s step cannot serve explore mode: crossing 3×10¹¹ m at
0.25 s per step is 10⁹ steps. But a coarse step near a surface tunnels.

Explore therefore chooses its step size from the state:

```ts
// physics/coast.ts
export const DT_MIN = 0.25
export const DT_MAX = 64
export const DT_SAFETY = 0.05
export function adaptiveDt(pos: Vec2, vel: Vec2, snap: readonly BodySnapshot[]): number
```

`dt = clamp(DT_SAFETY × distanceToNearestSurface / max(speed, 1), DT_MIN, DT_MAX)`

A single step can therefore never cover more than 5 % of the gap to the nearest
surface, which keeps close approaches accurate while deep space runs at the
64 s ceiling. It is a pure function of state, so it stays reproducible — explore
does not need the campaign's bit-identical guarantee (it records no solutions),
but determinism is free here and worth keeping.

Warp tiers in explore are **1× / 10× / 100× / 1 000× / 10 000×** on keys `1`–`5`.
The campaign keeps its own 1/5/25/100 on `1`–`4`; the two modes do not share a
warp scale, and the HUD in each names its own.

Per frame, `Explorer.step(simSeconds)` advances a *time budget* rather than a
step count, subdividing by `adaptiveDt` and never overshooting the budget. The
caller passes `simSeconds = warp / 60`, so warp reads as "sim-seconds per real
second" regardless of how the budget is subdivided.

`ExplorerSnapshot` inherits `attempts` and `dv` from `WorldSnapshot` purely so it
stays structurally assignable for the renderer. Explore mode never scores, so
both are held at zero and no HUD in this mode displays them.

### 6.1 Forecast

```ts
export type CoastForecast = { points: Vec2[]; contactBodyId: string | null; seconds: number }
export function coastForecast(
  ship: ShipState, bodies: BodyMap, opts: { maxSubsteps?: number; maxSeconds?: number; maxPoints?: number },
): CoastForecast
```

The ballistic path you would fly **if you cut thrust now** — adaptive-stepped,
terminating on surface contact or budget. It never terminates on escape, because
in explore mode there is no escape. Capped at 6 000 substeps by default: with 37
bodies a longer forecast costs more than it tells you.

It runs in the **existing** prediction worker, whose protocol gains a discriminated
`kind: 'mission' | 'coast'` on the request. `'mission'` keeps today's exact
behaviour and today's tests; `'coast'` loads the universe's bodies and calls
`coastForecast`. The latest-wins coalescing already in `predictClient` is reused
untouched. Every existing worker test must still pass.

## 7. The Lantern Cluster

`src/universe/cluster.json`. Five stars, **all `fixed`** — one at the origin (the
schema permits exactly one body fixed at the origin) and four at fixed non-origin
positions. Static stars keep the cluster stable and keep intercepts legible; the
motion that matters is planetary.

| Star | Class | Colour | Mass (kg) | Radius (m) | Position (m) | Planets | Moons |
|---|---|---|---|---|---|---|---|
| Lantern | yellow | `0xffd27f` | 1.99e30 | 6.96e8 | (0, 0) | 5 | 4 |
| Ember | red dwarf | `0xff7a5c` | 4.0e29 | 2.5e8 | (1.9e11, 0.4e11) | 3 | 2 |
| Corvus | blue-white | `0xbcd8ff` | 5.5e30 | 1.6e9 | (−2.2e11, 1.1e11) | 4 | 3 |
| Thule | orange dwarf | `0xffb066` | 1.3e30 | 5.2e8 | (0.6e11, −2.6e11) | 4 | 2 |
| Pale | white | `0xf2f5ff` | 9.0e29 | 3.4e8 | (−1.4e11, −2.1e11) | 3 | 2 |

**37 bodies total: 5 stars, 19 planets, 13 moons.**

- Planet rails: semi-major axis **4×10⁹ – 3×10¹⁰ m**, eccentricity 0–0.25.
  Kept well inside the nearest star separation so systems stay visually distinct.
- Moon rails: semi-major axis **1×10⁸ – 8×10⁸ m**, eccentricity 0–0.1, and
  additionally bound by the real stability criterion

  ```
  a_moon  <=  0.4 x r_Hill        where  r_Hill = a_planet x (m_planet / (3 x m_star))^(1/3)
  ```

  Both constraints apply together, which has a deliberate consequence: a small
  planet close to its star has a Hill radius of ~10⁷ m and therefore **carries no
  moons at all**. Moons belong to the outer and heavier worlds, exactly as they
  do in reality. This is a validated rule, not a guideline — a moon outside
  0.4 r_Hill is a data error.
- Every planet and moon has a distinct name; no two bodies share an id.

### 7.1 Planet colours

Colour communicates world class at a glance — this is the "different colours"
requirement, made systematic rather than arbitrary:

| Class | Colour | Look |
|---|---|---|
| Molten | `0xff6b3d` | close-in, hot orange-red |
| Rock | `0x8a7a6b` | grey-brown, airless |
| Desert | `0xc9a227` | ochre, thin atmosphere |
| Ocean | `0x2f7fd4` | deep blue, `atmosphere` 0.6 |
| Ice | `0xbfe6ff` | pale blue-white, high albedo |
| Gas giant (amber) | `0xd9a05b` | large radius, `atmosphere` 0.8 |
| Gas giant (teal) | `0x4fb3a8` | large radius, `atmosphere` 0.8 |
| Methane | `0x9fd98a` | pale green |
| Basalt | `0x4a4a55` | near-black, small |

At least six of the nine classes must appear, and no star system may be
monochrome — every system carries at least three different classes.

### 7.2 Validation

```ts
// universe/schema.ts
export type UniverseDef = {
  id: string
  name: string
  bodies: Body[]
  startBodyId: string
  startAngle: number
  maxLaunchSpeed: number
}
export function validateUniverse(raw: unknown): { ok: true; universe: UniverseDef } | { ok: false; errors: string[] }
```

Body-level validation is shared with the campaign: `levels/schema.ts` exports its
existing body-array validator as `validateBodyList`, refactored out of
`validateLevel` **with every existing schema test still passing**. `UniverseDef`
has no objective, no par and no solution, so it gets its own top-level validator
rather than pretending to be a `LevelDef`.

## 8. The Explorer

```ts
// sim/explorer.ts
export type ExplorePhase = 'landed' | 'flying'
export type ExplorerSnapshot = WorldSnapshot & {
  explorePhase: ExplorePhase
  thrustLevel: ThrustLevel
  thrusting: boolean
  landedOn: string | null
  hardLanding: boolean
  targetId: string | null
  targetRange: number     // to the target's surface, m; NaN with no target
  targetClosing: number   // m/s, positive when closing
  targetEta: number       // s; Infinity when not closing
  visited: readonly string[]
}
export class Explorer {
  constructor(universe: UniverseDef, visited?: readonly string[])
  readonly universe: UniverseDef
  get phase(): ExplorePhase
  setCommand(cmd: ThrustCommand): void
  setTarget(id: string | null): void
  launch(surfaceAngle: number, velocity: Vec2): void
  liftOff(): void
  step(simSeconds: number): SimEvent[]
  snapshot(): ExplorerSnapshot
}
```

**Nothing is fatal.** Contact with any body at any speed sets `explorePhase` to
`'landed'`, parks the ship on that surface, and records the body as visited.
Touchdown above 400 m/s relative additionally sets `hardLanding`, which is
cosmetic — a flag for the HUD and a particle burst, never a failure. There is no
escape radius and no timeout; `outcome` in the snapshot is permanently
`{ kind: 'running' }`.

From `'landed'` you leave in either of two ways: **drag-launch** exactly as in
the campaign (`launch`), or **`liftOff()`**, which releases the ship at rest just
above the surface so you can simply thrust away.

## 9. Navigation

```ts
// sim/navigation.ts
export type TargetInfo = { range: number; closing: number; eta: number }
export function targetInfo(shipPos: Vec2, shipVel: Vec2, target: BodySnapshot): TargetInfo
```

- `range` = centre distance − target radius (negative inside the body)
- `closing` = `dot(norm(target.pos − ship.pos), ship.vel − target.vel)` — positive when approaching
- `eta` = `closing > 0 ? range / closing : Infinity`

Any body can be targeted from a searchable list grouped by star. The HUD shows
name, range, closing speed and ETA. When the target is off-screen, a marker
pinned to the viewport edge points at it, with its distance beside it. Without
this you cannot find anything: at cluster scale, most of the screen is empty.

## 10. Discovery log

```ts
// state/discovery.ts
export const DISCOVERY_KEY = 'perihelion.discovery.v1'
export type Discovery = { version: 1; visited: string[] }
export function loadDiscovery(store?: Storage): Discovery
export function saveDiscovery(d: Discovery, store?: Storage): void
export function markVisited(d: Discovery, bodyId: string): Discovery
export function visitRadius(body: Body): number   // 3 x radius
```

A body is visited when you land on it **or** pass within three of its radii.
Stored under its own key, entirely separate from `perihelion.progress.v1`, so
exploring can never disturb campaign stars. Corrupt or version-mismatched data
resets silently rather than throwing. The HUD shows `WORLDS n / 37`.

## 11. UI and controls

New: `ui/ExploreHud.svelte`, `ui/TargetList.svelte`, `ui/NavMarker.svelte`, and
an `'exploring'` screen in `App.svelte` reached from a new **EXPLORE** entry on
the main menu (always unlocked).

| Input | Action |
|---|---|
| `W` `A` `S` `D` | thrust up / left / down / right in world space |
| `Q` / `E` | thrust retrograde / prograde along velocity |
| `T` | toggle GENTLE ↔ POWERFUL |
| `1`–`5` | warp 1× / 10× / 100× / 1 000× / 10 000× |
| `Tab` | open the target list |
| `L` | lift off when landed |
| drag on surface | launch ballistically, as in the campaign |
| wheel / pinch | zoom · drag empty space to pan · `F` follow · `Esc` menu |

Zoom range extends far enough to frame the whole cluster; below a threshold
angular size, stars and planets draw as fixed-size points so they never vanish.

## 12. Testing

- **thrust** — zero command gives zero acceleration; gentle and powerful
  magnitudes; prograde aligns with velocity and retrograde opposes it; two
  simultaneous inputs never exceed a single input's magnitude; `along` is inert
  at zero velocity.
- **integrator** — `stepShipThrust(s, b, ZERO, dt)` is **bit-identical** to
  `stepShip(s, b, dt)`; constant thrust in free space reproduces `½at²` to
  tolerance.
- **adaptiveDt** — clamps to `[DT_MIN, DT_MAX]`; never lets a step cover more
  than `DT_SAFETY` of the gap to the nearest surface; deterministic.
- **coastForecast** — terminates on contact; never terminates on escape; honours
  its substep and point caps; endpoints preserved by decimation.
- **navigation** — range excludes the radius; closing is positive approaching and
  negative receding; ETA is Infinity while receding; a moving target's own
  velocity is subtracted.
- **universe** — validates; exactly 5 stars / 19 planets / 13 moons; every rail
  parent resolves and no cycles; ids unique; **every moon sits inside 0.4 × its
  planet's Hill radius**; at least six colour classes present; every system has at
  least three classes; each star's nearest neighbour is 1.9–2.7×10¹¹ m away.
- **explorer** — a 2 km/s impact lands rather than loses; no timeout at any
  elapsed time; no escape loss at any distance; `liftOff` then thrust changes the
  trajectory; landing records the body as visited; snapshot stays assignable to
  `WorldSnapshot`.
- **discovery** — round-trips; corrupt and version-mismatched blobs reset; is
  independent of `perihelion.progress.v1`.
- **regression** — the campaign's existing 547 tests must all still pass.
