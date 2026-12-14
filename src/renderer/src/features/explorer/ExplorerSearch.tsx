import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Kbd } from '../../components/ui/Kbd'
import { SearchIcon } from '../../components/ui/icons'

/**
 * Search field across open connections (PROJECT.md §2). Placeholder: Ctrl+F
 * focuses it; filtering arrives with the tree.
 */
export function ExplorerSearch(): React.JSX.Element {
  const { t } = useTranslation('layout')
  const inputRef = useRef<HTMLInputElement>(null)
  const hintId = useId()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <label className="flex h-8 items-center gap-2 rounded-md border border-border bg-surface px-2.5 focus-within:border-focus">
      <SearchIcon className="shrink-0 text-fg-muted" />
      <input
        ref={inputRef}
        type="search"
        aria-label={t('sidebar.searchLabel')}
        aria-describedby={hintId}
        placeholder={t('sidebar.searchPlaceholder')}
        className="min-w-0 flex-1 bg-transparent text-fg placeholder:text-fg-muted focus:outline-none"
      />
      <span id={hintId} className="contents">
        <Kbd>{t('sidebar.searchShortcut')}</Kbd>
      </span>
    </label>
  )
}
