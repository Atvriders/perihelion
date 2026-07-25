<script lang="ts">
  import { isChapterUnlocked } from '../state/progress'
  import { CLUSTER } from '../universe'
  import type { LevelRecord, Progress } from '../state/progress'
  import type { LevelDef } from '../levels/schema'
  import type { UniverseDef } from '../universe/schema'

  type Props = {
    /** The campaign, in play order. */
    levels: readonly LevelDef[]
    /** Free play. Always open; never part of a chapter. */
    sandbox?: LevelDef | null
    progress: Progress
    onSelect: (id: string) => void
    /** The explorable cluster, named on the EXPLORE card. */
    universe?: UniverseDef
    /** Worlds already logged, for the `WORLDS n / m` readout. */
    visited?: readonly string[]
    /** Opens explore mode. Never gated on progress — the cluster is always open. */
    onExplore?: () => void
  }

  let {
    levels,
    sandbox = null,
    progress,
    onSelect,
    universe = CLUSTER,
    visited = [],
    onExplore = () => {},
  }: Props = $props()

  const MAX_STARS = 3
  const STAR_SLOTS = [0, 1, 2] as const

  const CHAPTER_TITLES: Record<number, string> = {
    1: 'BASICS',
    2: 'ORBITS',
    3: 'SLINGSHOTS',
    4: 'MULTI-BODY',
    5: 'PRECISION',
  }

  const NUMERALS = ['0', 'I', 'II', 'III', 'IV', 'V']

  type Card = {
    level: LevelDef
    /** Position in the campaign, zero-padded — the mission's call sign. */
    number: string
    stars: number
    locked: boolean
  }

  type Row = {
    chapter: number
    numeral: string
    /** Numeral of the chapter that gates this one; empty for chapter 1. */
    previousNumeral: string
    title: string
    unlocked: boolean
    earned: number
    max: number
    cards: Card[]
  }

  const numeral = (n: number): string => NUMERALS[n] ?? String(n)

  const chapterTitle = (n: number): string => CHAPTER_TITLES[n] ?? `CHAPTER ${n}`

  function starsOf(id: string): number {
    const record: LevelRecord | undefined = progress.levels[id]
    return record === undefined ? 0 : record.stars
  }

  /**
   * The campaign folded into chapter rows, in first-appearance order.
   *
   * Rows come from the level list rather than from a hardcoded 1..5, so this
   * screen is honest about whatever campaign it is handed — including a partial
   * one mid-authoring.
   */
  const rows = $derived.by((): Row[] => {
    const byChapter = new Map<number, Row>()

    levels.forEach((level, index) => {
      let row = byChapter.get(level.chapter)
      if (row === undefined) {
        row = {
          chapter: level.chapter,
          numeral: numeral(level.chapter),
          previousNumeral: level.chapter > 1 ? numeral(level.chapter - 1) : '',
          title: chapterTitle(level.chapter),
          unlocked: isChapterUnlocked(progress, level.chapter, levels),
          earned: 0,
          max: 0,
          cards: [],
        }
        byChapter.set(level.chapter, row)
      }

      const stars = starsOf(level.id)
      row.earned += stars
      row.max += MAX_STARS
      row.cards.push({
        level,
        number: String(index + 1).padStart(2, '0'),
        stars,
        locked: !row.unlocked,
      })
    })

    return [...byChapter.values()]
  })

  const earnedTotal = $derived(rows.reduce((sum, row) => sum + row.earned, 0))
  const maxTotal = $derived(levels.length * MAX_STARS)

  /** Every world in the cluster — the denominator of the discovery count. */
  const worldTotal = $derived(universe.bodies.length)

  /** Stars are the bodies nothing carries: they sit on no rail. */
  const starTotal = $derived(universe.bodies.filter((b) => b.rail === undefined).length)

  /**
   * Worlds logged, counted against this universe.
   *
   * The saved log is filtered and de-duplicated here rather than trusted: a save
   * carried over from an older cluster must not be able to report more worlds
   * seen than the cluster contains.
   */
  const worldsSeen = $derived.by((): number => {
    const known = new Set(universe.bodies.map((b) => b.id))
    const seen = new Set<string>()
    for (const id of visited) if (known.has(id)) seen.add(id)
    return seen.size
  })

  function choose(card: Card): void {
    // The button is also `disabled`, but a locked mission must be unreachable by
    // any route — a stray synthetic click included.
    if (card.locked) return
    onSelect(card.level.id)
  }
</script>

