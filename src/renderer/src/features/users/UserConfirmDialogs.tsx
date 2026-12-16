import { useTranslation } from 'react-i18next'
import type { RoleNameRef, RoleRef, UserRef } from '@shared/types/users'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { roleLabel } from './users-model'

/**
 * *Revoke roles?* before saving a user whose roles were removed. On connections with typed
 * confirmation the user name must be typed (main checks it again).
 */
export function RevokeRolesDialog({
  open,
  onOpenChange,
  user,
  roles,
  typedConfirmation,
  onConfirm
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: string
  roles: readonly RoleRef[]
  typedConfirmation: boolean
  onConfirm: (confirmName?: string) => Promise<void>
}): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('revoke.title')}
      message={
        <div className="flex flex-col gap-2">
          <p>{t('revoke.message', { user, count: roles.length })}</p>
          <ul className="list-disc pl-5 font-mono text-ui-sm">
            {roles.map((role) => (
              <li key={`${role.role}\u001f${role.db}`}>{roleLabel(role)}</li>
            ))}
          </ul>
        </div>
      }
      confirmLabel={t('revoke.confirm')}
      danger
      typedConfirmation={typedConfirmation ? user : undefined}
      onConfirm={() => onConfirm(typedConfirmation ? user : undefined)}
    />
  )
}

/** *Drop user?* (typed confirmation of the user name on protected connections). */
export function DropUserDialog({
  open,
  onOpenChange,
  target,
  typedConfirmation,
  onDropped
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: UserRef
  typedConfirmation: boolean
  onDropped: () => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dropUser.title')}
      message={t('dropUser.message', { user: target.user, db: target.database })}
      confirmLabel={t('dropUser.confirm')}
      danger
      typedConfirmation={typedConfirmation ? target.user : undefined}
      onConfirm={async () => {
        await window.api.users.drop({
          ...target,
          ...(typedConfirmation ? { confirmName: target.user } : {})
        })
        onDropped()
      }}
    />
  )
}

/** *Drop role?* (typed confirmation of the role name on protected connections). */
export function DropRoleDialog({
  open,
  onOpenChange,
  target,
  typedConfirmation,
  onDropped
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: RoleNameRef
  typedConfirmation: boolean
  onDropped: () => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dropRole.title')}
      message={t('dropRole.message', { role: target.role, db: target.database })}
      confirmLabel={t('dropRole.confirm')}
      danger
      typedConfirmation={typedConfirmation ? target.role : undefined}
      onConfirm={async () => {
        await window.api.users.dropRole({
          ...target,
          ...(typedConfirmation ? { confirmName: target.role } : {})
        })
        onDropped()
      }}
    />
  )
}
