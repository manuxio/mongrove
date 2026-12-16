/**
 * Pure state of the bulk change dialog (features/bulk-changes.md): validation of the typed
 * texts and when the change may be confirmed. Kept free of React so it is unit-tested.
 */
import { parseUpdateText, toShellParseResult } from '@shared/bulk/parse-update'
import { parseShellField } from '@shared/query/parse-shell'
import type { BulkKind, BulkPreviewResponse } from '@shared/types/bulk'
import type { ShellParseResult } from '@shared/types/query'

export interface BulkTexts {
  filter: string
  /** Ignored for deletes. */
  update: string
}

export interface BulkValidation {
  filter: ShellParseResult
  /** Always valid for deletes. */
  update: ShellParseResult
  valid: boolean
}

export function validateBulkTexts(kind: BulkKind, texts: BulkTexts): BulkValidation {
  const filter = parseShellField(texts.filter, 'filter')
  const update: ShellParseResult =
    kind === 'update' ? toShellParseResult(parseUpdateText(texts.update)) : { ok: true, value: {} }
  return { filter, update, valid: filter.ok && update.ok }
}

/** Identity of the texts a preview was computed for (a change of either makes it stale). */
export function textsKey(kind: BulkKind, texts: BulkTexts): string {
  return JSON.stringify(kind === 'update' ? [texts.filter, texts.update] : [texts.filter])
}

export interface PreviewState {
  /** `textsKey` of the previewed texts. */
  key: string
  response: BulkPreviewResponse
}

export interface ConfirmInput {
  kind: BulkKind
  texts: BulkTexts
  preview: PreviewState | null
  readOnly: boolean
  /** Collection name to type, when the connection asks for typed confirmation. */
  typedName: string | null
  typed: string
  busy: boolean
}

/**
 * Why the change cannot be confirmed yet, or null when it can. The order is the order in
 * which the user meets the conditions.
 */
export type ConfirmBlocker = 'locked' | 'busy' | 'preview' | 'stale' | 'noMatch' | 'typed'

export function confirmBlocker(input: ConfirmInput): ConfirmBlocker | null {
  if (input.readOnly) return 'locked'
  if (input.busy) return 'busy'
  if (!input.preview) return 'preview'
  if (input.preview.key !== textsKey(input.kind, input.texts)) return 'stale'
  if (input.preview.response.matchedCount === 0) return 'noMatch'
  if (input.typedName !== null && input.typed !== input.typedName) return 'typed'
  return null
}
