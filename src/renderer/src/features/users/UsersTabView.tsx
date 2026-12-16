import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RoleSummary } from '@shared/types/users'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { useCanManageMongoUsers } from '../access/hooks'
import { useSavedConnection } from '../connections/store'
import { LockToggle } from '../documents/LockToggle'
import { useTabLock } from '../documents/useTabLock'
import { useTabsStore } from '../tabs/store'
import { ALL_DATABASES, type UsersTab } from '../tabs/types'
import { RolesSection } from './RolesSection'
import { UsersSection } from './UsersSection'
import { useLoad } from './use-load'

type Section = 'users' | 'roles'

/** Shared by both sections: database names (scope selector, role picker) and custom roles. */
export interface UsersTabContext {
  tab: UsersTab
  /** Changes are allowed (the user may manage users and the tab is unlocked). */
  editable: boolean
  /** Why changes are not allowed (tooltip), or null. */
  lockedReason: string | null
  /** Known database names (empty while unknown). */
  databases: string[]
  /** Custom roles of every database, for the role pickers (empty when not listable). */
  customRoles: RoleSummary[]
  /** Call after a custom role was created, changed or dropped. */
  reloadCustomRoles: () => void
  setScope: (database: string) => void
}

/**
 * The Users and roles tab of a connection (PROJECT.md §11, features/users-and-roles.md,
 * mockup 05): users or custom roles of one database or of all databases, a detail panel on
 * the right, create / edit / drop while the tab is unlocked. F5 (focus in the tab) reloads.
 */
export function UsersTabView({ tab }: { tab: UsersTab }): React.JSX.Element {
  const { t } = useTranslation('users')
  const connection = useSavedConnection(tab.connectionId)
  const lock = useTabLock(tab, connection)
  const canManage = useCanManageMongoUsers(tab.connectionId)
  const [section, setSection] = useState<Section>('users')
  const [counts, setCounts] = useState<{ users: number | null; roles: number | null }>({
    users: null,
    roles: null
  })
  const [refreshKey, setRefreshKey] = useState(0)

  const fetchDatabases = useCallback(
    () =>
      window.api.explorer.listDatabases(tab.connectionId).then((list) => list.map((db) => db.name)),
    [tab.connectionId]
  )
  const { load: databasesLoad } = useLoad(fetchDatabases)
  const databases = databasesLoad.state === 'ready' ? databasesLoad.data : []
  const fetchCustomRoles = useCallback(
    () =>
      window.api.users
        .listRoles({ connectionId: tab.connectionId, database: null, showBuiltin: false })
        .then((reply) => reply.roles),
    [tab.connectionId]
  )
  const { load: customRolesLoad, reload: reloadCustomRoles } = useLoad(fetchCustomRoles)
  const customRoles = customRolesLoad.state === 'ready' ? customRolesLoad.data : []

  const lockedReason = !canManage
    ? t('locked.notAdmin')
    : lock.readOnly
      ? t('locked.readOnly')
      : null
  const context: UsersTabContext = {
    tab,
    editable: lockedReason === null,
    lockedReason,
    databases,
    customRoles,
    reloadCustomRoles: () => void reloadCustomRoles(),
    setScope: (database) => useTabsStore.getState().setUsersScope(tab.id, database)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F5' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    setRefreshKey((key) => key + 1)
  }

  const scopeLabel = tab.database === ALL_DATABASES ? t('scope.all') : tab.database

  return (
    <div
      role="region"
      aria-label={t('tab.label', { connection: connection?.config.name ?? '' })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-3 px-4 pt-2 pb-4"
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
          <h2 className="text-title font-semibold text-fg">{t('title')}</h2>
          <span className="break-all text-fg-muted">
            {t('subtitle', { connection: connection?.config.name ?? '', scope: scopeLabel })}
          </span>
        </div>
        <SegmentedControl<Section>
          value={section}
          onChange={setSection}
          ariaLabel={t('section.label')}
          options={[
            {
              value: 'users',
              label:
                counts.users === null
                  ? t('section.users')
                  : t('section.usersCount', { count: counts.users })
            },
            {
              value: 'roles',
              label:
                counts.roles === null
                  ? t('section.roles')
                  : t('section.rolesCount', { count: counts.roles })
            }
          ]}
        />
        {canManage && <LockToggle lock={lock} />}
      </header>

      <div className="flex min-h-0 flex-1 flex-col">
        {section === 'users' ? (
          <UsersSection
            key={`users-${refreshKey}`}
            context={context}
            onCount={(users) => setCounts((c) => (c.users === users ? c : { ...c, users }))}
          />
        ) : (
          <RolesSection
            key={`roles-${refreshKey}`}
            context={context}
            onCount={(roles) => setCounts((c) => (c.roles === roles ? c : { ...c, roles }))}
          />
        )}
      </div>
    </div>
  )
}
