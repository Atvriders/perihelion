# Perihelion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a browser space-gravity game where you drag-launch a ship off a planet's surface and coast under n-body Newtonian gravity to land on, orbit, or fly a gate at a target — across 20 hand-authored levels — shipped as a public GHCR image with a docker-compose that pulls it.

**Architecture:** Four strictly-downward layers. `physics/` is pure functions with no state and no DOM. `sim/` owns world state and the fixed-step loop. `render/` draws sim state with PixiJS and never mutates it. `ui/` is Svelte 5 runes reading a per-frame snapshot. Planets ride closed-form Kepler rails (no drift, exactly reproducible at any `t`); the ship is a massless test particle integrated with velocity-Verlet under the summed gravity of every body. Prediction reuses the flight integrator verbatim, so the forecast line is the flight.

**Tech Stack:** TypeScript (strict) · Vite 5 · Svelte 5 (runes) · PixiJS 8 (WebGL) · Vitest · @testing-library/svelte · tsx (headless scripts) · Docker (node:20 → nginx:alpine) · GitHub Actions → GHCR

## Global Constraints

- **Units:** SI everywhere in `physics/` and `sim/` — meters, kilograms, seconds. `G = 6.674e-11`. Conversion to km / km/s happens **only** in HUD formatting functions.
- **Fixed timestep:** `SIM_DT = 0.25` seconds. Time warp scales the *number of substeps per frame*, never `SIM_DT`. Every warp setting must produce a bit-identical path.
- **Determinism:** no `Math.random()`, no `Date.now()`, no wall-clock reads anywhere in `physics/` or `sim/`. Same inputs → identical float output, always.
- **Layer purity:** `physics/` imports nothing outside `physics/`. `sim/` imports only `physics/` and `levels/`. Neither may import `pixi.js`, `svelte`, or touch `window`/`document`.
- **Testability of render:** all render math (camera transforms, decimation) lives in modules that do **not** import `pixi.js`, so they are unit-testable in jsdom. Modules that import `pixi.js` contain no logic worth testing.
- **Launch time is always `t = 0`.** The world is paused at `t=0` until the shot commits. This is what makes a level's recorded `solution` a bare `(surfaceAngle, velocity)` pair.
- **Origin:** every level places its primary body at `(0, 0)`; `escapeRadius` is measured from the origin.
- **Strict TypeScript.** `strict: true`, no `any` in committed code, no non-null assertions on values that can genuinely be null.
- **Naming:** repo `perihelion`, image `ghcr.io/atvriders/perihelion`, container port `80`, host port `8090`, localStorage key `perihelion.progress.v1`.
- **Commits:** work happens on `master`. Per the user's workflow, individual tasks do **not** commit; the orchestrator makes one commit after full verification (`npm run typecheck && npm test && npm run build`). Task steps below that say "commit" mean "hand the diff back to the orchestrator".

---

## File Structure

| File | Responsibility |
|---|---|
| `src/physics/constants.ts` | `G`, `SIM_DT`, tolerances |
| `src/physics/vec2.ts` | Immutable 2D vector ops |
| `src/physics/types.ts` | `Body`, `BodySnapshot`, `ShipState`, `Rail` |
| `src/physics/rails.ts` | Kepler solver → body position/velocity at `t` |
| `src/physics/forces.ts` | Summed gravitational acceleration on a test particle |
| `src/physics/integrator.ts` | Velocity-Verlet fixed-dt step |
| `src/physics/orbit.ts` | Osculating elements (peri/apo/ecc/period) |
| `src/physics/collide.ts` | Surface contact, landing vs crash, gate segment-circle |
| `src/physics/predict.ts` | Forward trajectory sampling + curvature decimation |
| `src/levels/schema.ts` | `LevelDef`/`Objective` types + runtime validator |
| `src/levels/index.ts` | Level registry, ordering, unlock rule |
| `src/levels/*.json` | 20 levels + sandbox |
| `src/sim/events.ts` | Typed sim event union |
| `src/sim/world.ts` | World state, load, `step(n)`, reset, snapshot |
| `src/sim/launch.ts` | Drag → clamped launch vector |
| `src/sim/objectives.ts` | LAND / ORBIT / GATE evaluators + fail checks |
| `src/sim/scoring.ts` | Star rating |
| `src/state/progress.ts` | localStorage persistence |
| `src/workers/predictor.worker.ts` | Worker entry (thin) |
| `src/workers/predictClient.ts` | Coalescing request client + pure handler |
| `src/render/camera.ts` | Zoom/pan/follow + world↔screen (no pixi import) |
| `src/render/stage.ts` | Pixi app bootstrap + layer order |
| `src/render/starfield.ts` `bodies.ts` `trajectory.ts` `ship.ts` `aim.ts` `effects.ts` | Pixi draw layers |
| `src/render/palette.ts` | Observatory color tokens (no pixi import) |
| `src/ui/format.ts` | SI → display strings (no svelte import) |
| `src/ui/*.svelte` | HUD, level select, result modal, settings, tutorial, App |
| `src/audio/sfx.ts` | WebAudio synth cues |
| `src/main.ts` | rAF loop, input wiring, layer glue |
| `scripts/solve.ts` | Headless launch-space search → writes `solution` into level JSON |

---

## Task 1: Project scaffold + shared types

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `svelte.config.js`, `index.html`, `src/main.ts`, `src/app.css`
- Create: `src/physics/constants.ts`, `src/physics/vec2.ts`, `src/physics/types.ts`
- Create: `Dockerfile`, `nginx.conf`, `docker-compose.yml`, `.github/workflows/build.yml`, `.gitignore`
- Test: `src/physics/vec2.test.ts`

**Interfaces — Produces (LOCKED, every later task depends on these exact names):**

```ts
// src/physics/constants.ts
export const G = 6.674e-11            // m^3 kg^-1 s^-2
export const SIM_DT = 0.25            // seconds of sim time per integration step
export const KEPLER_TOLERANCE = 1e-12
export const KEPLER_MAX_ITER = 8

// src/physics/vec2.ts
export type Vec2 = { readonly x: number; readonly y: number }
export const vec = (x: number, y: number): Vec2 => ({ x, y })
export const ZERO: Vec2
export function add(a: Vec2, b: Vec2): Vec2
export function sub(a: Vec2, b: Vec2): Vec2
export function scale(a: Vec2, s: number): Vec2
export function len(a: Vec2): number
export function len2(a: Vec2): number
export function norm(a: Vec2): Vec2          // ZERO stays ZERO
export function dot(a: Vec2, b: Vec2): number
export function cross(a: Vec2, b: Vec2): number   // scalar z of a x b
export function rot(a: Vec2, radians: number): Vec2
export function fromAngle(radians: number, mag = 1): Vec2
export function angle(a: Vec2): number        // atan2(y, x)
export function dist(a: Vec2, b: Vec2): number

// src/physics/types.ts
export type Rail = {
  parent: string
  a: number            // semi-major axis, m
  e: number            // 0 <= e < 1
  phase: number        // mean anomaly at t=0, radians
  retrograde?: boolean
}
export type Body = {
  id: string
  name: string
  mass: number         // kg
  radius: number       // m
  color: number        // 0xRRGGBB
  atmosphere?: number  // 0..1 glow strength
  start?: boolean      // exactly one body per level
  fixed?: Vec2         // static position (mutually exclusive with rail)
  rail?: Rail
}
export type BodySnapshot = { id: string; pos: Vec2; vel: Vec2; body: Body }
export type ShipState = { pos: Vec2; vel: Vec2; t: number }
```

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "perihelion",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "preview": "vite preview",
    "solve": "tsx scripts/solve.ts"
  },
  "dependencies": {
    "pixi.js": "^8.6.0"
  },
  "devDependencies": {
    "@sveltejs/vite-plugin-svelte": "^5.0.0",
    "@testing-library/svelte": "^5.2.0",
    "@testing-library/jest-dom": "^6.6.0",
    "jsdom": "^25.0.0",
    "svelte": "^5.19.0",
    "svelte-check": "^4.1.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0",
    "vite": "^6.0.0",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable", "WebWorker"],
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["vitest/globals"]
  },
  "include": ["src/**/*.ts", "src/**/*.svelte", "scripts/**/*.ts", "*.config.ts"]
}
```

- [ ] **Step 3: Create `vite.config.ts` and `vitest.config.ts`**

`vite.config.ts`:
```ts
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  build: { target: 'es2022' },
})
```

`vitest.config.ts` — **gotcha:** Svelte 5 component tests need the `browser` resolve condition, otherwise `@testing-library/svelte` mounts against the SSR build and `render()` throws.
```ts
import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte({ hot: false })],
  resolve: { conditions: ['browser'] },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
})
```

`svelte.config.js`:
```js
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
export default { preprocess: vitePreprocess() }
```

`vitest.setup.ts`:
```ts
import '@testing-library/jest-dom/vitest'
```

- [ ] **Step 4: Create `index.html` + `src/app.css` + `src/main.ts` stub**

`index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    <meta name="color-scheme" content="dark" />
    <title>Perihelion</title>
  </head>
  <body>
    <div id="app"></div>
    <canvas id="stage"></canvas>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

