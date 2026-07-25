<script lang="ts">
  import { len } from '../physics/vec2'
  import { fmtDistance, fmtPeriod, fmtSpeed, NO_VALUE } from './format'
  import type { ExplorerSnapshot } from '../sim/explorer'
  import type { UniverseDef } from '../universe/schema'

  type Props = {
    /** One frame of explore state, as produced by `Explorer.snapshot()`. */
    snap: ExplorerSnapshot
    /** The cluster being flown — the source of body names and of the world count. */
    universe: UniverseDef
    /** Explore's own warp scale. Wider than the campaign's, and named separately. */
    warp: 1 | 10 | 100 | 1000 | 10000
  }

  let { snap, universe, warp }: Props = $props()

  /**
   * How a value is coloured.
   *
   * `accent` is the trace cyan, used for the engine while it is actually
   * burning; `warn` is the amber the campaign HUD already uses for a number that
   * is working against you — here, a target you are not closing on. Nothing in
   * explore is ever rendered in danger red, because nothing here can go wrong.
   */
  type Tone = 'plain' | 'accent' | 'warn'

  type Row = {
    /** Stable key, also the test id. */
    key: string
    label: string
    value: string
    tone: Tone
  }

  const plain = (key: string, label: string, value: string): Row => ({
    key,
    label,
    value,
    tone: 'plain',
  })

  /** A body's name in mission-control caps, falling back to its raw id. */
  function nameOf(id: string): string {
    const body = universe.bodies.find((b) => b.id === id)
    return (body?.name ?? id).toUpperCase()
  }

  /**
   * Where the ship is, in one line.
   *
   * A hard landing is reported as a hard landing and nothing more — no loss
   * language anywhere in this mode, because a 2 km/s arrival is still an
   * arrival.
   */
  const status = $derived.by(() => {
    if (snap.explorePhase === 'landed') {
      const where = snap.landedOn === null ? 'A SURFACE' : nameOf(snap.landedOn)
      return snap.hardLanding ? `DOWN HARD · ${where}` : `LANDED · ${where}`
    }
    const under = snap.dominantId === null ? 'DEEP SPACE' : nameOf(snap.dominantId)
    return `IN FLIGHT · ${under}`
  })

  const engine = $derived(
    (snap.thrustLevel === 'powerful' ? 'POWERFUL' : 'GENTLE') + (snap.thrusting ? ' · BURN' : ''),
  )

  /**
   * The flight, in five lines.
   *
   * No attempts and no launch ΔV: explore scores nothing, so quoting either
   * would invite a player to optimise a number the mode does not keep.
   */
  const rows: Row[] = $derived([
    plain('alt', 'ALT', fmtDistance(snap.altitude)),
    plain('vel', 'VEL', snap.ship === null ? NO_VALUE : fmtSpeed(len(snap.ship.vel))),
    {
      ...plain('thrust', 'ENGINE', engine),
      tone: snap.thrusting ? 'accent' : 'plain',
    },
    plain('warp', 'WARP', `${warp}x`),
    plain('worlds', 'WORLDS', `${snap.visited.length} / ${universe.bodies.length}`),
  ])

  /** The targeted world's name, resolved here so the template needs no narrowing. */
  const targetName = $derived(snap.targetId === null ? '' : nameOf(snap.targetId))

  /**
   * The navigation block, shown only while something is targeted.
   *
   * ETA is formatted as a period rather than a clock: a crossing at cluster
   * scale runs to weeks, and `8760:00:00` tells nobody anything. Not closing —
   * receding, or drifting exactly abeam — gives `Infinity`, which reads as no
   * value, which is the truth.
   */
  const targetRows: Row[] = $derived([
    plain('target-range', 'RANGE', fmtDistance(snap.targetRange)),
    {
      ...plain('target-closing', 'CLOSING', fmtSpeed(snap.targetClosing)),
      tone: snap.targetClosing > 0 ? 'plain' : 'warn',
    },
    plain('target-eta', 'ETA', fmtPeriod(snap.targetEta)),
  ])
</script>

<section class="hud panel" aria-label="Explore telemetry">
  <p class="status" data-testid="status">{status}</p>

  <dl class="readouts">
    {#each rows as row (row.key)}
      <div class="row">
        <dt class="label">{row.label}</dt>
        <dd
          class="value"
          class:accent={row.tone === 'accent'}
          class:warn={row.tone === 'warn'}
          data-testid={row.key}
        >
          {row.value}
        </dd>
      </div>
    {/each}
  </dl>

  {#if snap.targetId !== null}
    <div class="target" data-testid="target">
      <p class="target-head">
        <span class="label">TARGET</span>
        <span class="target-name" data-testid="target-name">{targetName}</span>
      </p>
      <dl class="readouts">
        {#each targetRows as row (row.key)}
          <div class="row">
            <dt class="label">{row.label}</dt>
            <dd
              class="value"
              class:accent={row.tone === 'accent'}
              class:warn={row.tone === 'warn'}
              data-testid={row.key}
            >
              {row.value}
            </dd>
          </div>
        {/each}
      </dl>
    </div>
  {/if}
</section>

<style>
  .hud {
    position: absolute;
    top: 12px;
    left: 12px;
    min-width: 216px;
    max-width: min(46vw, 300px);
  }

  .status {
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

  .accent {
    color: var(--trace);
  }

  .target {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--rule);
  }

  .target-head {
    margin: 0 0 4px;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }

  .target-name {
    font-size: 12px;
    letter-spacing: 0.1em;
    color: var(--trail);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
