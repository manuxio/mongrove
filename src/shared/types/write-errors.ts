import type { EjsonPayload } from '../bson-serialize'

/**
 * What MongoDB says about a refused write, beyond its message (features/error-states.md,
 * "Write errors"). Values are canonical EJSON, so BSON types survive the trip to the
 * renderer.
 * - Duplicate key (E11000): the unique index and the duplicated key value.
 * - Document validation (code 121): the server's `errInfo` (failing rules, properties,
 *   reasons).
 */
export interface WriteErrorDetails {
  /** Name of the unique index (duplicate key). */
  indexName?: string
  /** Key pattern of that index, e.g. `{ email: 1 }` (duplicate key). */
  keyPattern?: EjsonPayload
  /** The duplicated value, e.g. `{ email: "a@example.com" }` (duplicate key). */
  keyValue?: EjsonPayload
  /** The server's `errInfo` (document validation). */
  errInfo?: EjsonPayload
}
