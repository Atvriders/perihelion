# Explore Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a free-flight sandbox mode to Perihelion — five stars, nineteen planets and thirteen moons in one continuous simulated space, flown with a sandbox-only engine, with navigation aids and a discovery log, and no way to fail.

**Architecture:** `Explorer` is a sibling of `World`, not a flag on it — both sit on the same pure `physics/`. Explore maps its states onto the existing `Phase` union so `ExplorerSnapshot` stays assignable to `WorldSnapshot` and **not one file in `render/` changes**. Thrust is a new pure module plus one added integrator function; the fixed 0.25 s campaign step is replaced in this mode by a state-derived adaptive step, because crossing 3×10¹¹ m at 0.25 s per step is 10⁹ steps.

**Tech Stack:** Unchanged — TypeScript strict, Vite 7, Svelte 5 runes, PixiJS 8, Vitest 4.

## Global Constraints

- **The campaign must not regress.** 547 tests pass today. `src/sim/world.ts`, `src/sim/objectives.ts`, `src/sim/scoring.ts`, `src/physics/predict.ts` and every file in `src/render/` are **read-only** for this work unless a task explicitly says otherwise.
- SI units throughout. `G = 6.674e-11`. Campaign `SIM_DT = 0.25` is untouched.
- No `Math.random()`, no `Date.now()`, no wall-clock reads in `physics/`, `sim/` or `universe/`.
- `physics/` imports nothing outside `physics/`. `sim/` imports only `physics/`, `levels/`, `universe/`. Neither imports `pixi.js`, `svelte`, `window` or `document`.
- Strict TypeScript, no `any`. `verbatimModuleSyntax` is on — type-only imports **must** use `import type`. `noUnusedLocals` and `noUnusedParameters` are on.
- Explore mode has **no fail states**. No escape radius, no timeout, no crash. Ever.
- Fuel is unlimited. There is no fuel bar, no fuel field, no fuel anything.
- Test-driven: failing test first, then implementation.
- Individual tasks do **not** commit. One commit at the end, by the orchestrator.

---

## File Structure

| File | Responsibility | New? |
|---|---|---|
| `src/physics/thrust.ts` | Commanded acceleration from an input command | new |
| `src/physics/integrator.ts` | `+ stepShipThrust` (existing exports untouched) | modify |
| `src/physics/coast.ts` | `adaptiveDt` + ballistic `coastForecast` | new |
| `src/universe/schema.ts` | `UniverseDef` + `validateUniverse` | new |
| `src/levels/schema.ts` | export `validateBodyList` (refactor only) | modify |
| `src/universe/cluster.json` | The Lantern Cluster: 37 bodies | new |
| `src/universe/index.ts` | `CLUSTER`, `bodyById`, `starOf`, `systemsOf` | new |
| `src/sim/navigation.ts` | Range / closing speed / ETA to a target | new |
| `src/sim/explorer.ts` | The explore-mode sim | new |
| `src/sim/events.ts` | `+ landed`, `+ discovered` variants | modify |
| `src/state/discovery.ts` | Visited-world persistence | new |
| `src/workers/predictClient.ts` | `+ kind: 'mission' \| 'coast'` on the request | modify |
| `src/ui/ExploreHud.svelte` | Explore telemetry + target readout | new |
| `src/ui/TargetList.svelte` | Searchable body list grouped by star | new |
| `src/ui/NavMarker.svelte` | Target reticle + off-screen edge pointer | new |
| `src/ui/App.svelte` | `+ 'exploring'` screen | modify |
| `src/ui/LevelSelect.svelte` | `+ EXPLORE` entry | modify |
| `src/main.ts` | Explore loop, controls, camera range | modify |

---

## Task 1: Thrust

**Files:** Create `src/physics/thrust.ts`, `src/physics/thrust.test.ts`. Modify `src/physics/integrator.ts`, `src/physics/integrator.test.ts`.

**Produces:**
```ts
// physics/thrust.ts
export type ThrustLevel = 'gentle' | 'powerful'
export const THRUST_GENTLE = 2      // m/s^2
export const THRUST_POWERFUL = 50   // m/s^2
export type ThrustCommand = {
  direction: Vec2          // world-space, from WASD; ZERO when nothing held
  along: -1 | 0 | 1        // +1 prograde, -1 retrograde, from Q/E
  level: ThrustLevel
}
export function thrustMagnitude(level: ThrustLevel): number
export function thrustAcceleration(cmd: ThrustCommand, vel: Vec2): Vec2

// physics/integrator.ts — ADDED; stepShip and stepShipN must not change
export function stepShipThrust(ship: ShipState, bodies: BodyMap, thrust: Vec2, dt?: number): ShipState
```