`src/main.ts` (stub for now, wired in Task 20):
```ts
import './app.css'
console.info('perihelion boot')
```

`src/app.css` — observatory base: `background: #05070f`, monospace stack `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace`, `#stage { position: fixed; inset: 0; width: 100%; height: 100% }`, `#app { position: fixed; inset: 0; pointer-events: none }` with `pointer-events: auto` on interactive descendants.

- [ ] **Step 5: Write `src/physics/vec2.test.ts` (failing)**

```ts
import { describe, it, expect } from 'vitest'
import * as V from './vec2'

describe('vec2', () => {
  it('adds and subtracts componentwise', () => {
    expect(V.add(V.vec(1, 2), V.vec(3, 4))).toEqual({ x: 4, y: 6 })
    expect(V.sub(V.vec(1, 2), V.vec(3, 4))).toEqual({ x: -2, y: -2 })
  })
  it('computes length and normalizes', () => {
    expect(V.len(V.vec(3, 4))).toBe(5)
    expect(V.norm(V.vec(3, 4))).toEqual({ x: 0.6, y: 0.8 })
  })
  it('leaves the zero vector alone when normalizing', () => {
    expect(V.norm(V.ZERO)).toEqual({ x: 0, y: 0 })
  })
  it('rotates by pi/2 without drift', () => {
    const r = V.rot(V.vec(1, 0), Math.PI / 2)
    expect(r.x).toBeCloseTo(0, 12)
    expect(r.y).toBeCloseTo(1, 12)
  })
  it('round-trips angle and fromAngle', () => {
    const a = 1.234
    expect(V.angle(V.fromAngle(a, 7))).toBeCloseTo(a, 12)
    expect(V.len(V.fromAngle(a, 7))).toBeCloseTo(7, 9)
  })
  it('returns the scalar z-component from cross', () => {
    expect(V.cross(V.vec(1, 0), V.vec(0, 1))).toBe(1)
  })
  it('never mutates its inputs', () => {
    const a = V.vec(1, 2)
    V.add(a, V.vec(5, 5)); V.scale(a, 3); V.rot(a, 1)
    expect(a).toEqual({ x: 1, y: 2 })
  })
})
```

- [ ] **Step 6: Run `npm install` then `npx vitest run src/physics/vec2.test.ts` — expect FAIL (module not found)**
- [ ] **Step 7: Implement `constants.ts`, `vec2.ts`, `types.ts` exactly as specified in the Interfaces block above**
- [ ] **Step 8: Run the test — expect PASS**

- [ ] **Step 9: Create `Dockerfile`, `nginx.conf`, `docker-compose.yml`**

`Dockerfile` — glibc `node:20` (not alpine) to match the house pattern:
```dockerfile
FROM node:20 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
```

`nginx.conf`:
```nginx
server {
  listen 80;
  server_name _;
  root /usr/share/nginx/html;
  index index.html;
  location / { try_files $uri $uri/ /index.html; }
  location ~* \.(js|css|woff2|png|svg)$ {
    expires 30d;
    add_header Cache-Control "public, immutable";
  }
}
```

`docker-compose.yml` — **pulls the GitHub-hosted image, never builds locally:**
```yaml
# Perihelion. Pulls the CI-built public GHCR image; no local build needed.
#   docker compose up -d   ->   http://localhost:8090
services:
  perihelion:
    image: ghcr.io/atvriders/perihelion:latest
    container_name: perihelion
    restart: unless-stopped
    ports:
      - "8090:80"
```

- [ ] **Step 10: Create `.github/workflows/build.yml`**

```yaml
name: build

on:
  push:
    branches: [master, main]
  pull_request:
  workflow_dispatch:

jobs:
  web:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - run: npm run build
      - uses: actions/upload-artifact@v4
        with:
          name: web-dist
          path: dist

  docker-image:
    needs: web
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@v4
      - name: Compute lowercase image name
        id: img
        env:
          OWNER: ${{ github.repository_owner }}
        run: echo "image=ghcr.io/$(echo "$OWNER" | tr '[:upper:]' '[:lower:]')/perihelion" >> "$GITHUB_OUTPUT"
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          context: .
          push: ${{ github.event_name != 'pull_request' }}
          tags: |
            ${{ steps.img.outputs.image }}:latest
            ${{ steps.img.outputs.image }}:${{ github.sha }}
```

- [ ] **Step 11: Verify `npm run typecheck && npm test && npm run build` all pass**

---

## Task 2: Kepler rails

**Files:** Create `src/physics/rails.ts`, `src/physics/rails.test.ts`

**Interfaces — Consumes:** `vec2.ts`, `types.ts`, `constants.ts` (Task 1).
**Produces:**
```ts
export type BodyMap = ReadonlyMap<string, Body>
export function solveKepler(M: number, e: number): number   // eccentric anomaly E
export function railStateAt(body: Body, bodies: BodyMap, t: number): { pos: Vec2; vel: Vec2 }
export function snapshotAt(bodies: BodyMap, t: number): BodySnapshot[]
export function orbitalPeriod(a: number, parentMass: number): number
export function surfacePoint(b: BodySnapshot, angleRad: number): Vec2   // pos + fromAngle(angle, radius)
```

**Implementation notes (the actual math — do not improvise):**
- Mean motion `n = sqrt(G * M_parent / a^3)`; mean anomaly `M = phase + n * t` (negate `n` when `retrograde`).
- Solve `E - e sin E = M` by Newton: `E ← E - (E - e sinE - M) / (1 - e cosE)`, seed `E = M`, stop at `KEPLER_TOLERANCE` or `KEPLER_MAX_ITER`.
- True anomaly `ν = 2 atan2(sqrt(1+e) sin(E/2), sqrt(1-e) cos(E/2))`; radius `r = a(1 - e cos E)`.
- Position relative to parent: `fromAngle(ν, r)`. Velocity relative to parent: `sqrt(G M_parent * a)/r * (-sin E, sqrt(1-e²) cos E)`.
- `railStateAt` recurses into the parent (moon of a planet of a star) and **adds** the parent's state. Guard against cycles: throw `Error('rail cycle: <id>')` if recursion depth > 8.
- A body with `fixed` returns `{ pos: fixed, vel: ZERO }`.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { solveKepler, railStateAt, snapshotAt, orbitalPeriod } from './rails'
import { G } from './constants'
import * as V from './vec2'
import type { Body } from './types'

const SUN: Body = { id: 'sun', name: 'Sun', mass: 1.989e30, radius: 6.96e8, color: 0xffd27f, fixed: { x: 0, y: 0 } }
const planet = (e: number): Body =>
  ({ id: 'p', name: 'P', mass: 5.97e24, radius: 6.37e6, color: 0x4488ff, rail: { parent: 'sun', a: 1.496e11, e, phase: 0 } })
const mapOf = (...bs: Body[]) => new Map(bs.map(b => [b.id, b]))

describe('solveKepler', () => {
  it('is the identity for a circular orbit', () => {
    expect(solveKepler(1.2, 0)).toBeCloseTo(1.2, 12)
  })
  it('satisfies E - e sin E = M for eccentric orbits', () => {
    for (const e of [0.1, 0.5, 0.9]) {
      for (const M of [0.01, 1, 3, 5.9]) {
        const E = solveKepler(M, e)
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 10)
      }
    }
  })
})

describe('railStateAt', () => {
  it('holds radius constant on a circular rail', () => {
    const bodies = mapOf(SUN, planet(0))
    const r0 = V.len(railStateAt(bodies.get('p')!, bodies, 0).pos)
    const r1 = V.len(railStateAt(bodies.get('p')!, bodies, 5e6).pos)
    expect(r1).toBeCloseTo(r0, 0)          // within a metre over ~58 days
  })
  it('returns to the start after exactly one period', () => {
    const bodies = mapOf(SUN, planet(0.2))
    const T = orbitalPeriod(1.496e11, SUN.mass)
    const a = railStateAt(bodies.get('p')!, bodies, 0).pos
    const b = railStateAt(bodies.get('p')!, bodies, T).pos
    expect(V.dist(a, b) / 1.496e11).toBeLessThan(1e-9)
  })
  it('matches the vis-viva speed at any point of an eccentric rail', () => {
    const bodies = mapOf(SUN, planet(0.4))
    const a = 1.496e11
    for (const t of [0, 3e6, 9e6]) {
      const s = railStateAt(bodies.get('p')!, bodies, t)
      const r = V.len(s.pos)
      expect(V.len(s.vel)).toBeCloseTo(Math.sqrt(G * SUN.mass * (2 / r - 1 / a)), 2)
    }
  })
  it('adds the parent state for a moon of a planet', () => {
    const moon: Body = { id: 'm', name: 'M', mass: 7.3e22, radius: 1.7e6, color: 0xcccccc,
      rail: { parent: 'p', a: 3.84e8, e: 0, phase: 0 } }
    const bodies = mapOf(SUN, planet(0), moon)
    const p = railStateAt(bodies.get('p')!, bodies, 1e5)
    const m = railStateAt(moon, bodies, 1e5)
    expect(V.dist(p.pos, m.pos)).toBeCloseTo(3.84e8, 0)
  })
  it('runs a retrograde rail the other way', () => {
    const retro: Body = { id: 'r', name: 'R', mass: 1e22, radius: 1e6, color: 0xffffff,
      rail: { parent: 'sun', a: 1e10, e: 0, phase: 0, retrograde: true } }
    const bodies = mapOf(SUN, retro)
    expect(railStateAt(retro, bodies, 1000).pos.y).toBeLessThan(0)
  })
  it('throws on a rail cycle instead of blowing the stack', () => {
    const a: Body = { id: 'a', name: 'A', mass: 1, radius: 1, color: 0, rail: { parent: 'b', a: 1e9, e: 0, phase: 0 } }
    const b: Body = { id: 'b', name: 'B', mass: 1, radius: 1, color: 0, rail: { parent: 'a', a: 1e9, e: 0, phase: 0 } }
    expect(() => railStateAt(a, mapOf(a, b), 0)).toThrow(/cycle/)
  })
})

