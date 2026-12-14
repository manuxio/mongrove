import { useEffect, useId, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { tabElementId } from './ids'
import { TabItem } from './TabItem'
import { TabListMenu } from './TabListMenu'
import { useTabsStore } from './store'

/** Pointer movement (px) before a press on a tab becomes a drag. */
const DRAG_THRESHOLD = 4

interface DragState {
  id: string
  pointerId: number
  startX: number
  dragging: boolean
}

function focusTab(id: string): void {
  requestAnimationFrame(() => document.getElementById(tabElementId(id))?.focus())
}

/**
 * Tab strip (§3): click or arrow keys to switch, × / middle-click / Delete to close, drag
 * (or Ctrl+Shift+Left/Right) to reorder, and a list of every tab on the right.
 */
export function TabStrip(): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const listRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const hintId = useId()

  useEffect(() => {
    if (!activeTabId) return
    document
      .getElementById(tabElementId(activeTabId))
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const target = e.target as Element
    if (target.closest('[data-tab-close]')) return
    const id = target.closest<HTMLElement>('[data-tab-id]')?.dataset['tabId']
    if (!id) return
    useTabsStore.getState().activateTab(id)
    drag.current = { id, pointerId: e.pointerId, startX: e.clientX, dragging: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const state = drag.current
    if (!state || state.pointerId !== e.pointerId) return
    if (!state.dragging && Math.abs(e.clientX - state.startX) < DRAG_THRESHOLD) return
    state.dragging = true
    const elements = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])]
    const from = elements.findIndex((el) => el.dataset['tabId'] === state.id)
    if (from === -1) return
    // New index = number of other tabs whose centre is left of the pointer.
    const to = elements.filter((el, i) => {
      if (i === from) return false
      const rect = el.getBoundingClientRect()
      return rect.left + rect.width / 2 < e.clientX
    }).length
    if (to !== from) useTabsStore.getState().moveTab(from, to)
  }

  const endDrag = (e: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId !== e.pointerId) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const id = (e.target as Element).closest<HTMLElement>('[data-tab-id]')?.dataset['tabId']
    if (!id) return
    const store = useTabsStore.getState()
    const index = store.tabs.findIndex((tab) => tab.id === id)
    const last = store.tabs.length - 1
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0

    if (step !== 0 && e.ctrlKey && e.shiftKey) {
      e.preventDefault()
      store.moveTab(index, index + step)
      focusTab(id)
    } else if (step !== 0 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault()
      const next = store.tabs[Math.min(last, Math.max(0, index + step))]
      if (next) {
        store.activateTab(next.id)
        focusTab(next.id)
      }
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const next = store.tabs[e.key === 'Home' ? 0 : last]
      if (next) {
        store.activateTab(next.id)
        focusTab(next.id)
      }
    } else if (e.key === 'Delete') {
      e.preventDefault()
      store.closeTab(id)
      const nextActive = useTabsStore.getState().activeTabId
      if (nextActive) focusTab(nextActive)
    }
  }

  return (
    <div className="flex h-10 shrink-0 items-end border-b border-border bg-chrome">
      <span id={hintId} className="sr-only">
        {t('keyboardHint')}
      </span>
      <div
        ref={listRef}
        role="tablist"
        aria-label={t('stripLabel')}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-2 [scrollbar-width:none]"
      >
        {tabs.map((tab) => (
          <TabItem key={tab.id} tab={tab} active={tab.id === activeTabId} />
        ))}
      </div>
      {tabs.length > 0 && <TabListMenu />}
    </div>
  )
}
