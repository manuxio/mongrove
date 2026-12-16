/**
 * Paste into the document editor (features/paste-documents.md, PROJECT.md §23): a pasted
 * document adds its fields to the edited one, or replaces the fields with the same name.
 * The editor's change markers then highlight what changed.
 */
import { parsePastedText, type PasteParseError } from '@shared/documents/paste-parser'
import { isPlainDocument } from '@shared/documents/typed-values'
import { sameValue } from '@shared/documents/diff'
import { valuesForText } from '../internal-clipboard'

export type EditorPasteResult =
  | {
      ok: true
      document: Record<string, unknown>
      /** Top-level keys added or replaced. */
      keys: string[]
      /** The pasted `_id` was ignored (an existing document keeps its `_id`). */
      idKept: boolean
    }
  | { ok: false; reason: 'notOne' }
  | { ok: false; reason: 'invalid'; error: PasteParseError }

type Pasted =
  | { kind: 'document'; document: Record<string, unknown> }
  | { kind: 'notOne' }
  | { kind: 'invalid'; error: PasteParseError }

/** The one document of the pasted text (the internal copy when the text is unchanged). */
function pastedDocument(text: string): Pasted {
  const copied = valuesForText(text)
  if (copied) {
    const [first] = copied
    return copied.length === 1 && isPlainDocument(first)
      ? { kind: 'document', document: first }
      : { kind: 'notOne' }
  }
  const entries = parsePastedText(text)
  const [entry] = entries
  if (entries.length !== 1 || !entry) return { kind: 'notOne' }
  if (entry.error) return { kind: 'invalid', error: entry.error }
  return entry.document ? { kind: 'document', document: entry.document } : { kind: 'notOne' }
}

/**
 * Merges the pasted document into `draft`. With `keepId` (editing an existing document) a
 * different pasted `_id` is ignored, since the `_id` cannot change.
 */
export function pasteIntoDocument(
  draft: Record<string, unknown>,
  text: string,
  keepId: boolean
): EditorPasteResult {
  const pasted = pastedDocument(text)
  if (pasted.kind === 'notOne') return { ok: false, reason: 'notOne' }
  if (pasted.kind === 'invalid') return { ok: false, reason: 'invalid', error: pasted.error }
  const document: Record<string, unknown> = { ...draft }
  const keys: string[] = []
  let idKept = false
  for (const [key, value] of Object.entries(pasted.document)) {
    if (key === '_id' && keepId && '_id' in draft) {
      if (!sameValue(draft['_id'], value)) idKept = true
      continue
    }
    document[key] = value
    keys.push(key)
  }
  return { ok: true, document, keys, idKept }
}
