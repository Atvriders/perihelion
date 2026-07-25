<script lang="ts">
  import type { Progress } from '../state/progress'

  type SettingsValue = Progress['settings']

  type Props = {
    settings: SettingsValue
    /** Called with the *whole* new settings object, ready to persist. */
    onChange: (settings: SettingsValue) => void
    /** Called only after the player has confirmed. */
    onResetProgress: () => void
  }

  let { settings, onChange, onResetProgress }: Props = $props()

  /**
   * Wiping progress is the one irreversible thing this screen can do, so it takes
   * two deliberate presses. The pending state is local: navigating away and back
   * lands you on the safe button again.
   */
  let confirming = $state(false)

  const SHORTCUTS: readonly (readonly [string, string])[] = [
    ['DRAG', 'aim off the surface, release to launch'],
    ['WHEEL', 'zoom to the cursor'],
    ['DRAG SPACE', 'pan the view'],
    ['SPACE', 'pause and resume'],
    ['1 2 3 4', 'time warp 1x · 5x · 25x · 100x'],
    ['R', 'retry the mission'],
    ['F', 'follow the ship'],
    ['ESC', 'back to the mission list'],
  ]

  const toggleMuted = () => onChange({ ...settings, muted: !settings.muted })
  const toggleMotion = () => onChange({ ...settings, reducedMotion: !settings.reducedMotion })

  const confirmReset = () => {
    confirming = false
    onResetProgress()
  }
</script>

<section class="settings" aria-label="Settings">
  <header class="head">
    <h2>CONSOLE</h2>
    <span class="rule" aria-hidden="true"></span>
  </header>

  <div class="toggles">
    <button
      class="toggle"
      role="switch"
      aria-checked={settings.muted ? 'true' : 'false'}
      onclick={toggleMuted}
    >
      <span class="toggle-name">MUTE AUDIO</span>
      <span class="track" aria-hidden="true"><span class="knob"></span></span>
      <span class="state">{settings.muted ? 'ON' : 'OFF'}</span>
    </button>

    <button
      class="toggle"
      role="switch"
      aria-checked={settings.reducedMotion ? 'true' : 'false'}
      onclick={toggleMotion}
    >
      <span class="toggle-name">REDUCE MOTION</span>
      <span class="track" aria-hidden="true"><span class="knob"></span></span>
      <span class="state">{settings.reducedMotion ? 'ON' : 'OFF'}</span>
    </button>
  </div>

  <div class="reset">
    {#if confirming}
      <p class="warn-copy">This erases every star, every best attempt and every best burn.</p>
      <div class="reset-actions">
        <button class="destructive" onclick={confirmReset}>CONFIRM RESET</button>
        <button onclick={() => (confirming = false)}>CANCEL</button>
      </div>
    {:else}
      <button onclick={() => (confirming = true)}>RESET PROGRESS</button>
    {/if}
  </div>

  <dl class="shortcuts" data-testid="shortcuts">
    {#each SHORTCUTS as [key, meaning] (key)}
      <div class="shortcut">
        <dt><kbd>{key}</kbd></dt>
        <dd>{meaning}</dd>
      </div>
    {/each}
  </dl>
</section>

<style>
  .settings {
    pointer-events: auto;
    display: grid;
    gap: 16px;
    padding: 16px 18px;
    background: var(--panel);
    border: 1px solid var(--rule);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  h2 {
    margin: 0;
    font-size: 11px;
    font-weight: 400;
    letter-spacing: 0.24em;
    color: var(--hud-dim);
  }

  .rule {
    flex: 1 1 auto;
    height: 1px;
    background: var(--rule);
  }

  .toggles {
    display: grid;
    gap: 6px;
  }

  .toggle {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 8px 10px;
    border-color: transparent;
    border-bottom-color: var(--rule);
    text-align: left;
  }

  .toggle:hover:not(:disabled) {
    background: rgba(77, 227, 255, 0.06);
    border-color: transparent;
    border-bottom-color: var(--trace);
    color: var(--hud);
  }

  .toggle-name {
    font-size: 11px;
    letter-spacing: 0.12em;
  }

  .track {
    position: relative;
    width: 30px;
    height: 12px;
    border: 1px solid var(--rule);
    background: rgba(5, 7, 15, 0.6);
  }

  .knob {
    position: absolute;
    top: 1px;
    left: 1px;
    width: 12px;
    height: 8px;
    background: var(--hud-dim);
    transition: transform 140ms ease, background-color 140ms ease;
  }

  .toggle[aria-checked='true'] .knob {
    transform: translateX(14px);
    background: var(--trace);
  }

  .toggle[aria-checked='true'] .track {
    border-color: var(--trace);
  }

  .state {
    min-width: 3ch;
    font-size: 10px;
    letter-spacing: 0.14em;
    color: var(--hud-dim);
  }

  .toggle[aria-checked='true'] .state {
    color: var(--trace);
  }

  .reset {
    display: grid;
    gap: 8px;
    justify-items: start;
  }

  .reset-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .warn-copy {
    margin: 0;
    font-size: 11px;
    color: var(--warn);
  }

  .destructive {
    color: var(--danger);
    border-color: rgba(255, 92, 110, 0.5);
  }

  .destructive:hover:not(:disabled) {
    background: rgba(255, 92, 110, 0.12);
    border-color: var(--danger);
    color: var(--danger);
  }

  .shortcuts {
    margin: 0;
    display: grid;
    gap: 3px;
    border-top: 1px solid var(--rule);
    padding-top: 12px;
  }

  .shortcut {
    display: grid;
    grid-template-columns: 92px 1fr;
    gap: 12px;
    align-items: baseline;
  }

  dt {
    margin: 0;
  }

  dd {
    margin: 0;
    font-size: 11px;
    color: var(--hud-dim);
  }

  kbd {
    font: inherit;
    font-size: 10px;
    letter-spacing: 0.1em;
    color: var(--hud);
    border: 1px solid var(--rule);
    padding: 1px 5px;
    white-space: nowrap;
  }
</style>
