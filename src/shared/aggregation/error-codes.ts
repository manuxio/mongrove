/**
 * i18n error codes of the aggregation editor (`features/aggregation-editor.md`), in the
 * `aggregation` namespace. Parse errors of a stage body reuse the query codes
 * (`errors:query.syntax`, …) from `src/shared/query/error-codes.ts`.
 */
export const AGGREGATION_ERROR_CODES = {
  /** The stage operator is not a valid `$name`. */
  invalidOperator: 'aggregation:errors.invalidOperator',
  /** The stage body is empty. */
  emptyStage: 'aggregation:errors.emptyStage',
  /** The stage body must be a document `{ … }`. */
  expectedObject: 'aggregation:errors.expectedObject',
  /** The stage body must be a number (`$limit`, `$skip`). */
  expectedNumber: 'aggregation:errors.expectedNumber',
  /** The stage body must be a string (`$count`). */
  expectedString: 'aggregation:errors.expectedString',
  /** The stage body must be a string or a document (`$unwind`, `$out`, `$merge`, …). */
  expectedStringOrObject: 'aggregation:errors.expectedStringOrObject',
  /** The stage body must be a string or an array of strings (`$unset`). */
  expectedStringOrArray: 'aggregation:errors.expectedStringOrArray',
  /** The body holds more than one value (e.g. `1, 2`). */
  extraValue: 'aggregation:errors.extraValue',
  /** `$out` / `$merge` must be the last stage. */
  writeNotLast: 'aggregation:errors.writeNotLast',
  /** `$out` / `$merge` cannot run in a preview, explain, count or plain run. */
  writeNotAllowed: 'aggregation:errors.writeNotAllowed',
  /** A write run without a final `$out` / `$merge`. */
  writeMissing: 'aggregation:errors.writeMissing',
  /** The connection asks for the target collection's name to be typed, and it was not. */
  confirmationRequired: 'aggregation:errors.confirmationRequired',
  /** The pasted text is not a pipeline (an array of stages). */
  notAPipeline: 'aggregation:errors.notAPipeline',
  /** An option of the Options panel (collation, hint, let) does not parse. */
  invalidOptions: 'aggregation:errors.invalidOptions',
  /** An option (collation, let) must be a document `{ … }`. */
  expectedDocument: 'aggregation:errors.expectedDocument',
  /** The hint must be an index name or a key-pattern document. */
  expectedHint: 'aggregation:errors.expectedHint'
} as const

export type AggregationErrorCode =
  (typeof AGGREGATION_ERROR_CODES)[keyof typeof AGGREGATION_ERROR_CODES]
