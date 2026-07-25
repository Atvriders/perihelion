/**
 * The observatory colour tokens.
 *
 * One source of truth for every render layer (and, mirrored by hand, for the
 * CSS in `app.css`). Values are 24-bit `0xRRGGBB` integers because that is what
 * PixiJS 8 fill/stroke styles take directly.
 *
 * This module imports nothing, so it is safe for any layer to read.
 */
export const PALETTE = {
  /** Deep navy-black of empty space — the canvas background. */
  space: 0x05070f,
  /** Slightly lifted navy used at the edges of the vignette. */
  spaceEdge: 0x0a1020,
  /** Forecast (predicted) trajectory line. */
  trace: 0x4de3ff,
  /** Far end of the forecast line, where confidence fades. */
  traceDim: 0x1d5f75,
  /** The actual flown path. */
  trail: 0xffb454,
  /** Ship sprite. */
  ship: 0xffffff,
  /** Landing pad arc. */
  pad: 0x5cff9d,
  /** Landing pad arc when the approach is unsurvivable. */
  padFail: 0xff5c6e,
  /** Gate ring. */
  gate: 0xc38bff,
  /** Default HUD text. */
  hud: 0xcfe4ff,
  /** HUD text for a value drifting toward trouble. */
  warn: 0xffd166,
  /** HUD text for a value that means failure. */
  danger: 0xff5c6e,
  /** Starfield dots. */
  star: 0xdfe9ff,
} as const

/** Every key of {@link PALETTE}. */
export type PaletteToken = keyof typeof PALETTE
