<script lang="ts">
  import { len } from '../physics/vec2'
  import { fmtDistance, fmtSpeed, NO_VALUE } from './format'
  import type { BodySnapshot } from '../physics/types'
  import type { LevelDef } from '../levels/schema'
  import type { WorldSnapshot } from '../sim/world'

  type Props = {
    /** One frame of world state, as produced by `World.snapshot()`. */
    snap: WorldSnapshot
    level: LevelDef
    warp: 1 | 5 | 25 | 100
  }

  let { snap, level, warp }: Props = $props()

  /**
   * Below this altitude the flight has become an approach, and relative speed
   * stops being trivia and starts being the thing that decides whether you walk
   * away from it.
   */
  const APPROACH_ALTITUDE = 50e3

  const DEG_PER_RAD = 180 / Math.PI

  type Row = {
    /** Stable key, also the test id. */
    key: string
    label: string
    value: string
    warn: boolean
    danger: boolean
  }

  const plain = (key: string, label: string, value: string): Row => ({
    key,
    label,
    value,
    warn: false,
    danger: false,
  })

  function bodyName(id: string): string {
    const body = level.bodies.find((b) => b.id === id)
    return (body?.name ?? id).toUpperCase()
  }

  /** The mission, in one line of mission-control shorthand. */
  function describeObjective(): string {
    const obj = level.objective
    switch (obj.kind) {
      case 'land': {
        const halfWidth = Math.round(obj.padHalfWidth * DEG_PER_RAD)
        return `LAND ON ${bodyName(obj.bodyId)} · PAD ±${halfWidth}° · ≤ ${fmtSpeed(obj.landSpeedLimit)}`
      }
      case 'orbit':
        return `ORBIT ${bodyName(obj.bodyId)} · 1 REV · ABOVE ${fmtDistance(obj.minAltitude)}`
      case 'gate':
        return `FLY THE GATE · R ${fmtDistance(obj.radius)}`
    }
  }

  /** The body the osculating elements are quoted against, resolved from the snapshot. */
  function dominantBody(): BodySnapshot | null {
    const id = snap.dominantId
    if (id === null) return null
    return snap.bodies.find((b) => b.id === id) ?? null
  }

  const objectiveLine = $derived(describeObjective())

  /**
   * A periapsis under the dominant body's radius means this orbit intersects the
   * ground: you are not orbiting, you are falling, and the HUD should say so
   * before the surface does.
   */
  const periapsisWarn = $derived.by(() => {
    const elements = snap.elements
    const dominant = dominantBody()
    if (elements === null || dominant === null) return false
    return elements.periapsis < dominant.body.radius
  })

  /** Low and closing faster than the pad will forgive. */
  const approachDanger = $derived.by(() => {
    if (level.objective.kind !== 'land') return false
    if (!Number.isFinite(snap.altitude) || !Number.isFinite(snap.relSpeed)) return false
    return snap.altitude < APPROACH_ALTITUDE && snap.relSpeed > level.objective.landSpeedLimit
  })

  const rows: Row[] = $derived([
    plain('alt', 'ALT', fmtDistance(snap.altitude)),
    plain('vel', 'VEL', snap.ship === null ? NO_VALUE : fmtSpeed(len(snap.ship.vel))),
    {
      ...plain('relvel', 'REL VEL', fmtSpeed(snap.relSpeed)),
      danger: approachDanger,
    },
    {
      ...plain('peri', 'PERI', fmtDistance(snap.elements?.periapsis ?? NaN)),
      warn: periapsisWarn,
    },
    plain('apo', 'APO', fmtDistance(snap.elements?.apoapsis ?? NaN)),
    plain('range', 'RANGE', fmtDistance(snap.rangeToTarget)),
    plain('attempt', 'ATTEMPT', `${snap.attempts} / ${level.parAttempts}`),
    plain('warp', 'WARP', `${warp}x`),
  ])
</script>

<section class="hud panel" aria-label="Telemetry">
  <p class="objective" data-testid="objective">{objectiveLine}</p>
  <dl class="readouts">
    {#each rows as row (row.key)}
      <div class="row">
        <dt class="label">{row.label}</dt>
        <dd class="value" class:warn={row.warn} class:danger={row.danger} data-testid={row.key}>
          {row.value}
        </dd>
      </div>
    {/each}
  </dl>
</section>

<style>
  .hud {
    position: absolute;
    top: 12px;
    left: 12px;
    min-width: 216px;
    max-width: min(46vw, 300px);
  }

  .objective {
    margin: 0 0 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--rule);
    color: var(--trace);
    font-size: 11px;
    letter-spacing: 0.08em;
    text-wrap: balance;
  }

  .readouts {
    margin: 0;
    display: grid;
    gap: 2px 12px;
  }

  .row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }

  dt {
    margin: 0;
  }

  .value {
    margin: 0;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
