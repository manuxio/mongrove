import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { cx } from './cx'

interface SplitterProps {
  /** Current size, in pixels, of the panel the splitter resizes. */
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  /** Accessible name (already translated). */
  label: string
  /**
   * `vertical` (default): a vertical bar between two columns, dragged left / right.
   * `horizontal`: a horizontal bar between two rows, dragged up / down.
   */
  orientation?: 'vertical' | 'horizontal'
  /**
   * The resized panel is after the splitter (right or below), so dragging towards it shrinks
   * it. Default: the panel is before it (left or above).
   */
  panelAfter?: boolean
}

const STEP = 16
const LARGE_STEP = 64

/**
 * Splitter between two panels (sidebar and main area, aggregation editor columns…). Drag with
 * the pointer, or focus it and use the arrow keys / Home / End.
 */
export function Splitter({
  value,
  min,
  max,
  onChange,
  label,
  orientation = 'vertical',
  panelAfter = false
}: SplitterProps): React.JSX.Element {
  const drag = useRef<{ start: number; startValue: number } | null>(null)
  const vertical = orientation === 'vertical'
  const sign = panelAfter ? -1 : 1
  const position = (e: PointerEvent<HTMLDivElement>): number => (vertical ? e.clientX : e.clientY)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { start: position(e), startValue: value }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return
    onChange(drag.current.startValue + sign * (position(e) - drag.current.start))
  }

  const endDrag = (e: PointerEvent<HTMLDivElement>): void => {
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = (e.shiftKey ? LARGE_STEP : STEP) * sign
    const next: Partial<Record<string, number>> = vertical
      ? { ArrowLeft: value - step, ArrowRight: value + step, Home: min, End: max }
      : { ArrowUp: value - step, ArrowDown: value + step, Home: min, End: max }
    const target = next[e.key]
    if (target === undefined) return
    e.preventDefault()
    onChange(target)
  }

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      className={cx(
        'group relative z-10 shrink-0 touch-none select-none focus-visible:outline-none',
        vertical ? '-mx-1 w-2 cursor-col-resize' : '-my-1 flex h-2 cursor-row-resize items-center'
      )}
    >
      <div
        className={cx(
          'group-hover:bg-accent group-focus-visible:bg-focus',
          vertical
            ? 'mx-auto h-full w-px bg-border group-hover:w-0.5 group-focus-visible:w-0.5'
            : 'h-px w-full bg-transparent group-hover:h-0.5 group-focus-visible:h-0.5'
        )}
      />
    </div>
  )
}
