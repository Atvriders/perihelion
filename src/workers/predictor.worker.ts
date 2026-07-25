import { createRequestHandler } from './predictClient'
import type { PredictorMessage } from './predictClient'

/**
 * The prediction worker.
 *
 * Everything here is plumbing: the level arrives once, each shot arrives as it is
 * aimed, and the answer goes back the way it came. All of the actual work lives
 * in `createRequestHandler`, which is a plain function in `predictClient.ts` and
 * is unit-tested there without a thread in sight.
 *
 * Why a worker at all: a forecast can run tens of thousands of integration steps,
 * and a shot that settles into a long orbit runs the whole budget. On the main
 * thread that is a visibly dropped frame in the middle of a drag — exactly when
 * the player is reading the arc. Off-thread it is a message that lands a beat
 * later.
 *
 * `self` is cast because the project's `lib` carries both DOM and WebWorker, so
 * the ambient `self` is typed as a `Window`; inside a worker it is not.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope

const handle = createRequestHandler((response) => {
  ctx.postMessage(response)
})

ctx.onmessage = (event: MessageEvent<PredictorMessage>): void => {
  handle(event.data)
}
