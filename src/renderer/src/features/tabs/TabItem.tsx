import { memo, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CloseIcon } from '../../app/icons'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useSavedConnection } from '../connections/store'
import { tabElementId, tabPanelId } from './ids'
import { useTabsStore } from './store'
import type { Tab } from './types'

interface TabItemProps {
  tab: Tab
  active: boolean
}

/** One tab: env label, collection name, close button; top border in the connection colour. */
export const TabItem = memo(function TabItem({ tab, active }: TabItemProps): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const connection = useSavedConnection(tab.connectionId)
  const appearance = connection?.config.appearance
  const tooltip = t('tooltip', {
    connection: connection?.config.name ?? '',
    database: tab.database,
    collection: tab.collection
  })

  const close = (): void => useTabsStore.getState().closeTab(tab.id)

  const onMouseDown = (e: MouseEvent): void => {
    // Middle button: no auto-scroll, the tab closes on aux-click.
    if (e.button === 1) e.preventDefault()
  }

  return (
    <div
      id={tabElementId(tab.id)}
      role="tab"
      aria-selected={active}
      aria-controls={active ? tabPanelId(tab.id) : undefined}
      tabIndex={active ? 0 : -1}
      title={tooltip}
      data-tab-id={tab.id}
      onMouseDown={onMouseDown}
      onAuxClick={(e) => {
        if (e.button === 1) close()
      }}
      style={{ borderTopColor: appearance?.color ?? 'transparent' }}
      className={`flex h-9 max-w-64 shrink-0 cursor-default items-center gap-1.5 rounded-t-md border-x border-t-2 pr-1 pl-3 select-none ${
        active
          ? '-mb-px border-x-border bg-surface font-medium text-fg'
          : 'border-x-transparent text-fg-muted hover:bg-hover hover:text-fg'
      }`}
    >
      {appearance && <EnvironmentBadge environment={appearance.environment} />}
      <span className="truncate">{tab.collection}</span>
      <button
        type="button"
        tabIndex={-1}
        data-tab-close
        aria-label={t('close', { title: tab.collection })}
        title={t('closeShortcut')}
        onClick={close}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-hover hover:text-fg"
      >
        <CloseIcon />
      </button>
    </div>
  )
})
