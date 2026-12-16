import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '@renderer/components/ui/Dialog'
import { SearchField } from '@renderer/components/ui/SearchField'
import { cx } from '@renderer/components/ui/cx'
import { useHistoryStore } from '../history/history-store'
import { searchShellHistory, shellHistoryTexts } from './history-recall'

/** Entries listed at once (the newest matches). */
const MAX_SHOWN = 50

export interface ShellHistorySearchProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connectionId: string
  /** Enter / click: the entry goes into the editor. */
  onPick: (text: string) => void
}

/**
 * Ctrl+R (features/smartshell.md, "History"): a search over this connection's shell
 * history. ↑ / ↓ choose, Enter puts the entry in the editor, Esc cancels.
 */
export function ShellHistorySearch(props: ShellHistorySearchProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange} title={t('search.title')} size="lg">
      {props.open && <SearchBody {...props} />}
    </Dialog>
  )
}

function SearchBody({
  connectionId,
  onPick,
  onOpenChange
}: ShellHistorySearchProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  const id = useId()
  const entries = useHistoryStore((s) => s.entries)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(0)
  const texts = useMemo(() => shellHistoryTexts(entries, connectionId), [entries, connectionId])
  const matches = useMemo(
    () => searchShellHistory(texts, search).slice(0, MAX_SHOWN),
    [texts, search]
  )
  const current = Math.min(selected, Math.max(0, matches.length - 1))

  const pick = (text: string | undefined): void => {
    if (text === undefined) return
    onPick(text)
    onOpenChange(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setSelected(Math.max(0, Math.min(matches.length - 1, current + step)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(matches[current])
    }
  }

  const optionId = (index: number): string => `${id}-option-${index}`

  return (
    <div className="flex flex-col gap-3">
      <SearchField
        label={t('search.label')}
        placeholder={t('search.placeholder')}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value)
          setSelected(0)
        }}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={matches.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={matches.length > 0 ? optionId(current) : undefined}
        autoFocus
      />
      {texts.length === 0 ? (
        <p className="text-fg-muted">{t('search.empty')}</p>
      ) : matches.length === 0 ? (
        <p className="text-fg-muted">{t('search.noMatch')}</p>
      ) : (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={t('search.list')}
          className="flex max-h-[50vh] flex-col overflow-y-auto rounded-control border border-border"
        >
          {matches.map((text, index) => (
            <li
              key={text}
              id={optionId(index)}
              role="option"
              aria-selected={index === current}
              onMouseMove={() => setSelected(index)}
              onClick={() => pick(text)}
              className={cx(
                'cursor-default border-b border-border px-3 py-1.5 font-mono text-ui-sm whitespace-pre-wrap break-all last:border-b-0',
                index === current && 'bg-accent-subtle'
              )}
            >
              <span className="line-clamp-4">{text}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-ui-sm text-fg-muted">{t('search.hint')}</p>
    </div>
  )
}
