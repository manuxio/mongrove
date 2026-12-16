import type { QueryText } from '@shared/types/query'
import { cx } from '@renderer/components/ui/cx'
import { filterText, queryParts } from './history-model'

/**
 * A query on one line, as typed: the filter, then projection / sort / skip / limit (option
 * names are MongoDB names, not translated) in muted text.
 */
export function QueryTextLine({
  query,
  className
}: {
  query: QueryText
  className?: string
}): React.JSX.Element {
  return (
    <p className={cx('font-mono text-ui-sm break-all text-fg select-text', className)}>
      {filterText(query)}
      {queryParts(query).map((part) => (
        <span key={part.name} className="text-fg-muted">
          {` ${part.name} ${part.value}`}
        </span>
      ))}
    </p>
  )
}
