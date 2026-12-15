/**
 * Behaviour shared by the inline editors of the tree and table views (features/
 * document-editing.md, *Inline editing*): how an edit ends, click outside, deferred focus.
 */
import { useEffect, useEffectEvent, type RefObject } from 'react'
import type { EditNavigation } from '../results/edit-navigation'

/**
 * How an inline edit ended: a key (Enter / Escape), a click outside the editor, or a move to
 * another edit (Tab, Shift+Tab, ↓, ↑: see `navigationOf`).
 */
export type EndHow = 'key' | 'outside' | EditNavigation

/**
 * The move asked by a key pressed in an inline editor: Tab / Shift+Tab (next / previous
 * value), ↓ / ↑ without modifiers (next / previous row); null for any other key. Alt+↓ is
 * left to the type menu.
 */
export function navigationOf(event: {
  key: string
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}): EditNavigation | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null
  if (event.key === 'Tab') return event.shiftKey ? 'previous' : 'next'
  if (event.shiftKey) return null
  if (event.key === 'ArrowDown') return 'down'
  if (event.key === 'ArrowUp') return 'up'
  return null
}

/** Attribute of the value field an inline editor focuses when it opens. */
export const VALUE_FIELD_ATTRIBUTE = 'data-value-field'

/** Selector of the floating layers (menus, popovers) that belong to an open editor. */
const FLOATING_LAYER = '[data-radix-popper-content-wrapper]'

/**
 * True when a pointer event on `target` stays in the editor: inside `scope`, or in a menu
 * or popover rendered in a portal (the type menu).
 */
export function isInsideEditor(target: EventTarget | null, scope: Element | null): boolean {
  if (typeof Node === 'undefined' || !(target instanceof Node)) return true
  if (scope?.contains(target)) return true
  return target instanceof Element && target.closest(FLOATING_LAYER) !== null
}

/**
 * Calls `onOutside` on a pointer down outside `scope` (capture phase, so the views' own
 * handlers cannot swallow it).
 */
export function useOutsidePointerDown(
  scope: RefObject<HTMLElement | null>,
  onOutside: () => void
): void {
  const handle = useEffectEvent((event: PointerEvent) => {
    if (!isInsideEditor(event.target, scope.current)) onOutside()
  })
  useEffect(() => {
    const listener = (event: PointerEvent): void => handle(event)
    document.addEventListener('pointerdown', listener, true)
    return () => document.removeEventListener('pointerdown', listener, true)
  }, [])
}

/**
 * Focuses the editor's value field after the current menus have closed: a context menu
 * that opened the editor gives the focus back to its trigger when it closes.
 */
export function useFocusOnOpen(scope: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const element = scope.current
      if (!element || element.contains(document.activeElement)) return
      const field =
        element.querySelector<HTMLElement>(`[${VALUE_FIELD_ATTRIBUTE}]`) ??
        element.querySelector<HTMLElement>('input, button')
      field?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [scope])
}

/**
 * Props that keep pointer and key events inside an inline editor: React bubbles them (also
 * from portals) to the rows, which would select, start another edit or open the menu.
 */
export const CONTAIN_EVENTS = {
  onClick: (event: React.SyntheticEvent) => event.stopPropagation(),
  onDoubleClick: (event: React.SyntheticEvent) => event.stopPropagation(),
  onMouseDown: (event: React.SyntheticEvent) => event.stopPropagation(),
  onContextMenu: (event: React.SyntheticEvent) => event.stopPropagation(),
  onKeyDown: (event: React.SyntheticEvent) => event.stopPropagation()
} as const