describe('snapshotAt', () => {
  it('returns one snapshot per body, carrying the body through', () => {
    const bodies = mapOf(SUN, planet(0))
    const snap = snapshotAt(bodies, 0)
    expect(snap).toHaveLength(2)
    expect(snap.map(s => s.id).sort()).toEqual(['p', 'sun'])
    expect(snap.find(s => s.id === 'p')!.body.radius).toBe(6.37e6)
  })
})
```

- [ ] **Step 2: Run tests — expect FAIL**
- [ ] **Step 3: Implement `rails.ts`**
- [ ] **Step 4: Run tests — expect PASS**

---

## Task 3: Forces + integrator

**Files:** Create `src/physics/forces.ts`, `src/physics/integrator.ts`, `src/physics/forces.test.ts`, `src/physics/integrator.test.ts`

**Interfaces — Consumes:** `vec2`, `types`, `constants`, `rails.snapshotAt` (Task 2).
**Produces:**
```ts
// forces.ts
export function gravityAt(pos: Vec2, snap: readonly BodySnapshot[]): Vec2
export function dominantBody(pos: Vec2, snap: readonly BodySnapshot[]): BodySnapshot | null  // strongest |a| contribution

// integrator.ts
export function stepShip(ship: ShipState, bodies: BodyMap, dt?: number): ShipState
export function stepShipN(ship: ShipState, bodies: BodyMap, n: number, dt?: number): ShipState
```

**Implementation notes:**
- `gravityAt` sums `G * m_i * d / |d|³` where `d = r_i - pos`. If `|d| < 1` metre, clamp `|d|` to 1 to avoid a divide-by-zero singularity (collision detection fires long before this in practice).
- `stepShip` is velocity-Verlet against **analytic** body positions:
  ```
  a0   = gravityAt(pos, snapshotAt(bodies, t))
  pos1 = pos + vel*dt + 0.5*a0*dt²
  a1   = gravityAt(pos1, snapshotAt(bodies, t + dt))
  vel1 = vel + 0.5*(a0 + a1)*dt
  t1   = t + dt
  ```
- `dt` defaults to `SIM_DT`. `stepShipN` loops `n` times — no shortcuts, because the whole determinism guarantee rests on identical arithmetic order.
- Performance: `snapshotAt` is called twice per step. Cache the `t + dt` snapshot as the next step's `t` snapshot inside `stepShipN` **only if** the test for bit-identical output between `stepShip` called n times and `stepShipN(n)` still passes.

- [ ] **Step 1: Write failing tests**

```ts
// forces.test.ts
import { describe, it, expect } from 'vitest'
import { gravityAt, dominantBody } from './forces'
import { G } from './constants'
import * as V from './vec2'
import type { BodySnapshot, Body } from './types'

const b = (id: string, mass: number, x: number): BodySnapshot => ({
  id, pos: { x, y: 0 }, vel: { x: 0, y: 0 },
  body: { id, name: id, mass, radius: 1e6, color: 0 } as Body,
})

describe('gravityAt', () => {
  it('pulls toward a single body with magnitude GM/r^2', () => {
    const snap = [b('a', 1e24, 1e8)]
    const a = gravityAt({ x: 0, y: 0 }, snap)
    expect(a.x).toBeGreaterThan(0)
    expect(V.len(a)).toBeCloseTo((G * 1e24) / 1e16, 12)
  })
  it('cancels exactly between two equal masses', () => {
    const snap = [b('a', 1e24, -1e8), b('b', 1e24, 1e8)]
    expect(V.len(gravityAt({ x: 0, y: 0 }, snap))).toBeCloseTo(0, 12)
  })
  it('is finite at zero separation', () => {
    expect(Number.isFinite(V.len(gravityAt({ x: 0, y: 0 }, [b('a', 1e24, 0)])))).toBe(true)
  })
})

describe('dominantBody', () => {
  it('picks the strongest attractor, not the nearest', () => {
    const snap = [b('tiny', 1e15, 1e6), b('huge', 1e30, 1e9)]
    expect(dominantBody({ x: 0, y: 0 }, snap)!.id).toBe('huge')
  })
  it('returns null with no bodies', () => {
    expect(dominantBody({ x: 0, y: 0 }, [])).toBeNull()
  })
})
```

```ts
// integrator.test.ts
import { describe, it, expect } from 'vitest'
import { stepShip, stepShipN } from './integrator'
import { G, SIM_DT } from './constants'
import * as V from './vec2'
import type { Body, ShipState } from './types'

const EARTH: Body = { id: 'e', name: 'E', mass: 5.972e24, radius: 6.371e6, color: 0, fixed: { x: 0, y: 0 } }
const bodies = new Map([[EARTH.id, EARTH]])
const R = 7.0e6
const circular = (): ShipState => ({
  pos: { x: R, y: 0 },
  vel: { x: 0, y: Math.sqrt((G * EARTH.mass) / R) },
  t: 0,
})
const energy = (s: ShipState) => 0.5 * V.len2(s.vel) - (G * EARTH.mass) / V.len(s.pos)

