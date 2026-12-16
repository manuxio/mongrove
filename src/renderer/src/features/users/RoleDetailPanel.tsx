import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RoleDetails, RoleSummary } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useSavedConnection } from '../connections/store'
import { PrivilegeList } from './PrivilegeList'
import { RoleChips } from './RoleChip'
import { DropRoleDialog } from './UserConfirmDialogs'
import { DetailFrame, initialsOf } from './UserDetailPanel'
import type { UsersTabContext } from './UsersTabView'
import { UsersError } from './UsersError'
import { useLoad } from './use-load'

/**
 * The selected role: its own privileges, the roles it inherits, every inherited privilege;
 * *Edit…* and *Drop role…* for custom roles while the tab is unlocked.
 */
export function RoleDetailPanel({
  context,
  summary,
  onClose,
  onEdit,
  onDropped
}: {
  context: UsersTabContext
  summary: RoleSummary
  onClose: () => void
  onEdit: (details: RoleDetails) => void
  onDropped: () => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const { tab, editable, lockedReason } = context
  const connection = useSavedConnection(tab.connectionId)
  const [dropping, setDropping] = useState(false)
  const target = { connectionId: tab.connectionId, database: summary.db, role: summary.role }
  const fetchDetails = useCallback(
    () =>
      window.api.users.getRole({
        connectionId: tab.connectionId,
        database: summary.db,
        role: summary.role
      }),
    [tab.connectionId, summary.db, summary.role]
  )
  const { load, reload } = useLoad(fetchDetails)
  const details = load.state === 'ready' ? load.data : null

  return (
    <DetailFrame
      label={t('detail.roleLabel', { role: summary.role })}
      heading={summary.role}
      subheading={
        summary.isBuiltin
          ? t('detail.builtinIn', { db: summary.db })
          : t('detail.customIn', { db: summary.db })
      }
      initials={initialsOf(summary.role)}
      closeLabel={t('detail.close')}
      onClose={onClose}
    >
      {load.state === 'error' ? (
        <div className="flex flex-col gap-3 p-4">
          <UsersError error={load.error} />
          <Button onClick={() => void reload()}>{t('state.retry')}</Button>
        </div>
      ) : details === null ? (
        <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('detail.loading')} />
      ) : (
        <div className="flex flex-col gap-5 p-4">
          {!summary.isBuiltin && lockedReason && (
            <InlineStatus tone="neutral">{lockedReason}</InlineStatus>
          )}
          <section className="flex flex-col gap-2">
            <h3 className="text-fg-muted">{t('detail.privileges')}</h3>
            <PrivilegeList privileges={details.privileges} />
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-fg-muted">{t('detail.directRoles')}</h3>
            <RoleChips roles={details.roles} />
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-fg-muted">{t('detail.inheritedRoles')}</h3>
            <RoleChips roles={details.inheritedRoles} />
          </section>
          <details>
            <summary className="cursor-pointer text-fg-muted">
              {t('detail.inheritedPrivileges', { count: details.inheritedPrivileges.length })}
            </summary>
            <div className="mt-2">
              <PrivilegeList privileges={details.inheritedPrivileges} />
            </div>
          </details>
          {!summary.isBuiltin && editable && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button variant="danger-ghost" onClick={() => setDropping(true)}>
                {t('detail.dropRole')}
              </Button>
              <span className="flex-1" />
              <Button variant="primary" onClick={() => onEdit(details)}>
                {t('detail.editRole')}
              </Button>
            </div>
          )}
        </div>
      )}
      <DropRoleDialog
        open={dropping}
        onOpenChange={setDropping}
        target={target}
        typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
        onDropped={onDropped}
      />
    </DetailFrame>
  )
}
