<script lang="ts">
  import { fmtDistance, fmtSpeed, fmtTime } from './format'
  import type { LossReason } from '../sim/objectives'
  import type { LevelDef } from '../levels/schema'
  import type { LossResult, Result } from './result'

  type Props = {
    result: Result
    level: LevelDef
    /** The mission that follows this one, or null at the end of the campaign. */
    next: LevelDef | null
    onRetry: () => void
    onNext: () => void
    onMenu: () => void
  }

  let { result, level, next, onRetry, onNext, onMenu }: Props = $props()

  const STAR_SLOTS = [0, 1, 2] as const
  const DEG_PER_RAD = 180 / Math.PI

  const LOSS_TITLES: Record<LossReason, string> = {
    'hard-impact': 'IMPACT',
    'wrong-body': 'WRONG WORLD',
    escaped: 'LOST TO DEEP SPACE',
    'too-low': 'FLOOR BREACHED',
    timeout: 'MISSION EXPIRED',
  }

  function bodyName(id: string | null): string {
    if (id === null) return 'a surface'
    return level.bodies.find((b) => b.id === id)?.name ?? id
  }

  /** What the mission was aimed at, in words — a body, or the gate. */
  function targetName(): string {
    const obj = level.objective
    return obj.kind === 'gate' ? 'the gate' : bodyName(obj.bodyId)
  }

  function winTitle(): string {
    switch (level.objective.kind) {
      case 'land':
        return 'LANDED'
      case 'orbit':
        return 'ORBIT ACHIEVED'
      case 'gate':
        return 'GATE CLEARED'
    }
  }

  /**
   * A touchdown that ended the shot instead of winning it.
   *
   * `hard-impact` covers two very different mistakes on a landing mission — too
   * fast, or in the wrong place — and telling them apart is the difference
   * between "brake harder" and "aim further round". The speed decides which:
   * a contact inside the limit can only have failed the pad arc.
   */
  function impactDetail(r: LossResult): string {
    const obj = level.objective
    const speed = r.impactSpeed

    if (obj.kind === 'land' && speed !== null) {
      if (speed > obj.landSpeedLimit) {
        return `impact too hard — ${fmtSpeed(speed)} against a ${fmtSpeed(obj.landSpeedLimit)} limit`
      }
      const arc = Math.round(obj.padHalfWidth * DEG_PER_RAD)
      return `gentle enough, but down outside the pad — the arc runs ±${arc}° around the marker`
    }

    if (obj.kind === 'orbit') {
      return `you flew into ${bodyName(r.bodyId)} instead of around it`
    }

    return speed === null
      ? `the flight ended against ${bodyName(r.bodyId)}`
      : `you flew into ${bodyName(r.bodyId)} at ${fmtSpeed(speed)}`
  }

  function lossDetail(r: LossResult): string {
    switch (r.reason) {
      case 'hard-impact':
        return impactDetail(r)
      case 'wrong-body':
        return `you came down on ${bodyName(r.bodyId)} — the mission was ${targetName()}`
      case 'escaped':
        return `you crossed the ${fmtDistance(level.escapeRadius)} escape radius — nothing out there is coming back`
      case 'too-low':
        return level.objective.kind === 'orbit'
          ? `you dipped below the ${fmtDistance(level.objective.minAltitude)} floor before closing the lap`
          : 'you dipped below the altitude floor'
      case 'timeout':
        return `the shot never resolved inside ${fmtTime(level.maxFlightSeconds)} of flight`
    }
  }

  const title = $derived(result.kind === 'won' ? winTitle() : LOSS_TITLES[result.reason])
  const detail = $derived(result.kind === 'won' ? null : lossDetail(result))

  const attemptsOver = $derived(result.kind === 'won' && result.attempts > level.parAttempts)
  const dvOver = $derived(result.kind === 'won' && result.dv > level.parDv)

  /**
   * The verdict arrives without the player doing anything, so focus has to be
   * moved to it or a keyboard user is left tabbing around a screen that has
   * changed underneath them.
   */
  let modal: HTMLElement | null = $state(null)

  $effect(() => {
    modal?.focus()
  })
</script>