describe('velocity-Verlet integration', () => {
  it('keeps a circular orbit circular', () => {
    let s = circular()
    const period = 2 * Math.PI * Math.sqrt(R ** 3 / (G * EARTH.mass))
    s = stepShipN(s, bodies, Math.round(period / SIM_DT))
    expect(V.len(s.pos) / R).toBeCloseTo(1, 4)
  })
  it('conserves energy to better than 0.1% over ten revolutions', () => {
    const s0 = circular()
    const period = 2 * Math.PI * Math.sqrt(R ** 3 / (G * EARTH.mass))
    const s = stepShipN(s0, bodies, Math.round((10 * period) / SIM_DT))
    expect(Math.abs((energy(s) - energy(s0)) / energy(s0))).toBeLessThan(1e-3)
  })
  it('is time-reversible back to the start', () => {
    const s0 = circular()
    const fwd = stepShipN(s0, bodies, 400)
    const back = stepShipN({ ...fwd, vel: V.scale(fwd.vel, -1) }, bodies, 400)
    expect(V.dist(back.pos, s0.pos) / R).toBeLessThan(1e-6)
  })
  it('is bit-identical for stepShipN(n) and n calls to stepShip', () => {
    let a = circular()
    for (let i = 0; i < 250; i++) a = stepShip(a, bodies)
    const b = stepShipN(circular(), bodies, 250)
    expect(b.pos.x).toBe(a.pos.x)
    expect(b.pos.y).toBe(a.pos.y)
    expect(b.vel.x).toBe(a.vel.x)
    expect(b.vel.y).toBe(a.vel.y)
  })
  it('is deterministic across repeated runs', () => {
    const a = stepShipN(circular(), bodies, 1000)
    const b = stepShipN(circular(), bodies, 1000)
    expect(a).toEqual(b)
  })
  it('advances t by exactly n * SIM_DT', () => {
    expect(stepShipN(circular(), bodies, 40).t).toBeCloseTo(40 * SIM_DT, 9)
  })
})
```

- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement `forces.ts` then `integrator.ts`**
- [ ] **Step 4: Run — expect PASS**

---

## Task 4: Osculating orbital elements

**Files:** Create `src/physics/orbit.ts`, `src/physics/orbit.test.ts`

**Interfaces — Consumes:** `vec2`, `types`, `constants`.
**Produces:**
```ts
export type Elements = {
  a: number            // semi-major axis, m (Infinity when parabolic, negative when hyperbolic)
  e: number
  periapsis: number    // m from body centre
  apoapsis: number     // m from body centre, Infinity when e >= 1
  period: number       // s, Infinity when e >= 1
  bound: boolean
}
export function elementsOf(shipPos: Vec2, shipVel: Vec2, body: BodySnapshot): Elements
export function altitudeAbove(shipPos: Vec2, body: BodySnapshot): number   // surface-relative, may be negative
export function relativeSpeed(shipVel: Vec2, body: BodySnapshot): number
```

**Implementation notes:** with `μ = G·m`, `r = |pos − bodyPos|`, `v = |vel − bodyVel|`:
`energy = v²/2 − μ/r`; `a = −μ/(2·energy)`; angular momentum `h = cross(rVec, vVec)`;
`e = sqrt(max(0, 1 + 2·energy·h²/μ²))`; `periapsis = a(1−e)`; `apoapsis = a(1+e)` when bound;
`period = 2π sqrt(a³/μ)` when bound. Guard `energy ≈ 0` (parabolic) by treating `|energy| < 1e-9·μ/r` as unbound.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { elementsOf, altitudeAbove, relativeSpeed } from './orbit'
import { G } from './constants'
import type { BodySnapshot, Body } from './types'

const EARTH: BodySnapshot = {
  id: 'e', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 },
  body: { id: 'e', name: 'E', mass: 5.972e24, radius: 6.371e6, color: 0 } as Body,
}
const mu = G * EARTH.body.mass

describe('elementsOf', () => {
  it('reports e=0 and peri=apo=r for a circular orbit', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: Math.sqrt(mu / r) }, EARTH)
    expect(el.e).toBeCloseTo(0, 6)
    expect(el.periapsis).toBeCloseTo(r, 0)
    expect(el.apoapsis).toBeCloseTo(r, 0)
    expect(el.bound).toBe(true)
    expect(el.period).toBeCloseTo(2 * Math.PI * Math.sqrt(r ** 3 / mu), 0)
  })
  it('reports 0 < e < 1 and apo > peri for an elliptical orbit', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: 1.2 * Math.sqrt(mu / r) }, EARTH)
    expect(el.e).toBeGreaterThan(0)
    expect(el.e).toBeLessThan(1)
    expect(el.apoapsis).toBeGreaterThan(el.periapsis)
    expect(el.periapsis).toBeCloseTo(r, 0)   // launched at periapsis
  })
  it('marks an escape trajectory unbound with infinite apoapsis', () => {
    const r = 7e6
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: 1.6 * Math.sqrt(mu / r) }, EARTH)
    expect(el.bound).toBe(false)
    expect(el.e).toBeGreaterThanOrEqual(1)
    expect(el.apoapsis).toBe(Infinity)
    expect(el.period).toBe(Infinity)
  })
  it('subtracts the body velocity when the body is moving', () => {
    const moving: BodySnapshot = { ...EARTH, vel: { x: 0, y: 1000 } }
    const r = 7e6
    const co = Math.sqrt(mu / r)
    const el = elementsOf({ x: r, y: 0 }, { x: 0, y: co + 1000 }, moving)
    expect(el.e).toBeCloseTo(0, 6)
  })
})

describe('altitudeAbove and relativeSpeed', () => {
  it('measures altitude from the surface, negative below it', () => {
    expect(altitudeAbove({ x: 7.371e6, y: 0 }, EARTH)).toBeCloseTo(1e6, 3)
    expect(altitudeAbove({ x: 6e6, y: 0 }, EARTH)).toBeLessThan(0)
  })
  it('measures speed relative to the body, not the origin', () => {
    const moving: BodySnapshot = { ...EARTH, vel: { x: 100, y: 0 } }
    expect(relativeSpeed({ x: 130, y: 0 }, moving)).toBeCloseTo(30, 9)
  })
})
```

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 5: Collision, landing classification, gates

**Files:** Create `src/physics/collide.ts`, `src/physics/collide.test.ts`

**Interfaces — Consumes:** `vec2`, `types`, `orbit.relativeSpeed`.
**Produces:**
```ts
export type Contact = { bodyId: string; point: Vec2; surfaceAngle: number; relSpeed: number }
export function findContact(prev: Vec2, next: Vec2, snap: readonly BodySnapshot[], vel: Vec2): Contact | null
export function withinPad(surfaceAngle: number, padCenter: number, padHalfWidth: number): boolean
export function segmentHitsCircle(p0: Vec2, p1: Vec2, c: Vec2, r: number): boolean
export function angleDelta(from: number, to: number): number   // signed, wrapped to (-pi, pi]
```

**Implementation notes:**
- `findContact` must use the **segment** `prev→next`, not just the endpoint — at 100× warp a step can cover thousands of km and would otherwise tunnel straight through a planet. Use `segmentHitsCircle` per body; on a hit, compute the entry point by solving the quadratic for the smallest `s ∈ [0,1]` on `p0 + s(p1−p0)`, and report the earliest contact across all bodies.
- `surfaceAngle` is `angle(point − bodyPos)`, i.e. in the body's frame.
- `withinPad` compares `|angleDelta(padCenter, surfaceAngle)| <= padHalfWidth` so it works across the ±π seam.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { findContact, withinPad, segmentHitsCircle, angleDelta } from './collide'
import type { BodySnapshot, Body } from './types'

const body = (id: string, x: number, r: number, vx = 0): BodySnapshot => ({
  id, pos: { x, y: 0 }, vel: { x: vx, y: 0 },
  body: { id, name: id, mass: 1e22, radius: r, color: 0 } as Body,
})

describe('segmentHitsCircle', () => {
  it('detects a segment that passes through the circle', () => {
    expect(segmentHitsCircle({ x: -10, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, 1)).toBe(true)
  })
  it('rejects a segment that misses', () => {
    expect(segmentHitsCircle({ x: -10, y: 5 }, { x: 10, y: 5 }, { x: 0, y: 0 }, 1)).toBe(false)
  })
  it('rejects a segment that stops short even if the ray would hit', () => {
    expect(segmentHitsCircle({ x: -10, y: 0 }, { x: -5, y: 0 }, { x: 0, y: 0 }, 1)).toBe(false)
  })
})

describe('findContact', () => {
  it('returns null when the path stays clear', () => {
    expect(findContact({ x: 0, y: 1e8 }, { x: 1e6, y: 1e8 }, [body('a', 0, 1e6)], { x: 1e3, y: 0 })).toBeNull()
  })
  it('catches a hit even when a single step tunnels clean through the body', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 1e6)], { x: 8e5, y: 0 })
    expect(c).not.toBeNull()
    expect(c!.bodyId).toBe('a')
  })
  it('reports the entry point on the surface, not the centre', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 1e6)], { x: 8e5, y: 0 })!
    expect(c.point.x).toBeCloseTo(-1e6, 0)
    expect(c.surfaceAngle).toBeCloseTo(Math.PI, 6)
  })
  it('reports speed relative to a moving body', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 }, [body('a', 0, 1e6, 500)], { x: 800, y: 0 })!
    expect(c.relSpeed).toBeCloseTo(300, 6)
  })
  it('returns the earliest contact when the path crosses two bodies', () => {
    const c = findContact({ x: -1e8, y: 0 }, { x: 1e8, y: 0 },
      [body('far', 5e7, 1e6), body('near', -5e7, 1e6)], { x: 8e5, y: 0 })!
    expect(c.bodyId).toBe('near')
  })
})

describe('withinPad', () => {
  it('accepts an angle inside the arc', () => {
    expect(withinPad(0.1, 0, 0.2)).toBe(true)
  })
  it('rejects an angle outside the arc', () => {
    expect(withinPad(0.5, 0, 0.2)).toBe(false)
  })
  it('handles the +/-pi seam', () => {
    expect(withinPad(-3.1, 3.1, 0.2)).toBe(true)
  })
  it('accepts exactly at the edge', () => {
    expect(withinPad(0.2, 0, 0.2)).toBe(true)
  })
})

describe('angleDelta', () => {
  it('wraps to the short way round', () => {
    expect(angleDelta(3.0, -3.0)).toBeCloseTo(2 * Math.PI - 6.0, 9)
    expect(angleDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9)
  })
})
```

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 6: Level schema + validator

**Files:** Create `src/levels/schema.ts`, `src/levels/schema.test.ts`

**Interfaces — Consumes:** `physics/types`.
**Produces:**
```ts
export type Objective =
  | { kind: 'land';  bodyId: string; padCenter: number; padHalfWidth: number; landSpeedLimit: number }
  | { kind: 'orbit'; bodyId: string; revolutions: 1; minAltitude: number }
  | { kind: 'gate';  x: number; y: number; radius: number }

