/**
 * Typed values of the document editor and of inline editing (features/document-editing.md):
 * which BSON types can be chosen, how a value is shown in a text field, parsed back and
 * converted between types. Values are BSON values from the `bson` package (Int32, Long,
 * Double, Decimal128, ObjectId, Binary, Timestamp, BSONRegExp, MinKey, MaxKey, Code), JS
 * strings, booleans, `Date`, `null`, plain objects and arrays — never plain JS numbers.
 *
 * Type names match the keys of the renderer's `BSON_TYPE_NAMES` (results/bson-types.ts).
 *
 * STUB: signatures fixed by the integration; implementation pending.
 */

/** Types offered first in the type menu (mockup 10). */
export const PRIMARY_TYPES = [
  'string',
  'int32',
  'int64',
  'double',
  'decimal128',
  'boolean',
  'date',
  'objectId',
  'null',
  'object',
  'array'
] as const

/** Types under *More types…*. */
export const MORE_TYPES = [
  'timestamp',
  'binary',
  'uuid',
  'regex',
  'minKey',
  'maxKey',
  'code'
] as const

export type EditableType = (typeof PRIMARY_TYPES)[number] | (typeof MORE_TYPES)[number]

/** Untranslated label of a type in the menu, e.g. `Int64 (Long)`. */
export function typeMenuLabel(type: EditableType): string {
  void type
  throw new Error('not implemented')
}

/**
 * The editable type of a value, or null when it cannot be edited as a single value
 * (Undefined, Symbol, DBRef: shown read-only, editable only in the JSON tab).
 */
export function editableTypeOf(value: unknown): EditableType | null {
  void value
  throw new Error('not implemented')
}

/** True for `object` and `array`: edited through their children, not a text field. */
export function isContainer(type: EditableType): boolean {
  return type === 'object' || type === 'array'
}

/** Text shown in the value field, e.g. `20117`, `2026-12-14T09:12:44.318Z`, `6ad1…981`. */
export function formatEditableValue(value: unknown, type: EditableType): string {
  void value
  void type
  throw new Error('not implemented')
}

/**
 * Result of parsing or converting. `code` is a key of the `documentEditor` namespace
 * (e.g. `documentEditor:invalid.int32`), with ICU variables in `values` when needed.
 */
export type TypedValueResult =
  | { ok: true; value: unknown }
  | { ok: false; code: string; values?: Record<string, string | number> }

/** Parses the value field's text for a type (`"20117"` + int64 → Long 20117). */
export function parseEditableValue(text: string, type: EditableType): TypedValueResult {
  void text
  void type
  throw new Error('not implemented')
}

/**
 * Converts a value to another type when possible (String "20117" → Int64 20117,
 * Int32 → Double, Date → String ISO, …); otherwise an error.
 */
export function convertValue(value: unknown, to: EditableType): TypedValueResult {
  void value
  void to
  throw new Error('not implemented')
}

/** Value of a new field of a type: "", Int32 0, false, new Date(), new ObjectId(), {}, []… */
export function defaultValueFor(type: EditableType): unknown {
  void type
  throw new Error('not implemented')
}