**Implementation notes:**
- `thrustAcceleration`: build `sum = norm(cmd.direction) + along * norm(vel)`. If `sum` is zero-length, return `ZERO`. Otherwise return `scale(norm(sum), thrustMagnitude(cmd.level))`. Normalizing the *sum* is what stops two held inputs from producing √2× the thrust.
- `along` contributes nothing when `vel` is zero — there is no prograde without motion.
- `stepShipThrust` is the same velocity-Verlet as `stepShip` with the constant `thrust` added to the gravitational acceleration at **both** half-steps. Do not refactor `stepShip` to call it; a duplicated six lines is cheaper than risking the campaign's determinism guarantee.

- [ ] **Step 1: Write the failing tests**

```ts
// thrust.test.ts
import { describe, it, expect } from 'vitest'
import { thrustAcceleration, thrustMagnitude, THRUST_GENTLE, THRUST_POWERFUL } from './thrust'
import * as V from './vec2'
import type { ThrustCommand } from './thrust'

const cmd = (o: Partial<ThrustCommand> = {}): ThrustCommand =>
  ({ direction: V.ZERO, along: 0, level: 'gentle', ...o })

describe('thrustAcceleration', () => {
  it('is zero when nothing is commanded', () => {
    expect(thrustAcceleration(cmd(), V.vec(100, 0))).toEqual({ x: 0, y: 0 })
  })
  it('pushes along the commanded direction at the level magnitude', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(1, 0) }), V.ZERO)
    expect(V.len(a)).toBeCloseTo(THRUST_GENTLE, 9)
    expect(a.x).toBeGreaterThan(0)
  })
  it('uses the powerful magnitude when asked', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(0, 1), level: 'powerful' }), V.ZERO)
    expect(V.len(a)).toBeCloseTo(THRUST_POWERFUL, 9)
  })
  it('burns prograde along velocity and retrograde against it', () => {
    const pro = thrustAcceleration(cmd({ along: 1 }), V.vec(0, 500))
    const retro = thrustAcceleration(cmd({ along: -1 }), V.vec(0, 500))
    expect(pro.y).toBeGreaterThan(0)
    expect(retro.y).toBeLessThan(0)
    expect(V.len(pro)).toBeCloseTo(THRUST_GENTLE, 9)
  })
  it('never exceeds one input worth of thrust when two are held', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(1, 0), along: 1 }), V.vec(0, 500))
    expect(V.len(a)).toBeCloseTo(THRUST_GENTLE, 9)
  })
  it('ignores along when the ship is not moving', () => {
    expect(thrustAcceleration(cmd({ along: 1 }), V.ZERO)).toEqual({ x: 0, y: 0 })
  })
  it('cancels exactly when direction opposes an equal prograde burn', () => {
    const a = thrustAcceleration(cmd({ direction: V.vec(0, -1), along: 1 }), V.vec(0, 500))
    expect(V.len(a)).toBeCloseTo(0, 9)
  })
  it('reports its magnitudes', () => {
    expect(thrustMagnitude('gentle')).toBe(THRUST_GENTLE)
    expect(thrustMagnitude('powerful')).toBe(THRUST_POWERFUL)
  })
})
```

```ts
// append to integrator.test.ts
import { stepShipThrust } from './integrator'

describe('stepShipThrust', () => {
  it('is bit-identical to stepShip with zero thrust', () => {
    let a = circular()
    let b = circular()
    for (let i = 0; i < 500; i++) {
      a = stepShip(a, bodies)
      b = stepShipThrust(b, bodies, { x: 0, y: 0 })
    }
    expect(b.pos.x).toBe(a.pos.x)
    expect(b.pos.y).toBe(a.pos.y)
    expect(b.vel.x).toBe(a.vel.x)
    expect(b.vel.y).toBe(a.vel.y)
  })
  it('reproduces 1/2 a t^2 under constant thrust far from any mass', () => {
    const far = new Map()          // no bodies: pure thrust, no gravity
    const a = 3
    let s = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, t: 0 }
    const steps = 400
    for (let i = 0; i < steps; i++) s = stepShipThrust(s, far, { x: a, y: 0 })
    const t = steps * SIM_DT
    expect(s.pos.x).toBeCloseTo(0.5 * a * t * t, 6)
    expect(s.vel.x).toBeCloseTo(a * t, 9)
  })
  it('advances t by dt like the plain stepper', () => {
    const s = stepShipThrust(circular(), bodies, { x: 1, y: 0 })
    expect(s.t).toBeCloseTo(SIM_DT, 12)
  })
})
```

- [ ] **Step 2: Run — expect FAIL.** `npx vitest run src/physics/thrust.test.ts src/physics/integrator.test.ts`
- [ ] **Step 3: Implement `thrust.ts`, then add `stepShipThrust` to `integrator.ts`**
- [ ] **Step 4: Run both files — expect PASS, including every pre-existing integrator test**

---

## Task 2: Adaptive stepping and the coast forecast

**Files:** Create `src/physics/coast.ts`, `src/physics/coast.test.ts`.

