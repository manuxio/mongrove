import { useTranslation } from 'react-i18next'

/** Tab strip. Placeholder: tabs are added in a later phase (PROJECT.md §3). */
export function TabStrip(): React.JSX.Element {
  const { t } = useTranslation('layout')

  return (
    <div
      role="tablist"
      aria-label={t('tabs.stripLabel')}
      className="flex h-10 shrink-0 items-end gap-1 overflow-x-auto border-b border-border bg-chrome px-2"
    />
  )
}
