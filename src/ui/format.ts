/**
 * SI values to display strings.
 *
 * The simulation is metres, kilograms and seconds all the way down; this module
 * is the only place that boundary is crossed. Nothing below `ui/` ever formats a
 * number, and nothing here ever does arithmetic that feeds back into the sim.
 *
 * It imports nothing — not Svelte, not physics — so it is pure, cheap to test,
 * and safe for any layer to read.
 */

/** Printed in place of a number that does not exist yet or has no finite value. */
export const NO_VALUE = '--'

const KM = 1e3
const MM = 1e6
const GM = 1e9
const TM = 1e12

/** Above this many metres, kilometres stop being a readable unit. */
const KM_CEILING = 1e7
/** Above this many seconds (100 hours) a clock readout stops being useful. */
const CLOCK_CEILING = 100 * 3600
const DAY = 86_400

const sign = (v: number): string => (v < 0 ? '-' : '')

const pad2 = (v: number): string => (v < 10 ? `0${v}` : String(v))

/**
 * A distance in the largest unit that keeps it short: metres, kilometres,
 * megametres, gigametres, terametres.
 *
 * Altitudes are signed — a ship below the surface of the body it is measured
 * against reads negative — so the sign is carried through rather than clamped.
 */
export function fmtDistance(metres: number): string {
  if (!Number.isFinite(metres)) return NO_VALUE

  const s = sign(metres)
  const a = Math.abs(metres)

  if (a < KM) return `${s}${Math.round(a)} m`
  if (a < KM_CEILING) return `${s}${(a / KM).toFixed(1)} km`
  if (a < 1e10) return `${s}${(a / MM).toFixed(2)} Mm`
  if (a < 1e13) return `${s}${(a / GM).toFixed(2)} Gm`
  return `${s}${(a / TM).toFixed(2)} Tm`
}

/**
 * A speed in m/s or km/s.
 *
 * Below 10 m/s it keeps a decimal: that is the range where a landing is decided,
 * and "3 m/s" versus "3.4 m/s" is the difference between a touchdown and a
 * scratched hull on the tightest levels.
 */
export function fmtSpeed(mps: number): string {
  if (!Number.isFinite(mps)) return NO_VALUE

  const s = sign(mps)
  const a = Math.abs(mps)

  if (a < 10) return `${s}${a.toFixed(1)} m/s`
  if (a < KM) return `${s}${Math.round(a)} m/s`
  return `${s}${(a / KM).toFixed(2)} km/s`
}

/**
 * A duration as a clock: `MM:SS` under an hour, `H:MM:SS` over it.
 *
 * Seconds are truncated, not rounded, so a running mission clock never shows a
 * time that has not happened yet.
 */
export function fmtTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return NO_VALUE

  const s = sign(seconds)
  const total = Math.floor(Math.abs(seconds))

  const h = Math.floor(total / 3600)
  const m = Math.floor(total / 60) % 60
  const sec = total % 60

  return h > 0 ? `${s}${h}:${pad2(m)}:${pad2(sec)}` : `${s}${pad2(m)}:${pad2(sec)}`
}

/**
 * An orbital period, or `--` when there is not one.
 *
 * `null` and `Infinity` both mean the same thing here — the ship is on an escape
 * trajectory and will never come back round — and both read as no value rather
 * than as a suspiciously large number. Long periods switch from a clock to days,
 * because `8760:00:00` tells nobody anything.
 */
export function fmtPeriod(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return NO_VALUE
  if (seconds >= CLOCK_CEILING) return `${(seconds / DAY).toFixed(1)} d`
  return fmtTime(seconds)
}