**Consumes:** `stepShip` (integrator), `findContact` (collide), `snapshotAt` (rails), `decimate` (predict).
**Produces:**
```ts
export const DT_MIN = 0.25
export const DT_MAX = 64
export const DT_SAFETY = 0.05
export function adaptiveDt(pos: Vec2, vel: Vec2, snap: readonly BodySnapshot[]): number
export type CoastForecast = { points: Vec2[]; contactBodyId: string | null; seconds: number }
export type CoastOpts = { maxSubsteps?: number; maxSeconds?: number; maxPoints?: number }
export function coastForecast(ship: ShipState, bodies: BodyMap, opts?: CoastOpts): CoastForecast
```

**Implementation notes:**
- `adaptiveDt = clamp(DT_SAFETY * gap / max(|vel|, 1), DT_MIN, DT_MAX)` where `gap` is the distance from `pos` to the **nearest body surface** (`min over bodies of (|pos − r_i| − radius_i)`), floored at 1 m so a ship at the surface still gets `DT_MIN`. With no bodies at all, return `DT_MAX`.
- `coastForecast` loops `stepShip` with `dt = adaptiveDt(...)` recomputed each substep, testing `findContact` on every segment. Terminates on contact, on `maxSubsteps` (default 6000), or on `maxSeconds` (default `Infinity`). **It never terminates on escape** — explore has no escape. Decimate to `maxPoints` (default 700) with the existing `decimate` from `predict.ts`.
- Import `decimate` from `./predict` — do not reimplement it.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { adaptiveDt, coastForecast, DT_MIN, DT_MAX, DT_SAFETY } from './coast'
import { G } from './constants'
import * as V from './vec2'
import type { Body, BodySnapshot, ShipState } from './types'

const P: Body = { id: 'p', name: 'P', mass: 5.97e24, radius: 6.37e6, color: 0, fixed: { x: 0, y: 0 } }
const bodies = new Map([[P.id, P]])
const snap: BodySnapshot[] = [{ id: 'p', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, body: P }]

describe('adaptiveDt', () => {
  it('clamps to DT_MIN just above a surface at speed', () => {
    expect(adaptiveDt({ x: P.radius + 1e3, y: 0 }, { x: 0, y: 8e3 }, snap)).toBe(DT_MIN)
  })
  it('clamps to DT_MAX far from everything', () => {
    expect(adaptiveDt({ x: 1e12, y: 0 }, { x: 1e3, y: 0 }, snap)).toBe(DT_MAX)
  })
  it('never lets one step cover more than DT_SAFETY of the gap to the surface', () => {
    for (const alt of [1e5, 1e6, 1e8, 1e10]) {
      const pos = { x: P.radius + alt, y: 0 }
      const vel = { x: 0, y: 5e3 }
      const dt = adaptiveDt(pos, vel, snap)
      if (dt > DT_MIN && dt < DT_MAX) {
        expect(dt * V.len(vel)).toBeLessThanOrEqual(DT_SAFETY * alt * 1.0000001)
      }
    }
  })
  it('is deterministic', () => {
    const p = { x: 1e8, y: 2e8 }
    const v = { x: 1e3, y: -2e3 }
    expect(adaptiveDt(p, v, snap)).toBe(adaptiveDt(p, v, snap))
  })
  it('returns DT_MAX with no bodies', () => {
    expect(adaptiveDt({ x: 0, y: 0 }, { x: 1, y: 0 }, [])).toBe(DT_MAX)
  })
})

describe('coastForecast', () => {
  const surface = (speed: number, dir: number): ShipState =>
    ({ pos: { x: P.radius + 5, y: 0 }, vel: V.fromAngle(dir, speed), t: 0 })

  it('ends on contact for a lob straight up', () => {
    const f = coastForecast(surface(2e3, Math.PI / 2), bodies)
    expect(f.contactBodyId).toBe('p')
    expect(f.seconds).toBeGreaterThan(0)
  })
  it('does NOT end on escape — it runs to its budget instead', () => {
    const vesc = Math.sqrt((2 * G * P.mass) / P.radius)
    const f = coastForecast(surface(vesc * 2, Math.PI / 4), bodies, { maxSubsteps: 300 })
    expect(f.contactBodyId).toBeNull()
  })
  it('honours the substep cap', () => {
    const r = P.radius + 5e5
    const f = coastForecast(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * P.mass) / r) }, t: 0 },
      bodies, { maxSubsteps: 100 })
    expect(f.seconds).toBeLessThan(100 * DT_MAX + 1)
  })
  it('never returns more points than maxPoints, keeping the endpoints', () => {
    const r = P.radius + 5e5
    const f = coastForecast(
      { pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * P.mass) / r) }, t: 0 },
      bodies, { maxSubsteps: 4000, maxPoints: 120 })
    expect(f.points.length).toBeLessThanOrEqual(120)
    expect(f.points.length).toBeGreaterThan(1)
  })
  it('honours maxSeconds', () => {
    const f = coastForecast(surface(1e3, Math.PI / 2), bodies, { maxSeconds: 30 })
    expect(f.seconds).toBeLessThanOrEqual(30 + DT_MAX)
  })
})
```

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 3: Universe schema

**Files:** Create `src/universe/schema.ts`, `src/universe/schema.test.ts`. Modify `src/levels/schema.ts`.

**Produces:**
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

// levels/schema.ts — NEW export, extracted from the existing internal logic
export function validateBodyList(raw: unknown, errors: string[]): Body[] | null
```

