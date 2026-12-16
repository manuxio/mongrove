import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RoleSummary } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SearchField } from '@renderer/components/ui/SearchField'
import { Switch } from '@renderer/components/ui/Switch'
import { ShieldIcon, PlusIcon } from '../../app/icons'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { RefreshIcon } from '../results/icons'
import { ALL_DATABASES } from '../tabs/types'
import { LoadErrorState } from './LoadErrorState'
import { RoleDetailPanel } from './RoleDetailPanel'
import { RoleEditorDialog, type RoleEditorTarget } from './RoleEditorDialog'
import { RolesTable } from './RolesTable'
import { ScopeSelect } from './ScopeSelect'
import type { UsersTabContext } from './UsersTabView'
import { loadedData, useLoad } from './use-load'
import { filterRoles } from './users-model'

export interface RoleKey {
  role: string
  db: string
}

/** The Custom roles section: filter, scope, built-in toggle, the list and the role detail. */
export function RolesSection({
  context,
  onCount
}: {
  context: UsersTabContext
  onCount: (count: number) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const { tab, editable, lockedReason, databases, setScope, reloadCustomRoles } = context
  const [filter, setFilter] = useState('')
  const [showBuiltin, setShowBuiltin] = useState(false)
  const [selected, setSelected] = useState<RoleKey | null>(null)
  const [editing, setEditing] = useState<RoleEditorTarget | null>(null)
  /** Bumped after a save: the detail panel loads the role again. */
  const [detailVersion, setDetailVersion] = useState(0)

  const fetchRoles = useCallback(
    () =>
      window.api.users.listRoles({
        connectionId: tab.connectionId,
        database: tab.database === ALL_DATABASES ? null : tab.database,
        showBuiltin
      }),
    [tab.connectionId, tab.database, showBuiltin]
  )
  const { load, reload } = useLoad(fetchRoles)
  const data = loadedData(load)
  const roles = useMemo(() => filterRoles(data?.roles ?? [], filter), [data, filter])

  useEffect(() => {
    if (data) onCount(data.roles.filter((r) => !r.isBuiltin).length)
  }, [data, onCount])

  const selectedRole: RoleSummary | null =
    (selected && data?.roles.find((r) => r.role === selected.role && r.db === selected.db)) ?? null

  const changed = (): void => {
    void reload()
    reloadCustomRoles()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Toolbar label={t('roles.toolbar')} className="px-0">
        <ToolbarGroup>
          <div className="w-64">
            <SearchField
              label={t('roles.filter')}
              placeholder={t('roles.filterPlaceholder')}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <ScopeSelect value={tab.database} databases={databases} onChange={setScope} />
          <Switch
            checked={showBuiltin}
            onCheckedChange={setShowBuiltin}
            label={t('roles.showBuiltin')}
          />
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
          <span className="inline-flex" title={lockedReason ?? undefined}>
            <Button
              variant="primary"
              onClick={() => setEditing({ mode: 'create' })}
              disabled={!editable}
            >
              <PlusIcon className="size-3.5" />
              {t('roles.add')}
            </Button>
          </span>
        </ToolbarGroup>
      </Toolbar>

      {data && data.skippedDatabases.length > 0 && (
        <InlineStatus tone="warning">
          {t('roles.skipped', {
            count: data.skippedDatabases.length,
            list: data.skippedDatabases.join(', ')
          })}
        </InlineStatus>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {load.state === 'error' ? (
            <LoadErrorState
              connectionId={tab.connectionId}
              error={load.error}
              privilege="viewRole"
              database={tab.database === ALL_DATABASES ? '' : tab.database}
              onRetry={() => void reload()}
            />
          ) : data === null ? (
            <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('roles.loading')} />
          ) : roles.length === 0 ? (
            <EmptyState
              icon={<ShieldIcon />}
              title={data.roles.length === 0 ? t('roles.emptyTitle') : t('roles.noMatchTitle')}
              message={
                data.roles.length === 0 ? t('roles.emptyMessage') : t('roles.noMatchMessage')
              }
            />
          ) : (
            <RolesTable
              roles={roles}
              selected={selected}
              onSelect={(role) => setSelected({ role: role.role, db: role.db })}
            />
          )}
        </div>
        {selectedRole && (
          <RoleDetailPanel
            key={`${selectedRole.role}\u001f${selectedRole.db}\u001f${detailVersion}`}
            context={context}
            summary={selectedRole}
            onClose={() => setSelected(null)}
            onEdit={(details) => setEditing({ mode: 'edit', details })}
            onDropped={() => {
              setSelected(null)
              changed()
            }}
          />
        )}
      </div>

      <RoleEditorDialog
        target={editing}
        onClose={() => setEditing(null)}
        context={context}
        onSaved={(key) => {
          setSelected(key)
          setDetailVersion((v) => v + 1)
          changed()
        }}
      />
    </div>
  )
}
