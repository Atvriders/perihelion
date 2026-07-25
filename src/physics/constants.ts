/** Newtonian gravitational constant, m^3 kg^-1 s^-2. */
export const G = 6.674e-11

/**
 * Seconds of simulated time per integration step.
 *
 * This never changes. Time warp scales the *number of substeps per frame*, so
 * every warp setting walks the identical arithmetic and produces a bit-identical
 * path. That is what lets a level's recorded solution be replayed as a proof.
 */
export const SIM_DT = 0.25

/** Newton-iteration convergence tolerance for Kepler's equation. */
export const KEPLER_TOLERANCE = 1e-12

/** Hard iteration cap for the Kepler solver. */
export const KEPLER_MAX_ITER = 8

/** Minimum separation, in metres, used when evaluating gravity, to avoid a singularity. */
export const MIN_SEPARATION = 1
