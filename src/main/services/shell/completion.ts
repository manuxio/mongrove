/**
 * Autocompletion helpers of the SmartShell (features/smartshell.md, "Autocompletion"). Pure
 * functions; the runtime does the sampling.
 *
 * - mongosh's autocompleter also lists internal members (`db._baseOptions`): they are hidden
 *   unless the user typed the underscore.
 * - Field names: inside the first argument of a find / aggregate / update… call on a known
 *   collection, the fields of a sample of the collection are offered.
 */

/** The last segment of a completion starts with "_" and the user did not type it. */
export function isInternalCompletion(completion: string, code: string): boolean {
  const last = completion.slice(completion.lastIndexOf('.') + 1)
  if (!last.startsWith('_')) return false
  const typed = code.slice(code.lastIndexOf('.') + 1)
  return !typed.startsWith('_')
}

const FIELD_METHODS = [
  'find',
  'findOne',
  'aggregate',
  'count',
  'countDocuments',
  'distinct',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace'
].join('|')

const CALL = new RegExp(
  String.raw`db\.(?:([A-Za-z_$][\w$]*)|getCollection\(\s*(["'])((?:(?!\2).)+)\2\s*\))\.(?:${FIELD_METHODS})\(`,
  'g'
)

/** A field name being typed as an object key: after `{` or `,`, optionally quoted. */
const KEY_AT_END = /([{,]\s*)(["']?)([A-Za-z_][\w.]*|)$/

export interface FieldContext {
  collection: string
  /** Where the typed key starts (after the opening quote, if any). */
  start: number
  /** The typed part of the key. */
  prefix: string
  /** The quote the user opened, or ''. */
  quote: string
}

/** The collection and the key being typed, when the cursor is on a field name. */
export function fieldContext(code: string): FieldContext | null {
  let last: RegExpExecArray | null = null
  for (const match of code.matchAll(CALL)) last = match
  if (!last) return null
  const collection = last[1] ?? last[3]
  if (!collection) return null
  const after = code.slice(last.index + last[0].length)
  // Still inside the call: more '(' than ')' after it (strings are not considered).
  let depth = 1
  for (const char of after) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (depth === 0) return null
  }
  const key = KEY_AT_END.exec(after)
  if (!key) return null
  const quote = key[2] ?? ''
  const prefix = key[3] ?? ''
  return { collection, start: code.length - prefix.length, prefix, quote }
}

const MAX_DEPTH = 3
const MAX_FIELDS = 500

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  // BSON values (ObjectId, Date…) are leaves.
  if ('_bsontype' in value || value instanceof Date) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** Field paths of sample documents (dotted for nested objects), sorted. */
export function fieldPaths(documents: readonly unknown[]): string[] {
  const paths = new Set<string>()
  const visit = (value: unknown, prefix: string, depth: number): void => {
    if (!isPlainObject(value) || depth > MAX_DEPTH) return
    for (const [key, child] of Object.entries(value)) {
      if (paths.size >= MAX_FIELDS) return
      const path = prefix ? `${prefix}.${key}` : key
      paths.add(path)
      visit(child, path, depth + 1)
    }
  }
  for (const document of documents) visit(document, '', 1)
  return [...paths].sort()
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

/** Completions (whole code up to the cursor) for the fields matching the typed key. */
export function fieldCompletions(code: string, context: FieldContext, fields: string[]): string[] {
  const head = code.slice(0, context.start)
  return (
    fields
      .filter((field) => field.startsWith(context.prefix) && field !== context.prefix)
      // Unquoted keys must be identifiers; dotted paths are offered once a quote is typed.
      .filter((field) => context.quote !== '' || IDENTIFIER.test(field))
      .map((field) => head + field)
  )
}
