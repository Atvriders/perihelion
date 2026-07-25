<script lang="ts">
  import Hud from './Hud.svelte'
  import LevelSelect from './LevelSelect.svelte'
  import ResultModal from './ResultModal.svelte'
  import Settings from './Settings.svelte'
  import Tutorial from './Tutorial.svelte'
  import type { LevelDef } from '../levels/schema'
  import type { Progress } from '../state/progress'
  import type { WorldSnapshot } from '../sim/world'
  import type { Result } from './result'

  type Props = {
    /** The campaign, in play order. */
    levels: readonly LevelDef[]
    sandbox?: LevelDef | null
    progress: Progress
    /** The level `main.ts` currently has loaded, or null before anything is chosen. */
    level: LevelDef | null
    /** The mission after `level`, or null at the end of the campaign. */
    next: LevelDef | null
    /** One frame of world state. Null whenever `level` is null. */
    snap: WorldSnapshot | null
    warp: 1 | 5 | 25 | 100
    /** Set once a shot has resolved; raises the result modal. */
    result: Result | null
    onSelectLevel: (id: string) => void
    onRetry: () => void
    onNext: () => void
    onMenu: () => void
    onSettingsChange: (settings: Progress['settings']) => void
    onResetProgress: () => void
  }

  let {
    levels,
    sandbox = null,
    progress,
    level,
    next,
    snap,
    warp,
    result,
    onSelectLevel,
    onRetry,
    onNext,
    onMenu,
    onSettingsChange,
    onResetProgress,
  }: Props = $props()

  /**
   * Which screen is up. The UI owns this and nothing else does: `main.ts` owns
   * the world, the camera and the clock, and hears about navigation through the
   * callbacks below rather than driving it. That split is what keeps the shell
   * renderable — and testable — with no game running behind it.
   */
  let screen = $state<'menu' | 'playing'>('menu')

  const NUMERALS = ['0', 'I', 'II', 'III', 'IV', 'V']

  /** The mission's call sign: chapter numeral plus campaign position. */
  const missionTag = $derived.by(() => {
    const current = level
    if (current === null) return ''
    const index = levels.findIndex((l) => l.id === current.id)
    // Not in the campaign list at all: the sandbox, which has no call sign.
    if (index < 0) return 'FREE FLIGHT'
    const chapter = NUMERALS[current.chapter] ?? String(current.chapter)
    return `CHAPTER ${chapter} · MISSION ${String(index + 1).padStart(2, '0')}`
  })

  function toMenu(): void {
    screen = 'menu'
    onMenu()
  }

  function select(id: string): void {
    screen = 'playing'
    onSelectLevel(id)
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && screen === 'playing') toMenu()
  }
</script>

<svelte:window onkeydown={onKeyDown} />

{#if screen === 'playing' && level !== null && snap !== null}
  <div class="play" data-testid="play">
    <Hud {snap} {level} {warp} />

    <div class="mission-tab">
      <p class="label">{missionTag}</p>
      <h2 class="mission-name" data-testid="mission-name">{level.name}</h2>
      <div class="tab-actions">
        <button onclick={onRetry}>RETRY</button>
        <button class="quiet" onclick={toMenu}>ALL MISSIONS</button>
      </div>
    </div>

    {#key level.id}
      <Tutorial hint={level.hint} launched={snap.attempts > 0} />
    {/key}

    {#if result !== null}
      <ResultModal {result} {level} {next} {onRetry} {onNext} onMenu={toMenu} />
    {/if}
  </div>
{:else}
  <div class="menu" data-testid="menu">
    <div class="sheet">
      <header class="masthead">
        <div class="sigil" aria-hidden="true">
          <span class="orbit"></span>
          <span class="primary"></span>
          <span class="mark"></span>
        </div>
        <div class="wordmark">
          <h1>PERIHELION</h1>
          <p class="tagline">ORBITAL MECHANICS · ONE SHOT PER MISSION</p>
        </div>
      </header>

      <LevelSelect {levels} {sandbox} {progress} onSelect={select} />

      <Settings settings={progress.settings} onChange={onSettingsChange} {onResetProgress} />

      <footer class="colophon">
        <p>
          NO THRUST · NO CORRECTIONS · THE SHOT YOU RELEASE IS THE FLIGHT YOU GET
        </p>
      </footer>
    </div>
  </div>
{/if}

<style>
  /* --- menu --- */

  .menu {
    position: absolute;
    inset: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    pointer-events: auto;
    background:
      radial-gradient(120% 80% at 50% -12%, rgba(77, 227, 255, 0.07), transparent 62%),
      linear-gradient(180deg, rgba(5, 7, 15, 0.93), rgba(5, 7, 15, 0.98));
  }

  .sheet {
    width: min(100%, 880px);
    margin: 0 auto;
    padding: clamp(24px, 6vh, 64px) clamp(16px, 4vw, 40px) 64px;
    display: grid;
    gap: 32px;
  }

  .masthead {
    display: flex;
    align-items: center;
    gap: 20px;
    padding-bottom: 20px;
    border-bottom: 1px solid var(--rule);
  }

  h1 {
    margin: 0;
    font-size: clamp(26px, 5.4vw, 40px);
    font-weight: 400;
    letter-spacing: 0.28em;
    color: var(--hud);
    text-shadow: 0 0 34px rgba(77, 227, 255, 0.28);
  }

  .tagline {
    margin: 8px 0 0;
    font-size: 10px;
    letter-spacing: 0.22em;
    color: var(--hud-dim);
  }

  /* A body at the origin, an ellipse round it, and the ship at perihelion. */
  .sigil {
    position: relative;
    flex: none;
    width: 62px;
    height: 62px;
  }

  .orbit,
  .primary,
  .mark {
    position: absolute;
  }

  .orbit {
    inset: 12px 0;
    border: 1px solid var(--rule);
    border-radius: 50%;
    transform: rotate(-18deg);
  }

  .primary {
    top: 50%;
    left: 50%;
    width: 12px;
    height: 12px;
    margin: -6px 0 0 -6px;
    border-radius: 50%;
    background: var(--hud-dim);
    box-shadow: 0 0 18px rgba(207, 228, 255, 0.35);
  }

  .mark {
    top: 50%;
    left: 4px;
    width: 5px;
    height: 5px;
    margin-top: -2px;
    border-radius: 50%;
    background: var(--trace);
    box-shadow: 0 0 12px var(--trace);
  }

  .colophon p {
    margin: 0;
    padding-top: 18px;
    border-top: 1px solid var(--rule);
    font-size: 9px;
    letter-spacing: 0.2em;
    color: var(--hud-dim);
    text-align: center;
    text-wrap: balance;
  }

  /* --- play --- */

  .play {
    position: absolute;
    inset: 0;
  }

  .mission-tab {
    position: absolute;
    top: 12px;
    right: 12px;
    min-width: 200px;
    max-width: min(52vw, 300px);
    padding: 10px 12px;
    background: var(--panel);
    border: 1px solid var(--rule);
    backdrop-filter: blur(6px);
    text-align: right;
    pointer-events: auto;
  }

  .label {
    margin: 0;
    color: var(--hud-dim);
    text-transform: uppercase;
    letter-spacing: 0.14em;
    font-size: 10px;
  }

  .mission-name {
    margin: 4px 0 10px;
    font-size: 15px;
    font-weight: 400;
    letter-spacing: 0.06em;
    color: var(--hud);
  }

  .tab-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .tab-actions button {
    padding: 5px 10px;
    font-size: 10px;
  }

  .quiet {
    border-color: transparent;
    color: var(--hud-dim);
  }
</style>