<div class="scrim">
  <div
    class="modal"
    class:won={result.kind === 'won'}
    class:lost={result.kind === 'lost'}
    role="dialog"
    aria-modal="true"
    aria-labelledby="result-title"
    tabindex="-1"
    bind:this={modal}
  >
    <p class="eyebrow">{level.name}</p>
    <h2 id="result-title" class="title" data-testid="result-title">{title}</h2>

    {#if result.kind === 'won'}
      <div
        class="stars"
        data-testid="stars"
        aria-label="{result.stars} of 3 stars"
      >{#each STAR_SLOTS as i (i)}<span class="star" class:filled={i < result.stars}
          >{i < result.stars ? '★' : '☆'}</span
        >{/each}</div>

      <dl class="stats">
        <div class="stat">
          <dt class="label">ATTEMPTS</dt>
          <dd class="figure" class:over={attemptsOver} data-testid="stat-attempts">
            {result.attempts} / {level.parAttempts}
          </dd>
        </div>
        <div class="stat">
          <dt class="label">LAUNCH ΔV</dt>
          <dd class="figure" class:over={dvOver} data-testid="stat-dv">
            {fmtSpeed(result.dv)} / {fmtSpeed(level.parDv)}
          </dd>
        </div>
      </dl>
    {:else}
      <p class="reason" data-testid="result-reason">{detail}</p>
    {/if}

    <div class="actions">
      <button onclick={onRetry}>RETRY</button>
      {#if result.kind === 'won' && next !== null}
        <button class="primary" onclick={onNext}>NEXT · {next.name}</button>
      {/if}
      <button class="quiet" onclick={onMenu}>ALL MISSIONS</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 20px;
    background: radial-gradient(90% 70% at 50% 50%, rgba(5, 7, 15, 0.55), rgba(5, 7, 15, 0.86));
    pointer-events: auto;
  }

  .modal {
    position: relative;
    width: min(100%, 420px);
    padding: 22px 24px 20px;
    background: var(--panel);
    border: 1px solid var(--rule);
    backdrop-filter: blur(10px);
    box-shadow: 0 24px 80px -32px rgba(0, 0, 0, 0.95);
  }

  /* The panel takes focus only to announce itself; it should not wear a ring. */
  .modal:focus {
    outline: none;
  }

  /* One hairline of colour carries the whole verdict. */
  .modal::before {
    content: '';
    position: absolute;
    inset: -1px -1px auto;
    height: 2px;
  }

  .modal.won::before {
    background: linear-gradient(90deg, transparent, var(--pad), transparent);
  }

  .modal.lost::before {
    background: linear-gradient(90deg, transparent, var(--danger), transparent);
  }

  .eyebrow {
    margin: 0;
    font-size: 10px;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--hud-dim);
  }

  .title {
    margin: 6px 0 0;
    font-size: 22px;
    font-weight: 400;
    letter-spacing: 0.16em;
  }

  .won .title {
    color: var(--pad);
  }

  .lost .title {
    color: var(--danger);
  }

  .stars {
    margin-top: 14px;
    font-size: 26px;
    line-height: 1;
    letter-spacing: 0.12em;
  }

  .star {
    color: var(--hud-dim);
    opacity: 0.45;
  }

  .star.filled {
    color: var(--warn);
    opacity: 1;
    text-shadow: 0 0 14px rgba(255, 209, 102, 0.55);
  }

  .stats {
    margin: 18px 0 0;
    display: grid;
    gap: 8px;
    border-top: 1px solid var(--rule);
    padding-top: 12px;
  }

  .stat {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
  }

  dt {
    margin: 0;
  }

  .label {
    color: var(--hud-dim);
    text-transform: uppercase;
    letter-spacing: 0.14em;
    font-size: 10px;
  }

  .figure {
    margin: 0;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .figure.over {
    color: var(--warn);
  }

  .reason {
    margin: 14px 0 0;
    padding-top: 12px;
    border-top: 1px solid var(--rule);
    font-size: 12px;
    color: var(--hud);
    text-wrap: pretty;
  }

  .actions {
    margin-top: 20px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .primary {
    border-color: var(--trace);
    color: #fff;
  }

  .primary:hover:not(:disabled) {
    background: rgba(77, 227, 255, 0.16);
  }

  .quiet {
    margin-left: auto;
    border-color: transparent;
    color: var(--hud-dim);
  }
</style>
