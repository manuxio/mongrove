import { cx } from '@renderer/components/ui/cx'
import { Kbd } from '@renderer/components/ui/Kbd'
import { highlightSegments } from './palette-model'
import type { AnyPaletteItem } from './palette-sources'

interface PaletteOptionProps {
  id: string
  item: AnyPaletteItem
  /** Matched characters of the label. */
  indices: readonly number[]
  /** Muted text on the right (already translated). */
  detail?: string
  selected: boolean
  onHover: () => void
  onChoose: () => void
}

/** One entry of the palette list: label with the matched characters highlighted. */
export function PaletteOption({
  id,
  item,
  indices,
  detail,
  selected,
  onHover,
  onChoose
}: PaletteOptionProps): React.JSX.Element {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      // The focus stays in the search field.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => {
        if (!selected) onHover()
      }}
      onClick={onChoose}
      className={cx(
        'flex min-h-control cursor-default items-center gap-3 rounded-control px-3 py-1 select-none',
        selected ? 'bg-accent-subtle text-fg' : 'text-fg'
      )}
    >
      <span
        className={cx(
          'min-w-0 flex-1 truncate',
          // Query texts are data: monospaced.
          item.kind === 'history' && 'font-mono text-ui-sm'
        )}
      >
        {highlightSegments(item.label, indices).map((segment, i) =>
          segment.match ? (
            <mark key={i} className="bg-transparent font-semibold text-accent-text">
              {segment.text}
            </mark>
          ) : (
            <span key={i}>{segment.text}</span>
          )
        )}
      </span>
      {detail && (
        <span className="max-w-[50%] shrink-0 truncate text-ui-sm text-fg-muted">{detail}</span>
      )}
      {item.kind === 'command' && item.shortcut && <Kbd>{item.shortcut}</Kbd>}
    </div>
  )
}
