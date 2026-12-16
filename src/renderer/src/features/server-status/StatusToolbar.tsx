import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { NativeSelect } from '@renderer/components/ui/Select'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { LockToggle } from '../documents/LockToggle'
import type { TabLock } from '../documents/useTabLock'
import { RefreshIcon } from '../results/icons'
import { REFRESH_INTERVALS, useServerStatusStore, useServerStatusTabState } from './store'
import { useNow } from './use-server-status'

interface StatusToolbarProps {
  tabId: string
  updatedAt: number | null
  lock: TabLock
  onRefresh: () => void
  onRaw: () => void
}

/** "Updated N s ago", interval, Pause / Resume, Refresh, Raw serverStatus, lock (mockup 06). */
export function StatusToolbar(props: StatusToolbarProps): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { interval, paused } = useServerStatusTabState(props.tabId)
  const update = (patch: { interval?: (typeof REFRESH_INTERVALS)[number]; paused?: boolean }) =>
    useServerStatusStore.getState().update(props.tabId, (s) => ({ ...s, ...patch }))
  return (
    <Toolbar label={t('toolbar.label')} className="px-0">
      <ToolbarGroup>
        <Button variant="ghost" onClick={props.onRefresh}>
          <RefreshIcon className="size-3.5" />
          {t('toolbar.refresh')}
        </Button>
        <Button variant="ghost" onClick={props.onRaw}>
          {t('toolbar.raw')}
        </Button>
      </ToolbarGroup>
      <ToolbarSpacer />
      <ToolbarGroup>
        <UpdatedAgo updatedAt={props.updatedAt} paused={paused} />
        <NativeSelect
          ariaLabel={t('toolbar.interval')}
          value={String(interval)}
          onChange={(value) => update({ interval: Number(value) as typeof interval })}
          options={REFRESH_INTERVALS.map((ms) => ({
            value: String(ms),
            label: t('toolbar.every', { seconds: ms / 1000 })
          }))}
          className="w-44"
        />
        <Button aria-pressed={paused} onClick={() => update({ paused: !paused })}>
          {paused ? t('toolbar.resume') : t('toolbar.pause')}
        </Button>
        <LockToggle lock={props.lock} />
      </ToolbarGroup>
    </Toolbar>
  )
}

function UpdatedAgo({
  updatedAt,
  paused
}: {
  updatedAt: number | null
  paused: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation('serverStatus')
  const now = useNow()
  if (updatedAt === null) return null
  const seconds = Math.max(0, Math.round((now - updatedAt) / 1000))
  return (
    <span className="text-ui-sm text-fg-muted tabular-nums">
      {paused ? t('toolbar.pausedAgo', { seconds }) : t('toolbar.updatedAgo', { seconds })}
    </span>
  )
}
