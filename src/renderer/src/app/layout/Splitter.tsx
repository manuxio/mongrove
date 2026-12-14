import { useRef, type KeyboardEvent, type PointerEvent } from 'react'

interface SplitterProps {
  /** Current size of the panel on the left, in pixels. */
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  /** Accessible name (already translated). */
  label: string
}

const STEP = 16
const LARGE_STEP = 64

/**
 * Vertical splitter between the sidebar and the main area.
 * Drag with the pointer, or focus it and use the arrow keys / Home / End.
 */
export function Splitter({ value, min, max, onChange, label }: SplitterProps): React.JSX.Element {
  const drag = useRef<{ startX: number; startValue: number } | null>(null)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { startX: e.clientX, startValue: value }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return
    onChange(drag.current.startValue + e.clientX - drag.current.startX)
  }

  const endDrag = (e: PointerEvent<HTMLDivElement>): void => {
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? LARGE_STEP : STEP
    const next: Partial<Record<string, number>> = {
      ArrowLeft: value - step,
      ArrowRight: value + step,
      Home: min,
      End: max
    }
    const target = next[e.key]
    if (target === undefined) return
    e.preventDefault()
    onChange(target)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      className="group relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize touch-none select-none focus-visible:outline-none"
    >
      <div className="mx-auto h-full w-px bg-border group-hover:w-0.5 group-hover:bg-accent group-focus-visible:w-0.5 group-focus-visible:bg-focus" />
    </div>
  )
}
