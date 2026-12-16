import { useCallback, useEffect, useState, type RefObject } from 'react'

/** Share of the visible width scrolled by one click on an arrow. */
const ARROW_STEP = 0.7
/**
 * Hidden width (px) that does not count as hidden tabs: the strip's side padding, which
 * scrollIntoView leaves out for the first and last tab, plus rounding with zoom.
 */
const EDGE_TOLERANCE = 10

export interface StripScroll {
  canScrollLeft: boolean
  canScrollRight: boolean
  /** Scrolls by most of the visible width; -1 left, 1 right. */
  scrollBy: (direction: -1 | 1) => void
}

/**
 * Horizontal scrolling of the tab strip: the mouse wheel scrolls sideways (the strip never
 * scrolls vertically), and tells whether there are hidden tabs on either side, for the arrows.
 */
export function useStripScroll(ref: RefObject<HTMLElement | null>): StripScroll {
  const [edges, setEdges] = useState({ left: false, right: false })

  const update = useCallback((): void => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > EDGE_TOLERANCE
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE_TOLERANCE
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [ref])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      // Trackpads already scroll sideways; a vertical wheel is turned into horizontal.
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (delta === 0 || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE
      const pages = e.deltaMode === WheelEvent.DOM_DELTA_PAGE
      el.scrollLeft += pages ? delta * el.clientWidth : lines ? delta * 40 : delta
    }
    // Not passive: preventDefault keeps the page (and the strip) from moving vertically.
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('scroll', update, { passive: true })
    const resize = new ResizeObserver(update)
    resize.observe(el)
    // Tabs added, removed or renamed change the content width but not the strip's size.
    const mutations = new MutationObserver(update)
    mutations.observe(el, { childList: true, subtree: true, characterData: true })
    update()
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('scroll', update)
      resize.disconnect()
      mutations.disconnect()
    }
  }, [ref, update])

  const scrollBy = useCallback(
    (direction: -1 | 1): void => {
      const el = ref.current
      if (el) el.scrollBy({ left: direction * el.clientWidth * ARROW_STEP, behavior: 'smooth' })
    },
    [ref]
  )

  return { canScrollLeft: edges.left, canScrollRight: edges.right, scrollBy }
}
