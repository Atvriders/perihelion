<script lang="ts">
  import ExploreHud from './ExploreHud.svelte'
  import NavMarker from './NavMarker.svelte'
  import type { NavMarkerState } from './navMarker'
  import Hud from './Hud.svelte'
  import LevelSelect from './LevelSelect.svelte'
  import ResultModal from './ResultModal.svelte'
  import Settings from './Settings.svelte'
  import TargetList from './TargetList.svelte'
  import Tutorial from './Tutorial.svelte'
  import { CLUSTER } from '../universe'
  import type { LevelDef } from '../levels/schema'
  import type { ExplorerSnapshot } from '../sim/explorer'
  import type { Progress } from '../state/progress'
  import type { WorldSnapshot } from '../sim/world'
  import type { UniverseDef } from '../universe/schema'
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
    /** One frame of explore state. Null until the explore sim has produced one. */
    explore?: ExplorerSnapshot | null
    /** The cluster explore mode flies. */
    universe?: UniverseDef
    /** Explore has its own warp ladder; the campaign's tops out at 100x. */
    exploreWarp?: 1 | 10 | 100 | 1000 | 10000
    /**
     * Where to draw the target marker, or null when nothing is targeted.
     *
     * `main.ts` owns the camera, so it does the world-to-screen conversion and
     * hands the answer down; this shell only decides whether to mount it.
     */
    navMarker?: NavMarkerState | null
    onExplore?: () => void
    onSetTarget?: (id: string | null) => void
    onExitExplore?: () => void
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
    explore = null,
    universe = CLUSTER,
    exploreWarp = 1,
    navMarker = null,
    onExplore = () => {},
    onSetTarget = () => {},
    onExitExplore = () => {},
  }: Props = $props()

  /**
   * Which screen is up. The UI owns this and nothing else does: `main.ts` owns
   * the world, the camera and the clock, and hears about navigation through the
   * callbacks below rather than driving it. That split is what keeps the shell
   * renderable — and testable — with no game running behind it.
   *
   * `exploring` is a third destination rather than a flag on `playing`: explore
   * has no mission, no result and no retry, and every one of those would need a
   * null check on a screen that shares the campaign's markup.
   */
  let screen = $state<'menu' | 'playing' | 'exploring'>('menu')

  /** Whether the target list is over the explore screen. Never up elsewhere. */
  let targetsOpen = $state(false)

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

  function toExplore(): void {
    screen = 'exploring'
    // A fresh entry starts with the list down, whatever it was doing last time.
    targetsOpen = false
    onExplore()
  }

  function leaveExplore(): void {
    screen = 'menu'
    targetsOpen = false
    // Deliberately not `onMenu`: leaving the cluster is not abandoning a
    // mission, and `main.ts` has different teardown for each.
    onExitExplore()
  }

  function chooseTarget(id: string | null): void {
    onSetTarget(id)
    targetsOpen = false
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (screen === 'exploring') {
      // Tab would otherwise walk the focus ring off the canvas.
      if (event.key === 'Tab') {
        event.preventDefault()
        targetsOpen = !targetsOpen
        return
      }
      if (event.key === 'Escape') {
        if (targetsOpen) targetsOpen = false
        else leaveExplore()
      }
      return
    }

    if (event.key === 'Escape' && screen === 'playing') toMenu()
  }
</script>

<svelte:window onkeydown={onKeyDown} />

{#if screen === 'exploring'}
  <!--
    The shell stays up even before the first explore snapshot arrives: dropping
    back to the menu for one frame while `main.ts` builds the Explorer would
    flash the whole main menu over the cluster.
  -->
  <div class="explore" data-testid="explore">
    {#if explore !== null}
      <div class="explore-hud" data-testid="explore-hud">
        <ExploreHud snap={explore} {universe} warp={exploreWarp} />
      </div>
    {/if}

    <!--
      The target mark rides above the canvas but below the panels: at cluster
      scale almost everything you are aiming at is off-screen, and without the
      edge pointer the HUD's range readout is the only way to find anything.
      Hidden while the target list is open, which would otherwise draw the
      pointer straight through the panel you are reading.
    -->
    {#if navMarker !== null && !targetsOpen}
      <NavMarker
        screen={navMarker.screen}
        onScreen={navMarker.onScreen}
        label={navMarker.label}
        distance={navMarker.distance}
      />
    {/if}

    <div class="mission-tab">
      <p class="label">EXPLORE</p>
      <h2 class="mission-name" data-testid="cluster-name">{universe.name}</h2>
      <div class="tab-actions">
        <button data-testid="explore-targets" onclick={() => (targetsOpen = !targetsOpen)}>
          TARGETS
        </button>
        <button class="quiet" data-testid="explore-exit" onclick={leaveExplore}>EXIT</button>
      </div>
    </div>

    <p class="keys" data-testid="explore-keys">
      WASD THRUST · Q/E RETRO-PRO · T ENGINE · 1-5 WARP · L LIFT OFF · TAB TARGETS · ESC MENU
    </p>

    {#if targetsOpen}
      <div class="target-layer" data-testid="target-list">
        <TargetList
          {universe}
          visited={explore?.visited ?? []}
          targetId={explore?.targetId ?? null}
          onSelect={chooseTarget}
          onClose={() => (targetsOpen = false)}
        />
      </div>
    {/if}
  </div>
{:else if screen === 'playing' && level !== null && snap !== null}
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

      <LevelSelect
        {levels}
        {sandbox}
        {progress}
        onSelect={select}
        {universe}
        visited={explore?.visited ?? []}
        onExplore={toExplore}
      />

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

  .play,
  .explore {
    position: absolute;
    inset: 0;
  }

  /*
    Both explore wrappers exist only as anchors — one for the tests, one for the
    layout-free grouping of a component that positions itself. `display: contents`
    keeps them out of the box tree entirely, so `ExploreHud` and `TargetList` lay
    themselves out against `.explore` exactly as they would with no wrapper.
  */
  .explore-hud,
  .target-layer {
    display: contents;
  }

  /* The control card. Explore has no tutorial, so this is the only place the
     bindings are written down in-game. */
  .keys {
    position: absolute;
    left: 50%;
    bottom: 10px;
    transform: translateX(-50%);
    margin: 0;
    max-width: min(92vw, 720px);
    font-size: 9px;
    letter-spacing: 0.16em;
    color: var(--hud-dim);
    text-align: center;
    text-wrap: balance;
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
