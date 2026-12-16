import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserSummary } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SearchField } from '@renderer/components/ui/SearchField'
import { SpinnerIcon, UsersIcon } from '@renderer/components/ui/icons'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { PlusIcon } from '../../app/icons'
import { RefreshIcon } from '../results/icons'
import { ALL_DATABASES } from '../tabs/types'
import { CreateUserDialog } from './CreateUserDialog'
import { LoadErrorState } from './LoadErrorState'
import { ScopeSelect } from './ScopeSelect'
import { UserDetailPanel } from './UserDetailPanel'
import { UsersTable } from './UsersTable'
import type { UsersTabContext } from './UsersTabView'
import { loadedData, useLoad } from './use-load'
import { filterUsers } from './users-model'

/** Identifies a user: name and authentication database. */
export interface UserKey {
  user: string
  db: string
}

/** The Users section: filter, scope, the list and the selected user's detail. */
export function UsersSection({
  context,
  onCount
}: {
  context: UsersTabContext
  onCount: (count: number) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const { tab, editable, lockedReason, databases, setScope } = context
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<UserKey | null>(null)
  const [creating, setCreating] = useState(false)

  const fetchUsers = useCallback(
    () =>
      window.api.users.list({
        connectionId: tab.connectionId,
        database: tab.database === ALL_DATABASES ? null : tab.database
      }),
    [tab.connectionId, tab.database]
  )
  const { load, reload } = useLoad(fetchUsers)
  const data = loadedData(load)
  const users = useMemo(() => filterUsers(data?.users ?? [], filter), [data, filter])

  useEffect(() => {
    if (data) onCount(data.users.length)
  }, [data, onCount])

  const selectedUser: UserSummary | null =
    (selected && data?.users.find((u) => u.user === selected.user && u.db === selected.db)) ?? null

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Toolbar label={t('users.toolbar')} className="px-0">
        <ToolbarGroup>
          <div className="w-64">
            <SearchField
              label={t('users.filter')}
              placeholder={t('users.filterPlaceholder')}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <ScopeSelect value={tab.database} databases={databases} onChange={setScope} />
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
          {/* The span carries the tooltip: a disabled button gets no pointer events. */}
          <span className="inline-flex" title={lockedReason ?? undefined}>
            <Button variant="primary" onClick={() => setCreating(true)} disabled={!editable}>
              <PlusIcon className="size-3.5" />
              {t('users.add')}
            </Button>
          </span>
        </ToolbarGroup>
      </Toolbar>

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {load.state === 'error' ? (
            <LoadErrorState
              connectionId={tab.connectionId}
              error={load.error}
              privilege="viewUser"
              database={tab.database === ALL_DATABASES ? '' : tab.database}
              onRetry={() => void reload()}
            />
          ) : data === null ? (
            <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('users.loading')} />
          ) : users.length === 0 ? (
            <EmptyState
              icon={<UsersIcon />}
              title={data.users.length === 0 ? t('users.emptyTitle') : t('users.noMatchTitle')}
              message={
                data.users.length === 0 ? t('users.emptyMessage') : t('users.noMatchMessage')
              }
            />
          ) : (
            <UsersTable
              users={users}
              selected={selected}
              onSelect={(user) => setSelected({ user: user.user, db: user.db })}
            />
          )}
        </div>
        {selectedUser && (
          <UserDetailPanel
            key={`${selectedUser.user}\u001f${selectedUser.db}`}
            context={context}
            summary={selectedUser}
            onClose={() => setSelected(null)}
            onChanged={() => void reload()}
            onDropped={() => {
              setSelected(null)
              void reload()
            }}
          />
        )}
      </div>

      <CreateUserDialog
        open={creating}
        onOpenChange={setCreating}
        context={context}
        onCreated={(key) => {
          setSelected(key)
          void reload()
        }}
      />
    </div>
  )
}
