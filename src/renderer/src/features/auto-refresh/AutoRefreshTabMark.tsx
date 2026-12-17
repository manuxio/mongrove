import { useTranslation } from 'react-i18next'
import { RefreshIcon } from '../results/icons'
import { isAutoRefreshOn, useAutoRefreshStore } from './store'

/** Refresh mark in a tab's title while its auto-refresh is on (features/auto-refresh.md). */
export function AutoRefreshTabMark({ tabId }: { tabId: string }): React.JSX.Element | null {
  const { t } = useTranslation('results')
  const on = useAutoRefreshStore((store) => isAutoRefreshOn(store.tabs[tabId]))
  if (!on) return null
  const label = t('autoRefresh.tabMark')
  return (
    <span role="img" aria-label={label} title={label} className="flex shrink-0 text-accent">
      <RefreshIcon className="size-3" />
    </span>
  )
}
