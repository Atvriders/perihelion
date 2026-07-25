<script lang="ts">
  type Props = {
    /** The level's one-line hint. An empty string renders nothing at all. */
    hint: string
    /** True once a shot has been committed on this level. */
    launched: boolean
  }

  let { hint, launched }: Props = $props()

  /**
   * Dismissal is deliberately component-local and *not* persisted: it lives
   * exactly as long as this Tutorial instance. Mount it inside a `{#key level.id}`
   * block and every new level gets its hint back, while the level you are
   * currently retrying does not.
   */
  let dismissed = $state(false)

  const visible = $derived(hint.trim() !== '' && !launched && !dismissed)
</script>

{#if visible}
  <aside class="tutorial" data-testid="tutorial">
    <span class="tag">HINT</span>
    <p class="text">{hint}</p>
    <button class="dismiss" aria-label="Dismiss hint" onclick={() => (dismissed = true)}>×</button>
  </aside>
{/if}

<style>
  .tutorial {
    position: absolute;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: min(92vw, 620px);
    padding: 8px 8px 8px 12px;
    background: var(--panel);
    border: 1px solid var(--rule);
    border-left: 2px solid var(--trace);
    backdrop-filter: blur(6px);
    pointer-events: auto;
  }

  .tag {
    flex: none;
    color: var(--trace);
    font-size: 10px;
    letter-spacing: 0.18em;
  }

  .text {
    margin: 0;
    flex: 1 1 auto;
    color: var(--hud);
    font-size: 12px;
    text-wrap: balance;
  }

  .dismiss {
    flex: none;
    border: none;
    padding: 2px 8px 4px;
    font-size: 16px;
    line-height: 1;
    color: var(--hud-dim);
  }

  .dismiss:hover {
    background: transparent;
    color: var(--hud);
  }
</style>
