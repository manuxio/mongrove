/**
 * Selection of documents in the Result tab (features/document-editing.md, *Selection*):
 * indexes of documents in the shown page. Pure, so it is unit-tested directly.
 */

export interface DocumentSelection {
  /** Indexes of the selected documents in the page. */
  selected: ReadonlySet<number>
  /** Last plainly clicked (or Ctrl+clicked) document: the start of a Shift+click range. */
  anchor: number | null
}

export const EMPTY_SELECTION: DocumentSelection = { selected: new Set(), anchor: null }

export interface ClickModifiers {
  /** Ctrl (Cmd on macOS): toggle the document. */
  toggle?: boolean
  /** Shift: select the range from the anchor. */
  range?: boolean
}

/** Modifiers of a mouse or keyboard event. */
export function modifiersOf(event: {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): ClickModifiers {
  return { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey }
}

/** Click on a document: select it alone, toggle it, or select a range. */
export function clickDocument(
  selection: DocumentSelection,
  index: number,
  modifiers: ClickModifiers = {}
): DocumentSelection {
  if (modifiers.range && selection.anchor !== null) {
    const from = Math.min(selection.anchor, index)
    const to = Math.max(selection.anchor, index)
    const selected = new Set<number>(modifiers.toggle ? selection.selected : [])
    for (let i = from; i <= to; i += 1) selected.add(i)
    return { selected, anchor: selection.anchor }
  }
  if (modifiers.toggle) {
    const selected = new Set(selection.selected)
    if (selected.has(index)) selected.delete(index)
    else selected.add(index)
    return { selected, anchor: index }
  }
  if (selection.selected.size === 1 && selection.selected.has(index)) {
    return selection.anchor === index ? selection : { ...selection, anchor: index }
  }
  return { selected: new Set([index]), anchor: index }
}

/** Every document of the page (Ctrl+A). */
export function selectAll(count: number): DocumentSelection {
  const selected = new Set<number>()
  for (let i = 0; i < count; i += 1) selected.add(i)
  return { selected, anchor: count > 0 ? 0 : null }
}

/** Selected indexes in page order, ignoring any past the page's end. */
export function selectedIndexes(selection: DocumentSelection, count: number): number[] {
  return [...selection.selected].filter((i) => i >= 0 && i < count).sort((a, b) => a - b)
}

/** True when the document at `index` is selected. */
export function isSelected(selection: DocumentSelection, index: number): boolean {
  return selection.selected.has(index)
}
