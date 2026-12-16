/**
 * What the preview column shows (features/bulk-changes.md, "Preview"): the diff of each
 * sample, the warnings about computed fields and the summary. Pure, so it is unit-tested.
 */
import { diffDocuments, sameValue } from '@shared/documents/diff'
import type { BulkSampleError } from '@shared/types/bulk'
import { bsonTypeOf, isPlainObject, type BsonType } from '../results/bson-types'

export interface PreviewSample {
  before: Record<string, unknown>
  /** Null for deletes, or when the "after" could not be computed. */
  after: Record<string, unknown> | null
  error: BulkSampleError | null
}

export type DiffKind = 'changed' | 'type' | 'added' | 'removed' | 'unchanged'

export interface DiffLine {
  /** Dotted path (array elements by index). */
  path: string
  kind: DiffKind
  before?: unknown
  after?: unknown
  beforeType?: BsonType
  afterType?: BsonType
}

const MISSING = Symbol('missing')

/** The value at a dotted path, or MISSING. */
function valueAt(document: unknown, path: string): unknown {
  let current: unknown = document
  for (const segment of path.split('.')) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      current = current[Number(segment)]
      if (current === undefined) return MISSING
    } else if (isPlainObject(current) && Object.prototype.hasOwnProperty.call(current, segment)) {
      current = current[segment]
    } else {
      return MISSING
    }
  }
  return current
}

/**
 * The changes of one sample as lines, in document order. With `showAll`, the top-level
 * fields that did not change are listed too (kind `unchanged`).
 */
export function diffLines(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  showAll: boolean
): DiffLine[] {
  const changes = diffDocuments(before, after).filter(
    // A reordering of an object's fields is a change of the object itself: not shown.
    (change) =>
      !(change.kind === 'value' && isPlainObject(change.before) && isPlainObject(change.after))
  )
  const byTop = new Map<string, DiffLine[]>()
  for (const change of changes) {
    const path = change.path.join('.')
    const top = change.path[0] ?? ''
    const lines = byTop.get(top) ?? []
    if (change.kind === 'renamed') {
      lines.push({
        path: [...change.path.slice(0, -1), change.oldKey ?? ''].join('.'),
        kind: 'removed',
        before: change.before,
        beforeType: bsonTypeOf(change.before)
      })
      lines.push({ path, kind: 'added', after: change.after, afterType: bsonTypeOf(change.after) })
    } else if (change.kind === 'added') {
      lines.push({ path, kind: 'added', after: change.after, afterType: bsonTypeOf(change.after) })
    } else if (change.kind === 'removed') {
      lines.push({
        path,
        kind: 'removed',
        before: change.before,
        beforeType: bsonTypeOf(change.before)
      })
    } else {
      const beforeType = bsonTypeOf(change.before)
      const afterType = bsonTypeOf(change.after)
      lines.push({
        path,
        kind: beforeType === afterType ? 'changed' : 'type',
        before: change.before,
        after: change.after,
        beforeType,
        afterType
      })
    }
    byTop.set(top, lines)
  }
  const keys = [...Object.keys(before), ...Object.keys(after).filter((key) => !(key in before))]
  const lines: DiffLine[] = []
  for (const key of keys) {
    const changed = byTop.get(key)
    if (changed) {
      lines.push(...changed)
      byTop.delete(key)
    } else if (showAll) {
      const value = key in after ? after[key] : before[key]
      lines.push({
        path: key,
        kind: 'unchanged',
        before: value,
        after: value,
        beforeType: bsonTypeOf(value),
        afterType: bsonTypeOf(value)
      })
    }
  }
  // Renames into a key that sorts elsewhere were already placed; anything left goes last.
  for (const rest of byTop.values()) lines.push(...rest)
  return lines
}

/** Lines of a document that will be deleted: every top-level field. */
export function documentLines(document: Record<string, unknown>): DiffLine[] {
  return Object.entries(document).map(([path, value]) => ({
    path,
    kind: 'removed',
    before: value,
    beforeType: bsonTypeOf(value)
  }))
}

export interface ComputedWarning {
  path: string
  /** `null`: the expression gave null; `missing`: the field is not set. */
  kind: 'null' | 'missing'
  count: number
}

/**
 * Computed fields that come out null (and were not null before) or are not set, with the
 * number of previewed samples where it happens.
 */
export function computedWarnings(
  samples: readonly PreviewSample[],
  paths: readonly string[]
): ComputedWarning[] {
  const warnings: ComputedWarning[] = []
  for (const path of paths) {
    let nulls = 0
    let missing = 0
    for (const sample of samples) {
      if (!sample.after) continue
      const after = valueAt(sample.after, path)
      if (after === MISSING) missing += 1
      else if (after === null && valueAt(sample.before, path) !== null) nulls += 1
    }
    if (nulls > 0) warnings.push({ path, kind: 'null', count: nulls })
    if (missing > 0) warnings.push({ path, kind: 'missing', count: missing })
  }
  return warnings
}

export interface PreviewSummary {
  /** Samples whose "after" differs from the "before". */
  changed: number
  /** Samples with an "after" (or an error). */
  previewed: number
  /** Top-level fields changed in any sample, in order of appearance. */
  fields: string[]
  /** Warnings and per-sample errors. */
  problems: number
}

export function previewSummary(
  samples: readonly PreviewSample[],
  warnings: readonly ComputedWarning[]
): PreviewSummary {
  const fields: string[] = []
  let changed = 0
  let previewed = 0
  let errors = 0
  for (const sample of samples) {
    if (sample.error) {
      errors += 1
      previewed += 1
      continue
    }
    if (!sample.after) continue
    previewed += 1
    if (sameValue(sample.before, sample.after)) continue
    changed += 1
    for (const line of diffLines(sample.before, sample.after, false)) {
      const top = line.path.split('.')[0] ?? line.path
      if (!fields.includes(top)) fields.push(top)
    }
  }
  return { changed, previewed, fields, problems: errors + warnings.length }
}

/** Pairs the samples of a preview response with their errors. */
export function toPreviewSamples(
  samples: readonly { before: unknown; after: unknown }[],
  errors: readonly BulkSampleError[]
): PreviewSample[] {
  return samples.map((sample, index) => ({
    before: isPlainObject(sample.before) ? sample.before : {},
    after: isPlainObject(sample.after) ? sample.after : null,
    error: errors.find((error) => error.index === index) ?? null
  }))
}
