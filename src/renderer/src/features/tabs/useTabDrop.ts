import { useState, type DragEvent, type RefObject } from 'react'
import { dropIndex, TAB_DRAG_TYPE } from './snapshot'
import { useTabsStore } from './store'
import { acceptDroppedTab, isTabDrag, localDrag } from './transfer'

/** Left padding of the strip, where the indicator goes when there is no tab. */
const EMPTY_INDICATOR_X = 8

interface TabDropTarget {
  /** X of the drop indicator inside the list (scroll included), or null when not dragging. */
  indicatorX: number | null
  onDragOver: (e: DragEvent<HTMLElement>) => void
  onDragLeave: (e: DragEvent<HTMLElement>) => void
  onDrop: (e: DragEvent<HTMLElement>) => void
}

function tabElements(list: HTMLElement | null): HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])]
}

function rectsOf(elements: HTMLElement[]): DOMRect[] {
  return elements.map((el) => el.getBoundingClientRect())
}

function indicatorPosition(list: HTMLElement | null, rects: DOMRect[], index: number): number {
  if (!list || rects.length === 0) return EMPTY_INDICATOR_X
  const origin = list.getBoundingClientRect().left - list.scrollLeft
  const rect = rects[Math.min(index, rects.length - 1)]
  if (!rect) return EMPTY_INDICATOR_X
  return (index < rects.length ? rect.left : rect.right) - origin
}

/**
 * Drop target for dragged tabs: reorders a tab dragged inside this window and accepts a
 * tab dragged from another window, at the pointer position. `listRef` is the tab list
 * (null for an area without tabs: a dropped tab goes at the end).
 */
export function useTabDrop(listRef: RefObject<HTMLElement | null> | null): TabDropTarget {
  const [indicatorX, setIndicatorX] = useState<number | null>(null)

  const onDragOver = (e: DragEvent<HTMLElement>): void => {
    if (!isTabDrag(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const list = listRef?.current ?? null
    const rects = rectsOf(tabElements(list))
    setIndicatorX(indicatorPosition(list, rects, dropIndex(rects, e.clientX)))
  }

  const onDragLeave = (e: DragEvent<HTMLElement>): void => {
    const next = e.relatedTarget
    if (next instanceof Node && e.currentTarget.contains(next)) return
    setIndicatorX(null)
  }

  const onDrop = (e: DragEvent<HTMLElement>): void => {
    if (!isTabDrag(e.dataTransfer)) return
    e.preventDefault()
    setIndicatorX(null)
    const elements = tabElements(listRef?.current ?? null)
    const rects = rectsOf(elements)
    const local = localDrag()
    if (local) {
      const from = elements.findIndex((el) => el.dataset['tabId'] === local)
      if (from === -1) return
      useTabsStore.getState().moveTab(from, dropIndex(rects, e.clientX, from))
      return
    }
    acceptDroppedTab(e.dataTransfer.getData(TAB_DRAG_TYPE), dropIndex(rects, e.clientX))
  }

  return { indicatorX, onDragOver, onDragLeave, onDrop }
}
