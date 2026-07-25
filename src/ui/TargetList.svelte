<script lang="ts">
  import { systemsOf } from '../universe/index'
  import type { Body } from '../physics/types'
  import type { UniverseDef } from '../universe/schema'

  type Props = {
    /** The cluster to list. Grouped by star, in authored order. */
    universe: UniverseDef
    /** Ids of every world seen so far. Ids from outside this universe are ignored. */
    visited: readonly string[]
    /** The body currently targeted, or null. */
    targetId: string | null
    /** Called with a body id to target it, or `null` to clear the target. */
    onSelect: (id: string | null) => void
    onClose: () => void
  }

  let { universe, visited, targetId, onSelect, onClose }: Props = $props()

  /** What a row is, in one word. Also the only thing that distinguishes the tiers visually. */
  type Kind = 'STAR' | 'PLANET' | 'MOON'

  type Row = {
    body: Body
    kind: Kind
    seen: boolean
    current: boolean
  }

  type Group = {
    star: Body
    /** The star's own row: it is a destination like any other. */
    head: Row
    /** Its planets and moons, in authored order. */
    rows: Row[]
  }

  /** The filter text. Local, because narrowing a list is not application state. */
  let query = $state('')

  const seenIds = $derived(new Set(visited))

  const total = $derived(universe.bodies.length)
  const seenCount = $derived(universe.bodies.filter((b) => seenIds.has(b.id)).length)

  const kindOf = (body: Body, star: Body): Kind => {
    if (body.rail === undefined) return 'STAR'
    return body.rail.parent === star.id ? 'PLANET' : 'MOON'
  }

  const rowOf = (body: Body, star: Body): Row => ({
    body,
    kind: kindOf(body, star),
    seen: seenIds.has(body.id),
    current: body.id === targetId,
  })

  const matches = (body: Body, needle: string): boolean =>
    needle === '' || body.name.toLowerCase().includes(needle)

  /**
   * The cluster as searchable groups.
   *
   * A star that matches the filter carries its whole system with it — searching
   * "corvus" is how you ask for everything around Corvus — while a filter that
   * only matches members keeps the star heading so the surviving rows still say
   * where they are. A system with nothing left drops out entirely.
   */
  const groups = $derived.by((): Group[] => {
    const needle = query.trim().toLowerCase()
    const out: Group[] = []

    for (const system of systemsOf(universe)) {
      const starHit = matches(system.star, needle)
      const members = starHit ? system.members : system.members.filter((b) => matches(b, needle))
      if (!starHit && members.length === 0) continue

      out.push({
        star: system.star,
        head: rowOf(system.star, system.star),
        rows: members.map((b) => rowOf(b, system.star)),
      })
    }

    return out
  })
</script>

<section class="targets panel" aria-label="Target list">
  <header class="head">
    <h2>TARGETS</h2>
    <span class="rule" aria-hidden="true"></span>
    <span class="count" data-testid="target-count">{seenCount} / {total}</span>
    <button class="quiet" onclick={onClose}>CLOSE</button>
  </header>

  <div class="controls">
    <input
      class="filter"
      type="search"
      placeholder="FILTER"
      aria-label="Filter worlds"
      data-testid="target-filter"
      value={query}
      oninput={(event) => (query = event.currentTarget.value)}
    />
    {#if targetId !== null}
      <button class="quiet" onclick={() => onSelect(null)}>CLEAR</button>
    {/if}
  </div>

  <div class="systems">
    {#each groups as group (group.star.id)}
      <section class="system" data-testid="system-{group.star.id}">
        <button
          class="row star"
          class:current={group.head.current}
          aria-pressed={group.head.current ? 'true' : 'false'}
          data-testid="target-{group.star.id}"
          onclick={() => onSelect(group.star.id)}
        >
          <span class="kind">{group.head.kind}</span>
          <span class="name">{group.star.name}</span>
          {#if group.head.seen}
            <span class="tick" data-testid="tick-{group.star.id}" title="visited">✦</span>
          {/if}
        </button>

        <ul class="members">
          {#each group.rows as row (row.body.id)}
            <li>
              <button
                class="row"
                class:moon={row.kind === 'MOON'}
                class:current={row.current}
                aria-pressed={row.current ? 'true' : 'false'}
                data-testid="target-{row.body.id}"
                onclick={() => onSelect(row.body.id)}
              >
                <span class="kind">{row.kind}</span>
                <span class="name">{row.body.name}</span>
                {#if row.seen}
                  <span class="tick" data-testid="tick-{row.body.id}" title="visited">✦</span>
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {/each}

    {#if groups.length === 0}
      <p class="empty" data-testid="target-empty">NO WORLD BY THAT NAME</p>
    {/if}
  </div>
</section>

<style>
  .targets {
    position: absolute;
    top: 12px;
    right: 12px;
    bottom: 12px;
    width: min(90vw, 300px);
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
    gap: 10px;
    pointer-events: auto;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 10px;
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

  .count {
    font-size: 10px;
    letter-spacing: 0.12em;
    color: var(--hud-dim);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .controls {
    display: flex;
    gap: 6px;
  }

  .filter {
    flex: 1 1 auto;
    min-width: 0;
    font: inherit;
    font-size: 11px;
    letter-spacing: 0.12em;
    color: var(--hud);
    background: rgba(5, 7, 15, 0.6);
    border: 1px solid var(--rule);
    padding: 6px 8px;
  }

  .filter::placeholder {
    color: var(--hud-dim);
    letter-spacing: 0.16em;
  }

  .filter:focus-visible {
    outline: 2px solid var(--trace);
    outline-offset: 1px;
  }

  .quiet {
    border-color: transparent;
    color: var(--hud-dim);
    padding: 5px 8px;
    font-size: 10px;
  }

  .systems {
    overflow-y: auto;
    overscroll-behavior: contain;
    display: grid;
    align-content: start;
    gap: 12px;
  }

  .members {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
  }

  .row {
    display: grid;
    grid-template-columns: 4.4rem 1fr auto;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 5px 8px;
    text-align: left;
    text-transform: none;
    letter-spacing: normal;
    border-color: transparent;
    border-bottom: 1px solid rgba(77, 227, 255, 0.08);
  }

  .row:hover:not(:disabled) {
    background: rgba(77, 227, 255, 0.08);
    border-color: transparent;
    border-bottom-color: var(--trace);
    color: var(--hud);
  }

  /* The star heads its own system: brighter, and a hairline above the rest. */
  .row.star {
    border-bottom-color: var(--rule);
  }

  .row.star .name {
    color: var(--star);
    letter-spacing: 0.08em;
  }

  .row.current {
    background: rgba(255, 180, 84, 0.1);
    border-bottom-color: var(--trail);
  }

  .row.moon {
    padding-left: 18px;
  }

  .kind {
    font-size: 9px;
    letter-spacing: 0.16em;
    color: var(--hud-dim);
  }

  .name {
    font-size: 12px;
    color: inherit;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row.current .name {
    color: var(--trail);
  }

  .tick {
    font-size: 10px;
    color: var(--pad);
  }

  .empty {
    margin: 0;
    font-size: 11px;
    letter-spacing: 0.1em;
    color: var(--hud-dim);
  }
</style>
