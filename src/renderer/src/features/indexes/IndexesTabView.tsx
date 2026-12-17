import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IndexDetails } from '@shared/types/indexes'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, DatabaseIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { PlusIcon } from '../../app/icons'
import { useSavedConnection } from '../connections/store'
import { LockToggle } from '../documents/LockToggle'
import { useTabLock } from '../documents/useTabLock'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { RefreshIcon } from '../results/icons'
import type { IndexesTab } from '../tabs/types'
import { CreateIndexDialog } from './CreateIndexDialog'
import { DropIndexDialog } from './DropIndexDialog'
import { IndexBuilds } from './IndexBuilds'
import { IndexError } from './IndexError'
import { IndexesTable } from './IndexesTable'
import { refreshTreeIndexes, useIndexes } from './use-indexes'

/**
 * Index management of a collection (features/indexes.md, PROJECT.md §14): the list with
 * options, size and usage, and the builds in progress; create, drop, hide / unhide and
 * cancel a build while the tab is unlocked. F5 (focus in the tab) reloads the list.
 */
export function IndexesTabView({ tab }: { tab: IndexesTab }): React.JSX.Element {
  const { t } = useTranslation('indexes')
  const connection = useSavedConnection(tab.connectionId)
  const lock = useTabLock(tab, connection)
  const { load, reload } = useIndexes(tab)
  const [creating, setCreating] = useState(false)
  const [dropping, setDropping] = useState<IndexDetails | null>(null)
  const [hiding, setHiding] = useState<string | null>(null)
  const [actionError, setActionError] = useState<ErrorInfo | null>(null)

  /** After a change: the list here and the *Indexes (N)* node of the tree. */
  const changed = (): void => {
    void reload()
    refreshTreeIndexes(tab)
  }

  const toggleHidden = async (index: IndexDetails): Promise<void> => {
    setHiding(index.name)
    setActionError(null)
    try {
      await window.api.indexes.setHidden({
        connectionId: tab.connectionId,
        database: tab.database,
        collection: tab.collection,
        name: index.name,
        hidden: !index.hidden
      })
      changed()
    } catch (error) {
      setActionError(toErrorInfo(error))
    } finally {
      setHiding(null)
    }
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F5' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    void reload()
  }

  const data = load.state === 'ready' ? load.data : load.state === 'loading' ? load.previous : null
  const editable = !lock.readOnly

  return (
    <div
      role="region"
      aria-label={t('tab.label', { collection: tab.collection })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-3 px-4 pt-2 pb-4"
    >
      <Toolbar label={t('toolbar.label')} className="px-0">
        <ToolbarGroup>
          {/* The span carries the tooltip: a disabled button gets no pointer events. */}
          <span className="inline-flex" title={editable ? undefined : t('toolbar.createLocked')}>
            <Button variant="primary" onClick={() => setCreating(true)} disabled={!editable}>
              <PlusIcon className="size-3.5" />
              {t('toolbar.create')}
            </Button>
          </span>
          <Button
            variant="ghost"
            onClick={() => void reload()}
            title={t('toolbar.refreshTooltip')}
            disabled={load.state === 'loading'}
          >
            <RefreshIcon className="size-3.5" />
            {t('toolbar.refresh')}
          </Button>
        </ToolbarGroup>
        <ToolbarSpacer />
        <ToolbarGroup>
          {data && (
            <span className="text-fg-muted" role="status">
              {t('toolbar.count', { count: data.indexes.length })}
            </span>
          )}
          <LockToggle lock={lock} />
        </ToolbarGroup>
      </Toolbar>

      {actionError && <IndexError error={actionError} />}

      {data && data.builds.length > 0 && (
        <IndexBuilds
          builds={data.builds}
          target={tab}
          editable={editable}
          typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
          onCancelled={changed}
        />
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        {load.state === 'error' ? (
          <EmptyState icon={<AlertIcon />} tone="danger" title={t('state.errorTitle')}>
            <IndexError error={load.error} />
            <Button onClick={() => void reload()}>{t('state.retry')}</Button>
          </EmptyState>
        ) : data === null ? (
          <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('state.loading')} />
        ) : data.indexes.length === 0 ? (
          <EmptyState
            icon={<DatabaseIcon />}
            title={t('state.emptyTitle')}
            message={t('state.emptyMessage')}
          />
        ) : (
          <IndexesTable
            indexes={data.indexes}
            usageAvailable={data.usageAvailable}
            sizeAvailable={data.sizeAvailable}
            editable={editable}
            busyName={hiding}
            onToggleHidden={(index) => void toggleHidden(index)}
            onDrop={setDropping}
          />
        )}
      </div>

      <CreateIndexDialog
        open={creating}
        onOpenChange={setCreating}
        target={tab}
        onCreated={changed}
      />
      <DropIndexDialog
        index={dropping}
        onClose={() => setDropping(null)}
        target={tab}
        typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
        onDropped={changed}
      />
    </div>
  )
}
