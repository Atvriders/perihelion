<script lang="ts">
  import { fmtDistance } from './format'

  type Props = {
    /**
     * Where the target is on screen, in CSS pixels. The caller does the
     * `camera.worldToScreen` maths; this component only draws.
     */
    screen: { x: number; y: number }
    /** Whether that point is actually inside the viewport. */
    onScreen: boolean
    label: string
    /** Distance to the target's surface, m. */
    distance: number
  }

  let { screen, onScreen, label, distance }: Props = $props()

  /**
   * How far a clamped marker stays clear of the viewport edge, in px.
   *
   * Enough that the pointer and its caption sit fully on screen rather than
   * half-cropped by the window.
   */
  const EDGE = 28

  const DEG_PER_RAD = 180 / Math.PI

  const viewportWidth = (): number => window.innerWidth
  const viewportHeight = (): number => window.innerHeight

  // Read once at mount and again on resize, rather than every frame: this
  // component re-renders whenever the camera moves, and touching layout
  // properties on that path is how you get a reflow per frame.
  let vw = $state(viewportWidth())
  let vh = $state(viewportHeight())

  function measure(): void {
    vw = viewportWidth()
    vh = viewportHeight()
  }

  const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

  /**
   * Where the marker actually sits.
   *
   * On screen it sits on the target. Off screen it is pinned to the nearest
   * edge, which is the whole point: at cluster scale almost everything you care
   * about is outside the viewport, and a marker that vanished with it would
   * leave you with no way to find anything.
   */
  const at = $derived(
    onScreen
      ? { x: screen.x, y: screen.y }
      : { x: clamp(screen.x, EDGE, vw - EDGE), y: clamp(screen.y, EDGE, vh - EDGE) },
  )

  /**
   * Which way the pointer faces: from the centre of the viewport toward the
   * *unclamped* target, so it keeps pointing at the world rather than at the
   * edge it has been pushed against.
   */
  const angle = $derived(
    Math.round(Math.atan2(screen.y - vh / 2, screen.x - vw / 2) * DEG_PER_RAD),
  )
</script>

<svelte:window onresize={measure} />

<!-- Hidden from assistive tech: the HUD already reads the target's name and
     range as text, and hearing it twice helps nobody. -->
<div
  class="marker"
  class:off={!onScreen}
  data-testid="nav-marker"
  style="left: {at.x}px; top: {at.y}px"
  aria-hidden="true"
>
  {#if onScreen}
    <span class="reticle" data-testid="nav-reticle"></span>
  {:else}
    <span class="pointer" data-testid="nav-pointer" style="transform: rotate({angle}deg)"></span>
  {/if}

  <span class="caption">
    <span class="name">{label}</span>
    <span class="range" data-testid="nav-range">{fmtDistance(distance)}</span>
  </span>
</div>

<style>
  .marker {
    position: absolute;
    /* The marker is a read-out, not a control: never eat a drag meant for the sky. */
    pointer-events: none;
    display: grid;
    place-items: center;
    transform: translate(-50%, -50%);
    color: var(--trail);
  }

  /* A ring with a gap top and bottom, so the target is never hidden by its own mark. */
  .reticle {
    width: 26px;
    height: 26px;
    border: 1px solid var(--trail);
    border-radius: 50%;
    border-top-color: transparent;
    border-bottom-color: transparent;
    box-shadow: 0 0 12px -2px rgba(255, 180, 84, 0.7);
  }

  /* A triangle drawn out of borders, rotated to face the target. */
  .pointer {
    width: 0;
    height: 0;
    border-top: 7px solid transparent;
    border-bottom: 7px solid transparent;
    border-left: 12px solid var(--trail);
    filter: drop-shadow(0 0 6px rgba(255, 180, 84, 0.55));
  }

  .caption {
    position: absolute;
    top: calc(50% + 18px);
    display: grid;
    justify-items: center;
    gap: 1px;
    padding: 2px 6px;
    background: rgba(5, 7, 15, 0.62);
    border: 1px solid var(--rule);
    white-space: nowrap;
  }

  .name {
    font-size: 10px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--hud);
  }

  .range {
    font-size: 10px;
    letter-spacing: 0.08em;
    color: var(--hud-dim);
    font-variant-numeric: tabular-nums;
  }
</style>