**Implementation notes:**
- `src/levels/schema.ts` already validates a body array inside `validateLevel`. **Extract that logic into an exported `validateBodyList` and have `validateLevel` call it.** This is a pure refactor: every existing test in `src/levels/schema.test.ts` must still pass, unchanged. Do not alter any error message text — tests match on it.
- The origin rule stays in the shared helper: exactly one body `fixed` at `(0, 0)`. Bodies fixed elsewhere are legal (the cluster has four).
- `validateUniverse` adds: `startBodyId` names an existing body; `maxLaunchSpeed > 0`; `bodies` has at least two entries; and it collects **all** errors rather than throwing on the first.

- [ ] **Step 1: Write the failing tests** — a well-formed universe validates; a missing `startBodyId` is rejected naming the field; a `startBodyId` pointing at a non-existent id is rejected; `maxLaunchSpeed <= 0` is rejected; a rail with a missing parent is rejected (proving the shared body validation is wired in); two bodies fixed at the origin is rejected; all errors are collected, not just the first.
- [ ] **Step 2: Run — FAIL, including `npx vitest run src/levels/schema.test.ts` to confirm the refactor target is currently green**
- [ ] **Step 3: Extract `validateBodyList`, wire `validateLevel` to it, implement `validateUniverse`**
- [ ] **Step 4: Run BOTH — `npx vitest run src/universe/schema.test.ts src/levels/schema.test.ts`. Every pre-existing level-schema test must still pass.**

---

## Task 4: Navigation

**Files:** Create `src/sim/navigation.ts`, `src/sim/navigation.test.ts`.

**Produces:**
```ts
export type TargetInfo = { range: number; closing: number; eta: number }
export function targetInfo(shipPos: Vec2, shipVel: Vec2, target: BodySnapshot): TargetInfo
```

**Implementation notes:**
- `range = |target.pos − shipPos| − target.body.radius` (negative inside the body).
- `closing = dot(norm(target.pos − shipPos), shipVel − target.vel)` — **positive means approaching**. Note the sign: this is the component of *relative* velocity pointing at the target.
- `eta = closing > 0 ? range / closing : Infinity`.
- When ship and target coincide, `norm` yields `ZERO`, so `closing` is 0 and `eta` is `Infinity`. No division by zero.

- [ ] **Step 1: Write the failing tests** — range excludes the radius; range is negative inside the body; closing is positive when flying at the target and negative when flying away; a target moving away at the same speed as the ship gives `closing === 0` and `eta === Infinity`; a moving target's velocity is subtracted (a ship matching its velocity is not closing); ETA equals range/closing for a simple head-on approach; coincident positions do not produce `NaN`.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 5: Discovery log

**Files:** Create `src/state/discovery.ts`, `src/state/discovery.test.ts`.

**Produces:**
```ts
export const DISCOVERY_KEY = 'perihelion.discovery.v1'
export type Discovery = { version: 1; visited: string[] }
export function emptyDiscovery(): Discovery
export function loadDiscovery(store?: Storage): Discovery
export function saveDiscovery(d: Discovery, store?: Storage): void
export function markVisited(d: Discovery, bodyId: string): Discovery
export function visitRadius(body: Body): number    // 3 * body.radius
```

**Implementation notes:**
- Model this on the existing `src/state/progress.ts` — read it first and match its shape, its injectable `store` parameter and its recovery behaviour.
- `loadDiscovery` returns `emptyDiscovery()` on missing, unparseable, or wrong-`version` data. It never throws.
- `markVisited` is pure: returns a new `Discovery`, never duplicates an id, and preserves insertion order.
- **This must be entirely independent of `perihelion.progress.v1`.** A test asserts that writing discovery leaves a progress blob in the same store untouched.

- [ ] **Step 1: Write the failing tests** — round-trip; corrupt JSON resets; wrong version resets; missing key resets; `markVisited` is idempotent and pure (does not mutate its input); order preserved; `visitRadius` is 3× radius; writing discovery does not disturb a `perihelion.progress.v1` entry in the same Storage.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 6: The Lantern Cluster

**Files:** Create `src/universe/cluster.json`, `src/universe/index.ts`, `src/universe/cluster.test.ts`.

