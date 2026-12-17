import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { useFormat } from '@renderer/lib/i18n'
import { RefreshIcon } from '../../results/icons'

/** Refresh (no auto-refresh), extra actions, and the time of the reading. */
export function StatsToolbar({
  label,
  loading,
  fetchedAt,
  onRefresh,
  children
}: {
  label: string
  loading: boolean
  fetchedAt: string | null
  onRefresh: () => void
  children?: ReactNode
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatDateTime } = useFormat()
  return (
    <Toolbar label={label} className="px-0">
      <ToolbarGroup>
        <Button
          variant="ghost"
          onClick={onRefresh}
          disabled={loading}
          title={t('common.refreshTooltip')}
        >
          {loading ? <SpinnerIcon className="size-3.5" /> : <RefreshIcon className="size-3.5" />}
          {t('common.refresh')}
        </Button>
        {children}
      </ToolbarGroup>
      <ToolbarSpacer />
      {fetchedAt && (
        <span className="text-ui-sm text-fg-muted" role="status">
          {t('common.updatedAt', {
            time: formatDateTime(new Date(fetchedAt), { timeStyle: 'medium' })
          })}
        </span>
      )}
    </Toolbar>
  )
}
