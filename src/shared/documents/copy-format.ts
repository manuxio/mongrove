/**
 * Text of copied documents and values (features/document-editing.md, *Copy*).
 */
import { EJSON } from 'bson'
import { formatShellValue } from '../query/shell-format'
import type { CopyFormat } from '../types/documents'

const INDENT = 2

/**
 * One value in a format: shell syntax, Extended JSON relaxed or canonical (indented).
 *
 * Relaxed Extended JSON is built from the canonical form: Int32, Int64 and Double become
 * plain numbers and dates ISO strings, as in the EJSON spec, except an Int64 beyond 2^53,
 * which stays `{ "$numberLong": "…" }` so that no digit is lost (the `bson` package would
 * round it).
 */
export function formatValue(value: unknown, format: CopyFormat): string {
  if (format === 'shell') return formatShellValue(value, INDENT)
  const canonical = EJSON.serialize(value, { relaxed: false }) as unknown
  return JSON.stringify(format === 'relaxed' ? relax(canonical) : canonical, undefined, INDENT)
}

const MAX_RELAXED_DATE = Date.UTC(9999, 11, 31, 23, 59, 59, 999)

function relax(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(relax)
  if (json === null || typeof json !== 'object') return json
  const object = json as Record<string, unknown>
  const keys = Object.keys(object)
  if (keys.length === 1) {
    const inner = object[keys[0] as string]
    switch (keys[0]) {
      case '$numberInt':
        if (typeof inner === 'string') return Number(inner)
        break
      case '$numberLong':
        if (typeof inner === 'string' && Number.isSafeInteger(Number(inner))) return Number(inner)
        return json
      case '$numberDouble': {
        const n = Number(inner)
        if (typeof inner === 'string' && Number.isFinite(n) && !Object.is(n, -0)) return n
        return json
      }
      case '$date': {
        const ms = Number((inner as { $numberLong?: unknown } | null)?.$numberLong)
        if (Number.isSafeInteger(ms) && ms >= 0 && ms <= MAX_RELAXED_DATE) {
          return { $date: new Date(ms).toISOString() }
        }
        return json
      }
      default:
        break
    }
  }
  return Object.fromEntries(keys.map((key) => [key, relax(object[key])]))
}

/** Several documents separated by a blank line. */
export function formatDocuments(documents: readonly unknown[], format: CopyFormat): string {
  return documents.map((document) => formatValue(document, format)).join('\n\n')
}

/** Documents as one JSON array (shell syntax stays shell syntax inside `[ … ]`). */
export function formatDocumentArray(documents: readonly unknown[], format: CopyFormat): string {
  return formatValue([...documents], format)
}

/** Dotted path of a field, e.g. `caller.number`, `legs.0.duration`. */
export function fieldPathText(path: readonly string[]): string {
  return path.join('.')
}