**Consumes:** `validateUniverse` (Task 3), `railStateAt`/`snapshotAt` (rails).
**Produces:**
```ts
export const CLUSTER: UniverseDef       // validated at module load; throws on bad data
export function bodyById(id: string): Body | undefined
export function starOf(id: string): Body | undefined      // walks rail parents to the root star
export function systemsOf(u: UniverseDef): { star: Body; members: Body[] }[]
```

**The five stars — use these exact values:**

| id | name | class | color | mass | radius | fixed position | planets | moons |
|---|---|---|---|---|---|---|---|---|
| `lantern` | Lantern | yellow | `0xffd27f` | 1.99e30 | 6.96e8 | (0, 0) | 5 | 4 |
| `ember` | Ember | red dwarf | `0xff7a5c` | 4.0e29 | 2.5e8 | (1.9e11, 0.4e11) | 3 | 2 |
| `corvus` | Corvus | blue-white | `0xbcd8ff` | 5.5e30 | 1.6e9 | (-2.2e11, 1.1e11) | 4 | 3 |
| `thule` | Thule | orange dwarf | `0xffb066` | 1.3e30 | 5.2e8 | (0.6e11, -2.6e11) | 4 | 2 |
| `pale` | Pale | white | `0xf2f5ff` | 9.0e29 | 3.4e8 | (-1.4e11, -2.1e11) | 3 | 2 |

**Authoring rules (all are validated by the test file — treat them as hard):**
- **37 bodies exactly:** 5 stars, 19 planets, 13 moons.
- Planet rails: `a` between 4e9 and 3e10 m, `e` between 0 and 0.25.
- Moon rails: `a` between 1e8 and 8e8 m, `e` between 0 and 0.1, **and** `a <= 0.4 * rHill` where
  `rHill = aPlanet * (mPlanet / (3 * mStar)) ** (1/3)`.
  This means small close-in planets get **no moons at all** — that is correct and physical, not a gap to fill.
- Planet masses 1e23–2e27 kg, radii 1.5e6–7.5e7 m. Moon masses 1e21–2e23 kg, radii 3e5–2.6e6 m.
- Colours come from the nine-class table in spec §7.1. **At least six classes must appear across the cluster, and every star system must contain at least three different classes.** No two bodies share an id; every body has a distinct `name`.
- Gas giants and ocean worlds carry an `atmosphere` value (0.5–0.9); airless rock, basalt and ice do not.
- `startBodyId` is a temperate world in the Lantern system; `startAngle` is `Math.PI / 2`; `maxLaunchSpeed` is `12000`.

- [ ] **Step 1: Author `cluster.json`** following the tables above
- [ ] **Step 2: Write `src/universe/index.ts`** — static `import cluster from './cluster.json'`, validate at module load, throw with the collected errors if invalid
- [ ] **Step 3: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { CLUSTER, bodyById, starOf, systemsOf } from './index'
import { validateUniverse } from './schema'
import { snapshotAt } from '../physics/rails'
import * as V from '../physics/vec2'

const stars = () => CLUSTER.bodies.filter(b => b.rail === undefined)
const planets = () => CLUSTER.bodies.filter(b => b.rail !== undefined && stars().some(s => s.id === b.rail!.parent))
const moons = () => CLUSTER.bodies.filter(b => b.rail !== undefined && !stars().some(s => s.id === b.rail!.parent))