export type LevelDef = {
  id: string
  chapter: 1 | 2 | 3 | 4 | 5
  name: string
  hint: string
  bodies: Body[]
  startAngle: number
  maxLaunchSpeed: number
  escapeRadius: number
  maxFlightSeconds: number     // a shot that neither resolves nor escapes fails as 'timeout'
  timeScaleDefault: 1 | 5 | 25 | 100
  objective: Objective
  parAttempts: number
  parDv: number
  solution: { surfaceAngle: number; velocity: { x: number; y: number } } | null
}
export function validateLevel(raw: unknown): { ok: true; level: LevelDef } | { ok: false; errors: string[] }
```

Hand-written validator (no zod — keeps the runtime dependency list at exactly one). It must collect **all** errors, not throw on the first.

Rules enforced: required fields present and of the right type; `chapter` in 1..5; `bodies` non-empty; exactly one body with `start: true`; every `id` unique; each body has exactly one of `fixed` / `rail`; every `rail.parent` refers to an existing body id; `0 <= rail.e < 1`; `rail.a > 0`; `mass > 0`; `radius > 0`; exactly one body has `fixed` equal to the origin (the primary); `maxLaunchSpeed > 0`; `escapeRadius > 0`; `maxFlightSeconds > 0`; `timeScaleDefault ∈ {1,5,25,100}`; objective `bodyId` (land/orbit) refers to an existing body; `padHalfWidth ∈ (0, π]`; `landSpeedLimit > 0`; `minAltitude >= 0`; `gate.radius > 0`; `parAttempts >= 1`; `parDv > 0`; `solution` is null or a well-formed pair.

- [ ] **Step 1: Write failing tests** — one per rule, each asserting `ok === false` and that `errors` names the offending field; plus a positive case that a well-formed level validates. Example shape:

```ts
import { describe, it, expect } from 'vitest'
import { validateLevel } from './schema'

const good = () => ({
  id: 'l1', chapter: 1, name: 'First Light', hint: 'Drag to aim.',
  bodies: [
    { id: 'home', name: 'Home', mass: 7.35e22, radius: 1.737e6, color: 0x8899aa, start: true, fixed: { x: 0, y: 0 } },
  ],
  startAngle: 0, maxLaunchSpeed: 2500, escapeRadius: 5e8, timeScaleDefault: 1,
  objective: { kind: 'land', bodyId: 'home', padCenter: Math.PI, padHalfWidth: 0.25, landSpeedLimit: 300 },
  parAttempts: 3, parDv: 2000, solution: null,
})

describe('validateLevel', () => {
  it('accepts a well-formed level', () => {
    const r = validateLevel(good())
    expect(r.ok).toBe(true)
  })
  it('rejects a level with no start body', () => {
    const l = good(); delete (l.bodies[0] as Record<string, unknown>).start
    const r = validateLevel(l)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/start/)
  })
  it('rejects a rail pointing at a missing parent', () => {
    const l = good()
    l.bodies.push({ id: 'm', name: 'M', mass: 1e20, radius: 1e5, color: 0,
      rail: { parent: 'nope', a: 1e8, e: 0, phase: 0 } } as never)
    const r = validateLevel(l)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/parent/)
  })
  it('rejects duplicate body ids', () => { /* ... expect /duplicate/ ... */ })
  it('rejects e >= 1', () => { /* ... expect /eccentricity|e\b/ ... */ })
  it('rejects a body with both fixed and rail', () => { /* ... */ })
  it('rejects an objective naming a body that does not exist', () => { /* ... */ })
  it('collects every error rather than stopping at the first', () => {
    const r = validateLevel({ id: 'x' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(3)
  })
})
```

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 7: Trajectory prediction

**Files:** Create `src/physics/predict.ts`, `src/physics/predict.test.ts`

**Interfaces — Consumes:** `integrator.stepShip`, `collide.findContact`, `rails.snapshotAt`, `vec2`.
**Produces:**
```ts
export type PredictEnd =
  | { kind: 'contact'; contact: Contact; t: number }
  | { kind: 'escape'; t: number }
  | { kind: 'budget'; t: number }
export type Prediction = { points: Vec2[]; end: PredictEnd; states: ShipState[] }
export type PredictOpts = {
  maxSteps?: number        // default 40000
  escapeRadius: number
  sampleEvery?: number     // default 4 — keep every Nth state before decimation
  maxPoints?: number       // default 900
}
export function predict(ship: ShipState, bodies: BodyMap, opts: PredictOpts): Prediction
export function decimate(points: readonly Vec2[], maxPoints: number): Vec2[]
```

**Implementation notes:**
- Loop `stepShip`; after each step call `findContact(prev.pos, next.pos, snapshotAt(bodies, next.t), next.vel)` — identical to what the live sim does, so the forecast cannot disagree with the flight.
- Terminate on contact, on `len(pos) > escapeRadius`, or at `maxSteps`.
- `decimate` is Ramer–Douglas–Peucker-lite: keep first and last always; while `points.length > maxPoints`, drop the point with the smallest triangle area formed with its neighbours. Endpoints are never dropped.
- `states` holds the sampled (undecimated) states — the level solver and the orbit-objective tests need them.

- [ ] **Step 1: Write failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { predict, decimate } from './predict'
import { stepShipN } from './integrator'
import { G } from './constants'
import * as V from './vec2'
import type { Body, ShipState } from './types'

const MOON: Body = { id: 'home', name: 'Home', mass: 7.35e22, radius: 1.737e6, color: 0, start: true, fixed: { x: 0, y: 0 } }
const bodies = new Map([[MOON.id, MOON]])
const surface = (speed: number, dir: number): ShipState => ({
  pos: { x: MOON.radius + 5, y: 0 },
  vel: V.fromAngle(dir, speed),
  t: 0,
})

describe('predict', () => {
  it('ends in contact for a straight-up-and-down lob', () => {
    const p = predict(surface(500, Math.PI / 2), bodies, { escapeRadius: 5e8 })
    expect(p.end.kind).toBe('contact')
    if (p.end.kind === 'contact') expect(p.end.contact.bodyId).toBe('home')
  })
  it('ends in escape when launched above escape velocity', () => {
    const vesc = Math.sqrt((2 * G * MOON.mass) / MOON.radius)
    const p = predict(surface(vesc * 1.3, Math.PI / 4), bodies, { escapeRadius: 5e8 })
    expect(p.end.kind).toBe('escape')
  })
  it('runs out of budget on a stable orbit rather than terminating early', () => {
    const r = MOON.radius + 5
    const p = predict({ pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * MOON.mass) / r) }, t: 0 },
      bodies, { escapeRadius: 5e8, maxSteps: 500 })
    expect(p.end.kind).toBe('budget')
  })
  it('is the flight: predicted states match live integration exactly', () => {
    const s0 = surface(1200, 1.0)
    const p = predict(s0, bodies, { escapeRadius: 5e8, maxSteps: 300, sampleEvery: 1 })
    const live = stepShipN(s0, bodies, 100)
    expect(p.states[100].pos.x).toBe(live.pos.x)
    expect(p.states[100].pos.y).toBe(live.pos.y)
  })
  it('never returns more points than maxPoints', () => {
    const r = MOON.radius + 5
    const p = predict({ pos: { x: r, y: 0 }, vel: { x: 0, y: Math.sqrt((G * MOON.mass) / r) }, t: 0 },
      bodies, { escapeRadius: 5e8, maxSteps: 20000, maxPoints: 200 })
    expect(p.points.length).toBeLessThanOrEqual(200)
  })
})

describe('decimate', () => {
  it('keeps the endpoints', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: i, y: Math.sin(i / 5) * 10 }))
    const d = decimate(pts, 20)
    expect(d[0]).toEqual(pts[0])
    expect(d[d.length - 1]).toEqual(pts[pts.length - 1])
    expect(d.length).toBeLessThanOrEqual(20)
  })
  it('is a no-op when already short enough', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }]
    expect(decimate(pts, 50)).toEqual(pts)
  })
  it('drops the collinear middle first', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 9 }]
    expect(decimate(pts, 3)).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 9 }])
  })
})
```

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 8: Objectives + failure evaluation

**Files:** Create `src/sim/objectives.ts`, `src/sim/objectives.test.ts`

**Interfaces — Consumes:** `physics/collide`, `physics/orbit`, `levels/schema.Objective`.
**Produces:**
```ts
export type ObjectiveProgress = { sweptAngle: number; gatePassed: boolean; lastAngle: number | null }
export const initialProgress = (): ObjectiveProgress => ({ sweptAngle: 0, gatePassed: false, lastAngle: null })

export type Outcome =
  | { kind: 'running' }
  | { kind: 'won' }
  | { kind: 'lost'; reason: 'hard-impact' | 'wrong-body' | 'escaped' | 'too-low' | 'timeout' }

export function advanceProgress(
  p: ObjectiveProgress, obj: Objective, prev: Vec2, next: Vec2, snap: readonly BodySnapshot[]
): ObjectiveProgress

export function evaluate(
  obj: Objective, p: ObjectiveProgress, contact: Contact | null,
  shipPos: Vec2, snap: readonly BodySnapshot[], escapeRadius: number
): Outcome
```

