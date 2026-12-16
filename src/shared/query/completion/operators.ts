import type { OperatorSet } from './scan'

/**
 * MongoDB operators offered as keys, by position. Operator names are MongoDB syntax and are
 * never translated.
 */
export const OPERATORS: Readonly<Record<OperatorSet, readonly string[]>> = {
  /** Top level of a filter (and inside `$and` / `$or` / `$nor`). */
  root: ['$and', '$or', '$nor', '$expr', '$text', '$where', '$comment', '$jsonSchema'],
  /** Inside the value of a field in a filter: `{ age: { $gt: 1 } }`. */
  field: [
    '$eq',
    '$ne',
    '$gt',
    '$gte',
    '$lt',
    '$lte',
    '$in',
    '$nin',
    '$exists',
    '$type',
    '$regex',
    '$options',
    '$not',
    '$elemMatch',
    '$size',
    '$all',
    '$mod',
    '$bitsAllSet',
    '$bitsAnySet',
    '$bitsAllClear',
    '$bitsAnyClear',
    '$geoWithin',
    '$geoIntersects',
    '$near',
    '$nearSphere'
  ],
  /** Inside the value of a field in a projection: `{ items: { $slice: 2 } }`. */
  projection: ['$slice', '$elemMatch', '$meta'],
  /** Inside the value of a field in a sort: `{ score: { $meta: "textScore" } }`. */
  sort: ['$meta']
}
