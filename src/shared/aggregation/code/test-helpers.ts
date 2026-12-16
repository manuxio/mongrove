/**
 * Helpers for the aggregation Query Code tests: stages parsed straight from shell-syntax
 * stage documents (`{ $limit: 5 }`), or an invalid marker.
 */
import { parseShellField } from '../../query/parse-shell'
import type { AggregateCodeComments, ParsedCodeStage } from './common'

export const target = { database: 'shop', collection: 'orders' }

export const comments: AggregateCodeComments = {
  connectionString: 'Replace with your connection string.',
  invalidStage: (number, operator) => `Stage ${number} (${operator}) has a syntax error.`
}

/** A stage from its shell text, e.g. `{ $match: { a: 1 } }`; throws when it does not parse. */
export function stage(text: string): ParsedCodeStage {
  const result = parseShellField(text, 'filter')
  if (!result.ok) throw new Error(`Bad test stage: ${text}`)
  return { state: 'value', value: result.value as Record<string, unknown> }
}

export function invalid(number: number, operator: string): ParsedCodeStage {
  return { state: 'invalid', number, operator }
}

/** `$match` + `$group` + `$limit`. */
export const simple: ParsedCodeStage[] = [
  stage('{ $match: { status: "A" } }'),
  stage('{ $group: { _id: "$customer", total: { $sum: "$amount" } } }'),
  stage('{ $limit: 5 }')
]

/** A `$match` with ObjectId, ISODate, NumberLong and NumberDecimal values. */
export const typed: ParsedCodeStage[] = [
  stage(
    '{ $match: { _id: ObjectId("5f1d7f3e9b1e8b3a2c4d5e6f"), at: { $gte: ISODate("2024-01-02T03:04:05Z") }, ' +
      'big: NumberLong("9007199254740993"), price: NumberDecimal("1.5") } }'
  )
]

/** `$match`, an invalid `$group` (stage 2), `$limit`. */
export const withInvalid: ParsedCodeStage[] = [
  stage('{ $match: { status: "A" } }'),
  invalid(2, '$group'),
  stage('{ $limit: 5 }')
]