**Implementation notes:**
- **orbit:** each step, add `angleDelta(lastAngle, currentAngle)` where the angle is the ship's bearing from the target body's *current* position. Accumulating the signed delta is what makes a full revolution detectable and what stops a wobbling ship from banking fake progress. Won when `|sweptAngle| >= 2π`. Lost with `too-low` when `altitudeAbove < minAltitude`.
- **gate:** `segmentHitsCircle(prev, next, gateCenter, gateRadius)` — segment-based so a 100× warp step cannot tunnel through.
- **land:** on contact with `obj.bodyId`, `withinPad(...) && relSpeed <= landSpeedLimit` → won; otherwise `hard-impact`. Contact with any other body → `wrong-body`.
- Escape (`|shipPos| > escapeRadius`) always loses, in every objective kind, and is checked before the win checks.
- `evaluate` takes `maxFlightSeconds` as its final parameter and returns `lost/'timeout'` once `shipPos`'s ship time exceeds it. Without this a shot that settles into a stable non-winning orbit would run forever — in the game *and* in the test suite.

- [ ] **Step 1: Write failing tests** covering: a clean landing wins; the same landing 1 m/s over the limit is `hard-impact`; landing just outside the pad arc is `hard-impact`; hitting a non-target body is `wrong-body`; a full 2π sweep wins the orbit objective; a 1.9π sweep does not; sweeping backwards then forwards nets to zero; dropping below `minAltitude` loses with `too-low`; a gate crossing at extreme speed still registers; crossing the escape radius loses regardless of objective.

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 9: World, launch, events

**Files:** Create `src/sim/events.ts`, `src/sim/world.ts`, `src/sim/launch.ts`, `src/sim/world.test.ts`, `src/sim/launch.test.ts`

**Interfaces — Consumes:** everything in `physics/`, `levels/schema`, `sim/objectives`.
**Produces:**
```ts
// events.ts
export type SimEvent =
  | { type: 'launched'; dv: number }
  | { type: 'won'; attempts: number; dv: number }
  | { type: 'lost'; reason: Outcome extends { kind: 'lost'; reason: infer R } ? R : never }
  | { type: 'contact'; contact: Contact }
  | { type: 'reset' }

// world.ts
export type Phase = 'aiming' | 'flying' | 'won' | 'lost'
export type WorldSnapshot = {
  t: number
  phase: Phase
  ship: ShipState | null
  bodies: BodySnapshot[]
  trail: Vec2[]
  attempts: number
  dv: number
  outcome: Outcome
  elements: Elements | null
  dominantId: string | null
  altitude: number
  relSpeed: number
  rangeToTarget: number
}
export class World {
  constructor(level: LevelDef)
  readonly level: LevelDef
  get phase(): Phase
  launch(surfaceAngle: number, velocity: Vec2): void   // only valid while 'aiming'
  step(n: number): SimEvent[]                          // no-op unless 'flying'
  retry(): void                                        // back to 'aiming', t=0, attempts kept
  snapshot(): WorldSnapshot
  aimPreviewState(surfaceAngle: number, velocity: Vec2): ShipState
}

// launch.ts
export function launchVectorFromDrag(
  dragStart: Vec2, dragNow: Vec2, worldPerPixel: number, maxSpeed: number, surfaceNormal: Vec2
): { velocity: Vec2; power: number }    // power in 0..1
export function surfaceAngleFromPoint(point: Vec2, bodyPos: Vec2): number
```

**Implementation notes:**
- `launchVectorFromDrag`: raw `= (dragStart − dragNow) * worldPerPixel * SPEED_PER_METRE`. Clamp magnitude to `maxSpeed`. Then clamp direction: if the angle between the vector and `surfaceNormal` exceeds 88°, rotate it to exactly 88° off the normal on the nearer side. `power = |velocity| / maxSpeed`.
- `World.step` keeps a `trail: Vec2[]` capped at 2000 points (drop-oldest) so long flights do not grow memory without bound.
- `World.retry()` restores `t=0`, `phase='aiming'`, clears trail and progress, keeps `attempts`.
- `World.launch` increments `attempts` and records `dv = |velocity|`.

- [ ] **Step 1: Write failing tests** for: a fresh world is `aiming` with `ship === null`; `step()` while aiming is a no-op returning `[]`; `launch()` emits `launched` and moves to `flying`; a level whose solution lands emits `won` with the right attempt count; `retry()` resets `t` and trail but not `attempts`; trail is capped at 2000; `snapshot()` reports altitude/relSpeed/elements consistent with `orbit.ts` for a known state; drag clamping never produces a vector pointing into the body; `power` saturates at 1 for a huge drag; `surfaceAngleFromPoint` round-trips with `rails.surfacePoint`.

- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 10: Scoring + progress persistence

**Files:** Create `src/sim/scoring.ts`, `src/state/progress.ts`, `src/sim/scoring.test.ts`, `src/state/progress.test.ts`

**Interfaces:**
```ts
// scoring.ts
export function starsFor(level: LevelDef, attempts: number, dv: number): 1 | 2 | 3

// state/progress.ts
export type LevelRecord = { stars: 0 | 1 | 2 | 3; bestAttempts: number | null; bestDv: number | null }
export type Progress = {
  version: 1
  levels: Record<string, LevelRecord>
  settings: { muted: boolean; reducedMotion: boolean }
}
export const PROGRESS_KEY = 'perihelion.progress.v1'
export function emptyProgress(): Progress
export function loadProgress(store?: Storage): Progress
export function saveProgress(p: Progress, store?: Storage): void
export function recordWin(p: Progress, levelId: string, stars: 1|2|3, attempts: number, dv: number): Progress
export function isChapterUnlocked(p: Progress, chapter: number, levels: readonly LevelDef[]): boolean
```

**Implementation notes:**
- `starsFor`: 3 when `attempts <= parAttempts && dv <= parDv`; 2 when `attempts <= parAttempts`; else 1.
- `loadProgress` returns `emptyProgress()` on missing, unparseable, or wrong-`version` data — never throws. `store` defaults to `globalThis.localStorage` and is injectable so tests need no jsdom storage mocking.
- `recordWin` is pure: returns a new Progress, keeping the **best** (max stars, min attempts, min dv).
- `isChapterUnlocked`: chapter 1 always; chapter N>1 when at least 3 levels of chapter N−1 have `stars >= 1`.

- [ ] **Step 1: Write failing tests** covering every star boundary (exactly at par, one over par on each axis), corrupt-JSON recovery, version-mismatch reset, best-of merging on a worse repeat win, and the unlock rule at 2 vs 3 solved levels.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 11: Prediction worker + coalescing client

**Files:** Create `src/workers/predictor.worker.ts`, `src/workers/predictClient.ts`, `src/workers/predictClient.test.ts`

**Interfaces:**
```ts
export type PredictRequest = { seq: number; ship: ShipState; opts: PredictOpts }
export type PredictResponse = { seq: number; points: Vec2[]; end: PredictEnd }
export function handleRequest(req: PredictRequest, bodies: BodyMap): PredictResponse   // pure, testable
export type PredictorHandle = {
  setLevel(level: LevelDef): void
  request(ship: ShipState, opts: PredictOpts): void
  onResult(cb: (r: PredictResponse) => void): void
  latest(): PredictResponse | null
  dispose(): void
}
export function createPredictor(makeWorker: () => Worker): PredictorHandle
```

**Implementation notes:**
- The worker itself is a five-line shim: receive `{ level }` → rebuild the `BodyMap`; receive a `PredictRequest` → `postMessage(handleRequest(req, bodies))`. All logic lives in `handleRequest`, which is a plain function and therefore unit-testable without spawning a worker.
- The client is **latest-wins**: it tracks `lastSent` and drops any response whose `seq` is older than the newest received. During a drag this is what keeps the forecast from flickering between stale arcs.
- Instantiate in `main.ts` as `new Worker(new URL('./workers/predictor.worker.ts', import.meta.url), { type: 'module' })` — the Vite-native form; do not use a string path.
- Tests inject a fake worker (a tiny object with `postMessage` / `onmessage` / `terminate`), so no real worker is spawned in jsdom.

- [ ] **Step 1: Write failing tests:** `handleRequest` returns the same points as calling `predict` directly; out-of-order responses are dropped (send seq 1, 2; deliver 2 then 1; `latest()` is 2); `dispose()` terminates the worker; `request()` before `setLevel()` throws a clear error.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 12: Camera + palette (pure render math)

**Files:** Create `src/render/camera.ts`, `src/render/palette.ts`, `src/render/camera.test.ts`

**Interfaces:**
```ts
// palette.ts — the observatory tokens, used by every render layer and the CSS
export const PALETTE = {
  space: 0x05070f, spaceEdge: 0x0a1020,
  trace: 0x4de3ff,        // forecast line
  traceDim: 0x1d5f75,
  trail: 0xffb454,        // actual flown path
  ship: 0xffffff,
  pad: 0x5cff9d,
  padFail: 0xff5c6e,
  gate: 0xc38bff,
  hud: 0xcfe4ff,
  warn: 0xffd166,
  danger: 0xff5c6e,
  star: 0xdfe9ff,
} as const

// camera.ts — no pixi import, pure math
export type Camera = { center: Vec2; scale: number; viewW: number; viewH: number }  // scale = pixels per metre
export function worldToScreen(c: Camera, p: Vec2): Vec2
export function screenToWorld(c: Camera, p: Vec2): Vec2
export function zoomAt(c: Camera, screenPoint: Vec2, factor: number, min: number, max: number): Camera
export function panBy(c: Camera, screenDelta: Vec2): Camera
export function follow(c: Camera, target: Vec2, lerp: number): Camera
export function fitBounds(points: readonly Vec2[], viewW: number, viewH: number, padding: number): Camera
```

