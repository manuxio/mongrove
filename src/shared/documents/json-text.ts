/**
 * The editor's *JSON* tab: a document as editable shell-syntax text and back.
 *
 * STUB: signatures fixed by the integration; implementation pending.
 */
import type { ParseErrorPosition } from '../types/query'

/** Indented shell syntax (`ObjectId("…")`, `ISODate("…")`, `NumberLong(…)`, …). */
export function documentToText(document: unknown): string {
  void document
  throw new Error('not implemented')
}

export type DocumentTextResult =
  | { ok: true; document: Record<string, unknown> }
  | { ok: false; code: string; position?: ParseErrorPosition }

/**
 * Parses the text into a document with BSON values. Plain numbers keep the type of the
 * field at the same path in `previous` when it was numeric; otherwise integers become Int32
 * when they fit, else Int64, and decimals Double. Never executes code.
 */
export function textToDocument(text: string, previous?: unknown): DocumentTextResult {
  void text
  void previous
  throw new Error('not implemented')
}
