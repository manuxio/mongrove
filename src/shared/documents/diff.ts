/**
 * Differences between a document as read and as edited (the editor's *Changes* tab, the
 * footer summary, the pending-change markers).
 */
import { EJSON } from 'bson'
import type { DocumentPath } from './paths'
import { bsonTagOf, editableTypeOf, isPlainDocument, type EditableType } from './typed-values'

export type ChangeKind = 'added' | 'removed' | 'value' | 'type' | 'renamed'

export interface DocumentChange {
  kind: ChangeKind
  /** Path in the edited document (in the original for `removed`). */
  path: DocumentPath
  /** For `renamed`: the old key. */
  oldKey?: string
  before?: unknown
  after?: unknown
  /** For `type` (a type change, possibly with a value change too). */
  beforeType?: EditableType | null
  afterType?: EditableType | null
}

/**
 * Changes, outermost first, in document order. Renames are detected when a removed and an
 * added field at the same position have equal values. Equal means same BSON type and value
 * (Int32 5 and Double 5 differ).
 *
 * Within an object, changed, added and renamed fields come in the order of the edited
 * document, then the removed fields in the order of the original. Changes inside a
 * sub-document or array that exists on both sides are listed one by one; a sub-document
 * that changed type, was added or removed is one change.
 */
export function diffDocuments(original: unknown, edited: unknown): DocumentChange[] {
  const changes: DocumentChange[] = []
  diffValues(original, edited, [], changes)
  return changes
}

function diffValues(a: unknown, b: unknown, path: string[], out: DocumentChange[]): void {
  if (isPlainDocument(a) && isPlainDocument(b)) {
    diffObjects(a, b, path, out)
    return
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    diffArrays(a, b, path, out)
    return
  }
  if (sameValue(a, b)) return
  const beforeType = editableTypeOf(a)
  const afterType = editableTypeOf(b)
  if (beforeType !== afterType || bsonKind(a) !== bsonKind(b)) {
    out.push({ kind: 'type', path, before: a, after: b, beforeType, afterType })
  } else {
    out.push({ kind: 'value', path, before: a, after: b })
  }
}

function diffObjects(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  path: string[],
  out: DocumentChange[]
): void {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  const has = (object: object, key: string): boolean =>
    Object.prototype.hasOwnProperty.call(object, key)
  const removed = keysA.filter((key) => !has(b, key))
  const renamedFrom = new Map<string, string>()
  const paired = new Set<string>()
  keysB.forEach((key, index) => {
    if (has(a, key)) return
    const candidate = keysA[index]
    if (
      candidate !== undefined &&
      !has(b, candidate) &&
      !paired.has(candidate) &&
      sameValue(a[candidate], b[key])
    ) {
      renamedFrom.set(key, candidate)
      paired.add(candidate)
    }
  })
  for (const key of keysB) {
    const childPath = [...path, key]
    const oldKey = renamedFrom.get(key)
    if (oldKey !== undefined) {
      out.push({ kind: 'renamed', path: childPath, oldKey, before: a[oldKey], after: b[key] })
    } else if (has(a, key)) {
      diffValues(a[key], b[key], childPath, out)
    } else {
      out.push({ kind: 'added', path: childPath, after: b[key] })
    }
  }
  for (const key of removed) {
    if (paired.has(key)) continue
    out.push({ kind: 'removed', path: [...path, key], before: a[key] })
  }
  // Field order matters in MongoDB: a reordering is a change of the object itself.
  const commonA = keysA.filter((key) => has(b, key))
  const commonB = keysB.filter((key) => has(a, key))
  if (commonA.some((key, i) => key !== commonB[i])) {
    out.push({ kind: 'value', path, before: a, after: b })
  }
}

function diffArrays(a: unknown[], b: unknown[], path: string[], out: DocumentChange[]): void {
  const common = Math.min(a.length, b.length)
  for (let i = 0; i < common; i++) diffValues(a[i], b[i], [...path, String(i)], out)
  for (let i = common; i < b.length; i++) {
    out.push({ kind: 'added', path: [...path, String(i)], after: b[i] })
  }
  for (let i = common; i < a.length; i++) {
    out.push({ kind: 'removed', path: [...path, String(i)], before: a[i] })
  }
}

/** A finer type key than EditableType, for values that are not editable (DBRef, Symbol…). */
function bsonKind(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value !== 'object') return typeof value
  if (Array.isArray(value)) return 'array'
  const tag = bsonTagOf(value)
  if (tag === 'ObjectID') return 'ObjectId'
  return tag ?? Object.prototype.toString.call(value)
}

function numberOf(value: unknown): number {
  return Number((value as { value?: unknown }).value)
}

/** Same BSON type and value, deeply, with field order significant. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a, b)
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (bsonKind(a) !== bsonKind(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((item, i) => sameValue(item, other[i]))
  }
  if (isPlainDocument(a)) {
    if (!isPlainDocument(b)) return false
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    return (
      keysA.length === keysB.length &&
      keysA.every((key, i) => key === keysB[i] && sameValue(a[key], b[key]))
    )
  }
  const tag = bsonTagOf(a)
  switch (tag) {
    case undefined: {
      const kind = Object.prototype.toString.call(a)
      if (kind === '[object Date]') return Object.is((a as Date).getTime(), (b as Date).getTime())
      if (kind === '[object RegExp]') {
        return (
          (a as RegExp).source === (b as RegExp).source &&
          (a as RegExp).flags === (b as RegExp).flags
        )
      }
      return false
    }
    case 'Int32':
    case 'Double':
      return Object.is(numberOf(a), numberOf(b))
    case 'ObjectId':
    case 'ObjectID':
    case 'Long':
    case 'Decimal128':
      return textOf(a) === textOf(b) && unsignedOf(a) === unsignedOf(b)
    case 'MinKey':
    case 'MaxKey':
      return true
    default:
      return canonical(a) === canonical(b)
  }
}

/** Hex of an ObjectId, digits of a Long or Decimal128. */
function textOf(value: object): string {
  return (value as { toString(): string }).toString()
}

function unsignedOf(value: unknown): boolean {
  return (value as { unsigned?: unknown }).unsigned === true
}

function canonical(value: unknown): string {
  try {
    return EJSON.stringify(value, { relaxed: false })
  } catch {
    return String(value)
  }
}
