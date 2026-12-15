import { describe, expect, it } from 'vitest'
import {
  clickDocument,
  EMPTY_SELECTION,
  isSelected,
  modifiersOf,
  selectAll,
  selectedIndexes,
  type DocumentSelection
} from './selection'

const indexes = (selection: DocumentSelection): number[] => [...selection.selected].sort()

describe('document selection', () => {
  it('selects the clicked document alone', () => {
    let s = clickDocument(EMPTY_SELECTION, 2)
    expect(indexes(s)).toEqual([2])
    expect(s.anchor).toBe(2)
    s = clickDocument(s, 4)
    expect(indexes(s)).toEqual([4])
  })

  it('keeps the same object when clicking the only selected document', () => {
    const s = clickDocument(EMPTY_SELECTION, 1)
    expect(clickDocument(s, 1)).toBe(s)
  })

  it('toggles with Ctrl+click', () => {
    let s = clickDocument(EMPTY_SELECTION, 1)
    s = clickDocument(s, 3, { toggle: true })
    expect(indexes(s)).toEqual([1, 3])
    s = clickDocument(s, 1, { toggle: true })
    expect(indexes(s)).toEqual([3])
    expect(s.anchor).toBe(1)
  })

  it('selects a range with Shift+click, in both directions', () => {
    let s = clickDocument(EMPTY_SELECTION, 2)
    s = clickDocument(s, 5, { range: true })
    expect(indexes(s)).toEqual([2, 3, 4, 5])
    s = clickDocument(s, 0, { range: true })
    expect(indexes(s)).toEqual([0, 1, 2])
    expect(s.anchor).toBe(2)
  })

  it('adds a range to the selection with Ctrl+Shift+click', () => {
    let s = clickDocument(EMPTY_SELECTION, 0)
    s = clickDocument(s, 5, { toggle: true })
    s = clickDocument(s, 7, { toggle: true, range: true })
    expect(indexes(s)).toEqual([0, 5, 6, 7])
  })

  it('treats Shift+click without an anchor as a plain click', () => {
    expect(indexes(clickDocument(EMPTY_SELECTION, 3, { range: true }))).toEqual([3])
  })

  it('selects every document with Ctrl+A', () => {
    expect(indexes(selectAll(3))).toEqual([0, 1, 2])
    expect(selectAll(0)).toEqual({ selected: new Set(), anchor: null })
  })

  it('lists the selected indexes in page order, within the page', () => {
    const s: DocumentSelection = { selected: new Set([5, 1, 9]), anchor: 5 }
    expect(selectedIndexes(s, 6)).toEqual([1, 5])
    expect(isSelected(s, 9)).toBe(true)
  })

  it('reads the modifiers of an event (Cmd counts as Ctrl)', () => {
    expect(modifiersOf({ ctrlKey: false, metaKey: true, shiftKey: true })).toEqual({
      toggle: true,
      range: true
    })
  })
})