describe('the Lantern Cluster', () => {
  it('validates', () => {
    const r = validateUniverse(JSON.parse(JSON.stringify(CLUSTER)))
    expect(r.ok, r.ok ? '' : r.errors.join(', ')).toBe(true)
  })
  it('has 5 stars, 19 planets and 13 moons', () => {
    expect(stars()).toHaveLength(5)
    expect(planets()).toHaveLength(19)
    expect(moons()).toHaveLength(13)
    expect(CLUSTER.bodies).toHaveLength(37)
  })
  it('uses unique ids and unique names', () => {
    expect(new Set(CLUSTER.bodies.map(b => b.id)).size).toBe(37)
    expect(new Set(CLUSTER.bodies.map(b => b.name)).size).toBe(37)
  })
  it('resolves every rail parent, with every body placed at t=0 and t=1e7', () => {
    for (const t of [0, 1e7]) {
      const snap = snapshotAt(new Map(CLUSTER.bodies.map(b => [b.id, b])), t)
      expect(snap).toHaveLength(37)
      for (const s of snap) expect(Number.isFinite(V.len(s.pos))).toBe(true)
    }
  })
  it('keeps every moon inside 0.4 of its planet Hill radius', () => {
    for (const m of moons()) {
      const p = bodyById(m.rail!.parent)!
      const s = starOf(p.id)!
      const rHill = p.rail!.a * Math.cbrt(p.mass / (3 * s.mass))
      expect(m.rail!.a, `${m.name} around ${p.name}`).toBeLessThanOrEqual(0.4 * rHill)
    }
  })
  it('keeps each star within 1.9e11..2.7e11 m of its nearest neighbour', () => {
    for (const a of stars()) {
      const d = Math.min(...stars().filter(b => b.id !== a.id).map(b => V.dist(a.fixed!, b.fixed!)))
      expect(d, a.name).toBeGreaterThanOrEqual(1.9e11)
      expect(d, a.name).toBeLessThanOrEqual(2.7e11)
    }
  })
  it('shows at least six colour classes, and three per system', () => {
    const colours = new Set(planets().concat(moons()).map(b => b.color))
    expect(colours.size).toBeGreaterThanOrEqual(6)
    for (const sys of systemsOf(CLUSTER)) {
      expect(new Set(sys.members.map(m => m.color)).size, sys.star.name).toBeGreaterThanOrEqual(3)
    }
  })
  it('keeps planet and moon orbits in their authored bands', () => {
    for (const p of planets()) {
      expect(p.rail!.a).toBeGreaterThanOrEqual(4e9)
      expect(p.rail!.a).toBeLessThanOrEqual(3e10)
      expect(p.rail!.e).toBeLessThanOrEqual(0.25)
    }
    for (const m of moons()) {
      expect(m.rail!.a).toBeGreaterThanOrEqual(1e8)
      expect(m.rail!.a).toBeLessThanOrEqual(8e8)
      expect(m.rail!.e).toBeLessThanOrEqual(0.1)
    }
  })
  it('starts on a real body', () => {
    expect(bodyById(CLUSTER.startBodyId)).toBeDefined()
  })
  it('walks rail parents up to the star', () => {
    for (const m of moons()) expect(starOf(m.id)!.rail).toBeUndefined()
  })
})
```

- [ ] **Step 4: Run — FAIL. Step 5: Fix the DATA until green.** If the Hill-radius rule rejects a moon, move the moon in or the planet out — do not weaken the test.

---

## Task 7: The Explorer

**Files:** Create `src/sim/explorer.ts`, `src/sim/explorer.test.ts`. Modify `src/sim/events.ts`.

**Consumes:** everything from Tasks 1–6, plus `findContact`, `elementsOf`, `altitudeAbove`, `relativeSpeed`, `dominantBody`, `surfacePoint`.
**Produces:**
```ts
// sim/events.ts — ADD these two variants to the existing SimEvent union
  | { type: 'landed'; bodyId: string; hard: boolean }
  | { type: 'discovered'; bodyId: string }

