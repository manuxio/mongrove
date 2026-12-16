import { MongoInstance } from 'mongodb-memory-server'

/**
 * mongodb-memory-server gives mongod 10 s to start, which loaded CI runners (Windows above
 * all) sometimes exceed. Every instance the tests start gets 60 s unless it sets its own
 * launchTimeout.
 */
const LAUNCH_TIMEOUT_MS = 60_000

// The original method is only ever called through `apply` with the instance as `this`.
// eslint-disable-next-line @typescript-eslint/unbound-method
const start = MongoInstance.prototype.start
MongoInstance.prototype.start = function startWithLongerLaunchTimeout(
  this: MongoInstance,
  ...args: Parameters<typeof start>
): ReturnType<typeof start> {
  this.instanceOpts.launchTimeout ??= LAUNCH_TIMEOUT_MS
  return start.apply(this, args)
}
