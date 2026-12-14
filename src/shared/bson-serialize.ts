import { EJSON } from 'bson'

/** A plain JSON value (what survives JSON.stringify / structured clone untouched). */
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

declare const ejsonBrand: unique symbol

/**
 * A canonical Extended JSON value, ready to cross the IPC boundary.
 *
 * It is plain JSON (no class instances), branded so that a decoded BSON value cannot be
 * passed where the wire format is expected, and vice versa. Build it with `toIpc` and read
 * it back with `fromIpc`; never construct it by hand.
 */
export type EjsonPayload = JsonValue & { readonly [ejsonBrand]: true }

/**
 * Serialises any value (documents, arrays, scalars, BSON values) to canonical EJSON.
 *
 * Canonical mode keeps every BSON type explicit: `Int32` → `$numberInt`, `Double` →
 * `$numberDouble`, `Long` → `$numberLong`, dates → `$date.$numberLong`, and so on.
 * Note: plain JS numbers become `$numberInt` (integers within int32 range) or
 * `$numberDouble`, and `undefined` becomes `null` — the same rules the driver applies.
 */
export function toIpc(value: unknown): EjsonPayload {
  return EJSON.serialize(value, { relaxed: false }) as EjsonPayload
}

/**
 * Rebuilds BSON values from canonical EJSON produced by `toIpc`.
 *
 * Numbers come back as `Int32` / `Double` / `Long` instances (never plain JS numbers), so the
 * original BSON type is preserved. JS `RegExp` values come back as `BSONRegExp`.
 */
export function fromIpc<T = unknown>(payload: EjsonPayload): T {
  // EJSON.deserialize is typed as `any`; the caller states the expected shape.
  return EJSON.deserialize(payload, { relaxed: false }) as T
}