// sim/explorer.ts
export const HARD_LANDING_SPEED = 400     // m/s, cosmetic only
export const LIFTOFF_ALTITUDE = 5         // m above the surface
export type ExplorePhase = 'landed' | 'flying'
export type ExplorerSnapshot = WorldSnapshot & {
  explorePhase: ExplorePhase
  thrustLevel: ThrustLevel
  thrusting: boolean
  landedOn: string | null
  hardLanding: boolean
  targetId: string | null
  targetRange: number
  targetClosing: number
  targetEta: number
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

**Implementation notes:**
- Read `src/sim/world.ts` first and mirror its structure — trail handling, snapshot assembly and body-snapshot caching are all solved there. Do not import from it; do not modify it.
- Start state: `'landed'` on `universe.startBodyId` at `universe.startAngle`.
- `step(simSeconds)`: consume the budget in substeps of `min(adaptiveDt(...), remaining)`, integrating with `stepShipThrust` using the current command's acceleration. After each substep, test `findContact` on the segment.
- **On contact:** phase becomes `'landed'`, `landedOn` is the body, the ship is parked at the contact point, velocity is zeroed, `hardLanding = relSpeed > HARD_LANDING_SPEED`, and a `landed` event is emitted. **Never a `lost` event, at any speed.**
- **Visiting:** after each substep, any body within `visitRadius(body)` of the ship that is not yet in `visited` is added and a `discovered` event emitted. Landing always marks the body visited.
- `liftOff()` places the ship `LIFTOFF_ALTITUDE` above the landed body's surface at the landing angle, with the body's own velocity (so you lift off *with* a moving world, not into a wall of relative motion), and sets phase to `'flying'`.
- `launch(surfaceAngle, velocity)` mirrors `World.launch`: ship placed at `LAUNCH_ALTITUDE`-equivalent above the surface, given the body's velocity **plus** the launch velocity, phase `'flying'`, and a `launched` event.
- `snapshot()` sets `outcome` to `{ kind: 'running' }` always, `attempts` and `dv` to 0, and maps `explorePhase` onto the inherited `phase` field: `'landed' → 'aiming'`, `'flying' → 'flying'`.
- Adding two variants to `SimEvent` may break exhaustive `switch` statements elsewhere (`main.ts`). Fix any that arise — do not silence them with a default case that swallows the new events.

- [ ] **Step 1: Write the failing tests** — a fresh Explorer is `'landed'` on the start body and that body is already visited; `step` while landed does nothing; `liftOff` then `step` moves the ship; thrust changes the trajectory versus no thrust from the same state; **a 2 km/s impact produces a `landed` event with `hard: true` and never a `lost`**; the snapshot's `outcome.kind` is `'running'` after a hard impact; no timeout at `t` beyond any campaign limit; no escape loss at 1e13 m from the origin; passing within `visitRadius` of a body emits `discovered` once and only once; `setTarget` populates range/closing/eta and `null` clears them to `NaN`/`Infinity`; `step` never overshoots its `simSeconds` budget; a snapshot is structurally assignable to `WorldSnapshot` (assign it to a typed variable in the test).
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS, and re-run `npx vitest run src/sim/` to confirm `world.test.ts` is still green**

---

## Task 8: Coast forecasting in the worker

**Files:** Modify `src/workers/predictClient.ts`, `src/workers/predictClient.test.ts`.

**Produces:**
```ts
export type PredictRequest =
  | { kind: 'mission'; seq: number; ship: ShipState; opts: PredictOpts }
  | { kind: 'coast';   seq: number; ship: ShipState; opts: CoastOpts }
export type PredictorHandle = {
  setLevel(level: LevelDef): void
  setUniverse(universe: UniverseDef): void
  request(ship: ShipState, opts: PredictOpts): void
  requestCoast(ship: ShipState, opts: CoastOpts): void
  onResult(cb: (r: PredictResponse) => void): void
  latest(): PredictResponse | null
  dispose(): void
}
```

**Implementation notes:**
- `kind: 'mission'` must behave **exactly** as today. If an incoming request has no `kind`, treat it as `'mission'` so no existing caller or test breaks.
- `'coast'` calls `coastForecast` and maps its result into the existing `PredictResponse` shape: `points` as-is, and `end` as `{ kind: 'contact', ... }` when `contactBodyId` is set, else `{ kind: 'budget', t: seconds }`.
- The latest-wins coalescing is already correct — do not rewrite it.
- Every existing test in `predictClient.test.ts` must still pass untouched.

- [ ] **Step 1: Write the failing tests** — a `'coast'` request returns the same points as calling `coastForecast` directly; a request with no `kind` is handled as a mission (back-compat); `requestCoast` before `setUniverse` throws a clear error; out-of-order coast responses are still dropped by seq.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run the whole file — PASS, old tests included**

---

## Task 9: Explore UI components

**Files:** Create `src/ui/ExploreHud.svelte`, `src/ui/TargetList.svelte`, `src/ui/NavMarker.svelte`, and `src/ui/ExploreHud.test.ts`, `src/ui/TargetList.test.ts`, `src/ui/NavMarker.test.ts`.

**Implementation notes:**
- Read `src/ui/Hud.svelte` and `src/ui/format.ts` first; reuse `fmtDistance`, `fmtSpeed`, `fmtTime` and the existing CSS custom properties from `src/app.css`. Do not invent a second palette.
- Svelte 5 runes only: `$props()`, `$state()`, `$derived()`. No `export let`.
- `ExploreHud` props: `{ snap: ExplorerSnapshot; universe: UniverseDef; warp: 1|10|100|1000|10000 }`. Shows ALT, VEL, thrust level (GENTLE/POWERFUL), warp, `WORLDS n / 37`, and — when a target is set — its name, range, closing speed and ETA. Never shows attempts or dv.
- `TargetList` props: `{ universe: UniverseDef; visited: readonly string[]; targetId: string | null; onSelect: (id: string | null) => void; onClose: () => void }`. Bodies grouped by star, each row showing name and a visited tick. A text filter narrows the list. Rows are real `<button>`s.
- `NavMarker` props: `{ screen: { x: number; y: number }; onScreen: boolean; label: string; distance: number }`. When `onScreen`, draws a reticle at that point; otherwise clamps to the viewport edge and rotates a pointer toward the target. Pure presentation — the caller does the `worldToScreen` maths.

- [ ] **Step 1: Write the failing component tests** — the HUD shows the target name and a formatted range; the HUD shows `WORLDS 3 / 37` for three visited; the HUD renders `POWERFUL` after a thrust-level change; the HUD shows no target block when `targetId` is null; the target list groups by star and filters on typed text; selecting a row calls `onSelect` with that body id; a visited body renders its tick and an unvisited one does not; `NavMarker` renders at the given point when on-screen and clamps to the edge when not.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 10: App routing and the menu entry

**Files:** Modify `src/ui/App.svelte`, `src/ui/LevelSelect.svelte`. Create `src/ui/Explore.test.ts`.

**Implementation notes:**
- `App.svelte` gains an `'exploring'` screen alongside its existing states, plus props:
  `explore: ExplorerSnapshot | null`, `universe: UniverseDef`, `exploreWarp: 1|10|100|1000|10000`,
  `onExplore: () => void`, `onSetTarget: (id: string | null) => void`, `onExitExplore: () => void`.
  Existing props and campaign behaviour must not change.
- `LevelSelect.svelte` gains an **EXPLORE** entry, always unlocked, above the chapter rows, styled as a wide card with the cluster's name and `WORLDS n / 37`. It calls `onExplore`.
- `Tab` toggles the target list; `Esc` closes it if open, otherwise leaves explore mode.

- [ ] **Step 1: Write the failing tests** — the menu renders an EXPLORE entry and it is never disabled; clicking it calls `onExplore`; `App` renders the explore HUD when the screen is `'exploring'` and the campaign HUD otherwise; existing `LevelSelect` tests still pass.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run `npx vitest run src/ui/` — PASS, all pre-existing UI tests included**

---

## Task 11: Wiring explore into `main.ts`

**Files:** Modify `src/main.ts`.

**Implementation notes:** read `main.ts` in full first — it is heavily documented and its structure tells you where each piece goes.

- Add a `mode: 'campaign' | 'explore'` to the session state. Entering explore builds `new Explorer(CLUSTER, loadDiscovery().visited)`, frames the camera on the whole cluster with `fitBounds`, and points the predictor at the universe with `setUniverse`.
- Explore frame loop: `explorer.step(exploreWarp / 60)`, then route events (`landed` → `burst('land'|'crash')` + sfx, `discovered` → sfx blip), then `stage.draw(explorer.snapshot(), camera, forecast, aim, null)`. **Pass `null` for the level** so no pad, gate or altitude floor is drawn.
- Re-request the coast forecast every 4th frame, as the campaign does, via `requestCoast`.
- Keys, explore mode only: `W/A/S/D` build `ThrustCommand.direction` in world space (up is +Y in world, which is −Y on screen — the camera already flips this, so `W` must map to world `+Y`); `Q`/`E` set `along` to −1/+1; `T` toggles thrust level; `1`–`5` set warp to 1/10/100/1000/10000; `Tab` toggles the target list; `L` lifts off when landed; `Esc` exits to the menu. Campaign bindings are unchanged when `mode === 'campaign'`.
- Persist discovery with `saveDiscovery` whenever a `discovered` or `landed` event arrives — not every frame.
- Camera: raise the zoom-out limit in explore so the whole cluster fits, and clamp zoom-in as today. Below a threshold on-screen radius, bodies still need to be visible — the renderer already handles minimum sizes; do not touch `render/`.

- [ ] **Step 1: Implement the wiring**
- [ ] **Step 2: Verify `npx tsc --noEmit` is clean** — every error in `main.ts` is yours
- [ ] **Step 3: Verify `npx vite build` succeeds**

---

## Task 12: Docs and final verification

**Files:** Modify `README.md`.

- [ ] **Step 1: Add an "Explore mode" section to `README.md`** — what the Lantern Cluster is (5 stars / 19 planets / 13 moons), that it is the only mode with an engine and why, the honest note that star separations are compressed to ~1–2 AU so crossings are flyable, the control table, and the discovery log. Update the existing controls table to say which bindings are campaign-only. Update the test count to the real number from a run.
- [ ] **Step 2: Run the full gate:** `npm run typecheck && npm test && npm run build`
- [ ] **Step 3: Confirm the campaign did not regress** — the 547 pre-existing tests must all still pass alongside the new ones
- [ ] **Step 4: Hand back for the single orchestrator commit**

---

## Self-Review (completed)

**Spec coverage:** §4 architecture → Tasks 7, 9–11. §5 thrust → Task 1. §5.1 `stepShipThrust` + bit-identity guard → Task 1. §6 adaptive stepping → Task 2. §6.1 coast forecast + worker protocol → Tasks 2, 8. §7 the cluster + colours + Hill rule → Task 6. §7.2 validation + `validateBodyList` refactor → Task 3. §8 Explorer + no-fail rules + liftOff → Task 7. §9 navigation → Task 4. §10 discovery log → Task 5. §11 UI and controls → Tasks 9, 10, 11. §12 testing → distributed; the campaign-regression requirement is checked in Tasks 3, 7, 8, 10 and 12.

**Type consistency:** `ThrustCommand` is produced in Task 1 and consumed unchanged in Tasks 7 and 11. `CoastOpts`/`CoastForecast` produced in Task 2, consumed in Task 8. `UniverseDef` produced in Task 3, consumed in Tasks 6–11. `TargetInfo` produced in Task 4, consumed in Task 7. `Discovery`/`visitRadius` produced in Task 5, consumed in Tasks 7 and 11. `ExplorerSnapshot` produced in Task 7, consumed in Tasks 9–11. Warp is typed `1|10|100|1000|10000` in explore everywhere it appears, distinct from the campaign's `1|5|25|100`.

**Deliberate gaps:** `render/` gets no new tests because it gets no changes — that is the point of making `ExplorerSnapshot` assignable to `WorldSnapshot`. `main.ts` has no unit tests, as before; Task 11 is covered by the typecheck, the build, and manual browser verification by the orchestrator.