<section class="select" aria-label="Mission list">
  <!--
    Explore sits above the campaign and outside its lock chain: it is the one
    entry on this screen that no amount of unsolved missions can close.
  -->
  <section class="chapter explore" data-testid="explore-entry" aria-label="Explore mode">
    <header class="chapter-head">
      <span class="numeral">✶</span>
      <h3 class="chapter-title">EXPLORE</h3>
      <span class="rule" aria-hidden="true"></span>
      <span class="chapter-score" data-testid="explore-worlds"
        >WORLDS {worldsSeen} / {worldTotal}</span
      >
    </header>
    <ul class="cards">
      <li class="wide">
        <button
          class="card cluster"
          data-testid="explore-card"
          aria-label="Explore {universe.name}"
          onclick={onExplore}
        >
          <span class="index">∞</span>
          <span class="name">{universe.name}</span>
          <span class="blurb">
            {starTotal} stars · {worldTotal} worlds · an engine, and no way to fail
          </span>
        </button>
      </li>
    </ul>
  </section>

  <header class="select-head">
    <h2>MISSIONS</h2>
    <span class="rule" aria-hidden="true"></span>
    <p class="total" data-testid="star-total">
      {earnedTotal} / {maxTotal}<span class="glyph" aria-hidden="true">★</span>
    </p>
  </header>

  {#each rows as row (row.chapter)}
    <section
      class="chapter"
      class:locked={!row.unlocked}
      data-testid="chapter-{row.chapter}"
    >
      <header class="chapter-head">
        <span class="numeral">{row.numeral}</span>
        <h3 class="chapter-title">{row.title}</h3>
        <span class="rule" aria-hidden="true"></span>
        {#if row.unlocked}
          <span class="chapter-score">{row.earned}/{row.max}<span class="glyph" aria-hidden="true">★</span></span>
        {:else}
          <span class="chapter-score locked-note">
            LOCKED · SOLVE 3 IN CHAPTER {row.previousNumeral}
          </span>
        {/if}
      </header>

      <ul class="cards">
        {#each row.cards as card (card.level.id)}
          <li>
            <button
              class="card"
              class:solved={card.stars > 0}
              disabled={card.locked}
              aria-disabled={card.locked ? 'true' : undefined}
              onclick={() => choose(card)}
            >
              <span class="index" data-testid="index-{card.level.id}">{card.number}</span>
              <span class="name">{card.level.name}</span>
              <span
                class="stars"
                data-testid="stars-{card.level.id}"
              >{#each STAR_SLOTS as i (i)}<span class="star" class:filled={i < card.stars}
                  >{i < card.stars ? '★' : '☆'}</span
                >{/each}</span>
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/each}

  {#if sandbox !== null}
    {@const free = sandbox}
    <section class="chapter sandbox" data-testid="sandbox">
      <header class="chapter-head">
        <span class="numeral">∞</span>
        <h3 class="chapter-title">FREE FLIGHT</h3>
        <span class="rule" aria-hidden="true"></span>
      </header>
      <ul class="cards">
        <li class="wide">
          <button class="card" onclick={() => onSelect(free.id)}>
            <span class="index">--</span>
            <span class="name">{free.name}</span>
            <span class="blurb">no objective · relaunch forever</span>
          </button>
        </li>
      </ul>
    </section>
  {/if}
</section>

<style>
  .select {
    display: grid;
    gap: 22px;
    pointer-events: auto;
  }

  .select-head,
  .chapter-head {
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

  .total,
  .chapter-score {
    margin: 0;
    font-size: 11px;
    letter-spacing: 0.1em;
    color: var(--hud-dim);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .glyph {
    color: var(--warn);
    margin-left: 5px;
  }

  .chapter {
    display: grid;
    gap: 10px;
  }

  .numeral {
    min-width: 2.2ch;
    font-size: 11px;
    letter-spacing: 0.16em;
    color: var(--trace);
  }

  .chapter-title {
    margin: 0;
    font-size: 12px;
    font-weight: 400;
    letter-spacing: 0.2em;
    color: var(--hud);
  }

  .locked-note {
    color: var(--hud-dim);
    font-size: 10px;
    letter-spacing: 0.12em;
  }

  .chapter.locked .numeral,
  .chapter.locked .chapter-title {
    color: var(--hud-dim);
  }

  .cards {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
    gap: 8px;
  }

  .wide {
    grid-column: 1 / -1;
  }

  .card {
    position: relative;
    display: grid;
    gap: 6px;
    width: 100%;
    padding: 12px 12px 10px;
    text-align: left;
    text-transform: none;
    letter-spacing: normal;
    background: rgba(9, 16, 32, 0.55);
    border-color: var(--rule);
  }

  /* A hairline of pad-green marks a mission already in the log book. */
  .card.solved::before {
    content: '';
    position: absolute;
    inset: -1px auto -1px -1px;
    width: 2px;
    background: var(--pad);
    opacity: 0.75;
  }

  .card:hover:not(:disabled) {
    background: rgba(77, 227, 255, 0.08);
    box-shadow: 0 10px 30px -18px rgba(77, 227, 255, 0.9);
  }

  .card:disabled {
    background: rgba(9, 16, 32, 0.3);
    border-color: rgba(107, 131, 166, 0.18);
    background-image: repeating-linear-gradient(
      -45deg,
      rgba(107, 131, 166, 0.07) 0 1px,
      transparent 1px 7px
    );
  }

  /* The one card that is never a mission: a cooler light than the pad-green
     campaign hairline, so it reads as a different kind of place to go. */
  .explore .numeral {
    color: var(--gate);
  }

  .card.cluster {
    background: rgba(15, 12, 34, 0.6);
    border-color: rgba(195, 139, 255, 0.28);
  }

  .card.cluster::before {
    content: '';
    position: absolute;
    inset: -1px auto -1px -1px;
    width: 2px;
    background: var(--gate);
    opacity: 0.75;
  }

  .card.cluster:hover {
    background: rgba(195, 139, 255, 0.1);
    box-shadow: 0 10px 30px -18px rgba(195, 139, 255, 0.9);
  }

  .index {
    font-size: 10px;
    letter-spacing: 0.18em;
    color: var(--hud-dim);
  }

  .name {
    font-size: 13px;
    letter-spacing: 0.02em;
    color: inherit;
    text-wrap: balance;
  }

  .blurb {
    font-size: 10px;
    letter-spacing: 0.08em;
    color: var(--hud-dim);
  }

  .stars {
    font-size: 12px;
    line-height: 1;
    letter-spacing: 0.1em;
  }

  .star {
    color: var(--hud-dim);
    opacity: 0.5;
  }

  .star.filled {
    color: var(--warn);
    opacity: 1;
  }
</style>