**Implementation notes:** `worldToScreen = (p − center) * scale * (1, −1) + (viewW/2, viewH/2)` — the Y flip puts positive-Y up, as every orbital diagram in the world does. `zoomAt` must keep the world point under `screenPoint` fixed (zoom-to-cursor).

- [ ] **Step 1: Write failing tests:** `screenToWorld(worldToScreen(p)) === p` within 1e-6 for several cameras; the viewport centre maps to `camera.center`; positive world-Y maps to a *smaller* screen-Y; `zoomAt` keeps the point under the cursor fixed; `zoomAt` clamps to min/max; `fitBounds` contains every input point within the padded viewport.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 13: Pixi render layers

**Files:** Create `src/render/stage.ts`, `starfield.ts`, `bodies.ts`, `trajectory.ts`, `ship.ts`, `aim.ts`, `effects.ts`

**Interfaces — Consumes:** `camera.ts`, `palette.ts`, `WorldSnapshot`.
**Produces:**
```ts
export type Stage = {
  app: Application
  resize(w: number, h: number): void
  draw(snap: WorldSnapshot, cam: Camera, forecast: readonly Vec2[], aim: AimOverlay | null): void
  burst(kind: 'land' | 'crash' | 'gate', at: Vec2): void
  destroy(): void
}
export type AimOverlay = { from: Vec2; to: Vec2; power: number; valid: boolean }
export async function createStage(canvas: HTMLCanvasElement): Promise<Stage>
```

**Implementation notes (PixiJS 8 API — v7 syntax will not compile):**
```ts
const app = new Application()
await app.init({ canvas, background: PALETTE.space, antialias: true, resolution: devicePixelRatio, autoDensity: true })
const g = new Graphics()
g.clear()
g.circle(x, y, r).fill({ color: PALETTE.pad, alpha: 0.9 })
g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke({ width: 2, color: PALETTE.trace, alpha: 0.85 })
app.stage.addChild(container)
```
- Layer order bottom→top: starfield, bodies, pads/gates, trail, forecast, ship, aim, effects.
- **Starfield:** three parallax layers, each a `Container` of small `Graphics` dots generated once from a *fixed seeded LCG* (`seed = 0x9e3779b9`) — deterministic, no `Math.random()`. Layers translate by `camera.center * depthFactor`, they do not scale.
- **Bodies:** filled disc + a soft atmosphere ring drawn as 4 concentric strokes with decreasing alpha when `body.atmosphere` is set. Pads: a thick arc (`g.arc`) in `PALETTE.pad` spanning `padCenter ± padHalfWidth`. Gates: a dashed ring in `PALETTE.gate`.
- **Trajectory:** forecast polyline in `PALETTE.trace` with alpha ramping 0.9→0.15 along its length; actual trail in `PALETTE.trail` at width 1.5.
- **Ship:** a 3-point triangle rotated to `angle(vel)`; scale is screen-constant (do not let it shrink to nothing when zoomed out).
- **Aim:** line from launch point to the drag point, plus a power bar; turns `PALETTE.danger` when `!valid`.
- **Effects:** a small pool of ≤64 particles with a fixed lifetime, stepped by frame count (not wall clock). Skipped entirely when `reducedMotion` is set.
- These modules import `pixi.js` and therefore hold **no logic worth testing** — every number they draw comes from `camera.ts`, `predict.ts`, or the snapshot. Keep it that way.

- [ ] **Step 1: Implement the layers**
- [ ] **Step 2: Verify `npm run typecheck` passes** (there are no unit tests for these; correctness is verified visually in Task 17 and by the smoke test in Task 16)

---

## Task 14: HUD formatting + Svelte HUD

**Files:** Create `src/ui/format.ts`, `src/ui/format.test.ts`, `src/ui/Hud.svelte`, `src/ui/Hud.test.ts`

**Interfaces:**
```ts
// format.ts — no svelte import, pure
export function fmtDistance(metres: number): string   // "412.8 km" | "1 240 km" | "3.42 Mm" | "-- "
export function fmtSpeed(mps: number): string         // "1.94 km/s" | "312 m/s"
export function fmtTime(seconds: number): string      // "00:42" | "1:03:12"
export function fmtPeriod(seconds: number | null): string  // "--" when unbound
```

`Hud.svelte` props: `{ snap: WorldSnapshot; level: LevelDef; warp: 1|5|25|100 }` (Svelte 5 `$props()`).
Renders: objective line, ALT, VEL, REL VEL, PERI, APO, RANGE, ATTEMPT, WARP.
`PERI` gets `class="warn"` when periapsis is below the dominant body's radius (you are on an impact trajectory) and `REL VEL` gets `class="danger"` when altitude < 50 km and `relSpeed > landSpeedLimit` — the two readouts that decide whether you are about to land or die.

- [ ] **Step 1: Write failing tests for `format.ts`** — sub-km values in metres; km with one decimal below 10 000 km; Mm above that; negative altitude renders with a minus sign; `NaN`/`Infinity` render as `--`; `fmtTime` pads and rolls into hours.
- [ ] **Step 2: Write failing component test for `Hud.svelte`**

```ts
import { render, screen } from '@testing-library/svelte'
import { describe, it, expect } from 'vitest'
import Hud from './Hud.svelte'
// ...build a minimal WorldSnapshot + LevelDef fixture...

it('shows the objective and telemetry', () => {
  render(Hud, { props: { snap, level, warp: 1 } })
  expect(screen.getByText(/ALT/)).toBeInTheDocument()
  expect(screen.getByText('412.8 km')).toBeInTheDocument()
})
it('warns when periapsis is below the surface', () => { /* expect the .warn class */ })
it('flags a hot approach in danger colour', () => { /* expect the .danger class */ })
```

- [ ] **Step 3: Run — FAIL. Step 4: Implement. Step 5: Run — PASS**

---

## Task 15: Menus, modals, settings, App shell

**Files:** Create `src/ui/App.svelte`, `LevelSelect.svelte`, `ResultModal.svelte`, `Settings.svelte`, `Tutorial.svelte`, `src/ui/LevelSelect.test.ts`, `src/ui/ResultModal.test.ts`

**Interfaces:** `App.svelte` owns `screen: 'menu' | 'playing'` as `$state` and re-exports callbacks to `main.ts` via props: `{ onSelectLevel(id), onRetry(), onNext(), onMenu() }`.

- `LevelSelect.svelte` — five chapter rows, each with four level cards showing name, stars earned (★★☆), and a lock overlay for locked chapters. Locked cards are `disabled` and `aria-disabled`.
- `ResultModal.svelte` — on win: "LANDED" / "ORBIT ACHIEVED" / "GATE CLEARED", stars, attempts vs par, dv vs par, `[retry] [next]`. On loss: the human-readable reason ("impact too hard — 412 m/s vs 300 m/s limit", "lost to deep space") and `[retry]`.
- `Settings.svelte` — mute toggle, reduced-motion toggle, reset-progress with a confirm step, and the keyboard-shortcut list.
- `Tutorial.svelte` — one hint line from `level.hint`, dismissible, auto-hides after the first launch of a level.

- [ ] **Step 1: Write failing component tests:** locked chapters render locked cards and do not fire `onSelectLevel`; a solved level shows the right number of filled stars; the result modal shows the loss reason text; the result modal's `next` button is absent on the last level; reset-progress requires two clicks.
- [ ] **Step 2: Run — FAIL. Step 3: Implement. Step 4: Run — PASS**

---

## Task 16: Audio + main wiring

**Files:** Create `src/audio/sfx.ts`, `src/audio/sfx.test.ts`; rewrite `src/main.ts`

**Interfaces:**
```ts
export type Sfx = {
  play(cue: 'launch' | 'land' | 'crash' | 'gate' | 'warn' | 'click'): void
  setMuted(m: boolean): void
  muted(): boolean
}
export function createSfx(ctxFactory?: () => AudioContext): Sfx
```

**Implementation notes:** pure WebAudio synthesis — no asset files. Each cue is an oscillator + gain envelope (launch: 80→40 Hz saw, 0.35 s; land: 440→660 Hz sine chime; crash: filtered noise burst; gate: 880 Hz blip). The `AudioContext` is created lazily on the first `play()` **after a user gesture**, because browsers refuse to start it otherwise. When muted, `play()` returns without creating a context at all.

