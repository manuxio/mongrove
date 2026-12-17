/**
 * Rate-limit counters of local sign-in shared between replicas (features/server-replicas.md):
 * the attempts per client address and the lockouts of unknown usernames, in the
 * `rate_limits` collection (TTL index on `expiresAt`).
 */
import {
  ADDRESS_MAX_ATTEMPTS,
  ADDRESS_WINDOW_MS,
  MAX_LOCK_MS,
  type AttemptLimiter,
  type LockoutState,
  type UnknownLockouts
} from '../auth/local/rate-limit'
import { STATE_COLLECTIONS, type MongoState } from './mongo-state'

interface AttemptRecord {
  _id: string
  /** Epoch ms of the attempts in the window. */
  attempts?: number[]
  allowed?: boolean
  lockout?: LockoutState
  expiresAt: Date
}

/** Sliding window of attempts per key, updated atomically (one pipeline update). */
export class MongoAttemptWindow implements AttemptLimiter {
  constructor(
    private readonly state: MongoState,
    private readonly max = ADDRESS_MAX_ATTEMPTS,
    private readonly windowMs = ADDRESS_WINDOW_MS
  ) {}

  async take(key: string, now: number): Promise<boolean> {
    const cutoff = now - this.windowMs
    const record = await this.state
      .collection<AttemptRecord>(STATE_COLLECTIONS.rateLimits)
      .findOneAndUpdate(
        { _id: `address:${key}` },
        [
          {
            $set: {
              attempts: {
                $filter: {
                  input: { $ifNull: ['$attempts', []] },
                  cond: { $gt: ['$$this', { $literal: cutoff }] }
                }
              }
            }
          },
          { $set: { allowed: { $lt: [{ $size: '$attempts' }, { $literal: this.max }] } } },
          {
            $set: {
              attempts: {
                $cond: [
                  '$allowed',
                  { $concatArrays: ['$attempts', [{ $literal: now }]] },
                  '$attempts'
                ]
              },
              expiresAt: { $literal: new Date(now + this.windowMs) }
            }
          }
        ],
        { upsert: true, returnDocument: 'after' }
      )
    return record?.allowed === true
  }

  async release(key: string, at: number): Promise<void> {
    // Removes one occurrence of `at` (attempts in the same millisecond stay).
    await this.state
      .collection<AttemptRecord>(STATE_COLLECTIONS.rateLimits)
      .updateOne({ _id: `address:${key}`, attempts: at }, [
        {
          $set: {
            attempts: {
              $let: {
                vars: { index: { $indexOfArray: ['$attempts', { $literal: at }] } },
                in: {
                  $concatArrays: [
                    { $slice: ['$attempts', '$$index'] },
                    {
                      $slice: [
                        '$attempts',
                        { $add: ['$$index', 1] },
                        { $max: [1, { $size: '$attempts' }] }
                      ]
                    }
                  ]
                }
              }
            }
          }
        }
      ])
  }
}

/** Lockouts of unknown usernames, with a local copy for synchronous checks. */
export class MongoLockouts implements UnknownLockouts {
  private readonly seen = new Map<string, LockoutState>()

  constructor(private readonly state: MongoState) {}

  private get records() {
    return this.state.collection<AttemptRecord>(STATE_COLLECTIONS.rateLimits)
  }

  async get(username: string): Promise<LockoutState | undefined> {
    const record = await this.records.findOne({ _id: `user:${username}` })
    const lockout = record?.lockout
    if (lockout) this.remember(username, lockout)
    else this.seen.delete(username)
    return lockout
  }

  peek(username: string): LockoutState | undefined {
    return this.seen.get(username)
  }

  async set(username: string, lockout: LockoutState, now: number): Promise<void> {
    this.remember(username, lockout)
    await this.records.updateOne(
      { _id: `user:${username}` },
      {
        $set: {
          lockout,
          // Kept while locked, and long enough to remember the lock history.
          expiresAt: new Date(Math.max(lockout.lockedUntil ?? 0, now) + MAX_LOCK_MS)
        }
      },
      { upsert: true }
    )
  }

  private remember(username: string, lockout: LockoutState): void {
    this.seen.set(username, lockout)
    if (this.seen.size > 10_000) this.seen.clear()
  }
}
