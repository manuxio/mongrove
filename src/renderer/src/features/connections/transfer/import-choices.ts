import type {
  ImportAction,
  ImportApplyRequest,
  ImportPreview,
  ImportPreviewItem
} from '@shared/types/connection-transfer'

/** What happens to one previewed connection. Duplicates cannot be imported "as is". */
export type ItemChoice = 'skip' | ImportAction

export type Choices = Record<number, ItemChoice>

/** New connections are selected; duplicates are skipped until the user decides. */
export function initialChoices(items: readonly ImportPreviewItem[]): Choices {
  const choices: Choices = {}
  for (const item of items) choices[item.index] = item.duplicate ? 'skip' : 'import'
  return choices
}

/** Selects or clears every connection that is not a duplicate. */
export function selectAll(
  items: readonly ImportPreviewItem[],
  choices: Choices,
  selected: boolean
): Choices {
  const next = { ...choices }
  for (const item of items) {
    if (!item.duplicate) next[item.index] = selected ? 'import' : 'skip'
    else if (!selected) next[item.index] = 'skip'
  }
  return next
}

/** The `apply` request: every item that is not skipped. */
export function applyRequest(preview: ImportPreview, choices: Choices): ImportApplyRequest {
  return {
    previewId: preview.previewId,
    items: preview.items
      .map((item) => ({ index: item.index, choice: choices[item.index] ?? 'skip' }))
      .filter((entry): entry is { index: number; choice: ImportAction } => entry.choice !== 'skip')
      .map(({ index, choice }) => ({ index, action: choice }))
  }
}

export function countChosen(choices: Choices): number {
  return Object.values(choices).filter((choice) => choice !== 'skip').length
}
