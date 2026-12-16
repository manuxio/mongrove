import {
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent
} from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeftIcon, ChevronRightIcon } from '../../app/icons'
import { IconButton } from '../../components/ui/IconButton'
import { tabElementId } from './ids'
import { TabItem } from './TabItem'
import { TabListMenu } from './TabListMenu'
import { useSettingsStore } from '../settings/settings-store'
import { useTabsStore } from './store'
import { useTabDrop } from './useTabDrop'
import { requestCloseTab } from './close-guard'
import { useStripScroll } from './useStripScroll'

function focusTab(id: string): void {
  requestAnimationFrame(() => document.getElementById(tabElementId(id))?.focus())
}

/**
 * Tab strip (§3, §22): click or arrow keys to switch, × / middle-click / Delete to close, drag
 * (or Ctrl+Shift+Left/Right) to reorder, drag to or from another window (or out of the
 * window, or the tab's context menu) to move a tab, and a list of every tab on the right.
 * When the tabs do not fit, the wheel scrolls them sideways and arrows appear at the edges.
 */
export function TabStrip(): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const tabStyle = useSettingsStore((s) => s.settings?.tabStyle ?? 'raised')
  const listRef = useRef<HTMLDivElement>(null)
  const hintId = useId()
  const drop = useTabDrop(listRef)
  const scroll = useStripScroll(listRef)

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
    if (id) useTabsStore.getState().activateTab(id)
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
      requestCloseTab(id)
      const nextActive = useTabsStore.getState().activeTabId
      if (nextActive) focusTab(nextActive)
    }
  }

  return (
    <div
      onDragOver={drop.onDragOver}
      onDragLeave={drop.onDragLeave}
      onDrop={drop.onDrop}
      data-workspace-part="tab-strip"
      // Workspace tint: the strip's own colour becomes a veil over the window gradient.
      style={
        {
          '--mg-strip-veil': tabStyle === 'raised' ? 'var(--mg-hover)' : 'transparent'
        } as CSSProperties
      }
      className={`flex h-10 shrink-0 items-end border-b border-border ${
        // Raised: inactive tabs sit on a recessed strip, the selected one is a card.
        tabStyle === 'raised' ? 'bg-hover' : 'bg-chrome'
      }`}
    >
      <span id={hintId} className="sr-only">
        {t('keyboardHint')}
      </span>
      {scroll.canScrollLeft && (
        <IconButton
          label={t('scrollLeft')}
          size="sm"
          tabIndex={-1}
          onClick={() => scroll.scrollBy(-1)}
          className="mb-1 ml-1"
        >
          <ChevronLeftIcon />
        </IconButton>
      )}
      <div
        ref={listRef}
        role="tablist"
        aria-label={t('stripLabel')}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className="relative -mb-px flex h-[calc(100%+1px)] min-w-0 flex-1 items-end gap-0.5 overflow-x-auto overflow-y-hidden px-2 pb-px [scrollbar-width:none]"
      >
        {tabs.map((tab) => (
          <TabItem key={tab.id} tab={tab} active={tab.id === activeTabId} />
        ))}
        {drop.indicatorX !== null && (
          <span
            aria-hidden="true"
            data-drop-indicator
            style={{ left: drop.indicatorX - 1 }}
            className="pointer-events-none absolute top-1 bottom-0 w-0.5 rounded bg-accent"
          />
        )}
      </div>
      {scroll.canScrollRight && (
        <IconButton
          label={t('scrollRight')}
          size="sm"
          tabIndex={-1}
          onClick={() => scroll.scrollBy(1)}
          className="mb-1"
        >
          <ChevronRightIcon />
        </IconButton>
      )}
      {tabs.length > 0 && <TabListMenu />}
    </div>
  )
}
