/**
 * Moving tabs between windows (PROJECT.md §22): HTML5 drag and drop works across Electron
 * windows, so a dragged tab carries its snapshot in the drag data. The window that accepts
 * a drop tells main (`windows.tabMoved`), and main tells the source window to drop the tab
 * (`tabs:removed`). A tab dropped outside every window opens a new window.
 */
import { isServerMode } from '@renderer/platform/mode'
import { useConnectionsStore } from '../connections/store'
import { confirmPendingChanges } from '../documents/guard'
import { hasPendingChanges } from '../documents/store'
import { isOutsideWindow, parseDraggedTab, TAB_DRAG_TYPE, type DraggedTab } from './snapshot'
import { snapshotTab, useTabsStore } from './store'

let windowId: number | null = null
let windowIdPromise: Promise<number> | null = null

/** This window's id (cached after the first call). */
export function loadWindowId(): Promise<number> {
  windowIdPromise ??= window.api.windows.current().then(
    (result) => {
      windowId = result.windowId
      return result.windowId
    },
    (error: unknown) => {
      windowIdPromise = null
      throw error
    }
  )
  return windowIdPromise
}

/** The tab being dragged from this window, if any (a drop on our own strip reorders). */
let localDragTabId: string | null = null

export function localDrag(): string | null {
  return localDragTabId
}

/** True when the drag carries a Mongrove tab. */
export function isTabDrag(dataTransfer: DataTransfer): boolean {
  return dataTransfer.types.includes(TAB_DRAG_TYPE)
}

/** Fills the drag data of a tab drag (call in `dragstart`). False when it cannot start. */
export function beginTabDrag(tabId: string, dataTransfer: DataTransfer): boolean {
  const snapshot = snapshotTab(tabId)
  if (!snapshot) return false
  localDragTabId = tabId
  dataTransfer.effectAllowed = 'move'
  // Server mode: browser tabs cannot exchange tabs, so the drag only reorders. A tab with
  // pending changes cannot be dropped into another window either (the changes live in this
  // window's memory): dragging it out opens a new window after the Commit / Discard question.
  if (windowId !== null && !isServerMode() && !hasPendingChanges(tabId)) {
    const payload: DraggedTab = { sourceWindowId: windowId, snapshot }
    dataTransfer.setData(TAB_DRAG_TYPE, JSON.stringify(payload))
  } else {
    // Window id not known yet: the tab can still be reordered inside this window.
    dataTransfer.setData(TAB_DRAG_TYPE, '')
  }
  return true
}

/**
 * Ends a drag in the source window (`dragend`). Dropped nowhere and outside the window: the
 * tab moves to a new window at the pointer.
 */
export function endTabDrag(tabId: string, event: DragEvent | React.DragEvent): void {
  localDragTabId = null
  if (isServerMode()) return
  if (event.dataTransfer?.dropEffect !== 'none') return
  const outside = isOutsideWindow(
    { screenX: event.screenX, screenY: event.screenY },
    {
      screenX: window.screenX,
      screenY: window.screenY,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight
    }
  )
  if (outside) void moveTabToNewWindow(tabId, { screenX: event.screenX, screenY: event.screenY })
}

/** Whether a tab can move to a new window (a window's only tab stays where it is). */
export function canMoveToNewWindow(): boolean {
  return useTabsStore.getState().tabs.length > 1
}

/**
 * Opens a new window with this tab and removes it here once the window is open. Does
 * nothing for the window's only tab.
 */
export async function moveTabToNewWindow(
  tabId: string,
  position: { screenX: number; screenY: number } | null = null
): Promise<void> {
  if (!canMoveToNewWindow()) return
  if (hasPendingChanges(tabId)) {
    // Pending changes stay in this window's memory: commit or discard them first.
    useTabsStore.getState().activateTab(tabId)
    if (!(await confirmPendingChanges(tabId, 'move'))) return
  }
  const snapshot = snapshotTab(tabId)
  if (!snapshot) return
  try {
    await window.api.windows.open({
      tabs: [snapshot],
      ...(position
        ? { screenX: Math.round(position.screenX), screenY: Math.round(position.screenY) }
        : {})
    })
  } catch {
    return // the tab stays here
  }
  useTabsStore.getState().removeMovedTab(tabId)
}

/**
 * Accepts a tab dropped from another window at `index`: restores it, activates it and
 * tells main so that the source window drops it. False when the data is not a valid tab
 * from another window.
 */
export function acceptDroppedTab(data: string, index: number): boolean {
  if (isServerMode()) return false
  const dragged = parseDraggedTab(data)
  if (!dragged || dragged.sourceWindowId === windowId) return false
  const originalId = dragged.snapshot.tab.id
  const store = useTabsStore.getState()
  const [newId] = store.addSnapshots([dragged.snapshot], { index, activeTabId: originalId })
  if (!newId) return false
  // Connections are shared between windows, so it is normally open already (no-op then).
  void useConnectionsStore.getState().connect(dragged.snapshot.tab.connectionId)
  void window.api.windows
    .tabMoved({ sourceWindowId: dragged.sourceWindowId, tabId: originalId })
    .catch(() => {
      // The source keeps its copy; nothing is lost.
    })
  return true
}

/** Starts listening to main's `tabs:removed` (a tab of ours was dropped elsewhere). */
export function startTabTransfer(): () => void {
  void loadWindowId().catch(() => {
    // Dragging still reorders inside the window; moving out needs the id.
  })
  return window.api.windows.onTabRemoved(({ tabId }) => {
    useTabsStore.getState().removeMovedTab(tabId)
  })
}
