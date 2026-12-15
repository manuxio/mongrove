import type { ReactNode } from 'react'
import { Highlighted } from '@renderer/lib/highlight/Highlighted'
import type { CodeLanguage } from '@renderer/lib/highlight/languages'
import { cx } from './cx'

/**
 * Read-only code or server message: monospaced, bordered, selectable, scrolls when long.
 * `fill` makes it take the remaining height of a flex column (Query code).
 */
export function CodeBlock({
  children,
  label,
  fill = false,
  language
}: {
  children: ReactNode
  /** Accessible name; also makes the block focusable so it can be scrolled by keyboard. */
  label?: string
  fill?: boolean
  /** Highlights `children` (a string) as code in this language. */
  language?: CodeLanguage
}): React.JSX.Element {
  return (
    <pre
      tabIndex={label ? 0 : undefined}
      aria-label={label}
      className={cx(
        'w-full overflow-auto rounded-control border border-border bg-surface-muted px-3 py-2 text-left font-mono [font-variant-ligatures:none] break-words whitespace-pre-wrap text-fg select-text',
        fill ? 'min-h-0 flex-1' : 'max-h-40'
      )}
    >
      {language && typeof children === 'string' ? (
        <Highlighted code={children} language={language} />
      ) : (
        children
      )}
    </pre>
  )
}
