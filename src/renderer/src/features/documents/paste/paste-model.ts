/**
 * Pure logic of the *Paste documents* dialog (features/paste-documents.md): what the preview
 * lists, where its documents come from, and the summary of a write. Free of React.
 */
import { isPlainDocument } from '@shared/documents/typed-values'
import { parsePastedText, pastedRanges, type PasteEntry } from '@shared/documents/paste-parser'
import type { PasteDocumentsResponse, PasteIdMode, PasteNumericMode } from '@shared/types/paste'
import type { WriteErrorDetails } from '@shared/types/write-errors'
import { valuesForText } from '../internal-clipboard'

export interface PastePreview {
  entries: PasteEntry[]
  /** The documents come from Mongrove's internal copy (exact BSON types). */
  internal: boolean
  valid: number
  invalid: number
}

/**
 * The documents of the pasted text. When the text is still what Mongrove copied and the
 * numeric types are kept, the internal copy is used, so every BSON type survives unchanged.
 */
export function buildPreview(text: string, numeric: PasteNumericMode): PastePreview {
  const copied = numeric === 'keep' ? valuesForText(text) : null
  if (copied && copied.length > 0 && copied.every(isPlainDocument)) {
    const ranges = pastedRanges(text)
    const aligned = ranges.length === copied.length
    const lineOf = lineFinder(text)
    const entries = copied.map((document, index) => {
      const range = aligned ? ranges[index] : undefined
      const start = range?.start ?? 0
      return { start, end: range?.end ?? 0, line: lineOf(start), document }
    })
    return { entries, internal: true, valid: entries.length, invalid: 0 }
  }
  const entries = parsePastedText(text, { numeric })
  const valid = entries.filter((entry) => entry.document !== undefined).length
  return { entries, internal: false, valid, invalid: entries.length - valid }
}

function lineFinder(text: string): (offset: number) => number {
  return (offset) => {
    let line = 1
    for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') line++
    return line
  }
}

/** The valid documents, in text order. */
export function validDocuments(preview: PastePreview): Record<string, unknown>[] {
  return preview.entries.flatMap((entry) => (entry.document ? [entry.document] : []))
}

/** Whether the document keeps its `_id` with this mode (otherwise a new one is generated). */
export function keepsId(document: Record<string, unknown>, idMode: PasteIdMode): boolean {
  return idMode !== 'generate' && Object.prototype.hasOwnProperty.call(document, '_id')
}

/** Short label of a document in the list: its `_id`, else its first field's value. */
export function labelValue(document: Record<string, unknown>): unknown {
  if ('_id' in document) return document['_id']
  const first = Object.keys(document)[0]
  return first === undefined ? undefined : document[first]
}

export interface PasteFailureItem {
  /** Index in the valid documents. */
  index: number
  errorCode: string
  errorMessage: string
  errorDetails?: WriteErrorDetails
}

export interface PasteSummary {
  total: number
  inserted: number
  replaced: number
  skipped: number
  failed: PasteFailureItem[]
  /** Documents not sent: stopped on an error or cancelled. */
  notWritten: number
  stopped: boolean
  cancelled: boolean
  /** A request failed as a whole; the batches before it are counted. */
  error?: unknown
}

export function emptySummary(total: number): PasteSummary {
  return {
    total,
    inserted: 0,
    replaced: 0,
    skipped: 0,
    failed: [],
    notWritten: 0,
    stopped: false,
    cancelled: false
  }
}

/** Adds the response of the batch starting at `offset`. */
export function addBatch(
  summary: PasteSummary,
  offset: number,
  response: PasteDocumentsResponse
): PasteSummary {
  return {
    ...summary,
    inserted: summary.inserted + response.inserted,
    replaced: summary.replaced + response.replaced,
    skipped: summary.skipped + response.skipped,
    failed: [
      ...summary.failed,
      ...response.failed.map((failure) => ({ ...failure, index: failure.index + offset }))
    ],
    stopped: summary.stopped || response.stopped
  }
}

/** Nothing was written or refused: the paste can be tried again as it is. */
export function nothingDone(summary: PasteSummary): boolean {
  return summary.inserted + summary.replaced + summary.skipped + summary.failed.length === 0
}

/** Closes the summary: whatever was not inserted, replaced, skipped or failed was not written. */
export function finishSummary(summary: PasteSummary, cancelled: boolean): PasteSummary {
  const accounted = summary.inserted + summary.replaced + summary.skipped + summary.failed.length
  return { ...summary, cancelled, notWritten: Math.max(0, summary.total - accounted) }
}
