/**
 * Automatic pause conditions of auto-refresh that come from the page itself
 * (features/auto-refresh.md, *Behaviour details*): window hidden, a dialog open, an inline
 * editor focused in the results, the user typing in the query fields.
 */
import { useEffect, useRef, useState } from 'react'

/** Typing pause: auto-refresh resumes this long after the last edit of the query fields. */
export const TYPING_PAUSE_MS = 2_000

/** Attribute of the area whose focused editors pause auto-refresh (the documents view). */
export const HOLD_ATTRIBUTE = 'data-auto-refresh-hold'

/** True while the window is hidden or minimised. */
export function useWindowHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  useEffect(() => {
    const update = (): void => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return hidden
}

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]'

/**
 * True while a dialog or popover is open. Dialogs and popovers render in portals at the end
 * of `body`; only the active tab is mounted, so any open dialog belongs to it or to the
 * whole window (Settings), and either way the tab should not change under it.
 */
export function useDialogOpen(): boolean {
  const [open, setOpen] = useState(() => document.querySelector(DIALOG_SELECTOR) !== null)
  useEffect(() => {
    let frame = 0
    const check = (): void => {
      frame = 0
      setOpen(document.querySelector(DIALOG_SELECTOR) !== null)
    }
    const observer = new MutationObserver(() => {
      if (frame === 0) frame = window.requestAnimationFrame(check)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      if (frame !== 0) window.cancelAnimationFrame(frame)
    }
  }, [])
  return open
}

function isEditable(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  if (element.isContentEditable) return true
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
}

/** True while an inline editor (input, text area) has the focus inside the documents view. */
export function useInlineEditorFocused(): boolean {
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    const update = (): void => {
      const active = document.activeElement
      setFocused(isEditable(active) && active?.closest(`[${HOLD_ATTRIBUTE}]`) != null)
    }
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
    }
  }, [])
  return focused
}

/** True from a change of `draft` until `TYPING_PAUSE_MS` after the last one. */
export function useTyping(draft: unknown): boolean {
  const [typing, setTyping] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setTyping(true)
    const timer = window.setTimeout(() => setTyping(false), TYPING_PAUSE_MS)
    return () => window.clearTimeout(timer)
  }, [draft])
  return typing
}
