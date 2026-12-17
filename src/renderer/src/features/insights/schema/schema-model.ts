/**
 * Pure helpers of the Schema tab (features/schema-analysis.md): sample size parsing, the field
 * tree built from dotted paths, the visible rows, the "Filter on this field" query. No React,
 * no IPC; unit-tested.
 */
import { formatShellKey } from '@shared/query/shell-format'
import {
  SCHEMA_ANALYSIS_MAX_SIZE,
  SCHEMA_ANALYSIS_MIN_SIZE,
  type AnalyzedField,
  type SchemaAnalysis
} from '@shared/types/schema-analysis'

/** The typed sample size as a number, or null when it is not a whole number in range. */
export function parseSampleSize(text: string): number | null {
  const trimmed = text.trim().replace(/[\s_.,'’]/g, '')
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return value >= SCHEMA_ANALYSIS_MIN_SIZE && value <= SCHEMA_ANALYSIS_MAX_SIZE ? value : null
}

export interface FieldNode {
  field: AnalyzedField
  /** Last segment of the path. */
  name: string
  depth: number
  children: FieldNode[]
}

/**
 * Nests the fields by path: `a.b` goes under `a`. A field whose parent is missing (path limit
 * reached) stays at the top level with its full path as name.
 */
export function buildFieldTree(fields: readonly AnalyzedField[]): FieldNode[] {
  const roots: FieldNode[] = []
  const byPath = new Map<string, FieldNode>()
  const ordered = [...fields].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  for (const field of ordered) {
    const dot = field.path.lastIndexOf('.')
    const parent = dot > 0 ? byPath.get(field.path.slice(0, dot)) : undefined
    const node: FieldNode = {
      field,
      name: parent ? field.path.slice(dot + 1) : field.path,
      depth: parent ? parent.depth + 1 : 0,
      children: []
    }
    ;(parent ? parent.children : roots).push(node)
    byPath.set(field.path, node)
  }
  return roots
}

export interface FieldRow {
  node: FieldNode
  expanded: boolean
}

/** The rows shown: top-level fields and the children of expanded fields, depth first. */
export function visibleRows(
  roots: readonly FieldNode[],
  expanded: Record<string, true>
): FieldRow[] {
  const rows: FieldRow[] = []
  const visit = (nodes: readonly FieldNode[]): void => {
    for (const node of nodes) {
      const open = node.children.length > 0 && expanded[node.field.path] === true
      rows.push({ node, expanded: open })
      if (open) visit(node.children)
    }
  }
  visit(roots)
  return rows
}

/** Every path that has children (to expand all). */
export function parentPaths(roots: readonly FieldNode[]): string[] {
  const paths: string[] = []
  const visit = (nodes: readonly FieldNode[]): void => {
    for (const node of nodes) {
      if (node.children.length > 0) {
        paths.push(node.field.path)
        visit(node.children)
      }
    }
  }
  visit(roots)
  return paths
}

/** Share of `part` in `total` (0 when total is 0). */
export function share(part: number, total: number): number {
  return total > 0 ? part / total : 0
}

/** The query of "Filter on this field": documents that have the path. */
export function existsFilter(path: string): string {
  return `{ ${formatShellKey(path)}: { $exists: true } }`
}

/** File name of an exported analysis (not translated: a file name). */
export function analysisFileName(analysis: Pick<SchemaAnalysis, 'collection'>): string {
  const safe = analysis.collection.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'collection'
  return `${safe}-schema.json`
}

/** The exported JSON: the analysis as returned by main (BSON values in canonical EJSON). */
export function analysisJson(analysis: SchemaAnalysis): string {
  return `${JSON.stringify(analysis, null, 2)}\n`
}
