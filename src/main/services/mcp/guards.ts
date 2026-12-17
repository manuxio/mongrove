/**
 * Safety checks of MCP arguments (features/mcp-server.md, "Safety" and "Database scope"):
 * no server-side JavaScript, no stages that write or escape the exposed databases.
 */
import type { Document } from 'mongodb'
import { MCP_MESSAGES, McpToolError } from './errors'

/** Operators that run JavaScript on the server. */
const JS_OPERATORS = new Set(['$where', '$function', '$accumulator'])

/**
 * Stages `aggregate` (and `explain` of a pipeline, and update pipelines) may use: an
 * allowlist, so stages added by future server versions are refused until reviewed. Left
 * out on purpose: stages that write (`$out`, `$merge`), that reach beyond the exposed
 * databases or report on the server (`$currentOp`, `$listSessions`, `$listLocalSessions`,
 * `$changeStream`, `$listSampledQueries`, `$queryStats`, `$shardedDataDistribution`), and
 * stages whose output names hosts (`$collStats`, `$indexStats`, `$planCacheStats`;
 * `list_indexes` reports index usage without them).
 */
export const ALLOWED_STAGES: ReadonlySet<string> = new Set([
  '$addFields',
  '$bucket',
  '$bucketAuto',
  '$count',
  '$densify',
  '$documents',
  '$facet',
  '$fill',
  '$geoNear',
  '$graphLookup',
  '$group',
  '$limit',
  '$lookup',
  '$match',
  '$project',
  '$redact',
  '$replaceRoot',
  '$replaceWith',
  '$sample',
  '$search',
  '$searchMeta',
  '$set',
  '$setWindowFields',
  '$skip',
  '$sort',
  '$sortByCount',
  '$unionWith',
  '$unset',
  '$unwind',
  '$vectorSearch'
])

const MAX_DEPTH = 200

function bsonType(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const type = (value as { _bsontype?: unknown })._bsontype
  return typeof type === 'string' ? type : undefined
}

/** Throws when `value` contains `$where`, `$function`, `$accumulator` or a Code value. */
export function assertNoServerJavaScript(value: unknown, depth = 0): void {
  if (depth > MAX_DEPTH) throw new McpToolError('the argument is nested too deeply')
  if (typeof value === 'function') throw new McpToolError(MCP_MESSAGES.serverJavaScript)
  if (typeof value !== 'object' || value === null) return
  const type = bsonType(value)
  if (type === 'Code') throw new McpToolError(MCP_MESSAGES.serverJavaScript)
  if (type !== undefined) return
  if (Array.isArray(value)) {
    for (const item of value) assertNoServerJavaScript(item, depth + 1)
    return
  }
  for (const [key, item] of Object.entries(value)) {
    if (JS_OPERATORS.has(key)) throw new McpToolError(MCP_MESSAGES.serverJavaScript)
    assertNoServerJavaScript(item, depth + 1)
  }
}

function stageName(stage: unknown, index: number): string {
  if (typeof stage !== 'object' || stage === null || Array.isArray(stage)) {
    throw new McpToolError(`pipeline stage ${index} must be an object`)
  }
  const keys = Object.keys(stage)
  if (keys.length !== 1 || !keys[0]?.startsWith('$')) {
    throw new McpToolError(`pipeline stage ${index} must have exactly one $stage key`)
  }
  return keys[0]
}

/**
 * Checks a pipeline (and the pipelines nested in `$lookup`, `$unionWith` and `$facet`):
 * - only the stages of `ALLOWED_STAGES` are accepted (nothing that writes or reaches other
 *   databases);
 * - `$lookup`, `$graphLookup` and `$unionWith` may only name collections of `database`
 *   (an explicit `{ db, coll }` naming another database is refused);
 * - no server-side JavaScript anywhere.
 */
export function checkPipeline(pipeline: readonly unknown[], database: string, depth = 0): void {
  if (depth > 20) throw new McpToolError('the pipeline is nested too deeply')
  pipeline.forEach((stage, index) => {
    const name = stageName(stage, index)
    if (!ALLOWED_STAGES.has(name)) {
      throw new McpToolError(
        `stage ${name} is not allowed through MCP (allowed: ${[...ALLOWED_STAGES].join(', ')})`
      )
    }
    const body = (stage as Record<string, unknown>)[name]
    if (name === '$lookup' || name === '$graphLookup' || name === '$unionWith') {
      const spec: Record<string, unknown> | null =
        typeof body === 'string' ? { coll: body } : (body as Record<string, unknown> | null)
      const from = name === '$unionWith' ? spec?.['coll'] : spec?.['from']
      if (typeof from === 'object' && from !== null) {
        const db = (from as { db?: unknown }).db
        if (db !== undefined && db !== database) {
          throw new McpToolError(`${name} may only use collections of the same database`)
        }
      }
      const nested = spec?.['pipeline']
      if (Array.isArray(nested)) checkPipeline(nested, database, depth + 1)
    }
    if (name === '$facet' && typeof body === 'object' && body !== null) {
      for (const nested of Object.values(body as Document)) {
        if (Array.isArray(nested)) checkPipeline(nested, database, depth + 1)
      }
    }
  })
  assertNoServerJavaScript(pipeline)
}

/** True for `{}` (and `{}`-like values such as `{ $and: [] }` are not special-cased). */
export function isEmptyFilter(filter: Document): boolean {
  return Object.keys(filter).length === 0
}