`main.ts` responsibilities, in order:
1. Mount `App.svelte` into `#app`; `await createStage(canvas)`.
2. Create the predictor worker; load progress.
3. On level select: `new World(level)`, camera `fitBounds` over all bodies, tutorial shown.
4. Pointer handling: `pointerdown` on the start body's surface (hit-test in world space via `screenToWorld`) → aiming; `pointermove` → update aim + `predictor.request(world.aimPreviewState(...))`; `pointerup` → `world.launch(...)`, `sfx.play('launch')`.
5. rAF loop: `substeps = Math.max(1, Math.round(warp / 60 / SIM_DT))`; `events = world.step(substeps)`; route events to sfx/effects/UI; every 4th frame re-request the in-flight forecast; `stage.draw(world.snapshot(), camera, forecast, aim)`.
6. On `won`: `starsFor` → `recordWin` → `saveProgress` → show result modal.
7. Keyboard: `Space` pause, `1/2/3/4` warp, `R` retry, `Esc` menu, `F` follow toggle.
8. Wheel zoom via `zoomAt` at the cursor; background drag pans; two-pointer pinch zooms.

- [ ] **Step 1: Write failing tests for `sfx.ts`** — a fake `AudioContext` factory records calls: muted `play()` never constructs a context; unmuted `play('launch')` creates exactly one oscillator and one gain; `setMuted(true)` then `play()` is silent; the context is created once and reused.
- [ ] **Step 2: Run — FAIL. Step 3: Implement `sfx.ts`. Step 4: Run — PASS**
- [ ] **Step 5: Rewrite `main.ts` per the list above**
- [ ] **Step 6: Verify `npm run typecheck && npm run build` pass**

---

## Task 17: The 20 levels + solver + solvability proof

**Files:** Create `src/levels/*.json` (20 + `sandbox.json`), `src/levels/index.ts`, `scripts/solve.ts`, `src/levels/levels.test.ts`

**Interfaces:**
```ts
// levels/index.ts
export const LEVELS: readonly LevelDef[]      // validated at module load; throws on bad data
export const SANDBOX: LevelDef
export function levelById(id: string): LevelDef | undefined
export function nextLevel(id: string): LevelDef | undefined
```

**Authoring guide (use these as the body kit):**

| Archetype | mass (kg) | radius (m) | note |
|---|---|---|---|
| Small moon | 7.3e22 | 1.74e6 | the standard "home" body |
| Rocky planet | 5.97e24 | 6.37e6 | heavy; escape is hard |
| Dwarf | 1.3e22 | 1.19e6 | easy to leave |
| Gas giant | 1.9e27 | 7.0e7 | slingshot fodder |
| Star | 1.99e30 | 6.96e8 | binary-system anchor |

Typical scales: separations 1e8–1e10 m, `maxLaunchSpeed` 2 000–12 000 m/s, `escapeRadius` 3–10× the largest separation, `landSpeedLimit` 100–400 m/s.

**`scripts/solve.ts` — this is what makes "complete" provable:**
- Loads a level, then searches launch space in a **progressive** grid. Budget matters: a naive dense sweep is billions of integration steps and will never finish.
  - **Coarse:** 24 `surfaceAngle` × 48 launch-direction × 12 speed samples = 13 824 candidate shots, each simulated with `maxSteps = min(maxFlightSeconds / SIM_DT, 20000)`.
  - **Refine:** take the best 8 winners; for each, re-sample a ±1-cell neighbourhood at 3× resolution; repeat 3 rounds.
  - Bail out of a candidate the instant it registers a loss — most shots die in the first few hundred steps, which is what keeps this tractable.
- "Best" = fewest metres of `dv`, tie-broken by shortest flight time.
- Print a per-level line: `id  dv=1421 m/s  flight=3h12m  attempts-grid=13824  winners=37`. If `winners=0`, the level geometry is wrong — retune and re-run.
- Writes the winning `{ surfaceAngle, velocity }` back into the level JSON as `solution`, and prints the achieved `dv` so `parDv` can be set just above it (recommend `parDv = ceil(dv * 1.15)`).
- Deterministic: fixed grid, no RNG. Run with `npm run solve -- <levelId>` or with no argument for all.

- [ ] **Step 1: Write `scripts/solve.ts`**
- [ ] **Step 2: Author the 20 level JSON files** per the table in the spec (§7), leaving `solution: null` and a provisional `parDv`
- [ ] **Step 3: Run `npm run solve` for every level; paste each solution into its JSON; set `parDv = ceil(dv * 1.15)` and `parAttempts` from the chapter (ch1: 4, ch2: 4, ch3: 5, ch4: 5, ch5: 6)**
- [ ] **Step 4: If a level has no solution, retune its geometry and re-run — a level with `solution: null` is a bug, not a hard level**
- [ ] **Step 5: Write `src/levels/levels.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { LEVELS, SANDBOX, nextLevel } from './index'
import { validateLevel } from './schema'
import { World } from '../sim/world'
import { SIM_DT } from '../physics/constants'

describe('level data', () => {
  it('ships exactly 20 campaign levels plus a sandbox', () => {
    expect(LEVELS).toHaveLength(20)
    expect(SANDBOX.id).toBe('sandbox')
  })
  it('validates every level', () => {
    for (const l of [...LEVELS, SANDBOX]) {
      const r = validateLevel(JSON.parse(JSON.stringify(l)))
      expect(r.ok, `${l.id}: ${r.ok ? '' : r.errors.join(', ')}`).toBe(true)
    }
  })
  it('uses unique ids and covers all five chapters four times', () => {
    expect(new Set(LEVELS.map(l => l.id)).size).toBe(20)
    for (const c of [1, 2, 3, 4, 5]) expect(LEVELS.filter(l => l.chapter === c)).toHaveLength(4)
  })
  it('orders levels by chapter, and nextLevel walks the whole campaign', () => {
    let id: string | undefined = LEVELS[0].id, n = 1
    while ((id = nextLevel(id!)?.id)) n++
    expect(n).toBe(20)
  })

  // The core guarantee: every level is beatable, proven by replaying its recorded shot.
  for (const level of LEVELS) {
    it(`level ${level.id} (${level.name}) is solvable by its recorded solution`, () => {
      expect(level.solution, `${level.id} has no recorded solution`).not.toBeNull()
      const w = new World(level)
      w.launch(level.solution!.surfaceAngle, level.solution!.velocity)
      const maxSteps = Math.ceil(level.maxFlightSeconds / SIM_DT)
      for (let i = 0; i < maxSteps && w.phase === 'flying'; i += 200) w.step(200)
      expect(w.phase, `${level.id} ended as ${w.snapshot().outcome.kind}`).toBe('won')
    })
    it(`level ${level.id} solution is within its own parDv`, () => {
      const dv = Math.hypot(level.solution!.velocity.x, level.solution!.velocity.y)
      expect(dv).toBeLessThanOrEqual(level.parDv)
      expect(dv).toBeLessThanOrEqual(level.maxLaunchSpeed)
    })
  }
})
```

- [ ] **Step 6: Run — every level must pass. Fix data, not tests, when one fails**

---

## Task 18: README + final verification

**Files:** Create `README.md`; update `docs/` as needed

- [ ] **Step 1: Write `README.md`** — screenshot-free but complete: what the game is; how the physics works (rails + test particle + Verlet, one paragraph, honest about what is and is not simulated); controls table; `docker compose up -d` → `http://localhost:8090` as the primary install path, with the GHCR image name spelled out; local dev (`npm ci`, `npm run dev`); how to run the level solver; the layer architecture table; test counts and what they guarantee (especially: every level is proven solvable by test).
- [ ] **Step 2: Run the full gate: `npm run typecheck && npm test && npm run build`**
- [ ] **Step 3: Run `docker compose config` to confirm the compose file parses and names the GHCR image**
- [ ] **Step 4: Hand back for the single orchestrator commit**

---

## Self-Review (completed)

**Spec coverage:** §3 architecture → Tasks 1–16 file layout. §4.1 units/dt → Task 1 constants. §4.2 rails → Task 2. §4.3 ship/Verlet → Task 3. §4.4 prediction+worker → Tasks 7, 11. §4.5 collision/landing/escape → Tasks 5, 8. §5 launch → Task 9. §6 objectives/scoring/persistence → Tasks 8, 10. §7 level data + solvability → Tasks 6, 17. §8 HUD/controls/a11y → Tasks 14, 15, 16. §9 testing → distributed across all tasks. §10 deployment → Task 1 (Dockerfile/compose/CI) + Task 18 (verification). §11 stack → Task 1.

**Type consistency:** `BodySnapshot` (not `BodyState`) is used everywhere from Task 1 onward. `Contact` is produced in Task 5 and consumed unchanged in Tasks 7, 8, 9. `Outcome` is produced in Task 8, consumed in Task 9's `WorldSnapshot`. `Elements` produced in Task 4, consumed in Task 9's snapshot and Task 14's HUD. `PredictOpts` shared by Tasks 7 and 11. `LevelDef.solution` is `null`-able in the schema (Task 6) precisely because Task 17 fills it in afterwards.

**Known deliberate gap:** `render/` Pixi modules (Task 13) have no unit tests by design — all their inputs come from tested pure modules. Task 16's build gate and Task 17's headless replays are what catch regressions there.
