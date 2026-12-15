/**
 * Mongrove's internal copy (features/document-editing.md, *Copy*): the text last written to
 * the clipboard and the copied values as canonical EJSON, so *Paste documents* can use the
 * exact BSON types when the clipboard text has not changed since. Memory only.
 */
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'

export interface InternalCopy {
  text: string
  /** Canonical EJSON array of the copied values. */
  values: EjsonPayload
}

let last: InternalCopy | null = null

/** Remembers a copy: the text put on the clipboard and the values it came from. */
export function rememberCopy(text: string, values: readonly unknown[]): void {
  last = { text, values: toIpc([...values]) }
}

/** The last internal copy, or null. */
export function lastCopy(): InternalCopy | null {
  return last
}

/**
 * The copied values (decoded BSON values) when `clipboardText` is still the copied text,
 * otherwise null. Line endings are ignored (the OS may change them).
 */
export function valuesForText(clipboardText: string): unknown[] | null {
  if (!last) return null
  const normalize = (text: string): string => text.replace(/\r\n/g, '\n')
  if (normalize(clipboardText) !== normalize(last.text)) return null
  return fromIpc<unknown[]>(last.values)
}

/** Forgets the internal copy (tests). */
export function clearInternalCopy(): void {
  last = null
}
