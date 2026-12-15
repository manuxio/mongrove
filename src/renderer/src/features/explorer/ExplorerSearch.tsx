import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Kbd } from '../../components/ui/Kbd'
import { SearchField } from '../../components/ui/SearchField'
import { useExplorerStore } from './store'

/**
 * Search field across open connections (PROJECT.md §2): filters the loaded tree nodes by
 * name. Ctrl+F focuses it, Escape clears it.
 */
export function ExplorerSearch(): React.JSX.Element {
  const { t } = useTranslation('layout')
  const filter = useExplorerStore((s) => s.filter)
  const setFilter = useExplorerStore((s) => s.setFilter)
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
    <SearchField
      ref={inputRef}
      label={t('sidebar.searchLabel')}
      value={filter}
      onChange={(e) => setFilter(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && filter !== '') {
          e.preventDefault()
          setFilter('')
        }
      }}
      aria-describedby={hintId}
      placeholder={t('sidebar.searchPlaceholder')}
      shortcut={
        <span id={hintId} className="contents">
          <Kbd>{t('sidebar.searchShortcut')}</Kbd>
        </span>
      }
    />
  )
}
