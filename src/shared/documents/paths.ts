/**
 * Immutable operations on documents by path (features/document-editing.md). A path is a
 * list of field names and array indexes (as strings, like the tree's `TreeRow.path`).
 * Every operation returns a new document and keeps the order of the other fields; BSON
 * values are shared, not cloned.
 *
 * Objects are rebuilt with `Object.fromEntries`, which creates own properties even for a
 * key such as `__proto__` (an assignment would change the prototype instead).
 */
import { isPlainDocument } from './typed-values'

export type DocumentPath = readonly string[]

type Container = Record<string, unknown> | unknown[]

function isContainerValue(value: unknown): value is Container {
  return Array.isArray(value) || isPlainDocument(value)
}

function arrayIndex(key: string): number | undefined {
  if (!/^(?:0|[1-9]\d*)$/.test(key)) return undefined
  const index = Number(key)
  return Number.isSafeInteger(index) ? index : undefined
}

function childOf(container: unknown, key: string): unknown {
  if (Array.isArray(container)) {
    const index = arrayIndex(key)
    return index === undefined ? undefined : container[index]
  }
  if (isPlainDocument(container) && Object.prototype.hasOwnProperty.call(container, key)) {
    return container[key]
  }
  return undefined
}

function hasChild(container: unknown, key: string): boolean {
  if (Array.isArray(container)) {
    const index = arrayIndex(key)
    return index !== undefined && index < container.length
  }
  return isPlainDocument(container) && Object.prototype.hasOwnProperty.call(container, key)
}

/** The value at a path, or undefined when missing. */
export function getAtPath(document: unknown, path: DocumentPath): unknown {
  let current: unknown = document
  for (const key of path) {
    current = childOf(current, key)
    if (current === undefined) return undefined
  }
  return current
}

/** True when the path exists in the document. */
export function hasPath(document: unknown, path: DocumentPath): boolean {
  let current: unknown = document
  for (const key of path) {
    if (!hasChild(current, key)) return false
    current = childOf(current, key)
  }
  return true
}

/**
 * Rebuilds the containers along `path` (without its last key), giving the parent of the
 * last key to `change`, which returns the new parent.
 */
function updateParent<T>(
  document: T,
  path: DocumentPath,
  change: (parent: Container, key: string) => Container
): T {
  if (path.length === 0) throw new Error('Empty path')
  const rebuild = (container: unknown, depth: number): Container => {
    if (!isContainerValue(container))
      throw new Error(`No container at ${path.slice(0, depth).join('.')}`)
    const key = path[depth] as string
    if (depth === path.length - 1) return change(container, key)
    if (!hasChild(container, key)) throw new Error(`Missing ${path.slice(0, depth + 1).join('.')}`)
    return replaceChild(container, key, rebuild(childOf(container, key), depth + 1))
  }
  return rebuild(document, 0) as T
}

function replaceChild(container: Container, key: string, value: unknown): Container {
  if (Array.isArray(container)) {
    const index = arrayIndex(key)
    if (index === undefined || index > container.length) throw new Error(`Bad index ${key}`)
    const copy = container.slice()
    copy[index] = value
    return copy
  }
  if (Object.prototype.hasOwnProperty.call(container, key)) {
    return Object.fromEntries(
      Object.entries(container).map(([k, v]) => (k === key ? [k, value] : [k, v]))
    )
  }
  return Object.fromEntries([...Object.entries(container), [key, value]])
}

/** Sets (or adds at the end of its parent) the value at a path. */
export function setAtPath<T>(document: T, path: DocumentPath, value: unknown): T {
  if (path.length === 0) return value as T
  return updateParent(document, path, (parent, key) => replaceChild(parent, key, value))
}

/** Removes a field (or array element, renumbering the rest). */
export function removeAtPath<T>(document: T, path: DocumentPath): T {
  return updateParent(document, path, (parent, key) => {
    if (!hasChild(parent, key)) return parent
    if (Array.isArray(parent)) {
      const index = arrayIndex(key) as number
      return parent.filter((_, i) => i !== index)
    }
    return Object.fromEntries(Object.entries(parent).filter(([k]) => k !== key))
  })
}

/** Renames the last key of a path in place (same position). Fails if the new key exists. */
export function renameAtPath<T>(document: T, path: DocumentPath, newKey: string): T {
  return updateParent(document, path, (parent, key) => {
    if (Array.isArray(parent)) throw new Error('Array elements cannot be renamed')
    if (!hasChild(parent, key)) throw new Error(`Missing key ${key}`)
    if (newKey === key) return parent
    if (Object.prototype.hasOwnProperty.call(parent, newKey)) {
      throw new Error(`Duplicate key ${newKey}`)
    }
    return Object.fromEntries(
      Object.entries(parent).map(([k, v]) => (k === key ? [newKey, v] : [k, v]))
    )
  })
}

/**
 * Inserts a field after the one at `path` (or an element after it, for arrays). For arrays
 * `key` is ignored.
 */
export function insertAfterPath<T>(
  document: T,
  path: DocumentPath,
  key: string,
  value: unknown
): T {
  return updateParent(document, path, (parent, after) => {
    if (!hasChild(parent, after)) throw new Error(`Missing key ${after}`)
    if (Array.isArray(parent)) {
      const index = arrayIndex(after) as number
      return [...parent.slice(0, index + 1), value, ...parent.slice(index + 1)]
    }
    if (Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`Duplicate key ${key}`)
    const entries: [string, unknown][] = []
    for (const [k, v] of Object.entries(parent)) {
      entries.push([k, v])
      if (k === after) entries.push([key, value])
    }
    return Object.fromEntries(entries)
  })
}

/** True when `path` starts with `prefix` (or equals it). */
export function isPathPrefix(prefix: DocumentPath, path: DocumentPath): boolean {
  return prefix.length <= path.length && prefix.every((key, i) => path[i] === key)
}
