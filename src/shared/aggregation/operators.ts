/**
 * Stage operators offered by the aggregation editor's Operator menu, with the body template
 * put in the editor when an operator is chosen, and the shape of body each one accepts (used
 * by the live validation). Templates are shell-syntax data, not interface text: field names
 * such as `field` are placeholders the user replaces, like in the MongoDB documentation.
 */

/** Shape of a stage body. `any` = no check beyond the syntax. */
export type StageBodyShape =
  'object' | 'number' | 'string' | 'stringOrObject' | 'stringOrArray' | 'any'

export interface StageOperator {
  name: string
  template: string
  shape: StageBodyShape
  /** Writes to a collection: `$out`, `$merge` (confirmation, never previewed). */
  writes?: boolean
}

const OPERATORS: readonly StageOperator[] = [
  { name: '$match', shape: 'object', template: '{\n  field: "value"\n}' },
  { name: '$project', shape: 'object', template: '{\n  _id: 1,\n  field: 1\n}' },
  {
    name: '$group',
    shape: 'object',
    template: '{\n  _id: "$field",\n  count: { $sum: 1 }\n}'
  },
  { name: '$sort', shape: 'object', template: '{\n  field: -1\n}' },
  { name: '$limit', shape: 'number', template: '20' },
  { name: '$skip', shape: 'number', template: '10' },
  {
    name: '$unwind',
    shape: 'stringOrObject',
    template: '{\n  path: "$field",\n  preserveNullAndEmptyArrays: false\n}'
  },
  {
    name: '$lookup',
    shape: 'object',
    template:
      '{\n  from: "otherCollection",\n  localField: "field",\n  foreignField: "_id",\n  as: "joined"\n}'
  },
  { name: '$addFields', shape: 'object', template: '{\n  newField: "$field"\n}' },
  { name: '$set', shape: 'object', template: '{\n  newField: "$field"\n}' },
  { name: '$unset', shape: 'stringOrArray', template: '["field"]' },
  { name: '$count', shape: 'string', template: '"count"' },
  {
    name: '$facet',
    shape: 'object',
    template:
      '{\n  byField: [\n    { $sortByCount: "$field" }\n  ],\n  total: [\n    { $count: "count" }\n  ]\n}'
  },
  {
    name: '$bucket',
    shape: 'object',
    template:
      '{\n  groupBy: "$field",\n  boundaries: [0, 100, 200],\n  default: "other",\n  output: { count: { $sum: 1 } }\n}'
  },
  {
    name: '$bucketAuto',
    shape: 'object',
    template: '{\n  groupBy: "$field",\n  buckets: 5\n}'
  },
  { name: '$sortByCount', shape: 'any', template: '"$field"' },
  { name: '$replaceRoot', shape: 'object', template: '{\n  newRoot: "$field"\n}' },
  { name: '$replaceWith', shape: 'any', template: '"$field"' },
  { name: '$sample', shape: 'object', template: '{\n  size: 10\n}' },
  {
    name: '$graphLookup',
    shape: 'object',
    template:
      '{\n  from: "otherCollection",\n  startWith: "$field",\n  connectFromField: "field",\n  connectToField: "_id",\n  as: "graph"\n}'
  },
  {
    name: '$unionWith',
    shape: 'stringOrObject',
    template: '{\n  coll: "otherCollection",\n  pipeline: []\n}'
  },
  {
    name: '$geoNear',
    shape: 'object',
    template:
      '{\n  near: { type: "Point", coordinates: [0, 0] },\n  distanceField: "distance",\n  spherical: true\n}'
  },
  {
    name: '$redact',
    shape: 'any',
    template:
      '{\n  $cond: {\n    if: { $eq: ["$level", 1] },\n    then: "$$DESCEND",\n    else: "$$PRUNE"\n  }\n}'
  },
  {
    name: '$setWindowFields',
    shape: 'object',
    template:
      '{\n  partitionBy: "$field",\n  sortBy: { date: 1 },\n  output: {\n    total: {\n      $sum: "$amount",\n      window: { documents: ["unbounded", "current"] }\n    }\n  }\n}'
  },
  {
    name: '$densify',
    shape: 'object',
    template: '{\n  field: "date",\n  range: { step: 1, unit: "day", bounds: "full" }\n}'
  },
  {
    name: '$fill',
    shape: 'object',
    template: '{\n  sortBy: { date: 1 },\n  output: { field: { method: "linear" } }\n}'
  },
  { name: '$collStats', shape: 'object', template: '{\n  count: {}\n}' },
  { name: '$indexStats', shape: 'object', template: '{}' },
  { name: '$out', shape: 'stringOrObject', template: '"outputCollection"', writes: true },
  {
    name: '$merge',
    shape: 'stringOrObject',
    template:
      '{\n  into: "outputCollection",\n  on: "_id",\n  whenMatched: "replace",\n  whenNotMatched: "insert"\n}',
    writes: true
  }
]

/** Operator names in menu order. */
export const STAGE_OPERATOR_NAMES: readonly string[] = OPERATORS.map((op) => op.name)

const BY_NAME = new Map(OPERATORS.map((op) => [op.name, op]))

/** The known operator, or undefined for any other `$name` (accepted, not checked). */
export function stageOperator(name: string): StageOperator | undefined {
  return BY_NAME.get(name)
}

/** The template of an operator; `{}` for an unknown one. */
export function stageTemplate(name: string): string {
  return BY_NAME.get(name)?.template ?? '{}'
}

/** Stages that write to a collection and must run only after confirmation. */
export const WRITE_OPERATORS: readonly string[] = ['$out', '$merge']

export function isWriteOperator(name: string): boolean {
  return WRITE_OPERATORS.includes(name)
}

const OPERATOR_NAME = /^\$[A-Za-z][A-Za-z0-9]*$/

/** True for a syntactically valid stage operator name (`$match`, `$search`, …). */
export function isValidOperatorName(name: string): boolean {
  return name.length <= 64 && OPERATOR_NAME.test(name)
}
