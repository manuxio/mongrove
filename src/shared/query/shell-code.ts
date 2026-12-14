/**
 * Builds the mongosh code shown in the "Query Code" tab (§4) from the query fields.
 *
 * Valid fields are re-printed in canonical shell syntax with `formatShellValue`. A field that
 * does not parse is copied as typed (trimmed), so the tab still shows the user's code.
 */
import type { QueryText } from '../types/query'
import { parseShellField, type ShellFieldKind } from './parse-shell'
import { formatShellValue, quoteShellString } from './shell-format'

export interface ShellCodeTarget {
  database: string
  collection: string
}

/** `{}` for an empty object, else the formatted value / raw text; null means "omit". */
function fieldCode(text: string, kind: ShellFieldKind, omitEmpty: boolean): string | null {
  const result = parseShellField(text, kind)
  if (!result.ok) return text.trim()
  const value = result.value as Record<string, unknown>
  if (omitEmpty && Object.keys(value).length === 0) return null
  return formatShellValue(value)
}

function collectionCode(target: ShellCodeTarget): string {
  return (
    `db.getSiblingDB(${quoteShellString(target.database)})` +
    `.getCollection(${quoteShellString(target.collection)})`
  )
}

function positiveInteger(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : null
}

/**
 * e.g. `db.getSiblingDB("shop").getCollection("orders").find({ status: "A" })
 * .projection({ total: 1 }).sort({ date: -1 }).skip(10).limit(5)` (on one line). Empty
 * projection/sort and zero skip/limit are omitted.
 */
export function buildFindShellCode(target: ShellCodeTarget, query: QueryText): string {
  let code = `${collectionCode(target)}.find(${fieldCode(query.filter, 'filter', false) ?? '{}'})`
  const projection = fieldCode(query.projection, 'projection', true)
  if (projection !== null) code += `.projection(${projection})`
  const sort = fieldCode(query.sort, 'sort', true)
  if (sort !== null) code += `.sort(${sort})`
  const skip = positiveInteger(query.skip)
  if (skip !== null) code += `.skip(${skip})`
  const limit = positiveInteger(query.limit)
  if (limit !== null) code += `.limit(${limit})`
  return code
}

/**
 * e.g. `db.getSiblingDB("shop").getCollection("orders").countDocuments({ status: "A" },
 * { skip: 10, limit: 5 })`; the options are omitted when skip and limit are zero.
 */
export function buildCountShellCode(target: ShellCodeTarget, query: QueryText): string {
  const filter = fieldCode(query.filter, 'filter', false) ?? '{}'
  const options: string[] = []
  const skip = positiveInteger(query.skip)
  if (skip !== null) options.push(`skip: ${skip}`)
  const limit = positiveInteger(query.limit)
  if (limit !== null) options.push(`limit: ${limit}`)
  const optionsCode = options.length > 0 ? `, { ${options.join(', ')} }` : ''
  return `${collectionCode(target)}.countDocuments(${filter}${optionsCode})`
}
